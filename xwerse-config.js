// ═══════════════════════════════════════════════════════
//  xwerse-config.js  —  Shared config for all pages
//  Include this FIRST in every HTML file:
//  <script src="xwerse-config.js"></script>
// ═══════════════════════════════════════════════════════

const Xwerse = {
  SUPABASE_URL:     'https://oobohevfmvitveulvqlf.supabase.co',
  SUPABASE_KEY:     'sb_publishable_SKK21UE3-Ls5xS8kjt0DbA_qwj_QQ4v',
  TMDB_KEY:         'cf25940d9a3514c67d8dbbfe9d6c00dc',
  TMDB_BASE:        'https://api.themoviedb.org/3',
  TMDB_IMG:         'https://image.tmdb.org/t/p/',
  SITE_NAME:        'XwerseMovies',

  // ── PAY-PER-REQUEST (Phase 4) ──────────────────────────────
  // The old 4-plan subscription system is gone — streaming via
  // vidsrc is 100% free for everyone. Cashfree is now used only
  // for one-off Request payments (Movie ₹9 / Season ₹29 /
  // Complete Series ₹59) — see api/create-request-order.js +
  // api/cashfree-request-webhook.js.
  //
  // Same Vercel Environment Variables as before still apply:
  //   CASHFREE_APP_ID, CASHFREE_SECRET_KEY, CASHFREE_ENV
  //   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SITE_URL
  CASHFREE_ENV: 'production', // must match the Vercel env var CASHFREE_ENV — both are 'production'

  REQUEST_PRICES: {
    movie:  { label: 'Movie Request',            price: 9,  priceLabel: '₹9'  },
    season: { label: 'Season Request',           price: 29, priceLabel: '₹29' },
    series: { label: 'Complete Web Series Request', price: 59, priceLabel: '₹59' },
  },

  // ── EPISODE LINKS (paid Season / Series requests) ─────────
  // A request's `watch_url` can hold ONE link (movies) or several lines,
  // one per episode, written by the admin:
  //     S1E1 https://filemoon.../e/abc     (series request: season + episode)
  //     E3   https://voe.sx/e/xyz          (season request: episode only)
  //     2    https://...                   (same as E2)
  //     https://...                        (plain link, used for any episode)
  // No database change needed — it is still the same text column.
  parseEpisodeLinks(text) {
    const out = { eps: [], fallback: null, bad: [] };
    String(text || '').split(/\r?\n/).forEach((raw, i) => {
      const line = raw.trim();
      if (!line) return;
      let m = line.match(/^(https?:\/\/\S+)$/i);
      if (m) { if (!out.fallback) out.fallback = m[1]; return; }
      m = line.match(/^(?:S(\d+)\s*[ ._-]?)?E?(\d+)\s*[:=\s-]\s*(https?:\/\/\S+)$/i);
      if (m) { out.eps.push({ season: m[1] ? +m[1] : null, ep: +m[2], url: m[3] }); return; }
      out.bad.push(i + 1);
    });
    return out;
  },

  // Link for one episode: exact season match first, then season-less line,
  // then the plain fallback link. Returns null when nothing fits.
  pickEpisodeLink(text, season, episode) {
    const p = this.parseEpisodeLinks(text);
    const exact = p.eps.find(e => e.ep === episode && e.season === season)
               || p.eps.find(e => e.ep === episode && e.season == null);
    return exact ? exact.url : p.fallback;
  },

  // Shared status metadata so "My Requests" and the Admin panel always
  // show the same label/color/order for a given status.
  // Users only ever see three states: Processing → Completed / Rejected.
  // (pending/accepted/processing/uploading are legacy DB values; all show as "Processing".)
  REQUEST_STATUS: {
    pending:    { label: 'Processing', color: '#ba68c8', order: 0 },
    accepted:   { label: 'Processing', color: '#ba68c8', order: 1 },
    processing: { label: 'Processing', color: '#ba68c8', order: 2 },
    uploading:  { label: 'Processing', color: '#ba68c8', order: 3 },
    completed:  { label: 'Completed',  color: '#46d369', order: 4 },
    rejected:   { label: 'Rejected',   color: '#E50914', order: 5 },
  },
};

// ─────────────────────────────────────────────────────────
//  Supabase client (loaded from CDN)

/* ═══════════════════════════════════════════════════════════
   XNet — reach our data servers even where an ISP blocks them.
   Some Indian mobile networks (Jio, Airtel …) black-hole supabase.co and tmdb.org, so on mobile data the site
   shell opened but nothing loaded. Vercel (our own domain) is never blocked, so:
     /_sb/*   → Supabase   (login, database, storage)        sbFetch()
     /_tmdb/* → TMDB API                                      TMDB.fetch()
     /_img/*  → TMDB posters / backdrops                      proxyImages() below
   (the rewrites live in vercel.json). Every route falls back to the direct address, and nothing waits forever.
   Stored data (poster_url in the database etc.) keeps the real TMDB address; only what the browser loads is rewritten.
   ═══════════════════════════════════════════════════════════ */
const XNet = {
  web: /^https?:$/.test(location.protocol),
  origin: location.origin,
  /* Supabase: drop-in `fetch` for supabase-js (createClient option global.fetch) */
  sbFetch(input, init) {
    const direct = Xwerse.SUPABASE_URL;
    const raw = typeof input === 'string' ? input : (input && input.url) ? input.url : String(input);
    if (!XNet.web || raw.indexOf(direct) !== 0) return fetch(input, init);
    const via = XNet.origin + '/_sb' + raw.slice(direct.length);
    const method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
    const safe = method === 'GET' || method === 'HEAD';
    const callerSig = (init && init.signal) || (input && input.signal) || null;
    const go = (url, ms) => {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), ms);
      if (callerSig) { if (callerSig.aborted) ctl.abort(); else callerSig.addEventListener('abort', () => ctl.abort(), { once: true }); }
      const o = Object.assign({}, init, { signal: ctl.signal });
      const a = typeof input === 'string' ? input : input;
      const target = (typeof a === 'string') ? url : new Request(url, a);
      return fetch(target, o).finally(() => clearTimeout(t));
    };
    // GET: our domain first (15 s), then the direct address (12 s). Writes: our domain only (no double-send), longer limit.
    return go(via, safe ? 15000 : 60000).catch(err => {
      if (!safe || (callerSig && callerSig.aborted)) throw err;
      return go(raw, 12000);
    });
  },
  /* TMDB poster / backdrop address → our own domain */
  img(u) {
    if (typeof u === 'string') u = u.replace(/(image\.tmdb\.org\/t\/p\/|\/_img\/t\/p\/)original\//i, '$1w1280/');   // "original" is many MB; 1280px is enough on any screen we show
    return (XNet.web && typeof u === 'string' && /^https?:\/\/image\.tmdb\.org\//i.test(u))
      ? XNet.origin + '/_img/' + u.replace(/^https?:\/\/image\.tmdb\.org\//i, '') : u;
  },
  _fixEl(el) {
    if (!el || el.nodeType !== 1) return;
    if (el.tagName === 'IMG') {
      const a = el.getAttribute('src'), b = XNet.img(a);
      if (b !== a) el.setAttribute('src', b);
      const ss = el.getAttribute('srcset');
      if (ss && ss.indexOf('image.tmdb.org') > -1) el.setAttribute('srcset', ss.replace(/https?:\/\/image\.tmdb\.org\//gi, XNet.origin + '/_img/'));
    }
    const st = el.getAttribute && el.getAttribute('style');
    if (st && st.indexOf('image.tmdb.org') > -1) el.setAttribute('style', st.replace(/https?:\/\/image\.tmdb\.org\//gi, XNet.origin + '/_img/'));
  },
  _fixTree(root) {
    XNet._fixEl(root);
    if (root.querySelectorAll) root.querySelectorAll('img[src*="image.tmdb.org"],img[srcset*="image.tmdb.org"],[style*="image.tmdb.org"]').forEach(XNet._fixEl);
  },
  proxyImages() {
    if (!XNet.web || XNet._on) return; XNet._on = true;
    try {                                       // images created with  img.src = '…'  /  new Image()
      const d = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
      if (d && d.set) Object.defineProperty(HTMLImageElement.prototype, 'src', {
        configurable: true, enumerable: d.enumerable, get: d.get, set(v) { d.set.call(this, XNet.img(v)); },
      });
    } catch (e) {}
    try {                                       // everything inserted as HTML, or restyled, later on
      new MutationObserver(list => {
        for (const m of list) {
          if (m.type === 'attributes') XNet._fixEl(m.target);
          else m.addedNodes.forEach(n => { if (n.nodeType === 1) XNet._fixTree(n); });
        }
      }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'srcset', 'style'] });
    } catch (e) {}
    XNet._fixTree(document.documentElement);
  },
};
XNet.proxyImages();

// ─────────────────────────────────────────────────────────
let _sb = null;
function getSB() {
  if (_sb) return _sb;
  if (typeof supabase === 'undefined') {
    console.error('Supabase CDN not loaded!');
    return null;
  }
  _sb = supabase.createClient(Xwerse.SUPABASE_URL, Xwerse.SUPABASE_KEY, { global: { fetch: XNet.sbFetch } });
  return _sb;
}

// ─────────────────────────────────────────────────────────
//  AUTH HELPERS
// ─────────────────────────────────────────────────────────
const Auth = {
  // Get current session user (fast, no network)
  async getUser() {

  const { data: { session } } =
  await getSB().auth.getSession();

  return session?.user || null;
},

  // Get full profile from DB
  async getProfile(uid) {
    const { data } = await getSB()
      .from('profiles')
      .select('*')
      .eq('id', uid)
      .maybeSingle(); // FIX: .single() throws 406 when no row exists (new users)
    return data;
  },

  // Get viewer profiles
  async getViewerProfiles(uid) {
    const { data } = await getSB()
      .from('viewer_profiles')
      .select('*')
      .eq('user_id', uid)
      .order('created_at');
    return data || [];
  },

  // Sign in with email
  async signIn(email, password) {
    return getSB().auth.signInWithPassword({ email, password });
  },

  // Sign up with email
  async signUp(email, password, name) {
    return getSB().auth.signUp({
      email, password,
      options: {
        data: { full_name: name },
        emailRedirectTo: window.location.origin + '/index.html'   // confirmation link lands back on the sign-in page
      }
    });
  },

  // Re-send the signup confirmation email
  async resendConfirmation(email) {
    return getSB().auth.resend({
      type: 'signup', email,
      options: { emailRedirectTo: window.location.origin + '/index.html' }
    });
  },

  // Google OAuth
  async googleSignIn() {
    return getSB().auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: window.location.origin + '/index.html' }
    });
  },

  // Sign out
  async signOut() {
    // Don't clear saved profile on sign out —
    // so the same user skips Who's Watching on next sign-in.
    // Profile is only cleared when "Switch Profile" is explicitly used.
    return getSB().auth.signOut();
  },

  // Reset password
  async resetPassword(email) {
    return getSB().auth.resetPasswordForEmail(email, {
      redirectTo: window.location.origin + '/index.html?reset=1'
    });
  },
};

// ─────────────────────────────────────────────────────────
//  DATABASE HELPERS
// ─────────────────────────────────────────────────────────
const DB = {
  // ── MY LIST ──────────────────────────────────────────
  async getMyList(uid) {
    const { data } = await getSB()
      .from('my_list')
      .select('movie_id, added_at, movies(*)')
      .eq('user_id', uid)
      .order('added_at', { ascending: false });
    return (data || []).map(r => ({ ...r.movies, addedAt: r.added_at }));
  },

  async addToMyList(uid, movieId) {
    return getSB().from('my_list').upsert({ user_id: uid, movie_id: movieId });
  },

  async removeFromMyList(uid, movieId) {
    return getSB().from('my_list')
      .delete().eq('user_id', uid).eq('movie_id', movieId);
  },

  async isInMyList(uid, movieId) {
    const { data } = await getSB()
      .from('my_list')
      .select('id')
      .eq('user_id', uid)
      .eq('movie_id', movieId)
      .maybeSingle(); // FIX: .single() throws 406 when movie not in list
    return !!data;
  },

  // ── CONTINUE WATCHING ────────────────────────────────
  async getContinueWatching(uid) {
    const { data } = await getSB()
      .from('continue_watching')
      .select('*, movies(*)')
      .eq('user_id', uid)
      .order('updated_at', { ascending: false });
    return (data || []).map(r => ({
      ...r.movies,
      progress:    r.progress_sec,
      duration:    r.duration_sec,
      completed:   r.completed,
      updatedAt:   r.updated_at,
      // TV show resume: last watched season + episode
      lastSeason:  r.last_season  || 1,
      lastEpisode: r.last_episode || 1,
    }));
  },

  async updateEmbedStatus(movieId, working, source = null) {
    const updates = {
      embed_working: working,
      last_checked:  new Date().toISOString(),
    };
    if (source) updates.embed_source = source;
    return getSB().from('movies').update(updates).eq('id', movieId);
  },

  async logSubscription(uid, plan, paymentId, amountINR) {
    // Log payment to subscriptions table (for audit trail)
    return getSB().from('subscriptions').insert({
      user_id:    uid,
      plan,
      amount:     amountINR,
      currency:   'INR',
      payment_id: paymentId || null,
      gateway:    'cashfree',
      status:     'active',
      starts_at:  new Date().toISOString(),
    });
  },

  // FIX: function signature was missing — caused SyntaxError breaking the ENTIRE app
  async upsertContinueWatching(uid, movieId, progressSec, durationSec, extraData = {}) {
    const completed = durationSec > 0 && (progressSec / durationSec) > 0.9;
    return getSB().from('continue_watching').upsert({
      user_id:      uid,
      movie_id:     movieId,
      progress_sec: progressSec,
      duration_sec: durationSec,
      completed,
      updated_at:   new Date().toISOString(),
      // Store last-watched season/episode for TV shows (ignored if column doesn't exist)
      ...(extraData.season  ? { last_season:  extraData.season  } : {}),
      ...(extraData.episode ? { last_episode: extraData.episode } : {}),
    }, { onConflict: 'user_id,movie_id' });
  },

  async removeContinueWatching(uid, movieId) {
    return getSB().from('continue_watching')
      .delete().eq('user_id', uid).eq('movie_id', movieId);
  },

  // ── RATINGS (thumbs up/down) ─────────────────────────
  // Keyed by tmdb_id + media_type — NOT the local movies.id.
  // Most content on this site is played straight from an
  // auto-generated TMDB embed and is never inserted into the
  // `movies` table, so keying on the local DB row would leave
  // ratings broken/missing for the majority of titles. tmdb_id
  // exists for everything (TMDB-sourced or admin-added), so
  // that's the one reliable, DB-independent identifier.
  async getAllRatings(uid) {
    const { data, error } = await getSB()
      .from('ratings')
      .select('tmdb_id, media_type, rating, updated_at')
      .eq('user_id', uid)
      .order('updated_at', { ascending: false });
    if (error) { console.error('getAllRatings:', error); return {}; }
    const map = {};
    (data || []).forEach(r => { map[r.media_type + '_' + r.tmdb_id] = r.rating; });
    return map;
  },

  async setRating(uid, tmdbId, mediaType, value) {
    return getSB().from('ratings').upsert({
      user_id:    uid,
      tmdb_id:    tmdbId,
      media_type: mediaType || 'movie',
      rating:     value, // 1 = thumbs up, -1 = thumbs down
      updated_at: new Date().toISOString(),
    }, { onConflict: 'user_id,tmdb_id,media_type' });
  },

  async deleteRating(uid, tmdbId, mediaType) {
    return getSB().from('ratings')
      .delete().eq('user_id', uid).eq('tmdb_id', tmdbId).eq('media_type', mediaType || 'movie');
  },

  // ── REQUESTS (Pay-Per-Request system, Phase 4) ───────
  // Rows are only ever created server-side by the Cashfree webhook
  // (Phase 4.4) after payment is confirmed — there is no client-side
  // "create request" call here on purpose.
  async getUserRequests(uid) {
    const { data, error } = await getSB()
      .from('requests')
      .select('*')
      .eq('user_id', uid)
      .order('created_at', { ascending: false });
    if (error) { console.error('getUserRequests:', error); return []; }
    return data || [];
  },

  async getRequest(id) {
    const { data, error } = await getSB()
      .from('requests')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (error) { console.error('getRequest:', error); return null; }
    return data;
  },

  // Personal "fulfilled request" override for playback. If this user has
  // a completed, paid request for this exact title (matching season, for
  // season-specific requests) with a watch_url attached, that becomes
  // THEIR embed for this title everywhere on the site — everyone else
  // still gets the normal shared embed_url. This is how "Chintu requested
  // Bahubali, admin uploaded a special version just for him, later Mintu
  // requests the same title and gets his own access too" works without
  // needing a separate access-grants table — the requests table already
  // is the grant.
  // Direct-stream link (Telegram stream-bot URL etc.) for ONE of the user's own
  // requests. RLS already limits `requests` to the owner (and staff), and we
  // additionally require paid + completed and an https URL.
  async getMyDirectStream(uid, requestId) {
    if (!uid || !requestId) return null;
    const { data, error } = await getSB()
      .from('requests')
      .select('direct_url, payment_status, status')
      .eq('id', requestId)
      .eq('user_id', uid)
      .maybeSingle();
    if (error || !data) return null;
    if (data.payment_status !== 'paid' || data.status !== 'completed') return null;
    const u = String(data.direct_url || '').trim();
    return /^https:\/\//i.test(u) ? u : null;
  },

  // One of MY paid + completed requests (RLS keeps it to the owner). Used by the player when the
  // user opens a purchase from "My Purchases" (?req=<id>) — purchased links never play from anywhere else.
  async getMyRequestById(uid, requestId) {
    if (!uid || !requestId) return null;
    const { data, error } = await getSB().from('requests')
      .select('id, watch_url, direct_url, request_type, season_number, tmdb_id, payment_status, status')
      .eq('id', requestId).eq('user_id', uid).maybeSingle();
    if (error || !data) return null;
    if (data.payment_status !== 'paid' || data.status !== 'completed') return null;
    return data;
  },

  // My own purchase first; if I have none and I am staff with "Paid access" switched on, the admin's paid link.
  async getMyRequestOverride(uid, tmdbId, mediaType, seasonNumber) {
    const mine = await this._myPurchaseOverride(uid, tmdbId, mediaType, seasonNumber);
    if (mine) return mine;
    try { return await Staff.override(tmdbId, mediaType, seasonNumber); } catch (e) { return null; }
  },

  async _myPurchaseOverride(uid, tmdbId, mediaType, seasonNumber) {
    if (!uid || !tmdbId) return null;
    const { data, error } = await getSB()
      .from('requests')
      .select('watch_url, request_type, season_number')
      .eq('user_id', uid)
      .eq('tmdb_id', tmdbId)
      .eq('payment_status', 'paid')
      .eq('status', 'completed')
      .not('watch_url', 'is', null)
      .order('updated_at', { ascending: false });
    if (error) { console.error('getMyRequestOverride:', error); return null; }
    if (!data?.length) return null;

    const fits = (r) => {
      if (mediaType === 'tv') {
        if (r.request_type === 'series') return true;
        if (r.request_type === 'season') return r.season_number === seasonNumber;
        return false;
      }
      return r.request_type === 'movie';
    };
    // TV: join every matching request's links (e.g. a Season 1 request AND a
    // Series request) so the player can pick the right episode from any of them.
    if (mediaType === 'tv') {
      const all = data.filter(fits).map(r => r.watch_url).filter(Boolean);
      return all.length ? all.join('\n') : null;
    }
    return data.find(fits)?.watch_url || null;
  },

  // ── ADMIN: REQUESTS ───────────────────────────────────
  // RLS also enforces the admin/moderator check server-side — these
  // just fail gracefully (empty/error) for a non-admin caller.
  async getAllRequests({ status = null, search = '' } = {}) {
    let q = getSB().from('requests').select('*').eq('payment_status', 'paid').order('created_at', { ascending: false });
    if (status) q = q.eq('status', status);
    if (search) q = q.or(`title.ilike.%${search}%,user_email.ilike.%${search}%,user_name.ilike.%${search}%`);
    const { data, error } = await q;
    if (error) { console.error('getAllRequests:', error); return []; }
    return data || [];
  },

  async updateRequestStatus(id, status) {
    return getSB().from('requests').update({ status }).eq('id', id);
  },

  async updateRequestLinks(id, { watch_url, download_url } = {}) {
    const patch = {};
    if (watch_url   !== undefined) patch.watch_url   = watch_url;
    if (download_url !== undefined) patch.download_url = download_url;
    return getSB().from('requests').update(patch).eq('id', id);
  },

  async updateRequestNotes(id, admin_notes) {
    return getSB().from('requests').update({ admin_notes }).eq('id', id);
  },

  async updateRequestFull(id, patch) {
    return getSB().from('requests').update(patch).eq('id', id);
  },

  // ── WATCH HISTORY ────────────────────────────────────
  async getHistory(uid, limit = 50) {
    const { data } = await getSB()
      .from('watch_history')
      .select('*, movies(*)')
      .eq('user_id', uid)
      .order('watched_at', { ascending: false })
      .limit(limit);
    return XKids.list((data || []).map(r => ({ ...r.movies, watchedAt: r.watched_at })));
  },

  async addToHistory(uid, movieId) {
    return getSB().from('watch_history').upsert({
      user_id:    uid,
      movie_id:   movieId,
      watched_at: new Date().toISOString(),
    }, { onConflict: 'user_id,movie_id' });
  },

  async clearHistory(uid) {
    return getSB().from('watch_history').delete().eq('user_id', uid);
  },

  // ── MOVIES ───────────────────────────────────────────
  async getMovies({ type, lang, genre, featured, limit = 30, page = 0 } = {}) {
    let q = getSB().from('movies').select('*').eq('status', 'active');
    if (type)     q = q.eq('type', type);
    if (lang)     q = q.eq('language', lang);
    if (featured) q = q.eq('featured', true);
    if (genre)    q = q.contains('genres', [genre]);
    const res = await q.order('created_at', { ascending: false })
            .range(page * limit, (page + 1) * limit - 1);
    if (res && Array.isArray(res.data)) res.data = XKids.list(res.data);
    return res;
  },

  async getAllMovies(limit = 100) {

  const { data } = await getSB()
    .from('movies')
    .select('*')
    .eq('status', 'active')
    .order('created_at', { ascending: false })
    .limit(limit);

  return XKids.list(data || []);
},

  async getMovie(id) {
    const { data } = await getSB().from('movies').select('*').eq('id', id).single();
    return (data && XKids.on() && !XKids.ok(data)) ? null : data;   // kids profile can't open adult titles by link
  },

  async searchMovies(query) {
    const { data } = await getSB().from('movies')
      .select('*')
      .eq('status', 'active')
      .ilike('title', `%${query}%`)
      .limit(20);
    return XKids.list(data || []);
  },

  async getFeatured() {
    const { data } = await getSB().from('movies')
      .select('*')
      .eq('featured', true)
      .eq('status', 'active')
      .order('created_at', { ascending: false })
      .limit(7);
    return XKids.list(data || []);
  },

  async incrementViews(movieId) {
    return getSB().rpc('increment_views', { movie_id: movieId });
  },

  // ── NOTIFICATIONS ────────────────────────────────────
  async getNotifications(uid) {
    const { data } = await getSB()
      .from('notifications')
      .select('*')
      .eq('user_id', uid)
      .order('created_at', { ascending: false })
      .limit(30);
    return data || [];
  },

  async markNotifRead(id) {
    return getSB().from('notifications').update({ is_read: true }).eq('id', id);
  },

  async markAllNotifsRead(uid) {
    return getSB().from('notifications')
      .update({ is_read: true }).eq('user_id', uid);
  },

  // ── VIEWER PROFILES ──────────────────────────────────
  async addViewerProfile(uid, name, avatarUrl = null, isKids = false) {
    return getSB().from('viewer_profiles').insert({
      user_id: uid, name, avatar_url: avatarUrl, is_kids: isKids,
    });
  },

  async updateViewerProfile(id, updates) {
    return getSB().from('viewer_profiles').update(updates).eq('id', id);
  },

  async deleteViewerProfile(id) {
    return getSB().from('viewer_profiles').delete().eq('id', id);
  },
};

// ─────────────────────────────────────────────────────────
//  TMDB HELPERS
// ─────────────────────────────────────────────────────────
const TMDB = {
  async fetch(path, params = {}) {
    const url = new URL(Xwerse.TMDB_BASE + path);
    url.searchParams.set('api_key', Xwerse.TMDB_KEY);
    Object.entries(params).forEach(([k,v]) => url.searchParams.set(k, v));
    const direct = url.toString();
    // Same list / details asked again within 10 minutes (other page, Back button) → answer from this tab's cache
    const ck = 'xvt:' + path + '?' + new URLSearchParams(params).toString();
    try { const c = JSON.parse(sessionStorage.getItem(ck)); if (c && Date.now() - c.t < 600000) return XKids.resp(c.d); } catch (e) {}
    const tries = [];
    if (XNet.web) tries.push([direct.replace(Xwerse.TMDB_BASE, XNet.origin + '/_tmdb/3'), 8000]);   // our own domain (never blocked)
    tries.push([direct, 6000]);
    tries.push(['https://corsproxy.io/?' + encodeURIComponent(direct), 6000]);
    for (const [u, ms] of tries) {
      try {
        const r = await fetch(u, { signal: AbortSignal.timeout(ms) });
        if (r.ok) { const d = await r.json(); TMDB._keep(ck, d); return XKids.resp(d); }
      } catch(e) {}
    }
    return null;
  },

  _keep(k, d) {
    try {
      const v = JSON.stringify({ t: Date.now(), d });
      if (v.length > 150000) return;
      try { sessionStorage.setItem(k, v); }
      catch (e) { Object.keys(sessionStorage).filter(x => x.indexOf('xvt:') === 0).forEach(x => sessionStorage.removeItem(x)); sessionStorage.setItem(k, v); }   // full → drop old entries
    } catch (e) {}
  },

  img(path, size = 'w500') {
    return path ? Xwerse.TMDB_IMG + size + path : null;
  },

  normalize(item) {
    const isTV = item.media_type === 'tv' || item.name;
    return {
      tmdb_id:      item.id,
      title:        item.title || item.name,
      type:         isTV ? 'tv' : 'movie',
      year:         (item.release_date || item.first_air_date || '').slice(0,4),
      rating:       item.vote_average?.toFixed(1),
      overview:     item.overview,
      poster_url:   TMDB.img(item.poster_path),
      backdrop_url: TMDB.img(item.backdrop_path, 'w1280'),
      genres:       [],
      genre_ids:    item.genre_ids || [],
      release_date: item.release_date || item.first_air_date || '',
    };
  },

  async trending()    { return this.fetch('/trending/all/week'); },
  async topMovies()   { return this.fetch('/movie/top_rated', { region:'IN' }); },
  async topTV()       { return this.fetch('/tv/top_rated'); },
  async popularMov()  { return this.fetch('/movie/popular', { region:'IN' }); },
  async popularTV()   { return this.fetch('/tv/popular'); },
  async upcoming()    { return this.fetch('/movie/upcoming', { region:'IN' }); },
  async nowPlaying()  { return this.fetch('/movie/now_playing', { region:'IN' }); },
  /* Top 10 rows (Netflix-style, "in India today"): what is most popular RIGHT NOW among titles
     that are actually available to watch in India. TMDB popularity is a daily-updated score. */
  async top10Movies(cc = 'IN') {
    const r = await this.fetch('/discover/movie', { watch_region:cc, with_watch_monetization_types:'flatrate|rent|buy', sort_by:'popularity.desc', region:cc });
    return (r && r.results && r.results.length >= 5) ? r : this.fetch('/trending/movie/day');
  },
  async top10TV(cc = 'IN') {
    const r = await this.fetch('/discover/tv', { watch_region:cc, with_watch_monetization_types:'flatrate', sort_by:'popularity.desc' });
    return (r && r.results && r.results.length >= 5) ? r : this.fetch('/trending/tv/day');
  },
  async hindiMovies() { return this.fetch('/discover/movie', { with_original_language:'hi', sort_by:'popularity.desc', region:'IN' }); },
  async southMovies() { return this.fetch('/discover/movie', { with_original_language:'te', sort_by:'popularity.desc' }); },

  /* Genre rows for Home (Action & Adventure, Comedies, Thrillers, etc.),
     matching Netflix's own genre-row pattern. TMDB genre IDs are stable,
     well-known constants — see https://developer.themoviedb.org/reference/genre-movie-list */
  async byGenre(genreId, mediaType = 'movie') {
    const endpoint = mediaType === 'tv' ? '/discover/tv' : '/discover/movie';
    return this.fetch(endpoint, { with_genres: genreId, sort_by: 'popularity.desc' });
  },
  async movieDetails(id)  { return this.fetch(`/movie/${id}`, { append_to_response:'credits,videos,similar,release_dates,keywords' }); },
  async tvDetails(id)     { return this.fetch(`/tv/${id}`,    { append_to_response:'credits,videos,similar,seasons,content_ratings,keywords' }); },

  /* Used for the "Because You Liked X" row (Home). Returns
     { seedTitle, items } — items are normalized and capped at 15,
     or null if the seed title has no similar titles / lookup failed. */
  async similarTo(tmdbId, mediaType) {
    const details = mediaType === 'tv' ? await this.tvDetails(tmdbId) : await this.movieDetails(tmdbId);
    const results = details?.similar?.results || [];
    if (!results.length) return null;
    return {
      seedTitle: details.title || details.name || '',
      items: results.slice(0, 15).map(r => TMDB.normalize({ ...r, media_type: mediaType })),
    };
  },

  /* Combines "similar" results from multiple liked seed titles into one
     deduplicated list for "Top Picks for You" — a richer signal than a
     single seed. Excludes anything the user has thumbs-down'd or is
     already actively watching (Continue Watching), and excludes the
     seeds themselves so we don't recommend a title back to the person
     who already rated it. */
  async topPicksFor(seeds, { dislikedKeys = new Set(), excludeTmdbIds = new Set(), limit = 20 } = {}) {
    if (!seeds?.length) return [];
    const seedResults = await Promise.all(
      seeds.map(s => this.similarTo(s.tmdbId, s.mediaType).catch(() => null))
    );
    const seedKeySet = new Set(seeds.map(s => (s.mediaType || 'movie') + '_' + s.tmdbId));
    const seen  = new Set();
    const merged = [];
    for (const res of seedResults) {
      if (!res?.items) continue;
      for (const item of res.items) {
        const key = (item.type || 'movie') + '_' + item.tmdb_id;
        if (seen.has(key) || seedKeySet.has(key) || dislikedKeys.has(key)) continue;
        if (item.id && excludeTmdbIds.has(item.id)) continue;
        seen.add(key);
        merged.push(item);
        if (merged.length >= limit) return merged;
      }
    }
    return merged;
  },

  async tvSeason(id, s)   { return this.fetch(`/tv/${id}/season/${s}`); },
  async search(q)         { return this.fetch('/search/multi', { query:q }); },
};

// ─────────────────────────────────────────────────────────
//  SESSION HELPERS  (localStorage — persists across tabs + restarts)
// ─────────────────────────────────────────────────────────
// ─────────────────────────────────────────────────
//  XKids — Kids profile: only family-friendly titles (Netflix-style). Applied centrally to every TMDB list and every
//  movies-table query, so Home, Browse and Search all follow it. Anything whose genres are unknown is hidden (safe default).
// ─────────────────────────────────────────────────
const XKids = {
  OK_IDS: [16, 10751, 10762], BAD_IDS: [27, 53, 80, 10752, 9648, 10768],
  OK_NAMES: ['animation', 'family', 'kids'], BAD_NAMES: ['horror', 'thriller', 'crime', 'war', 'mystery', 'war & politics'],
  on() { try { const p = Session.getProfile(); return !!(p && p.is_kids); } catch (e) { return false; } },
  ok(it) {
    if (!it || it.adult === true) return false;
    const ids = it.genre_ids;
    if (Array.isArray(ids) && ids.length) return ids.some(g => this.OK_IDS.includes(g)) && !ids.some(g => this.BAD_IDS.includes(g));
    const gs = (it.genres || []).map(x => String(typeof x === 'string' ? x : (x && x.name) || '').toLowerCase());
    if (!gs.length) return false;
    return gs.some(g => this.OK_NAMES.includes(g)) && !gs.some(g => this.BAD_NAMES.includes(g));
  },
  list(arr) { return this.on() && Array.isArray(arr) ? arr.filter(x => this.ok(x)) : arr; },
  resp(j) { if (this.on() && j && Array.isArray(j.results)) j.results = j.results.filter(x => this.ok(x)); return j; },
};

const Session = {
  setProfile(profile) {
    localStorage.setItem('xwerse_active_profile', JSON.stringify(profile));
  },
  getProfile() {
    try { return JSON.parse(localStorage.getItem('xwerse_active_profile')); }
    catch { return null; }
  },
  clearProfile() {
    localStorage.removeItem('xwerse_active_profile');
  },
};

// ─────────────────────────────────────────────────────────
//  GLOBAL TOAST
// ─────────────────────────────────────────────────────────
let _toastTimer;
function showToast(msg, duration = 2800) {
  let t = document.getElementById('xv-toast');
  if (!t) {
    t = document.createElement('div');
    t.id = 'xv-toast';
    t.style.cssText = 'position:fixed;bottom:26px;right:22px;background:rgba(15,15,15,.97);border:1px solid rgba(255,255,255,.13);color:#fff;padding:10px 18px;border-radius:6px;font-size:.82rem;opacity:0;pointer-events:none;z-index:99999;transition:opacity .25s;backdrop-filter:blur(8px);box-shadow:0 4px 20px rgba(0,0,0,.5);font-family:Barlow,sans-serif;max-width:300px';
    document.body.appendChild(t);
  }
  t.textContent = msg;
  t.style.opacity = '1';
  clearTimeout(_toastTimer);
  _toastTimer = setTimeout(() => t.style.opacity = '0', duration);
}

// ─────────────────────────────────────────────────────────
//  AUTH GUARD  — call on every protected page
// ─────────────────────────────────────────────────────────
// ─────────────────────────────────────────────────
//  XPrefs — per-account settings (Settings page). Cached on this device for 5 min so pages never wait on them.
//  Table: user_settings(user_id, prefs jsonb). If the table is missing / offline, the defaults apply.
// ─────────────────────────────────────────────────
const XPrefs = {
  DEF: { notif_new: true, notif_promo: true, autoplay_next: true, quality: 'auto', personalized: true },
  _c() { try { return JSON.parse(localStorage.getItem('xv_prefs')) || {}; } catch (e) { return {}; } },
  _w(c) { try { localStorage.setItem('xv_prefs', JSON.stringify(c)); } catch (e) {} },
  get(key) { const p = (this._c().p) || {}; return p[key] !== undefined ? p[key] : this.DEF[key]; },
  async load(uid, force) {
    const c = this._c();
    if (!force && c.uid === uid && Date.now() - (c.ts || 0) < 300000) return;
    try {
      const { data, error } = await getSB().from('user_settings').select('prefs').eq('user_id', uid).maybeSingle();
      if (error) throw error;
      this._w({ uid, ts: Date.now(), p: (data && data.prefs) || {} });
    } catch (e) { this._w({ uid, ts: Date.now(), p: c.uid === uid ? (c.p || {}) : {} }); }
  },
  async save(uid, patch) {
    const c = this._c(), merged = Object.assign({}, c.uid === uid ? (c.p || {}) : {}, patch);
    const { error } = await getSB().from('user_settings').upsert({ user_id: uid, prefs: merged, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
    if (error) return error;
    this._w({ uid, ts: Date.now(), p: merged });
    return null;
  },
};

async function requireAuth(redirectTo = '/') {

  const sb = getSB();

  // FIRST TRY
  let { data: { session } } = await sb.auth.getSession();

  // Wait little if session restoring
  if (!session) {

    await new Promise(resolve => setTimeout(resolve, 1200));

    const retry = await sb.auth.getSession();

    session = retry.data.session;
  }

  // FINAL CHECK
  if (!session) {

    console.warn('No session found → redirecting');
    if (typeof XShare !== 'undefined') XShare.rememberNext();

    window.location.replace(redirectTo);

    return null;
  }

  // brand-new account? ask the server (once per device) to send the welcome + partner-program e-mails. Fire-and-forget; the server
  // sends each mail only once per user and only for accounts younger than 3 days.
  try {
    const cr = session.user.created_at ? new Date(session.user.created_at).getTime() : 0, k = 'xv_wm_' + session.user.id;
    if (cr && Date.now() - cr < 3 * 86400000 && !localStorage.getItem(k)) {
      fetch('/api/partner', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + session.access_token }, body: JSON.stringify({ action: 'welcome_mail' }) })
        .then(r => r.json()).then(d => { if (d && (d.sent > 0 || d.reason === 'already' || d.reason === 'not_new' || d.reason === 'not_configured')) { try { localStorage.setItem(k, '1'); } catch (e) {} } })
        .catch(() => {});
    }
  } catch (e) {}

  // wait (max 3 s) for the partner "thappa" to be put on BEFORE the page can start counting a view
  if (typeof XRef !== 'undefined' && XRef.list().length) {
    try { await Promise.race([XRef.claim().catch(() => {}), new Promise(r => setTimeout(r, 3000))]); } catch (e) {}
  }   // partner link waiting from before login? put the "thappa" on now
  if (typeof XPrefs !== 'undefined') { try { await Promise.race([XPrefs.load(session.user.id), new Promise(r => setTimeout(r, 1500))]); } catch (e) {} }
  return session.user;
}

// ─────────────────────────────────────────────────────────
//  NAV AVATAR — shared across all pages
// ─────────────────────────────────────────────────────────
async function initNavAvatar(avatarElId = 'navAvatar') {
  // On some pages the main script tag sits earlier in the document than
  // the mobile bottom-nav markup, so this element may not exist in the DOM
  // yet at call time. Wait for parsing to finish rather than silently
  // no-op'ing (which used to leave the mobile Profile tab stuck showing
  // its hardcoded placeholder letter and non-clickable).
  if (document.readyState === 'loading') {
    await new Promise(resolve => document.addEventListener('DOMContentLoaded', resolve, { once: true }));
  }
  const el = document.getElementById(avatarElId);
  if (!el) return;
  const profile = Session.getProfile();
  const user    = await Auth.getUser();
  if (!user) return;

  const name  = profile?.name || user.email?.split('@')[0] || 'User';
  const email = user.email || '';

  if (profile?.avatar_url || user.user_metadata?.avatar_url) {
    const img = document.createElement('img');
    img.src   = profile?.avatar_url || user.user_metadata?.avatar_url;
    img.style.cssText = 'width:100%;height:100%;object-fit:cover;border-radius:inherit';
    img.onerror = () => { img.remove(); el.textContent = name[0].toUpperCase(); };
    el.innerHTML = '';
    el.appendChild(img);
  } else {
    el.textContent = name[0].toUpperCase();
  }

  const menuId = avatarElId + '_menu';

  function closeMenu() {
    const m = document.getElementById(menuId);
    if (m) m.remove();
    document.removeEventListener('click', outsideClick);
  }
  function outsideClick(e) {
    const m = document.getElementById(menuId);
    if (m && !m.contains(e.target) && e.target !== el) closeMenu();
  }

  el.onclick = (e) => {
    e.stopPropagation();
    if (document.getElementById(menuId)) { closeMenu(); return; }

    const rect        = el.getBoundingClientRect();
    const menu        = document.createElement('div');
    const menuHeight  = 360; // approx — header + 7 items
    const openUpward  = (window.innerHeight - rect.bottom) < (menuHeight + 16);
    menu.id    = menuId;
    menu.style.cssText = `position:fixed;
      ${openUpward ? `bottom:${window.innerHeight - rect.top + 8}px;` : `top:${rect.bottom + 8}px;`}
      right:${window.innerWidth-rect.right}px;
      background:#1a1a1a;border:1px solid rgba(255,255,255,.12);border-radius:8px;min-width:210px;
      box-shadow:0 8px 32px rgba(0,0,0,.6);z-index:9999;overflow:hidden;animation:menuFadeIn .15s ease`;

    if (!document.getElementById('xvMenuStyle')) {
      const s = document.createElement('style');
      s.id = 'xvMenuStyle';
      s.textContent = `@keyframes menuFadeIn{from{opacity:0;transform:translateY(-6px)}to{opacity:1;transform:translateY(0)}}
        .xvm-item{display:flex;align-items:center;gap:10px;padding:11px 16px;font-size:.84rem;
          color:rgba(255,255,255,.8);cursor:pointer;font-family:'Barlow',sans-serif;transition:background .15s;
          border:none;background:none;width:100%;text-align:left}
        .xvm-item:hover{background:rgba(255,255,255,.07);color:#fff}
        .xvm-item.danger{color:#ff6b6b}.xvm-item.danger:hover{background:rgba(229,9,20,.1);color:#ff4444}
        .xvm-sep{height:1px;background:rgba(255,255,255,.08);margin:4px 0}
        .xvm-header{padding:12px 16px 10px;border-bottom:1px solid rgba(255,255,255,.08)}
        .xvm-name{font-size:.88rem;font-weight:700;color:#fff}
        .xvm-email{font-size:.7rem;color:rgba(255,255,255,.38);margin-top:2px;word-break:break-all}`;
      document.head.appendChild(s);
    }

    Auth.getProfile(user.id).then(p => {
      const isAdmin = p?.is_admin || p?.role === 'admin' || p?.role === 'moderator';
      if (isAdmin) {
        const b = menu.querySelector('#xvm-admin-btn'); if (b) b.style.display='flex';
      }
      // "Paid access" switch: staff, and "Friends" the Founder added (they get NO admin panel)
      Staff.isStaff().then(ok => { if (ok) { const t = menu.querySelector('#xvm-staff-btn'); if (t) t.style.display='flex'; } });
    });

    menu.innerHTML = `
      <div class="xvm-header">
        <div class="xvm-name">${name}</div>
        <div class="xvm-email">${email}</div>
      </div>
      <button class="xvm-item" onclick="window.location.href='/Settings'">⚙️ &nbsp;Account Settings</button>
      <button class="xvm-item" onclick="window.location.href='/GoPremium'">💎 &nbsp;Go Premium</button>
      <button class="xvm-item" onclick="window.location.href='/MyPurchases'">🛒 &nbsp;My Purchases</button>
      <button class="xvm-item" onclick="window.location.href='/Plans'">💎 &nbsp;Plans</button>
      <button class="xvm-item" onclick="window.location.href='/Partner'">🤝 &nbsp;Partner Program</button>
      <button class="xvm-item" onclick="xvSwitchProfile()">👥 &nbsp;Switch Profile</button>
      <button class="xvm-item" id="xvm-admin-btn" style="display:none" onclick="window.location.href='/Admin'">🛡️ &nbsp;Admin Panel</button>
      <button class="xvm-item" id="xvm-staff-btn" style="display:none;justify-content:space-between" onclick="Staff.toggle()" title="Staff only: ON = every paid title the admin uploaded plays for you. OFF = you use the site like a normal user.">
        <span>🔓 &nbsp;Paid access</span>
        <span style="font-size:.66rem;font-weight:800;letter-spacing:.5px;padding:3px 9px;border-radius:20px;${Staff.on() ? 'background:#e50914;color:#fff' : 'background:rgba(255,255,255,.12);color:rgba(255,255,255,.6)'}">${Staff.on() ? 'ON' : 'OFF'}</span>
      </button>
      <div class="xvm-sep"></div>
      <button class="xvm-item danger" onclick="xvSignOut()">🚪 &nbsp;Sign Out</button>`;

    document.body.appendChild(menu);
    setTimeout(() => document.addEventListener('click', outsideClick), 0);
  };
}

// Sign out — profile NOT cleared, so same user skips Who's Watching on return
async function xvSignOut() {
  await Auth.signOut();
  window.location.href = '/';
}

// Switch profile — CLEARS saved profile so Who's Watching shows for selection
function xvSwitchProfile() {
  Session.setProfile(null);
  window.location.href = '/';
}

// ═════════════════════════════════════════════════════════════════
//  ML  —  Centralized My List Manager
//
//  Single source of truth for My List across every page.
//  ALL pages call ML.init(uid) once, then use ML.has / ML.toggle.
//
//  Eliminates all five bugs:
//    A) Single key = String(movie.id) — no more dual tmdb_id fallback
//    B) One implementation shared by Home, Browse, Player, MyList
//    C) Every Supabase write is error-checked and surfaces failures
//    D) getList filters out null-join rows before storing
//    E) Browse now has real "already in list" state via ML.has()
//
//  Rule: ONLY movies with a DB id (integer) can be saved.
//        TMDB-only content (trending rows without m.id) shows a
//        clear message instead of a silent no-op.
// ═════════════════════════════════════════════════════════════════
const ML = {
  _uid:  null,
  _ids:  new Set(),   // Set<string> of String(movie.id)
  _data: [],          // full movie objects from DB (with addedAt)

  /* ── init ─────────────────────────────────────────────────────
     Call once per page after auth, before rendering any cards.
     Fetches the user's list from Supabase and populates state.    */
  async init(uid) {
    if (!uid) return;
    this._uid = uid;
    try {
      const sb   = getSB();
      const { data, error } = await sb
        .from('my_list')
        .select('movie_id, added_at, movies(*)')
        .eq('user_id', uid)
        .order('added_at', { ascending: false });

      if (error) { console.error('ML.init fetch error:', error); return; }

      // BUG D FIX: filter rows where the movie join returned null
      // (can happen if a movie was deleted outside the FK cascade)
      const valid = (data || []).filter(r => r.movies && r.movies.id);

      this._data = valid.map(r => ({ ...r.movies, addedAt: r.added_at }));
      this._ids  = new Set(this._data.map(m => String(m.id)));
    } catch (e) {
      console.error('ML.init exception:', e);
    }
  },

  /* ── has ──────────────────────────────────────────────────────
     Returns true if movie with this DB id is in the list.
     Always pass movie.id (integer), never tmdb_id.                */
  has(movieId) {
    if (!movieId) return false;
    return this._ids.has(String(movieId));
  },

  /* ── toggle ───────────────────────────────────────────────────
     The one function all Add/Remove buttons should call.
     Returns: true  = just added
              false = just removed
              null  = failed or not applicable                     */
  async toggle(movie) {
    if (!this._uid) {
      showToast('⚠️ Please log in first');
      return null;
    }
    // BUG A FIX: only DB movies (with integer id) can be saved.
    // TMDB-only rows have no id and cannot be stored in my_list
    // because the FK requires a real movies.id.
    if (!movie || !movie.id) {
      showToast('ℹ️ Not in the library yet — ask admin to add it');
      return null;
    }

    if (this.has(movie.id)) {
      return this._remove(movie.id);
    } else {
      return this._add(movie);
    }
  },

  /* ── _add (internal) ─────────────────────────────────────────  */
  async _add(movie) {
    // BUG C FIX: check the error instead of ignoring it
    const { error } = await getSB()
      .from('my_list')
      .upsert({ user_id: this._uid, movie_id: movie.id },
              { onConflict: 'user_id,movie_id' });

    if (error) {
      console.error('ML._add error:', error);
      showToast('❌ Could not save — ' + (error.message || 'try again'));
      return null;
    }

    // Optimistic local update (no re-fetch needed)
    this._ids.add(String(movie.id));
    if (!this._data.find(m => m.id === movie.id)) {
      this._data.unshift({ ...movie, addedAt: new Date().toISOString() });
    }
    showToast('✅ Added to My List');
    return true;
  },

  /* ── _remove (internal) ──────────────────────────────────────  */
  async _remove(movieId) {
    const { error } = await getSB()
      .from('my_list')
      .delete()
      .eq('user_id', this._uid)
      .eq('movie_id', movieId);

    if (error) {
      console.error('ML._remove error:', error);
      showToast('❌ Could not remove — ' + (error.message || 'try again'));
      return null;
    }

    this._ids.delete(String(movieId));
    this._data = this._data.filter(m => m.id !== movieId);
    showToast('Removed from My List');
    return false;
  },

  /* ── getData ──────────────────────────────────────────────────
     Full array of saved movie objects for the MyList page.        */
  getData() { return XKids.on() ? XKids.list(this._data) : [...this._data]; },

  /* ── removeLocal ──────────────────────────────────────────────
     Used by MyList page for optimistic undo — splices without DB. */
  removeLocal(movieId) {
    this._ids.delete(String(movieId));
    const idx = this._data.findIndex(m => m.id === movieId);
    if (idx === -1) return null;
    const [removed] = this._data.splice(idx, 1);
    return { ...removed, _idx: idx };
  },

  restoreLocal(snapshot) {
    if (!snapshot) return;
    this._ids.add(String(snapshot.id));
    this._data.splice(snapshot._idx, 0, snapshot);
  },
};

// ─────────────────────────────────────────────────────────
//  REALTIME SYNC  (Task 14)
//  My List / Continue Watching used to only sync on page
//  refresh. This subscribes to Supabase Realtime so that a
//  change made in one tab/device (add to My List, progress
//  update, remove from Continue Watching, etc.) is reflected
//  in every other open tab/device within a second or two,
//  without the user having to reload.
//
//  IMPORTANT (one-time Supabase setup required):
//  Realtime must be enabled for the `my_list` and
//  `continue_watching` tables — Supabase Dashboard →
//  Database → Replication → toggle both tables on (or run
//  `ALTER PUBLICATION supabase_realtime ADD TABLE my_list,
//  continue_watching;` in the SQL Editor). Existing RLS
//  policies (user_id = auth.uid()) are reused automatically
//  for realtime — no extra policy needed.
// ─────────────────────────────────────────────────────────
const RT = {
  _channels: [],
  _timers:   {},

  /* Call once per page after auth + initial data load.
     handlers.onMyListChange() and handlers.onCWChange() are
     called (debounced) whenever a row changes for this user —
     the page decides how to refresh itself (e.g. re-run its
     existing load/render function). */
  init(uid, handlers = {}) {
    if (!uid) return;
    this.teardown(); // avoid duplicate subscriptions if init() is called twice
    const sb = getSB();

    const debounced = (key, fn, ms = 500) => {
      clearTimeout(this._timers[key]);
      this._timers[key] = setTimeout(() => { try { fn(); } catch (e) { console.error('RT handler error:', e); } }, ms);
    };

    if (handlers.onMyListChange) {
      const ch = sb.channel('rt-my-list-' + uid)
        .on('postgres_changes',
          { event: '*', schema: 'public', table: 'my_list', filter: `user_id=eq.${uid}` },
          () => debounced('myList', handlers.onMyListChange))
        .subscribe();
      this._channels.push(ch);
    }

    if (handlers.onCWChange) {
      const ch = sb.channel('rt-cw-' + uid)
        .on('postgres_changes',
          { event: '*', schema: 'public', table: 'continue_watching', filter: `user_id=eq.${uid}` },
          () => debounced('cw', handlers.onCWChange))
        .subscribe();
      this._channels.push(ch);
    }

    // Best-effort cleanup so we don't leak open sockets across page navigations.
    window.addEventListener('beforeunload', () => this.teardown(), { once: true });
  },

  /* Unsubscribe everything (safe to call even if nothing is subscribed). */
  teardown() {
    const sb = getSB();
    this._channels.forEach(ch => { try { sb.removeChannel(ch); } catch (e) {} });
    this._channels = [];
    Object.values(this._timers).forEach(t => clearTimeout(t));
    this._timers = {};
  },
};

// ─────────────────────────────────────────────────────────
//  RATINGS  (Task 15 — thumbs up/down)
//  Shared, like ML — one place for the DB-backed state, so
//  every page (Player, and the "more info" modal on
//  Home/Browse/Search) gets thumbs up/down for free just by
//  including xwerse-config.js. Call Ratings.init(uid) once
//  after auth, then drop Ratings.thumbsHTML(movieId) wherever
//  the buttons should appear. Requires a `ratings` table —
//  see SETUP_GUIDE.md for the SQL.
// ─────────────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────
//  SWIPE SHEET  (Phase 3.6)
//  Swipe-down-to-close for the mobile full-screen "More Info"
//  modal, matching native iOS/Android sheet behaviour. Only
//  the drag-handle element is draggable (not the whole modal),
//  so it never fights with normal content scrolling inside
//  the sheet — the handle is a small dedicated grab strip at
//  the very top, like Apple/Netflix's own sheets.
// ─────────────────────────────────────────────────────────
const SwipeSheet = {
  attach(handleEl, modalEl, onClose) {
    if (!handleEl || !modalEl || handleEl._swipeAttached) return;
    handleEl._swipeAttached = true;

    let startY = 0, lastY = 0, dragging = false;
    const CLOSE_THRESHOLD = 110; // px

    const onStart = (e) => {
      dragging = true;
      startY = lastY = (e.touches ? e.touches[0].clientY : e.clientY);
      modalEl.style.transition = 'none';
    };
    const onMove = (e) => {
      if (!dragging) return;
      lastY = (e.touches ? e.touches[0].clientY : e.clientY);
      const dy = Math.max(0, lastY - startY);
      modalEl.style.transform = `translateY(${dy}px)`;
    };
    const onEnd = () => {
      if (!dragging) return;
      dragging = false;
      modalEl.style.transition = '';
      const dy = Math.max(0, lastY - startY);
      if (dy > CLOSE_THRESHOLD) {
        onClose();
      }
      modalEl.style.transform = '';
      startY = lastY = 0;
    };

    handleEl.addEventListener('touchstart', onStart, { passive: true });
    handleEl.addEventListener('touchmove',  onMove,  { passive: true });
    handleEl.addEventListener('touchend',   onEnd);
    handleEl.addEventListener('touchcancel', onEnd);
  },
};

/* ═══════════════════════════════════════════════════════════
   XTop10 — shared "Top 10" data for Home + Browse.
   Global  → TMDB trending (today / this week).
   Country → titles that are streamable in that country, ranked by TMDB popularity;
             "This week" puts titles that are also in this week's global trending first.
   ═══════════════════════════════════════════════════════════ */
const XTop10 = {
  CODES: 'IN US GB CA AU AE SA PK BD LK NP SG MY ID PH TH VN JP KR TW HK CN DE FR ES IT NL BE SE NO DK FI PL PT IE CH AT GR TR RU UA CZ HU RO BG HR RS IL EG ZA NG KE MA DZ GH BR MX AR CL CO PE VE EC UY NZ QA KW OM BH JO LB'.split(' '),
  _c: {}, _TTL: 5 * 60 * 1000,
  name(cc) {
    if (cc === 'GLOBAL') return 'Global';
    try { return new Intl.DisplayNames(['en'], { type: 'region' }).of(cc) || cc; } catch (e) { return cc; }
  },
  countryOptions(sel) {
    const rest = [...this.CODES].filter(c => c !== 'IN').sort((a, b) => this.name(a).localeCompare(this.name(b)));
    return ['GLOBAL', 'IN', ...rest].map(c => `<option value="${c}"${c === sel ? ' selected' : ''}>${this.name(c)}</option>`).join('');
  },
  periodOptions(sel) {
    return `<option value="day"${sel === 'day' ? ' selected' : ''}>Today</option><option value="week"${sel === 'week' ? ' selected' : ''}>This Week</option>`;
  },
  title(type, cc, period) {
    const t = type === 'tv' ? 'TV Shows' : 'Movies', p = period === 'week' ? 'This Week' : 'Today';
    return cc === 'GLOBAL' ? `Top 10 ${t} Worldwide ${p}` : `Top 10 ${t} in ${this.name(cc)} ${p}`;
  },
  // → raw TMDB items (up to 20, with posters). Cached for 5 minutes per (type, country, period).
  async list(type, cc = 'GLOBAL', period = 'day') {
    const key = type + '|' + cc + '|' + period, hit = this._c[key];
    if (hit && Date.now() - hit.t < this._TTL) return hit.v;
    const ok = r => (r?.results || []).filter(m => m.poster_path);
    let out = [];
    if (cc === 'GLOBAL') {
      out = ok(await TMDB.fetch(`/trending/${type}/${period}`));
    } else {
      const path = type === 'tv' ? '/discover/tv' : '/discover/movie';
      const params = { watch_region: cc, with_watch_monetization_types: type === 'tv' ? 'flatrate' : 'flatrate|rent|buy', sort_by: 'popularity.desc', ...(type === 'movie' ? { region: cc } : {}) };
      const pages = await Promise.all([1, 2].map(n => TMDB.fetch(path, { ...params, page: n })));
      const D = pages.flatMap(ok);
      if (period === 'week' && D.length) {
        const wk = (await Promise.all([1, 2].map(n => TMDB.fetch(`/trending/${type}/week`, { page: n })))).flatMap(ok);
        const inD = new Set(D.map(m => m.id)), first = wk.filter(m => inD.has(m.id)), seen = new Set(first.map(m => m.id));
        out = [...first, ...D.filter(m => !seen.has(m.id))];
      } else out = D;
      if (out.length < 5) out = ok(await TMDB.fetch(`/trending/${type}/${period}`));   // TMDB has little data for this country
    }
    const seen = new Set(); out = out.filter(m => !seen.has(m.id) && seen.add(m.id));
    this._c[key] = { t: Date.now(), v: out };
    return out;
  },
};

/* ═══════════════════════════════════════════════════════════
   XMatch — "NN% Match", built from THIS user's own activity (like Netflix):
   My List (+2), watch history (+1), thumbs-up (+3), thumbs-down (−3) → favourite genres.
   Hidden until the user has at least 3 signals, so a brand-new account never sees a made-up number.
   ═══════════════════════════════════════════════════════════ */
const XMatch = {
  _w: {}, _n: 0, _ready: false, _m: {}, _seq: 0,
  GM: {28:'action',12:'adventure',16:'animation',35:'comedy',80:'crime',99:'documentary',18:'drama',10751:'family',14:'fantasy',36:'history',27:'horror',10402:'music',9648:'mystery',10749:'romance',878:'scifi',53:'thriller',10752:'war',37:'western',10759:['action','adventure'],10762:'kids',10764:'reality',10765:['scifi','fantasy'],10767:'talk',10768:'war'},
  canon(name) {
    const out = [];
    String(name || '').toLowerCase().split(/&|,|\//).forEach(p => {
      p = p.trim(); if (!p) return;
      out.push(/sci/.test(p) ? 'scifi' : /fantasy/.test(p) ? 'fantasy' : /romanc/.test(p) ? 'romance' : p.replace(/[^a-z]/g, ''));
    });
    return out;
  },
  genresOf(m) {
    let g = [];
    (m.genre_ids || []).forEach(id => { const x = XMatch.GM[id]; if (x) g = g.concat(x); });
    (m.genres || []).forEach(x => { g = g.concat(XMatch.canon(typeof x === 'string' ? x : x && x.name)); });
    return [...new Set(g.filter(Boolean))];
  },
  async _gn(type, id) {                               // genres of a rated title (cached on this device)
    const k = 'xv_gn_' + type + '_' + id;
    try { const c = JSON.parse(localStorage.getItem(k) || 'null'); if (c) return c; } catch (e) {}
    const d = await TMDB.fetch('/' + type + '/' + id);
    const g = (d?.genres || []).flatMap(x => XMatch.canon(x.name));
    if (g.length) { try { localStorage.setItem(k, JSON.stringify(g)); } catch (e) {} }
    return g;
  },
  async init(uid) {
    try {
      const w = {}; let n = 0;
      const add = (genres, v) => { if (!genres.length) return; n++; genres.forEach(x => { w[x] = (w[x] || 0) + v; }); };
      try { (typeof ML !== 'undefined' ? ML.getData() : []).forEach(m => add(this.genresOf(m), 2)); } catch (e) {}
      try { (await DB.getHistory(uid, 60)).forEach(m => add(this.genresOf(m || {}), 1)); } catch (e) {}
      const liked = [], bad = [];
      Object.keys(Ratings._data || {}).forEach(k => { const v = Ratings._data[k]; if (v === 1 && liked.length < 12) liked.push(k); else if (v === -1 && bad.length < 8) bad.push(k); });
      const seeds = [...liked.map(k => [k, 3]), ...bad.map(k => [k, -3])];
      await Promise.all(seeds.map(async ([k, v]) => { const i = k.indexOf('_'); add(await this._gn(k.slice(0, i), k.slice(i + 1)), v); }));
      this._w = w; this._n = n; this._ready = true;
      this.repaint();
    } catch (e) {}
  },
  score(m) {
    if (!this._ready || this._n < 3 || !m) return null;
    const mt = m.type === 'tv' ? 'tv' : 'movie', r = Ratings.get(m.tmdb_id, mt);
    if (r === 1) return 98;
    if (r === -1) return null;
    const g = this.genresOf(m); if (!g.length) return null;
    const mx = Math.max(1, ...Object.values(this._w).map(Math.abs));
    let s = 0; g.forEach(x => { s += (this._w[x] || 0) / mx; }); s /= g.length;
    const rt = parseFloat(m.rating || m.vote_average || 6.5) || 6.5;
    return Math.max(40, Math.min(97, Math.round(70 + 24 * s + (rt - 6.5) * 2)));
  },
  html(cls, m) {                                      // placeholder span, filled in as soon as the profile is ready
    const k = 'x' + (++this._seq); this._m[k] = m;
    const v = this.score(m);
    return `<span class="${cls}" data-xm="${k}"${v == null ? ' style="display:none"' : ''}>${v == null ? '' : v + '% Match'}</span>`;
  },
  repaint() {
    document.querySelectorAll('[data-xm]').forEach(el => {
      const v = this.score(this._m[el.dataset.xm]);
      el.textContent = v == null ? '' : v + '% Match'; el.style.display = v == null ? 'none' : '';
    });
  },
};

/* XBadge — what the hero shows above the title (instead of a fixed "TOP PICK").
   FILM/SERIES label always; plus ONE chip only when it is true:
   Top 10 rank → Featured by admin → New release (last 45 days) → Top pick for you (match ≥ 90). */
const XBadge = {
  html(m, rank, scope, cls) {
    const kind = `<div style="font-size:.66rem;font-weight:800;letter-spacing:.22em;color:rgba(255,255,255,.72);margin-bottom:8px">${m.type === 'tv' ? 'SERIES' : 'FILM'}</div>`;
    let chip = '';
    if (rank && rank <= 10) chip = `<span class="${cls}"><b style="margin-right:6px">TOP 10</b>#${rank} in ${scope}</span>`;
    else if (m.featured) chip = `<span class="${cls}">★ FEATURED</span>`;
    else {
      const d = m.release_date || m.first_air_date || '';
      const recent = d ? (Date.now() - new Date(d)) < 45 * 864e5 && new Date(d) <= new Date() : false;
      if (recent) chip = `<span class="${cls}">NEW</span>`;
      else if (XMatch.score(m) >= 90) chip = `<span class="${cls}">★ TOP PICK FOR YOU</span>`;
    }
    return kind + chip;
  },
};

const Ratings = {
  _data: {},   // "movie_155" / "tv_1399" -> 1 (up) | -1 (down)
  _uid:  null,

  async init(uid) {
    this._uid  = uid;
    this._data = uid ? await DB.getAllRatings(uid) : {};
  },

  _key(tmdbId, mediaType) { return (mediaType || 'movie') + '_' + tmdbId; },

  /* 0 = not rated, 1 = thumbs up, -1 = thumbs down */
  get(tmdbId, mediaType) {
    if (!tmdbId) return 0;
    return this._data[this._key(tmdbId, mediaType)] || 0;
  },

  /* Returns the user's most recently thumbs-up'd title as {tmdbId, mediaType},
     or null if they haven't liked anything yet. Powers "Because You Liked X"
     on Home. _data is populated in most-recent-first order (see init()/
     DB.getAllRatings' ORDER BY updated_at desc), and plain-object string-key
     insertion order is preserved per spec, so the first match here really is
     the most recent one — no extra sorting/timestamps needed client-side. */
  getMostRecentLiked() {
    for (const key of Object.keys(this._data)) {
      if (this._data[key] === 1) {
        const idx = key.indexOf('_');
        return { mediaType: key.slice(0, idx), tmdbId: parseInt(key.slice(idx + 1), 10) };
      }
    }
    return null;
  },

  /* Same idea as getMostRecentLiked() but returns up to n seeds (most
     recent first), for combining multiple liked titles into one
     "Top Picks for You" row instead of relying on a single title. */
  getTopLikedSeeds(n = 3) {
    const seeds = [];
    for (const key of Object.keys(this._data)) {
      if (this._data[key] === 1) {
        const idx = key.indexOf('_');
        seeds.push({ mediaType: key.slice(0, idx), tmdbId: parseInt(key.slice(idx + 1), 10) });
        if (seeds.length >= n) break;
      }
    }
    return seeds;
  },

  /* Set of "mediaType_tmdbId" keys the user gave a thumbs-down — used to
     filter disliked titles back out of recommendation rows. */
  getDislikedSet() {
    const set = new Set();
    for (const key of Object.keys(this._data)) {
      if (this._data[key] === -1) set.add(key);
    }
    return set;
  },

  /* Tapping the same thumb again clears the rating (matches Netflix). */
  async toggle(tmdbId, mediaType, value) {
    if (!this._uid || !tmdbId) return null;
    const key     = this._key(tmdbId, mediaType);
    const current = this.get(tmdbId, mediaType);
    if (current === value) {
      const { error } = await DB.deleteRating(this._uid, tmdbId, mediaType);
      if (error) { console.error('deleteRating:', error); this._lastError = error; return null; }
      delete this._data[key];
      return 0;
    }
    const { error } = await DB.setRating(this._uid, tmdbId, mediaType, value);
    if (error) { console.error('setRating:', error); this._lastError = error; return null; }
    this._data[key] = value;
    return value;
  },

  /* Small thumbs-up/thumbs-down pair. Pass the movie/show's tmdb_id +
     type ('movie'/'tv') — NOT the local DB id, since most titles are
     played straight off TMDB and never get a local DB row.
     size: 'md' (default) or 'sm'. */
  thumbsHTML(tmdbId, mediaType, size = 'md') {
    if (!tmdbId) return '';
    const mt   = mediaType || 'movie';
    const up   = this.get(tmdbId, mt) === 1  ? ' active' : '';
    const down = this.get(tmdbId, mt) === -1 ? ' active' : '';
    return `
      <div class="xv-thumbs xv-thumbs-${size}" data-tmdb="${tmdbId}" data-media="${mt}">
        <button class="xv-thumb${up}"   type="button" data-val="1"  onclick="rateThumb(this,${tmdbId},'${mt}',1)"  aria-label="I like this" title="I like this">👍</button>
        <button class="xv-thumb${down}" type="button" data-val="-1" onclick="rateThumb(this,${tmdbId},'${mt}',-1)" aria-label="Not for me"  title="Not for me">👎</button>
      </div>`;
  },

  injectStyles() {
    if (document.getElementById('xv-thumbs-style')) return;
    const style = document.createElement('style');
    style.id = 'xv-thumbs-style';
    style.textContent = `
      .xv-thumbs{display:inline-flex;gap:8px;vertical-align:middle}
      .xv-thumb{width:36px;height:36px;border-radius:50%;border:1.5px solid rgba(255,255,255,.35);
        background:rgba(255,255,255,.06);color:rgba(255,255,255,.9);font-size:1rem;cursor:pointer;
        display:inline-flex;align-items:center;justify-content:center;transition:.15s;
        filter:grayscale(1) opacity(.75);line-height:1;padding:0}
      .xv-thumb:hover{border-color:#fff;background:rgba(255,255,255,.16);filter:grayscale(.3) opacity(1)}
      .xv-thumb.active{border-color:var(--green,#46d369);background:rgba(70,211,105,.18);filter:none}
      .xv-thumbs-sm .xv-thumb{width:30px;height:30px;font-size:.82rem}
    `;
    document.head.appendChild(style);
  },
};

/* Global click handler for the inline onclick in Ratings.thumbsHTML() —
   kept global (rather than a method the markup calls on Ratings directly)
   so it can also update every matching .xv-thumbs block on the page in
   one go, in case the same title's buttons appear more than once. */
async function rateThumb(el, tmdbId, mediaType, value) {
  if (!Ratings._uid) { showToast('⚠️ Please log in first'); return; }
  const result = await Ratings.toggle(tmdbId, mediaType, value);
  if (result === null) {
    const msg = Ratings._lastError?.message || 'unknown error';
    showToast('❌ Could not save rating: ' + msg, 4500);
    return;
  }
  document.querySelectorAll(`.xv-thumbs[data-tmdb="${tmdbId}"][data-media="${mediaType}"]`).forEach(wrap => {
    wrap.querySelectorAll('.xv-thumb').forEach(btn => {
      btn.classList.toggle('active', parseInt(btn.dataset.val, 10) === result);
    });
  });
  if (result === 1)       showToast('👍 Thanks for the feedback!');
  else if (result === -1) showToast('👎 Thanks — we\u2019ll show you less like this');
}

// ─────────────────────────────────────────────────────────
//  SHARED CARD COMPONENT
//  One visual pattern for every poster/list/continue-watching
//  card across Home, Browse and My List. Previously each page
//  had its own cardHTML/cHTML/mlCardHTML/cwCardHTML with
//  slightly different class names & spacing — this unifies
//  them so spacing, radius, hover effects stay consistent and
//  future tweaks only happen in one place.
//
//  Relies on the page-local `_reg`/`_get` registry (each page
//  already defines these) to avoid JSON-in-onclick crashes.
//
//  Usage:
//    XCard.poster(m, { onOpen:'openModal', action:{type:'add', inList, onToggle:'mlToggle'} })
//    XCard.row(m,    { onOpen:'openMod',   action:{type:'remove', onRemove:'removeML'}, subtitle:m.overview })
//    XCard.cw(m,     { isDone:false, subtitle:'...', onRemove:'removeCW' })
//    XCard.top10(m, i, { onOpen:'openModal' })
// ─────────────────────────────────────────────────────────
const XCard = {
  /* cards are small: ask TMDB for a smaller file (other addresses are left as they are) */
  _size(u, w) { return String(u || '').replace(/(\/t\/p\/)(?:original|w\d+)(\/)/, '$1' + w + '$2'); },
  _stylesInjected: false,

  injectStyles() {
    if (XCard._stylesInjected) return;
    XCard._stylesInjected = true;
    const s = document.createElement('style');
    s.id = 'xcard-styles';
    s.textContent = `
/* ===== XCard — shared card component ===== */
.xc-card{width:100%;border-radius:5px;overflow:hidden;background:var(--card);border:1px solid var(--border);cursor:pointer;transition:transform .22s,border-color .22s,box-shadow .22s;position:relative}
.cards-scroll .xc-card{flex-shrink:0;width:155px;scroll-snap-align:start}
@media(max-width:640px){.cards-scroll .xc-card{width:120px}}
.xc-card:hover{transform:translateY(-2px);border-color:rgba(255,255,255,.22);box-shadow:var(--shadow-card)}
.xc-thumb{position:relative;aspect-ratio:2/3;overflow:hidden}
.xc-img{width:100%;height:100%;object-fit:cover;background:#222;display:block;transition:filter .22s}
.xc-card:hover .xc-img{filter:brightness(.55)}
.xc-overlay{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;opacity:0;transition:opacity .2s;background:rgba(0,0,0,.35)}
.xc-card:hover .xc-overlay{opacity:1}
.xc-play{width:40px;height:40px;border-radius:50%;background:rgba(255,255,255,.92);border:none;color:#000;font-size:1rem;cursor:pointer;display:flex;align-items:center;justify-content:center;transition:transform .15s}
.xc-play:hover{transform:scale(1.1)}
.xc-add,.xc-remove-btn{width:30px;height:30px;border-radius:50%;background:rgba(0,0,0,.55);border:1.5px solid rgba(255,255,255,.45);color:#fff;font-size:.88rem;cursor:pointer;display:flex;align-items:center;justify-content:center;transition:all .2s}
.xc-add:hover{border-color:#fff}
.xc-remove-btn:hover{background:rgba(229,9,20,.75);border-color:var(--red)}
.xc-type{position:absolute;top:6px;left:6px;font-size:.57rem;font-weight:800;padding:2px 6px;border-radius:3px;letter-spacing:.8px;background:rgba(0,0,0,.7);color:#fff}
.xc-type.tv{color:var(--green)}
.xc-rating{position:absolute;top:6px;right:6px;background:rgba(0,0,0,.7);color:var(--green);font-size:.6rem;font-weight:700;padding:2px 6px;border-radius:3px}
.xc-info{padding:8px 9px 10px}
.xc-name{font-size:.8rem;font-weight:700;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-bottom:2px}
.xc-meta{font-size:.66rem;color:var(--muted);display:flex;gap:5px;align-items:center}

/* Row (list) variant — Browse list-view & My List list-view */
.xc-card.xc-row{display:flex;align-items:center;gap:0}
.xc-card.xc-row .xc-thumb{width:62px;height:93px;flex-shrink:0;aspect-ratio:unset}
.xc-card.xc-row:hover .xc-img{filter:brightness(.8)}
.xc-card.xc-row .xc-overlay{flex-direction:row}
.xc-card.xc-row .xc-info{flex:1;padding:9px 13px;min-width:0}
.xc-card.xc-row .xc-name{font-size:.88rem;white-space:normal;display:-webkit-box;-webkit-line-clamp:1;-webkit-box-orient:vertical;overflow:hidden}
.xc-card.xc-row .xc-meta{font-size:.72rem}
.xc-sub-desc{font-size:.7rem;color:var(--muted);margin-top:4px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.xc-added{font-size:.64rem;color:var(--muted);margin-top:3px}
.xc-row-acts{display:flex;gap:8px;padding:0 12px;flex-shrink:0}
.xc-la-btn{width:34px;height:34px;border-radius:50%;background:rgba(255,255,255,.08);border:1px solid var(--border);color:#fff;cursor:pointer;display:flex;align-items:center;justify-content:center;font-size:.8rem;transition:all .2s}
.xc-la-btn:hover{background:rgba(255,255,255,.16)}
.xc-la-btn.xc-del:hover{background:rgba(229,9,20,.7);border-color:var(--red)}

/* Continue-watching thumb card — Home & My List */
.xc-cw{flex-shrink:0;width:220px;border-radius:5px;overflow:hidden;background:var(--card);border:1px solid var(--border);cursor:pointer;transition:transform .2s,border-color .2s;position:relative;scroll-snap-align:start}
.xc-cw:hover{transform:scale(1.04);border-color:rgba(255,255,255,.28)}
@media(max-width:640px){.xc-cw{width:175px}}
.xc-cw-thumb{position:relative;height:126px;overflow:hidden}
.xc-cw-img{width:100%;height:100%;object-fit:cover;background:#222;display:block;transition:filter .2s}
.xc-cw:hover .xc-cw-img{filter:brightness(.65)}
.xc-cw-playov{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;opacity:0;transition:opacity .2s;background:rgba(0,0,0,.3)}
.xc-cw:hover .xc-cw-playov{opacity:1}
.xc-cw-playbtn{width:40px;height:40px;border-radius:50%;background:rgba(255,255,255,.9);display:flex;align-items:center;justify-content:center;color:#000;font-size:1rem}
.xc-cw-prog{position:absolute;bottom:0;left:0;right:0;height:4px;background:rgba(255,255,255,.22)}
.xc-cw-progfill{height:100%;background:var(--red);border-radius:0 2px 2px 0;transition:width .3s ease;box-shadow:0 0 6px rgba(229,9,20,.6);min-width:3px}
.xc-cw-time{position:absolute;bottom:7px;right:8px;font-size:.62rem;color:rgba(255,255,255,.75);background:rgba(0,0,0,.6);padding:2px 6px;border-radius:3px}
.xc-cw-info{padding:9px 11px 11px}
.xc-cw-title{font-size:.83rem;font-weight:700;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-bottom:2px}
.xc-cw-sub{font-size:.7rem;color:var(--muted)}
.xc-cw-remove{position:absolute;top:6px;right:6px;background:rgba(0,0,0,.6);border:none;color:rgba(255,255,255,.6);width:22px;height:22px;border-radius:50%;font-size:.65rem;cursor:pointer;display:flex;align-items:center;justify-content:center;opacity:0;transition:all .2s}
.xc-cw:hover .xc-cw-remove{opacity:1}
.xc-cw-remove:hover{background:rgba(229,9,20,.7);color:#fff}
.xc-cw-est{display:inline-flex;align-items:center;justify-content:center;width:13px;height:13px;margin-left:4px;border-radius:50%;background:rgba(255,255,255,.18);color:rgba(255,255,255,.85);font-size:.56rem;font-style:normal;cursor:help;vertical-align:middle;line-height:1}
.xc-cw-est:hover,.xc-cw-est:focus-visible{background:rgba(255,255,255,.35)}

/* Top 10 numbered card — Home & Browse (Netflix style: big bold number, poster overlaps its right edge) */
.xc-t10{--w:130px;--h:190px;flex-shrink:0;display:flex;align-items:flex-end;cursor:pointer;transition:transform .2s;margin-right:10px;scroll-snap-align:start}
.xc-t10:hover{transform:scale(1.04);z-index:3}
.xc-t10-num{font-family:'Bebas Neue','Arial Narrow',Impact,sans-serif;font-weight:900;font-size:calc(var(--h) * 1.02);color:#0d0d0d;-webkit-text-stroke:3px rgba(255,255,255,.62);paint-order:stroke fill;line-height:.82;letter-spacing:-.04em;margin-right:calc(var(--w) * -.13);margin-left:-2px;z-index:1;flex-shrink:0;transition:-webkit-text-stroke-color .2s;user-select:none}
.xc-t10:hover .xc-t10-num{-webkit-text-stroke-color:rgba(255,255,255,.95)}
.xc-t10-img{width:var(--w);height:var(--h);border-radius:6px;object-fit:cover;background:#222;z-index:2;position:relative;border:0;box-shadow:0 6px 18px rgba(0,0,0,.55)}
@media(max-width:640px){.xc-t10{--w:96px;--h:140px;margin-right:6px}.xc-t10-num{-webkit-text-stroke-width:2.5px}}

/* Tablet (641–1024px, Task 7): card sizes tuned between the mobile
   and desktop values instead of jumping straight from one to the
   other — applies everywhere XCard is used (Home, Browse, My List). */
@media(max-width:1024px) and (min-width:641px){
  .cards-scroll .xc-card{width:138px}
  .xc-cw{width:195px}
  .xc-t10{--w:112px;--h:164px}
}

/* Large desktop & ultra-wide (Task 9) — Netflix doesn't just add more
   columns on a bigger monitor, the cards themselves grow a bit too.
   Two tiers: laptops/small desktops stay at the 155px base above,
   1440px+ steps up, 1920px+ (large/ultra-wide monitors) steps up again. */
@media(min-width:1440px){
  .cards-scroll .xc-card{width:172px}
  .xc-cw{width:242px}
  .xc-t10{--w:150px;--h:220px}
}
@media(min-width:1920px){
  .cards-scroll .xc-card{width:188px}
  .xc-cw{width:262px}
  .xc-t10{--w:170px;--h:250px}
}

/* Keyboard / TV-remote navigation (Task 8) — cards are plain <div>s with
   onclick, so they need tabindex + a visible focus state to be usable
   without a mouse (Tab key, or a Smart TV remote's D-pad). */
.xc-card:focus-visible,.xc-cw:focus-visible,.xc-t10:focus-visible{
  outline:3px solid var(--red);outline-offset:2px;
}
.xc-play:focus-visible,.xc-add:focus-visible,.xc-remove-btn:focus-visible,.xc-la-btn:focus-visible,.xc-cw-remove:focus-visible{
  outline:2px solid #fff;outline-offset:2px;
}
.xc-card:focus-visible{transform:translateY(-2px);border-color:rgba(255,255,255,.22)}
.xc-cw:focus-visible{transform:scale(1.04);border-color:rgba(255,255,255,.28)}

/* Respect reduced-motion preference — disable the hover zoom/scale and
   never start the autoplay trailer preview (motion is exactly what
   these users have asked to avoid). Static poster + click still works. */
@media (prefers-reduced-motion: reduce){
  .xc-card,.xc-img,.xc-overlay,.xc-cw,.xc-cw-img,.xc-cw-playov,.xc-t10,.xc-t10-num,.xc-preview-wrap{transition:none!important}
  .xc-card:hover,.xc-card:focus-visible{transform:none}
  .xc-cw:hover,.xc-cw:focus-visible{transform:none}
  .xc-t10:hover{transform:none}
}

/* Hover-preview trailer overlay — poster cards only (see initHoverPreview) */
.xc-img{z-index:0;position:relative}
.xc-overlay{z-index:3}
.xc-type,.xc-rating{z-index:4}
.xc-preview-wrap{position:absolute;inset:0;z-index:1;opacity:0;transition:opacity .4s ease;pointer-events:none;background:#000;overflow:hidden}
.xc-preview-wrap.show{opacity:1}
.xc-preview-mount{position:absolute;inset:0;width:100%;height:100%}
.xc-preview-mount iframe{position:absolute!important;inset:0!important;width:100%!important;height:100%!important;border:0}

/* Smart TV / 10-foot UI (Task 10) — applied only when '.tv-mode' is
   detected on <html> (see XCard.detectTVMode). A remote's D-pad focus
   needs to be obvious from couch distance, so the focused card visibly
   "pops" — bigger scale-up and thicker outline than the desktop
   keyboard-focus ring from Task 8, plus larger base text for readability. */
html.tv-mode{font-size:110%}
html.tv-mode .xc-card:focus-visible,html.tv-mode .xc-cw:focus-visible,html.tv-mode .xc-t10:focus-visible{
  outline-width:4px;outline-offset:4px;transform:scale(1.12);z-index:5;
  box-shadow:0 12px 40px rgba(0,0,0,.8);
}
html.tv-mode .xc-name,html.tv-mode .xc-cw-title{font-size:1.05em}
html.tv-mode .xc-play,html.tv-mode .xc-add,html.tv-mode .xc-remove-btn,html.tv-mode .xc-la-btn{transform:scale(1.15)}
    `;
    document.head.appendChild(s);
    XCard.detectTVMode();
    XCard.initHoverPreview();
    XCard.initTVNav();
  },

  // Smart TV browsers (Tizen, webOS, Android TV/Google TV, Fire TV,
  // HbbTV) identify themselves in the user agent — screen size alone
  // isn't reliable since a TV can report the same viewport as a large
  // monitor. When detected, add `.tv-mode` to <html> for the CSS above.
  detectTVMode() {
    try {
      const ua = navigator.userAgent || '';
      const isTV = /\b(Tizen|SMART-TV|SmartTV|WebOS|Web0S|GoogleTV|Google TV|AFT[A-Z]|AppleTV|HbbTV|CrKey|VIDAA|BRAVIA|NetCast)\b/i.test(ua);
      if (isTV) document.documentElement.classList.add('tv-mode');
    } catch (e) { /* navigator unavailable — ignore */ }
  },

  // D-pad / arrow-key spatial navigation (Task 10) — Tab already moves
  // focus in DOM order (works fine for a keyboard), but a TV remote's
  // D-pad sends arrow keys and expects "move to the nearest card in
  // that direction", not "next in the DOM". This makes ArrowLeft/Right/
  // Up/Down jump between cards geometrically, on any device — it's a
  // plain keydown handler, so it works the same whether the keys came
  // from an actual remote or a keyboard.
  _tvNavInit: false,
  initTVNav() {
    if (XCard._tvNavInit) return;
    XCard._tvNavInit = true;

    const SELECTOR = '.xc-card,.xc-cw,.xc-t10';

    document.addEventListener('keydown', (e) => {
      const dirs = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
      const dir = dirs[e.key];
      if (!dir) return;
      const current = document.activeElement;
      if (!current || !current.matches || !current.matches(SELECTOR)) return;

      const next = XCard._findNearestCard(current, dir, SELECTOR);
      if (next) {
        e.preventDefault();
        next.focus();
        if (next.scrollIntoView) next.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
      }
    });
  },

  _findNearestCard(current, dir, selector) {
    const curRect = current.getBoundingClientRect();
    const cx = curRect.left + curRect.width / 2;
    const cy = curRect.top + curRect.height / 2;

    let best = null;
    let bestScore = Infinity;

    document.querySelectorAll(selector).forEach((el) => {
      if (el === current) return;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return; // hidden/off-screen
      const ex = r.left + r.width / 2;
      const ey = r.top + r.height / 2;
      const dx = ex - cx;
      const dy = ey - cy;

      // Only consider candidates actually in the requested direction,
      // then score by primary-axis distance (main direction of travel)
      // plus a penalty for drifting off the cross-axis — this keeps
      // "next card in the row" preferred over "a card two rows down".
      let inDirection = false, primary = 0, cross = 0;
      if (dir === 'left')  { inDirection = dx < -1; primary = -dx; cross = Math.abs(dy); }
      if (dir === 'right') { inDirection = dx > 1;  primary = dx;  cross = Math.abs(dy); }
      if (dir === 'up')    { inDirection = dy < -1; primary = -dy; cross = Math.abs(dx); }
      if (dir === 'down')  { inDirection = dy > 1;  primary = dy;  cross = Math.abs(dx); }
      if (!inDirection) return;

      const score = primary + cross * 2; // cross-axis drift weighted higher
      if (score < bestScore) { bestScore = score; best = el; }
    });

    return best;
  },

  // ── HOVER-PREVIEW TRAILER (Netflix-style) ──────────────────────
  // Hover a poster card for 3s → muted TMDB/YouTube trailer plays
  // inline over the poster. Scoped to grid poster cards only
  // (.xc-card:not(.xc-row)) — row/list cards and the small
  // continue-watching thumb are too small for a meaningful preview.
  _hoverPreviewInit: false,
  _trailerCache: {},

  initHoverPreview() {
    if (XCard._hoverPreviewInit) return;
    XCard._hoverPreviewInit = true;

    document.addEventListener('mouseover', (e) => {
      // Motion (an autoplaying trailer) is exactly what a reduced-motion
      // preference asks us to avoid — don't even start the timer.
      if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const card = e.target.closest('.xc-card:not(.xc-row)');
      if (!card || card.contains(e.relatedTarget)) return;
      clearTimeout(card._hoverT);
      card._hoverT = setTimeout(() => XCard._showPreview(card), 3000);
    });

    document.addEventListener('mouseout', (e) => {
      const card = e.target.closest('.xc-card:not(.xc-row)');
      if (!card || card.contains(e.relatedTarget)) return;
      clearTimeout(card._hoverT);
      XCard._hidePreview(card);
    });
  },

  // Loads YouTube's official IFrame Player API once (not the raw embed
  // postMessage protocol — that doesn't reliably tell us when the actual
  // video starts vs. when YouTube's own channel/branding thumbnail is
  // still showing). The API's onStateChange event is the accurate signal.
  _ytApiPromise: null,
  _loadYTApi() {
    if (XCard._ytApiPromise) return XCard._ytApiPromise;
    XCard._ytApiPromise = new Promise((resolve) => {
      if (window.YT && window.YT.Player) { resolve(window.YT); return; }
      const prevCb = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        if (typeof prevCb === 'function') prevCb();
        resolve(window.YT);
      };
      if (!document.getElementById('yt-iframe-api')) {
        const tag = document.createElement('script');
        tag.id = 'yt-iframe-api';
        tag.src = 'https://www.youtube.com/iframe_api';
        document.head.appendChild(tag);
      }
    });
    return XCard._ytApiPromise;
  },

  async _showPreview(card) {
    const m = typeof _get === 'function' ? _get(card.dataset.mk) : null;
    if (!m || !m.tmdb_id) return; // DB-only entries without a TMDB id have no trailer to fetch
    const key = await XCard._getTrailerKey(m);
    if (!key || !card.matches(':hover')) return; // moved on while we were fetching

    const YT = await XCard._loadYTApi();
    if (!card.matches(':hover')) return; // moved on while the API script loaded

    // Reuse an existing player for this card (e.g. hovered again) instead
    // of tearing down and recreating the iframe each time.
    if (card._ytPlayer && typeof card._ytPlayer.loadVideoById === 'function') {
      try {
        if (card._ytWrap) card._ytWrap.classList.remove('show');
        card._ytPlayer.loadVideoById(key);
        return;
      } catch (e) { /* player died — fall through and rebuild below */ }
    }

    const thumb = card.querySelector('.xc-thumb');
    if (!thumb) return;

    // The wrap is a plain div we fully control (opacity stays 0 until we
    // say otherwise). YT.Player replaces `mount` with its own iframe, and
    // that iframe briefly shows YouTube's own channel/branding cover page
    // before the real video frames render — since that all happens INSIDE
    // the wrap while it's still opacity:0, the user never sees it.
    let wrap = thumb.querySelector('.xc-preview-wrap');
    let mount;
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.className = 'xc-preview-wrap';
      mount = document.createElement('div');
      mount.id = 'xcpm_' + Math.random().toString(36).slice(2);
      mount.className = 'xc-preview-mount';
      wrap.appendChild(mount);
      thumb.appendChild(wrap);
    } else {
      mount = wrap.querySelector('.xc-preview-mount');
    }
    card._ytWrap = wrap;

    card._ytPlayer = new YT.Player(mount.id, {
      videoId: key,
      width: '100%',
      height: '100%',
      playerVars: {
        autoplay: 1, mute: 1, controls: 0, loop: 1, playlist: key,
        modestbranding: 1, rel: 0, playsinline: 1, iv_load_policy: 3, disablekb: 1,
        origin: location.origin,
      },
      events: {
        onReady: (e) => {
          e.target.mute();
          e.target.playVideo();
        },
        // Fires PLAYING (1) only once the video is genuinely rendering
        // frames. That's our cue to reveal the (already-loaded) wrapper —
        // whatever YouTube showed inside it before this point stays hidden.
        onStateChange: (e) => {
          if (e.data === YT.PlayerState.PLAYING && card.matches(':hover')) {
            card._ytWrap && card._ytWrap.classList.add('show');
          }
        },
      },
    });
  },

  _hidePreview(card) {
    if (card._ytWrap) card._ytWrap.classList.remove('show');
    if (!card._ytPlayer) return;
    try { card._ytPlayer.stopVideo(); } catch (e) { /* player already gone */ }
  },

  async _getTrailerKey(m) {
    const cacheKey = `${m.type || 'movie'}_${m.tmdb_id}`;
    if (XCard._trailerCache[cacheKey] !== undefined) return XCard._trailerCache[cacheKey];
    try {
      const data = m.type === 'tv' ? await TMDB.tvDetails(m.tmdb_id) : await TMDB.movieDetails(m.tmdb_id);
      const vids = data?.videos?.results || [];
      const vid = vids.find(v => v.site === 'YouTube' && v.type === 'Trailer' && v.official)
               || vids.find(v => v.site === 'YouTube' && v.type === 'Trailer')
               || vids.find(v => v.site === 'YouTube' && v.type === 'Teaser')
               || null;
      const key = vid ? vid.key : null;
      XCard._trailerCache[cacheKey] = key;
      return key;
    } catch (e) {
      XCard._trailerCache[cacheKey] = null;
      return null;
    }
  },

  // Keyboard/TV-remote accessibility (Task 8): every XCard div is a
  // click target but not natively focusable/activatable without a mouse.
  // This returns the shared attributes that fix that — Tab-focusable,
  // announced as a button, and Enter/Space triggers the same onclick.
  _a11yAttrs(title) {
    const label = String(title || 'Open title').replace(/"/g, '&quot;');
    return `tabindex="0" role="button" aria-label="${label}" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();this.click();}"`;
  },

  _actionBtn(k, action, size /* 'overlay' | 'row' */) {
    if (!action || action.type === 'none') return '';
    const cls = size === 'row' ? 'xc-la-btn' : 'xc-add';
    if (action.type === 'add') {
      const inList = !!action.inList;
      return `<button class="${cls}" data-mk="${k}" onclick="event.stopPropagation();${action.onToggle || 'mlToggle'}(_get(this.dataset.mk))">${inList ? '✓' : '+'}</button>`;
    }
    if (action.type === 'remove') {
      const delCls = size === 'row' ? 'xc-la-btn xc-del' : 'xc-remove-btn';
      return `<button class="${delCls}" data-mk="${k}" onclick="event.stopPropagation();${action.onRemove || 'removeML'}(_get(this.dataset.mk).id)">✕</button>`;
    }
    return '';
  },

  // Poster grid card — replaces cardHTML (Home) / cHTML grid mode (Browse) / mlCardHTML grid mode (My List)
  poster(m, opts = {}) {
    XCard.injectStyles();
    const { onOpen = 'openModal', onPlay = null, showBadge = true, action = { type: 'add' } } = opts;
    const k      = _reg(m);
    const isTV   = m.type === 'tv';
    const rat    = m.rating || m.vote_average || '';
    const playFn = onPlay || onOpen;
    return `<div class="xc-card" data-mk="${k}" ${XCard._a11yAttrs(m.title)} onclick="${onOpen}(_get(this.dataset.mk))">
      <div class="xc-thumb">
        <img class="xc-img" src="${XCard._size(m.poster_url, 'w342')}" alt="${m.title}" loading="lazy" onerror="this.src='https://ui-avatars.com/api/?name=${encodeURIComponent(m.title)}&background=222&color=555&size=400'">
        ${showBadge ? `<span class="xc-type ${m.type||'movie'}">${isTV?'TV':'MOVIE'}</span>` : ''}
        ${showBadge && rat ? `<span class="xc-rating">★ ${rat}</span>` : ''}
        <div class="xc-overlay">
          <button class="xc-play" data-mk="${k}" onclick="event.stopPropagation();${playFn}(_get(this.dataset.mk))">▶</button>
          ${XCard._actionBtn(k, action, 'overlay')}
        </div>
      </div>
      <div class="xc-info">
        <div class="xc-name">${m.title}</div>
        <div class="xc-meta"><span>${m.year||''}</span>${rat?`<span style="color:var(--green)">★ ${rat}</span>`:''}</div>
      </div>
    </div>`;
  },

  // Wide row/list card — replaces cHTML list mode (Browse) / mlCardHTML list mode (My List)
  row(m, opts = {}) {
    XCard.injectStyles();
    const { onOpen = 'openModal', onPlay = null, action = { type: 'add' }, subtitle = '', added = '' } = opts;
    const k      = _reg(m);
    const rat    = m.rating || m.vote_average || '';
    const playFn = onPlay || onOpen;
    return `<div class="xc-card xc-row" data-mk="${k}" ${XCard._a11yAttrs(m.title)} onclick="${onOpen}(_get(this.dataset.mk))">
      <div class="xc-thumb">
        <img class="xc-img" src="${XCard._size(m.poster_url, 'w342')}" alt="${m.title}" loading="lazy" onerror="this.src='https://ui-avatars.com/api/?name=${encodeURIComponent(m.title)}&background=222&color=555'">
        <div class="xc-overlay"><button class="xc-play" data-mk="${k}" onclick="event.stopPropagation();${playFn}(_get(this.dataset.mk))">▶</button></div>
      </div>
      <div class="xc-info">
        <div class="xc-name">${m.title}</div>
        <div class="xc-meta"><span>${m.year||''}</span>${rat?`<span>·</span><span style="color:var(--green)">★ ${rat}</span>`:''}</div>
        ${subtitle ? `<div class="xc-sub-desc">${subtitle}</div>` : ''}
        ${added ? `<div class="xc-added">${added}</div>` : ''}
      </div>
      <div class="xc-row-acts">
        <button class="xc-la-btn" data-mk="${k}" onclick="event.stopPropagation();${playFn}(_get(this.dataset.mk))" title="Play">▶</button>
        ${XCard._actionBtn(k, action, 'row')}
      </div>
    </div>`;
  },

  // Continue-watching thumb card — replaces cwCardHTML (Home + My List, incl. TV resume / isDone state)
  cw(m, opts = {}) {
    XCard.injectStyles();
    const {
      onPlay     = 'playMovie',
      onRemove   = 'removeCW',
      showRemove = true,
      isDone     = false,
      subtitle   = null, // override default subtitle text if provided
    } = opts;
    const dur      = Number(m.duration) || 0;
    const prog     = Number(m.progress) || 0;
    const rawPct   = dur > 0 ? (prog / dur) * 100 : 0;
    const pct      = Math.min(100, Math.max(rawPct > 0 ? 3 : 0, rawPct));
    const minsLeft = dur > 0 ? Math.max(0, Math.round((dur - prog) / 60)) : 0;
    const isTV     = m.type === 'tv';
    const lastS    = m.lastSeason  || 1;
    const lastE    = m.lastEpisode || 1;
    const k        = _reg(m);
    const onClickPlay = isTV
      ? `${onPlay}(_get(this.dataset.mk),${lastS},${lastE})`
      : `${onPlay}(_get(this.dataset.mk))`;
    const sub = subtitle !== null ? subtitle : (isDone ? 'Watched' : (isTV ? `S${lastS} E${lastE} · Continue` : 'Continue watching'));
    return `<div class="xc-cw" data-mk="${k}" ${XCard._a11yAttrs(m.title)} onclick="${onClickPlay}">
      <div class="xc-cw-thumb">
        <img class="xc-cw-img" src="${XCard._size(m.backdrop_url||m.poster_url, 'w780')}" alt="${m.title}" loading="lazy" onerror="this.src='${m.poster_url||''}'">
        <div class="xc-cw-playov"><div class="xc-cw-playbtn">▶</div></div>
        <div class="xc-cw-prog" title="Estimated progress — based on time spent, not exact video position"><div class="xc-cw-progfill" style="width:${pct}%"></div></div>
        ${isDone ? `<div class="xc-cw-time" style="color:var(--green)">✓ Done</div>` : (minsLeft > 0 ? `<div class="xc-cw-time">~${minsLeft}m left<i class="xc-cw-est" tabindex="0" role="button" aria-label="Why estimated?" title="Estimated — based on time spent, not exact video position" onclick="event.stopPropagation();showToast('ℹ️ Progress is estimated from time spent watching, not the exact video position')">i</i></div>` : '')}
        ${showRemove ? `<button class="xc-cw-remove" data-mk="${k}" onclick="event.stopPropagation();${onRemove}(_get(this.dataset.mk).id)" title="Remove">✕</button>` : ''}
      </div>
      <div class="xc-cw-info">
        <div class="xc-cw-title">${m.title}</div>
        <div class="xc-cw-sub">${sub}</div>
      </div>
    </div>`;
  },

  // Top-10 numbered card — replaces manual markup in buildTopTen (Home) / buildT10 (Browse)
  top10(m, i, opts = {}) {
    XCard.injectStyles();
    const { onOpen = 'openModal' } = opts;
    const k = _reg(m);
    return `<div class="xc-t10" data-mk="${k}" ${XCard._a11yAttrs(m.title)} onclick="${onOpen}(_get(this.dataset.mk))">
      <div class="xc-t10-num" aria-hidden="true">${i+1}</div>
      <img class="xc-t10-img" src="${XCard._size(m.poster_url, 'w342')}" alt="${m.title}" loading="lazy" onerror="this.src='https://ui-avatars.com/api/?name=${encodeURIComponent(m.title)}&background=222&color=555&size=200'">
    </div>`;
  },
};

// ─────────────────────────────────────────────────────────
//  SHARED NOTIFICATION PANEL
//  Netflix-style slide-in drawer — works on every page.
//
//  Usage in any page:
//    1. Bell button: onclick="XvNotif.toggle()"
//    2. Add class "_xvNP-dot" on the red dot span  ← auto-hides/shows
//    3. In page init:  XvNotif.init(currentUser.id);
// ─────────────────────────────────────────────────────────
const XvNotif = {
  _uid:   null,
  _items: [],
  _open:  false,
  _tab:   'all',

  /* Call once after auth. Fire-and-forget is fine. */
  async init(uid) {
    this._uid = uid;
    this._inject();
    try {
      this._items = await DB.getNotifications(uid);
    } catch(e) { this._items = []; }
    this._badge();
    this._render();
    this._startSync();
  },

  /* Quietly re-fetch (panel open, tab refocus, every 60s) so new items appear without a reload */
  async refresh() {
    if (!this._uid) return;
    try {
      this._items = await DB.getNotifications(this._uid);
      this._badge();
      if (this._open) this._render();
    } catch (e) { /* keep what we have */ }
  },

  _startSync() {
    if (this._synced) return;
    this._synced = true;
    setInterval(() => { if (!document.hidden) this.refresh(); }, 60000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.refresh(); });
  },

  /* Toggle open / close */
  toggle() {
    this._open = !this._open;
    const p  = document.getElementById('_xvNP');
    const ov = document.getElementById('_xvNPOv');
    if (p)  p.classList.toggle('_xvNP-open', this._open);
    if (ov) ov.classList.toggle('_xvNPOv-show', this._open);
    if (this._open) { this._render(); this.refresh(); }
  },

  close() { if (this._open) this.toggle(); },

  /* Switch All / Unread tabs */
  setTab(tab, btn) {
    this._tab = tab;
    document.querySelectorAll('._xvNP-tab').forEach(b => b.classList.remove('active'));
    if (btn) btn.classList.add('active');
    this._render();
  },

  /* Mark single notification read */
  async markRead(id) {
    const key = String(id);
    const it = this._items.find(n => String(n.id) === key);
    if (!it || it.is_read) return;
    DB.markNotifRead(it.id).catch(() => {});
    this._items = this._items.map(n => String(n.id) === key ? { ...n, is_read: true } : n);
    this._badge();
    this._render();
  },

  /* Tap a notification: mark read, then go where it points (like Netflix) */
  open(id) {
    const key = String(id);
    const it = this._items.find(n => String(n.id) === key);
    if (!it) return;
    if (!it.is_read) {
      DB.markNotifRead(it.id).catch(() => {});
      this._items = this._items.map(n => String(n.id) === key ? { ...n, is_read: true } : n);
      this._badge();
    }
    const page = this._target(it);
    const here = location.pathname.replace(/\.html$/, '');
    if (page && here !== page) { location.href = page; return; }
    this._render();
    this.close();
  },

  /* Mark all read */
  async markAllRead() {
    if (!this._uid) return;
    if (!this._items.some(n => !n.is_read)) { showToast('You are all caught up'); return; }
    try { await DB.markAllNotifsRead(this._uid); } catch(e) {}
    this._items = this._items.map(n => ({ ...n, is_read: true }));
    this._badge();
    this._render();
    showToast('All notifications marked as read');
  },

  /* ── private ── */

  _esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  },

  /* Old rows were saved with random emoji in front ("🎬 …", "✅ …"). Show clean text. */
  _clean(s) {
    return String(s == null ? '' : s)
      .replace(/^[\s‍️\p{Extended_Pictographic}\p{Emoji_Presentation}]+/u, '')
      .trim();
  },

  _target(n) {
    const t = ((n.title || '') + ' ' + (n.body || '')).toLowerCase();
    if (/request|payment|refund|fulfilled|ready to watch/.test(t)) return '/MyPurchases';
    if (/new on/.test(t)) return '/Home';
    return null;
  },

  _render() {
    const list = document.getElementById('_xvNPList');
    if (!list) return;

    const items = this._tab === 'unread'
      ? this._items.filter(n => !n.is_read)
      : [...this._items];

    if (!items.length) {
      list.innerHTML = `
        <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;
                    padding:52px 20px;text-align:center">
          <div style="font-size:2.6rem;margin-bottom:14px;opacity:.25">🔔</div>
          <div style="font-size:.9rem;font-weight:700;color:rgba(255,255,255,.45);margin-bottom:6px">
            ${this._tab === 'unread' ? 'You are all caught up' : 'No notifications yet'}
          </div>
          <div style="font-size:.76rem;color:rgba(255,255,255,.25);line-height:1.55">
            Updates about your requests and new releases will show up here
          </div>
        </div>`;
      return;
    }

    list.innerHTML = items.map(n => `
      <div class="_xvNP-item${n.is_read ? '' : ' _xvNP-unread'}"
           data-id="${this._esc(n.id)}" onclick="XvNotif.open(this.dataset.id)" role="button" tabindex="0">
        <img class="_xvNP-thumb" alt=""
             src="${this._esc(n.image_url || '/favicon.png')}"
             onerror="this.onerror=null;this.src='/favicon.png'">
        <div class="_xvNP-body">
          <div class="_xvNP-ttl">${!n.is_read ? '<span class="_xvNP-unread-dot"></span>' : ''}${this._esc(this._clean(n.title))}</div>
          <div class="_xvNP-desc">${this._esc(this._clean(n.body))}</div>
          <div class="_xvNP-time">${this._timeAgo(n.created_at)}</div>
        </div>
      </div>`).join('');
  },

  _badge() {
    const u = this._items.filter(n => !n.is_read).length;

    /* Update count labels inside the panel */
    const cnt = document.getElementById('_xvNPCnt');
    if (cnt) { cnt.textContent = u > 99 ? '99+' : u; cnt.style.display = u ? 'flex' : 'none'; }

    /* Update every bell dot on the page that has class _xvNP-dot */
    document.querySelectorAll('._xvNP-dot').forEach(el => {
      el.style.display = u ? 'block' : 'none';
    });
  },

  _timeAgo(ts) {
    if (!ts) return '';
    const s = Math.max(0, Math.floor((Date.now() - new Date(ts).getTime()) / 1000));
    if (s < 60)     return 'Just now';
    if (s < 3600)   return Math.floor(s / 60) + 'm ago';
    if (s < 86400)  return Math.floor(s / 3600) + 'h ago';
    if (s < 604800) return Math.floor(s / 86400) + 'd ago';
    return new Date(ts).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  },

  /* Inject CSS + HTML once */
  _inject() {
    if (document.getElementById('_xvNPStyle')) return;

    /* ── CSS ── */
    const css = document.createElement('style');
    css.id = '_xvNPStyle';
    css.textContent = `
      #_xvNPOv{position:fixed;inset:0;z-index:9000;display:none}
      #_xvNPOv._xvNPOv-show{display:block}
      #_xvNP{
        position:fixed;top:0;right:0;width:360px;height:100vh;
        background:rgba(9,9,9,.98);border-left:1px solid rgba(255,255,255,.08);
        z-index:9001;transform:translateX(100%);
        transition:transform .3s cubic-bezier(.4,0,.2,1);
        display:flex;flex-direction:column;
        backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);
        box-shadow:-8px 0 32px rgba(0,0,0,.5)
      }
      #_xvNP._xvNP-open{transform:translateX(0)}
      ._xvNP-hd{
        display:flex;align-items:center;justify-content:space-between;
        padding:18px 18px 14px;border-bottom:1px solid rgba(255,255,255,.07);
        flex-shrink:0
      }
      ._xvNP-title{
        font-family:'Bebas Neue',cursive;font-size:1.15rem;letter-spacing:1.5px;
        color:#fff;display:flex;align-items:center;gap:9px
      }
      ._xvNP-cnt{
        background:#E50914;color:#fff;font-family:'Barlow',sans-serif;
        font-size:.6rem;font-weight:800;min-width:18px;height:18px;
        border-radius:9px;display:flex;align-items:center;justify-content:center;
        padding:0 5px;letter-spacing:0
      }
      ._xvNP-x{
        background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.08);
        color:rgba(255,255,255,.55);cursor:pointer;width:30px;height:30px;
        border-radius:50%;display:flex;align-items:center;justify-content:center;
        font-size:.85rem;transition:all .18s
      }
      ._xvNP-x:hover{background:rgba(255,255,255,.14);color:#fff}
      ._xvNP-tabs{
        display:flex;border-bottom:1px solid rgba(255,255,255,.07);flex-shrink:0
      }
      ._xvNP-tab{
        flex:1;background:none;border:none;border-bottom:2px solid transparent;
        color:rgba(255,255,255,.4);font-size:.8rem;font-weight:600;
        padding:10px 6px;cursor:pointer;font-family:'Barlow',sans-serif;
        transition:all .2s;margin-bottom:-1px
      }
      ._xvNP-tab.active{color:#fff;border-bottom-color:#E50914}
      ._xvNP-list{
        flex:1;overflow-y:auto;
        scrollbar-width:thin;scrollbar-color:rgba(255,255,255,.08) transparent
      }
      ._xvNP-list::-webkit-scrollbar{width:4px}
      ._xvNP-list::-webkit-scrollbar-thumb{background:rgba(255,255,255,.1);border-radius:2px}
      ._xvNP-item{
        display:flex;gap:12px;padding:13px 16px;
        border-bottom:1px solid rgba(255,255,255,.05);
        cursor:pointer;transition:background .17s;position:relative
      }
      ._xvNP-item:hover{background:rgba(255,255,255,.04)}
      ._xvNP-unread{background:rgba(229,9,20,.04)}
      ._xvNP-unread::before{
        content:'';position:absolute;left:0;top:0;bottom:0;
        width:3px;background:#E50914;border-radius:0 2px 2px 0
      }
      ._xvNP-thumb{
        width:52px;height:52px;border-radius:6px;object-fit:cover;
        flex-shrink:0;background:#1e1e1e
      }
      ._xvNP-body{flex:1;min-width:0}
      ._xvNP-ttl{
        font-size:.83rem;font-weight:600;color:#fff;
        margin-bottom:3px;line-height:1.35;display:flex;align-items:center;gap:6px
      }
      ._xvNP-unread-dot{
        width:6px;height:6px;background:#E50914;border-radius:50%;
        flex-shrink:0;margin-top:1px
      }
      ._xvNP-desc{
        font-size:.74rem;color:rgba(255,255,255,.42);line-height:1.45;
        margin-bottom:4px;
        display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden
      }
      ._xvNP-time{font-size:.65rem;color:rgba(255,255,255,.22)}
      ._xvNP-ft{
        padding:12px 14px;border-top:1px solid rgba(255,255,255,.07);
        flex-shrink:0;display:flex;gap:8px
      }
      ._xvNP-mark{
        flex:1;background:rgba(255,255,255,.06);
        border:1px solid rgba(255,255,255,.08);color:rgba(255,255,255,.62);
        padding:9px;font-size:.78rem;font-weight:600;border-radius:6px;
        cursor:pointer;font-family:'Barlow',sans-serif;transition:all .2s
      }
      ._xvNP-mark:hover{background:rgba(255,255,255,.11);color:#fff}
      ._xvNP-cfg{
        background:rgba(229,9,20,.08);border:1px solid rgba(229,9,20,.18);
        color:#E50914;padding:9px 13px;font-size:.78rem;font-weight:600;
        border-radius:6px;cursor:pointer;font-family:'Barlow',sans-serif;
        transition:all .2s;white-space:nowrap
      }
      ._xvNP-cfg:hover{background:rgba(229,9,20,.16)}
      @media(max-width:480px){
        #_xvNP{width:100vw;border-left:none}
      }
    `;
    document.head.appendChild(css);

    /* ── Overlay ── */
    const ov = document.createElement('div');
    ov.id = '_xvNPOv';
    ov.onclick = () => XvNotif.close();
    document.body.appendChild(ov);

    /* ── Panel ── */
    const panel = document.createElement('div');
    panel.id = '_xvNP';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Notifications');
    panel.innerHTML = `
      <div class="_xvNP-hd">
        <div class="_xvNP-title">
          Notifications
          <span class="_xvNP-cnt" id="_xvNPCnt" style="display:none">0</span>
        </div>
        <button class="_xvNP-x" onclick="XvNotif.close()" aria-label="Close">✕</button>
      </div>
      <div class="_xvNP-tabs">
        <button class="_xvNP-tab active" onclick="XvNotif.setTab('all',this)">All</button>
        <button class="_xvNP-tab" onclick="XvNotif.setTab('unread',this)">Unread</button>
      </div>
      <div class="_xvNP-list" id="_xvNPList">
        <div style="display:flex;flex-direction:column;align-items:center;
                    justify-content:center;padding:52px 20px;text-align:center">
          <div style="width:28px;height:28px;border:2px solid rgba(229,9,20,.4);
                      border-top-color:#E50914;border-radius:50%;
                      animation:_xvSpin .8s linear infinite;margin-bottom:14px"></div>
          <div style="font-size:.8rem;color:rgba(255,255,255,.3)">Loading…</div>
        </div>
      </div>
      <div class="_xvNP-ft">
        <button class="_xvNP-mark" onclick="XvNotif.markAllRead()">✓ Mark All Read</button>
        <button class="_xvNP-cfg"
          onclick="XvNotif.close();window.location.href='/Settings#notifs'">
          ⚙ Settings
        </button>
      </div>`;
    document.body.appendChild(panel);

    /* Spinner keyframes */
    const spin = document.createElement('style');
    spin.textContent = '@keyframes _xvSpin{to{transform:rotate(360deg)}}';
    document.head.appendChild(spin);

    /* Close on Escape key */
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && XvNotif._open) XvNotif.close();
      if (e.key === 'Enter' && XvNotif._open && e.target?.classList?.contains('_xvNP-item')) XvNotif.open(e.target.dataset.id);
    });
  },
};

// ─────────────────────────────────────────────────────────
//  SHARE — one link per title. Opens that title's details on Home.
//  Phones: native share sheet. Desktop: copies the link.
// ─────────────────────────────────────────────────────────
const XShare = {
  ICON: '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M18 16.08c-.76 0-1.44.3-1.96.77L8.91 12.7c.05-.23.09-.46.09-.7s-.04-.47-.09-.7l7.05-4.11c.54.5 1.25.81 2.04.81 1.66 0 3-1.34 3-3s-1.34-3-3-3-3 1.34-3 3c0 .24.04.47.09.7L8.04 9.81C7.5 9.31 6.79 9 6 9c-1.66 0-3 1.34-3 3s1.34 3 3 3c.79 0 1.5-.31 2.04-.81l7.12 4.16c-.05.21-.08.43-.08.65 0 1.61 1.31 2.92 2.92 2.92s2.92-1.31 2.92-2.92-1.31-2.92-2.92-2.92z"/></svg>',

  /* Always the real domain (even if opened on an old *.vercel.app link) — /s/<type>/<id>
     serves a per-title preview card (api/share.js) and then opens the title on Home. */
  url(m) {
    const id = m && (m.tmdb_id || (m.type === 'tv' ? m.id : null));
    const base = 'https://xwersemovies.bond';
    return id ? `${base}/s/${m.type === 'tv' ? 'tv' : 'movie'}/${id}` : base + '/Home';
  },

  async share(m) {
    if (!m) return;
    const url = this.url(m);
    const text = `Watch "${m.title}" on XwerseMovies`;
    // Phones: native share sheet (WhatsApp/Telegram build the preview card themselves).
    // Desktop: Windows' share sheet sends the bare link with NO preview card, so copy the
    // link instead — pasting it into a chat makes WhatsApp fetch the card.
    const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '')
                  || (navigator.maxTouchPoints > 1 && /Mac/i.test(navigator.platform || ''));
    if (isMobile && navigator.share) {
      try { await navigator.share({ title: m.title, text, url }); return; }
      catch (e) { if (e && e.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(url); }
    catch (e) {
      const t = document.createElement('textarea');
      t.value = url; t.style.position = 'fixed'; t.style.opacity = '0';
      document.body.appendChild(t); t.select();
      try { document.execCommand('copy'); } catch (_) {}
      t.remove();
    }
    showToast('Link copied — paste it in any chat');
  },

  /* Title opened from a shared link? ?t=<tmdb id>&type=movie|tv */
  linkTarget() {
    const p = new URLSearchParams(location.search);
    const id = parseInt(p.get('t'), 10);
    if (!id) return null;
    return { id, type: p.get('type') === 'tv' ? 'tv' : 'movie' };
  },
  clearLink() {
    try { history.replaceState(null, '', location.pathname); } catch (e) {}
  },

  /* Not logged in when the link was opened? Remember it (title page link or /watch/ player link)
     and send them back after login. Kept in sessionStorage AND localStorage (6 h): a sign-up
     confirmation e-mail often opens in a new tab or another browser, where sessionStorage is empty. */
  _NEXT_OK: [/^\/Home\?t=\d+&type=(movie|tv)$/, /^\/watch\/(movie|tv)\/(\d+|id-\d+)(\/s\d+e\d+)?$/,
    // other normal pages (plain, safe characters only; never /Admin or an outside address)
    /^\/(Plans|GoPremium|MyPurchases|Partner|PartnerGuide|MyList|Settings|Browse|Search)(\?[\w\-=&%.]{0,200})?(#[\w\-]{0,40})?$/],
  rememberNext() {
    let n = null;
    const q = new URLSearchParams(location.search);
    const t = parseInt(q.get('t'), 10);
    if (t) n = '/Home?t=' + t + '&type=' + (q.get('type') === 'tv' ? 'tv' : 'movie');
    else { const m = location.pathname.match(/^\/watch\/(movie|tv)\/([^\/]+)(\/s\d+e\d+)?\/?$/); if (m) n = '/watch/' + m[1] + '/' + m[2] + (m[3] || ''); }
    if (!n) {
      const pg = location.pathname.replace(/^\/XwerseMovies_/, '/').replace(/\.html$/, '').replace(/\/+$/, '');
      if (/^\/(Plans|GoPremium|MyPurchases|Partner|PartnerGuide|MyList|Settings|Browse|Search)$/.test(pg)) n = pg + (location.search || '') + (location.hash || '');
    }
    if (!n || !this._NEXT_OK.some(r => r.test(n))) return;
    try { sessionStorage.setItem('xv_next', n); } catch (e) {}
    try { localStorage.setItem('xv_next_ls', JSON.stringify({ u: n, at: Date.now() })); } catch (e) {}
  },
  afterLoginUrl() {
    let n = null;
    try { n = sessionStorage.getItem('xv_next'); sessionStorage.removeItem('xv_next'); } catch (e) {}
    try {
      const ls = JSON.parse(localStorage.getItem('xv_next_ls') || 'null');
      localStorage.removeItem('xv_next_ls');
      if (!n && ls && ls.u && Date.now() - ls.at < 6 * 3600 * 1000) n = ls.u;
    } catch (e) {}
    return (n && this._NEXT_OK.some(r => r.test(n))) ? n : '/Home';
  },
};

/* ═══════════════════════════════════════════════════════════
   PARTNER PROGRAM (client side, Stage 1)
   XRef  — remembers a partner link (?ref=CODE&t=ID&type=movie|tv) and, once the visitor is logged in,
           asks the server to put the partner's "thappa" on that title.
   XAd   — ad-blocker check (bait file + bait element).
   XView — counts watched seconds (tab visible) while an embed plays and tells the server;
           the SERVER decides whether the view counts.
   ═══════════════════════════════════════════════════════════ */
const XRef = {
  KEY: 'xv_ref',
  list() {
    try { const a = JSON.parse(localStorage.getItem(this.KEY) || '[]'); return Array.isArray(a) ? a.filter(x => x && Date.now() - x.at < 30 * 864e5) : []; } catch (e) { return []; }
  },
  save(a) { try { localStorage.setItem(this.KEY, JSON.stringify(a.slice(-10))); } catch (e) {} },
  capture() {
    try {
      const q = new URLSearchParams(location.search);
      const code = (q.get('ref') || '').trim(), t = parseInt(q.get('t'), 10);
      if (!/^[A-Za-z0-9]{4,16}$/.test(code) || !t) return;
      const type = q.get('type') === 'tv' ? 'tv' : 'movie';
      const a = this.list().filter(x => !(x.code === code && x.t === t && x.type === type));
      a.push({ code, t, type, at: Date.now() });
      this.save(a);
    } catch (e) {}
  },
  async claim() {
    const a = this.list(); if (!a.length) return;
    if (this._p) return this._p;
    return this._p = this._run(a).finally(() => { this._p = null; });
  },
  async _run(a) {
    try {
      const { data } = await getSB().auth.getSession();
      const token = data?.session?.access_token; if (!token) return;
      let rest = a.slice();
      for (const x of a) {
        let keep = false;
        try {
          const r = await fetch('/api/partner', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify({ action: 'claim', code: x.code, t: x.t, type: x.type }) });
          const d = await r.json().catch(() => ({}));
          keep = !r.ok ? (r.status >= 500 || r.status === 401) : !!d.keep;
        } catch (e) { keep = true; }
        if (!keep) rest = rest.filter(y => y !== x);
      }
      this.save(rest);
    } catch (e) {}
  },
};
XRef.capture();

const XAd = {
  _p: null,
  detect() {
    if (this._p) return this._p;
    this._p = new Promise(resolve => {
      let done = false; const fin = v => { if (!done) { done = true; resolve(!!v); } };
      try {
        const bait = document.createElement('div');
        bait.className = 'adsbox ad-banner adsbygoogle pub_300x250 text-ad';
        bait.style.cssText = 'position:absolute;left:-9999px;top:-9999px;width:10px;height:10px';
        bait.innerHTML = '&nbsp;';
        (document.body || document.documentElement).appendChild(bait);
        const s = document.createElement('script');
        s.src = '/ads/adframe.js?v=' + Date.now();
        s.onload  = () => setTimeout(() => {
          const hidden = !bait.offsetHeight || getComputedStyle(bait).display === 'none' || getComputedStyle(bait).visibility === 'hidden';
          bait.remove(); s.remove(); fin(window.__xv_ad !== 1 || hidden);
        }, 150);
        s.onerror = () => { bait.remove(); fin(true); };
        document.head.appendChild(s);
        setTimeout(() => fin(false), 2500);
      } catch (e) { fin(false); }
    });
    return this._p;
  },
};

const XView = {
  _id: null, _sec: 0, _timer: null, _pinged: false, _adblock: false, _bound: false,
  async _post(body, keepalive) {
    const { data } = await getSB().auth.getSession();
    const token = data?.session?.access_token; if (!token) return null;
    this._tok = token;
    const r = await fetch('/api/partner', { method: 'POST', keepalive: !!keepalive, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify({ action: 'track', ...body }) });
    return r.ok ? r.json().catch(() => null) : null;
  },
  async start(meta) {
    try {
      this._end(true);
      if (!meta || !meta.tmdb_id) return;
      const adblock = await XAd.detect();
      this._adblock = adblock; this._sec = 0; this._pinged = false; this._id = null; this._engaged = false;
      const d = await this._post({ phase: 'start', tmdb_id: meta.tmdb_id, type: meta.type, season: meta.season || null, episode: meta.episode || null, host: meta.host || '', adblock });
      if (!d || !d.id) return;
      this._id = d.id;
      this._timer = setInterval(() => {
        // Count only after the viewer has clicked / tapped into the video player (an open but never-played page is not a view).
        // The embed is cross-origin, so "the player iframe took focus" is the only signal we get.
        if (!this._engaged && this._inPlayer()) this._engaged = true;
        if (this._engaged && document.visibilityState === 'visible') this._sec++;
        if (!this._pinged && this._sec >= 60) { this._pinged = true; this._post({ phase: 'ping', id: this._id, seconds: this._sec, adblock: this._adblock }).catch(() => {}); }
      }, 1000);
      if (!this._bound) {
        this._bound = true;
        window.addEventListener('pagehide', () => this._end(false));
        window.addEventListener('blur', () => { if (this._inPlayer()) this._engaged = true; });   // catches the click at once
      }
    } catch (e) {}
  },
  _end(silent) {
    if (this._timer) { clearInterval(this._timer); this._timer = null; }
    const id = this._id; this._id = null;
    if (!id || silent === true && this._sec < 1) return;
    if (!this._tok) return;                                  // synchronous on purpose: the page may be closing
    try { fetch('/api/partner', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + this._tok }, body: JSON.stringify({ action: 'track', phase: 'end', id, seconds: this._sec, adblock: this._adblock }) }).catch(() => {}); } catch (e) {}
  },
  _inPlayer() { const a = document.activeElement; return !!a && a.tagName === 'IFRAME' && a.id === 'stFrame'; },
  hostOf(url) { try { return new URL(url, location.href).hostname; } catch (e) { return ''; } },
};

/* ═══════════════════════════════════════════════════════════
   XPlay — short, clean player links
     movie → /watch/movie/603            tv → /watch/tv/1399/s2e5
   Everything else the player needs (title, poster, embed …) is kept out of the address bar:
   it is handed over through sessionStorage and, on refresh / shared link, looked up again.
   ═══════════════════════════════════════════════════════════ */
const XPlay = {
  _MAP: 'xv_play_map',
  _ov: null,
  /* Open the player. On an Android phone (normal browser) the tap that starts playback also switches the browser to
     real full screen + landscape (hides the address / app bar) and the player opens as a layer on this page.
     Everywhere else it is a normal page change. */
  go(url) {
    const ua = navigator.userAgent || '';
    let installed = false;
    try { installed = matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches; } catch (e) {}
    const el = document.documentElement;
    if (!/Android.*Mobile/i.test(ua) || installed || !el.requestFullscreen || !document.body || window.parent !== window) { location.href = url; return; }
    if (this._ov) return;
    this._enterFs();
    const f = document.createElement('iframe');
    f.src = url;
    f.setAttribute('allow', 'autoplay; fullscreen; encrypted-media; picture-in-picture; screen-wake-lock');
    f.setAttribute('allowfullscreen', '');
    f.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;border:0;background:#000;z-index:2147483000';
    document.body.appendChild(f);
    this._ov = f;
    this._prevOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    try { history.pushState({ xvPlayer: 1 }, '', url); } catch (e) {}
    this._pop = () => this._shut();
    /* Full screen is NEVER a reason to close the player. An embed ad opens another tab / page and the browser drops
       full screen by itself; coming back must land on the player. The player closes only through its own back button,
       the phone's Back (popstate) or close(). */
    window.addEventListener('popstate', this._pop);
  },
  _enterFs() {
    try {
      const p = document.documentElement.requestFullscreen({ navigationUI: 'hide' });
      if (p && p.then) p.then(() => { try { screen.orientation.lock('landscape').catch(() => {}); } catch (e) {} }).catch(() => {});
    } catch (e) {}
  },
  /* Full-screen button inside the player (top bar): one tap switches full screen + landscape on or off.
     Leaving this way keeps the player open; only the system back / swipe closes it. */
  isFs() { return !!document.fullscreenElement; },
  toggleFs() {
    if (!this._ov) return;
    if (document.fullscreenElement) {
      try { document.exitFullscreen(); } catch (e) {}
      try { if (screen.orientation && screen.orientation.unlock) screen.orientation.unlock(); } catch (e) {}
    } else {
      this._enterFs();
    }
  },
  _shut() {
    if (!this._ov) return;
    window.removeEventListener('popstate', this._pop);
    this._ov.src = 'about:blank';
    this._ov.remove(); this._ov = null;
    document.documentElement.style.overflow = this._prevOverflow || '';
    try { if (screen.orientation && screen.orientation.unlock) screen.orientation.unlock(); } catch (e) {}
    try { if (document.fullscreenElement) document.exitFullscreen(); } catch (e) {}
  },
  /* Close the layer right away (never depends on history: an embed ad may have added entries on top of ours),
     then drop the entry we pushed so the next Back lands on the page below, not on a dead player URL. */
  close() {
    if (!this._ov) return;
    this._shut();
    try { if (history.state && history.state.xvPlayer) history.back(); } catch (e) {}
  },
  /* params: URLSearchParams (or plain object) with the same fields the player always took. Returns the URL to open. */
  href(params) {
    const p = params instanceof URLSearchParams ? params : new URLSearchParams(params);
    const type = p.get('type') === 'tv' ? 'tv' : 'movie';
    const tmdb = p.get('tmdb_id'), id = p.get('id');
    const key = tmdb ? tmdb : (id ? 'id-' + id : '');
    if (!key) return '/Player?' + p.toString();            // nothing to identify the title: old long form
    let url = '/watch/' + type + '/' + key;
    if (type === 'tv') url += '/s' + (parseInt(p.get('season')) || 1) + 'e' + (parseInt(p.get('episode')) || 1);
    if (p.get('req')) url += '?req=' + encodeURIComponent(p.get('req'));
    try {
      const m = JSON.parse(sessionStorage.getItem(this._MAP) || '{}');
      const keys = Object.keys(m);
      if (keys.length > 40) delete m[keys[0]];
      m[url] = p.toString();
      sessionStorage.setItem(this._MAP, JSON.stringify(m));
    } catch (e) {}
    return url;
  },
  /* The player calls this once: returns URLSearchParams describing what to play. */
  read() {
    const here = location.pathname + location.search;
    // 1) an old long link (bookmark / shared before) → use it, then shorten the address bar
    const legacy = new URLSearchParams(location.search);
    if (legacy.get('tmdb_id') || legacy.get('id') || legacy.get('title')) {
      try { history.replaceState(null, '', this.href(legacy)); } catch (e) {}
      return legacy;
    }
    // 2) we navigated here from inside the site → full details were stashed
    try {
      const m = JSON.parse(sessionStorage.getItem(this._MAP) || '{}');
      if (m[here]) return new URLSearchParams(m[here]);
    } catch (e) {}
    // 3) refresh / link opened fresh → rebuild from the path
    const p = new URLSearchParams(), r = new URLSearchParams(location.search);
    const mt = location.pathname.match(/^\/watch\/(movie|tv)\/([^\/]+)(?:\/s(\d+)e(\d+))?\/?$/);
    if (mt) {
      p.set('type', mt[1]);
      if (/^id-\d+$/.test(mt[2])) p.set('id', mt[2].slice(3)); else p.set('tmdb_id', mt[2]);
      if (mt[3]) { p.set('season', mt[3]); p.set('episode', mt[4]); }
    }
    if (r.get('req')) p.set('req', r.get('req'));
    return p;
  },
};
window.XPlay = XPlay;   // the player (an iframe layer) reaches it as window.parent.XPlay

/* ═══════════════════════════════════════════════════════════
   Staff — "Paid access" switch for the admin and moderators.
   OFF (default): staff use the site exactly like a normal user.
   ON: every paid movie / series / season the admin uploaded plays for them and is marked red.
   The switch is only a preference stored on this device; the paid links themselves come from
   /api/staff-paid-links, which answers 403 to anyone who is not staff or a Founder-approved "Friend".
   ═══════════════════════════════════════════════════════════ */
const Staff = {
  KEY: 'xv_staff_paid',
  on() { try { return localStorage.getItem(this.KEY) === '1'; } catch (e) { return false; } },
  setOn(v) { try { v ? localStorage.setItem(this.KEY, '1') : localStorage.removeItem(this.KEY); } catch (e) {} },
  _sp: null, _rp: null,
  isStaff() {
    if (this._sp) return this._sp;
    return (this._sp = (async () => {
      try {
        const { data: s } = await getSB().auth.getSession();
        const uid = s && s.session && s.session.user && s.session.user.id;
        if (!uid) return false;
        const p = await Auth.getProfile(uid);
        if (p && (p.is_admin || p.role === 'admin' || p.role === 'moderator')) return true;
        // a "Friend"? asked once an hour per user (cached on this device) so normal users cost nothing
        const ck = 'xv_vip_' + uid;
        try { const c = JSON.parse(localStorage.getItem(ck) || 'null'); if (c && Date.now() - c.t < 3600000) return !!c.v; } catch (e) {}
        const tok = s.session.access_token;
        const r = await fetch('/api/staff-paid-links', { method: 'POST', headers: { Authorization: 'Bearer ' + tok } });
        const v = r.ok;
        try { localStorage.setItem(ck, JSON.stringify({ v, t: Date.now() })); } catch (e) {}
        return v;
      } catch (e) { return false; }
    })());
  },
  async active() { return this.on() && await this.isStaff(); },
  rows() {
    if (this._rp) return this._rp;
    return (this._rp = (async () => {
      try {
        const { data: s } = await getSB().auth.getSession();
        const tok = s && s.session && s.session.access_token;
        if (!tok) return [];
        const r = await fetch('/api/staff-paid-links', { method: 'POST', headers: { Authorization: 'Bearer ' + tok } });
        if (!r.ok) return [];
        const j = await r.json();
        return Array.isArray(j.rows) ? j.rows : [];
      } catch (e) { return []; }
    })());
  },
  /* Same answer shape as DB.getMyRequestOverride: movie → one link, TV → the episode-link text. */
  async override(tmdbId, mediaType, seasonNumber) {
    if (!tmdbId || !(await this.active())) return null;
    const all = (await this.rows()).filter(r => String(r.tmdb_id) === String(tmdbId));
    if (!all.length) return null;
    if (mediaType === 'tv') {
      const links = all.filter(r => r.request_type === 'series' || (r.request_type === 'season' && Number(r.season_number) === Number(seasonNumber)))
                       .map(r => r.watch_url).filter(Boolean);
      return links.length ? links.join('\n') : null;
    }
    const m = all.find(r => r.request_type === 'movie');
    return (m && m.watch_url) || null;
  },
  toggle() {
    this.setOn(!this.on());
    location.reload();                      // every page re-reads the access list
  },
};

/* ═══════════════════════════════════════════════════════════
   XOwned — "you own this" marker for Home / Browse / Search popups.
   Purchased copies play ONLY from My Purchases; everywhere else the free version opens.
   This just tells the buyer which titles / seasons they own and where to watch them.
   ═══════════════════════════════════════════════════════════ */
const XOwned = {
  _list: null, _p: null, _tok: 0,
  load() {
    if (this._list) return Promise.resolve(this._list);
    if (this._p) return this._p;
    this._p = (async () => {
      try {
        const { data: s } = await getSB().auth.getSession();
        const uid = s && s.session && s.session.user && s.session.user.id;
        if (!uid) return (this._list = []);
        const { data, error } = await getSB().from('requests')
          .select('tmdb_id, request_type, season_number, watch_url')
          .eq('user_id', uid).eq('payment_status', 'paid').eq('status', 'completed');
        this._list = error ? [] : (data || []);
        if (await Staff.active()) this._list = this._list.concat(await Staff.rows());   // staff: every uploaded paid title counts as "mine"
      } catch (e) { this._list = this._list || []; }
      return this._list;
    })();
    return this._p;
  },
  info(tmdb, type) {
    const rows = (this._list || []).filter(r => String(r.tmdb_id) === String(tmdb));
    if (!rows.length) return null;
    if (type !== 'tv') return rows.some(r => r.request_type === 'movie') ? { movie: true } : null;
    const series = rows.some(r => r.request_type === 'series');
    const seasons = [...new Set(rows.filter(r => r.request_type === 'season').map(r => Number(r.season_number) || 1))].sort((a, b) => a - b);
    return (series || seasons.length) ? { series, seasons } : null;
  },
  owns(tmdb, season) {
    const i = this.info(tmdb, 'tv');
    return !!(i && (i.series || i.seasons.includes(Number(season))));
  },
  /* Which episodes of a season are bought. true = every episode (no per-episode list saved), Set = those episode numbers */
  _eps(tmdb, season) {
    const rows = (this._list || []).filter(r => String(r.tmdb_id) === String(tmdb) && r.request_type !== 'movie');
    const got = new Set(); let all = false;
    rows.forEach(r => {
      const isSeries = r.request_type === 'series';
      if (!isSeries && (Number(r.season_number) || 1) !== Number(season)) return;
      const p = Xwerse.parseEpisodeLinks(r.watch_url || '');
      const mine = p.eps.filter(e => isSeries ? e.season === Number(season) : true);
      if (mine.length) mine.forEach(e => got.add(e.ep)); else if (p.fallback || !p.eps.length) all = true;
    });
    return all ? true : got;
  },
  epOwned(tmdb, season, ep) {
    if (!this.owns(tmdb, season)) return false;
    const e = this._eps(tmdb, season);
    return e === true || e.has(Number(ep));
  },
  epCls(tmdb, season, ep) { return this.epOwned(tmdb, season, ep) ? ' xown-ep' : ''; },
  epTag() { return ''; },      // no text label — purchased episodes are shown by the red theme only
  sfx() { return ''; },
  /* red option inside a season dropdown (attribute string for an <option>) */
  optAttr(tmdb, season) { return this.owns(tmdb, season) ? ' style="background:#8f0710;color:#fff"' : ''; },
  /* the dropdown itself turns red while a purchased season is selected */
  paintSel(sel, tmdb) {
    if (!sel) return;
    this._css();
    const paint = () => sel.classList.toggle('xown-sel', this.owns(tmdb, sel.value));
    if (!sel._xo) { sel._xo = true; sel.addEventListener('change', paint); }
    sel._xoPaint = paint; paint();
  },
  _css() {
    if (document.getElementById('xownCss')) return;
    const st = document.createElement('style'); st.id = 'xownCss';
    const R = '#6e0810';
    st.textContent =
      '.xown-modal{background:' + R + '!important;border-color:#e50914!important;box-shadow:0 0 0 1px rgba(229,9,20,.55),0 24px 80px rgba(0,0,0,.8)!important}' +
      '.xown-modal .modal-hero-grad,.xown-modal .mhg{background:linear-gradient(to top,' + R + ' 0%,transparent 55%)!important}' +
      '.xown-modal .mod-bd-wrap::after{background:linear-gradient(to top,' + R + ' 0%,transparent 100%)!important}' +
      '.xown-ep{background:rgba(229,9,20,.22)!important;box-shadow:inset 3px 0 0 #e50914!important;border-radius:6px}' +
      '.xown-ep:hover{background:rgba(229,9,20,.32)!important}' +
      '.xown-sel{background:#8f0710!important;border-color:#e50914!important;color:#fff!important}' +
      '.xown-sel option{background:#1a1a1a;color:#fff}';   // un-purchased seasons stay plain even while the box itself is red
    document.head.appendChild(st);
  },
  /* Purchased title → the popup itself turns red (same theme as the red card). `playBtn` = the popup's Play button. */
  async mount(playBtn, tmdb, type) {
    this._css();
    document.querySelectorAll('.xown-modal').forEach(n => n.classList.remove('xown-modal'));
    if (!playBtn || !tmdb) return;
    const tok = ++this._tok;
    await this.load();
    if (tok !== this._tok || !playBtn.isConnected) return;
    if (!this.info(tmdb, type)) return;
    const card = playBtn.closest('#modalCard, #modCard');
    if (card) card.classList.add('xown-modal');
  },
};

document.addEventListener('click', function (e) {
  if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey) return;
  const a = e.target.closest && e.target.closest('a[href^="/watch/"]');
  if (!a || a.target === '_blank') return;
  e.preventDefault();
  XPlay.go(a.getAttribute('href'));
});

/* Purchased titles: their cards turn red on every page (Home, Browse, Search, My List …).
   Cards carry data-mk (page registry key); the page's own _get(key) gives the title, we match it to my purchases. */
(function () {
  function css() {
    if (document.getElementById('xownCardCss')) return;
    const st = document.createElement('style'); st.id = 'xownCardCss';
    st.textContent = '.xown-card{background:linear-gradient(180deg,#8f0710 0%,#5e050b 100%)!important;border-color:#e50914!important;box-shadow:0 0 0 1px rgba(229,9,20,.55),0 4px 18px rgba(229,9,20,.28)!important}' +
      '.xc-t10.xown-card{background:none!important;border-color:transparent!important;box-shadow:none!important}.xc-t10.xown-card .xc-t10-img{box-shadow:0 0 0 2px #e50914,0 4px 18px rgba(229,9,20,.45)!important}' +
      '.xown-card .xc-name,.xown-card .cn{color:#fff!important}.xown-card .xc-meta,.xown-card .cm{color:rgba(255,255,255,.78)!important}';
    document.head.appendChild(st);
  }
  let busy = false, again = false;
  async function scan() {
    if (busy) { again = true; return; }
    busy = true;
    try {
      if (typeof _get !== 'function') return;
      await XOwned.load();
      if (!XOwned._list.length) return;
      css();
      document.querySelectorAll('.xc-card[data-mk],.card[data-mk],.xc-cw[data-mk],.xc-t10[data-mk]').forEach(el => {
        if (el.dataset.xo) return;
        let m = null; try { m = _get(el.dataset.mk); } catch (e) {}
        if (!m) return;
        el.dataset.xo = '1';
        const t = m.tmdb_id || (m.type === 'tv' ? m.id : null);
        if (t && XOwned.info(t, m.type === 'tv' ? 'tv' : 'movie')) { el.classList.add('xown-card'); el.title = (el.title ? el.title + ' · ' : '') + 'Purchased'; }
      });
    } catch (e) {} finally { busy = false; if (again) { again = false; setTimeout(scan, 0); } }
  }
  function start() {
    let t = null;
    new MutationObserver(() => { clearTimeout(t); t = setTimeout(scan, 120); }).observe(document.body, { childList: true, subtree: true });
    scan();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();

/* ═══════════════════════════════════════════════════════════
   XTv — TV show helpers shared by Home, Browse and Player
   • remembers, per user and per show, the last episode opened and
     which episodes were opened ("watched" ticks) — stored on this device
     so it works for every show, including ones that are not in our DB
   • knows how many episodes each season has, so "Next Ep" rolls over to
     the next season and disappears after the final episode
   ═══════════════════════════════════════════════════════════ */
const XTv = {
  _uid() {
    try { return (typeof currentUser !== 'undefined' && currentUser && currentUser.id) || 'anon'; } catch (e) { return 'anon'; }
  },
  _key(t) { return 'xv_tv_' + this._uid() + '_' + t; },
  load(t) {
    try { const d = JSON.parse(localStorage.getItem(this._key(t))); if (d && d.seen) return d; } catch (e) {}
    return { seen: {}, last: null };
  },
  _save(t, d) { try { localStorage.setItem(this._key(t), JSON.stringify(d)); } catch (err) {} },

  /* Episode opened: saved on this device at once, then pushed to the user's account
     (table tv_progress) so every device shows the same ticks / "Resume". */
  mark(t, s, e) {
    if (!t) return;
    const d = this.load(t);
    d.seen[s + ':' + e] = 1;
    d.last = { s: +s, e: +e, at: Date.now() };
    this._save(t, d);
    this.pull(t).then(() => this._push(t));      // merge account data first, then push the union
  },

  /* ── account sync ── (all failures are silent: this device's copy keeps working) */
  _pulled: {},
  pull(t) {
    const uid = this._uid();
    if (!t || uid === 'anon') return Promise.resolve();
    const k = uid + ':' + t;
    if (this._pulled[k]) return this._pulled[k];
    this._pulled[k] = (async () => {
      try {
        const { data, error } = await getSB().from('tv_progress')
          .select('last_season,last_episode,last_at,seen')
          .eq('user_id', uid).eq('tmdb_id', t).maybeSingle();
        if (error || !data) return;
        const d = this.load(t);
        Object.assign(d.seen, data.seen || {});
        if (data.last_season && (!d.last || (data.last_at || 0) > (d.last.at || 0))) {
          d.last = { s: +data.last_season, e: +data.last_episode || 1, at: +data.last_at || 0 };
        }
        this._save(t, d);
      } catch (e) {}
    })();
    return this._pulled[k];
  },
  async _push(t) {
    const uid = this._uid();
    if (!t || uid === 'anon') return;
    try {
      const d = this.load(t);
      if (!d.last) return;
      await getSB().from('tv_progress').upsert({
        user_id: uid, tmdb_id: t,
        last_season: d.last.s, last_episode: d.last.e, last_at: d.last.at,
        seen: d.seen, updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id,tmdb_id' });
    } catch (e) {}
  },
  seen(t, s, e) { return !!(t && this.load(t).seen[s + ':' + e]); },
  tid(m) { return m && (m.tmdb_id || (m.type === 'tv' ? m.id : null)) || null; },

  /* Where to resume: the last episode opened on this device, else the
     last season/episode saved in Continue Watching (DB). null = never watched. */
  resume(m) {
    const t = this.tid(m);
    const d = t ? this.load(t) : { last: null };
    if (d.last) return { s: d.last.s, e: d.last.e };
    if (m && (m.lastSeason || m.lastEpisode)) return { s: m.lastSeason || 1, e: m.lastEpisode || 1 };
    return null;
  },

  /* [{ n: seasonNumber, count: episodeCount }] sorted, specials (season 0) excluded. null if unknown. */
  async seasons(tmdbId) {
    if (!tmdbId) return null;
    const ck = 'xv_seas_' + tmdbId;
    try { const c = JSON.parse(sessionStorage.getItem(ck)); if (c && c.length) return c; } catch (e) {}
    try {
      const d = await TMDB.tvDetails(tmdbId);
      const list = ((d && d.seasons) || []).filter(x => x.season_number > 0 && x.episode_count > 0)
        .map(x => ({ n: x.season_number, count: x.episode_count })).sort((a, b) => a.n - b.n);
      if (list.length) { try { sessionStorage.setItem(ck, JSON.stringify(list)); } catch (e) {} return list; }
    } catch (e) {}
    return null;
  },

  /* The episode after (s, e): same season, or episode 1 of the next season, or null after the very last one.
     If season data can't be loaded it falls back to e + 1. */
  async next(tmdbId, s, e) {
    const list = await this.seasons(tmdbId);
    if (!list) return { s: +s, e: +e + 1, guess: true };
    const cur = list.find(x => x.n === +s);
    if (cur && +e < cur.count) return { s: +s, e: +e + 1 };
    const nxt = list.find(x => x.n > +s);
    return nxt ? { s: nxt.n, e: 1 } : null;
  },

  /* ── Info-popup extras: show status / next air date, cast, "More like this" ──
     details = TMDB tvDetails() result. Returns an HTML string.
     The page must define window.xvOpenSimilar(item) to open a title. */
  _sim: [],
  _esc(x) { return String(x == null ? '' : x).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); },
  _css() {
    if (document.getElementById('xtv-css')) return;
    const st = document.createElement('style');
    st.id = 'xtv-css';
    st.textContent = `
      .xtv-x{margin-top:20px;border-top:1px solid rgba(255,255,255,.08);padding-top:16px}
      .xtv-st{display:inline-flex;align-items:center;gap:8px;font-size:.8rem;font-weight:600;color:#fff;background:rgba(255,255,255,.07);border-radius:6px;padding:7px 11px;margin-bottom:12px}
      .xtv-dot{width:8px;height:8px;border-radius:50%;background:#46d369;flex-shrink:0}
      .xtv-dot.end{background:#8a8a8a}
      .xtv-cast{font-size:.8rem;color:rgba(255,255,255,.62);line-height:1.5;margin-bottom:14px}
      .xtv-cast b{color:rgba(255,255,255,.9);font-weight:600}
      .xtv-h{font-size:.9rem;font-weight:700;color:#fff;margin-bottom:10px}
      .xtv-sim{display:grid;grid-template-columns:repeat(auto-fill,minmax(92px,1fr));gap:8px}
      .xtv-sim img{width:100%;aspect-ratio:2/3;object-fit:cover;border-radius:5px;background:#222;cursor:pointer;display:block;transition:transform .15s}
      .xtv-sim img:hover{transform:scale(1.04)}
      .ep-seen{color:#46d369;font-size:.7rem;font-weight:700;flex-shrink:0}
      .ep-item.ep-cur{background:rgba(229,9,20,.12);border-color:rgba(229,9,20,.4)}
    `;
    document.head.appendChild(st);
  },
  extras(d) {
    this._css();
    this._sim = [];
    if (!d) return '';
    let h = '';
    // status / next episode
    const nx = d.next_episode_to_air;
    let st = '';
    if (nx && nx.air_date) {
      const when = new Date(nx.air_date + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
      st = '<span class="xtv-dot"></span>Ongoing · Next episode S' + nx.season_number + ' E' + nx.episode_number + ' airs ' + when;
    } else if (d.status === 'Returning Series') {
      st = '<span class="xtv-dot"></span>Ongoing · New episodes expected';
    } else if (d.status === 'Ended' || d.status === 'Canceled') {
      st = '<span class="xtv-dot end"></span>' + (d.status === 'Canceled' ? 'Cancelled' : 'Series ended');
    }
    if (st) h += '<div class="xtv-st">' + st + '</div>';
    // cast
    const cast = ((d.credits && d.credits.cast) || []).slice(0, 8).map(c => this._esc(c.name)).filter(Boolean);
    if (cast.length) h += '<div class="xtv-cast"><b>Starring:</b> ' + cast.join(', ') + '</div>';
    // similar
    const sim = ((d.similar && d.similar.results) || []).filter(x => x.poster_path).slice(0, 9);
    if (sim.length) {
      this._sim = sim.map(x => TMDB.normalize(Object.assign({ media_type: 'tv' }, x)));
      h += '<div class="xtv-h">More like this</div><div class="xtv-sim">'
        + this._sim.map((m, i) => '<img src="' + this._esc(m.poster_url) + '" alt="' + this._esc(m.title) + '" title="' + this._esc(m.title) + '" loading="lazy" onclick="XTv.openSimilar(' + i + ')">').join('')
        + '</div>';
    }
    return h ? '<div class="xtv-x">' + h + '</div>' : '';
  },
  openSimilar(i) {
    const m = this._sim[i];
    if (m && typeof window.xvOpenSimilar === 'function') window.xvOpenSimilar(m);
  },
};

// ─────────────────────────────────────────────────────────
//  PASSWORD STRENGTH METER
//  Attach to any password <input> — shows a 3-bar weak/medium/
//  strong indicator underneath as the user types. Used on the
//  signup form (index.html) and Settings → Change Password.
//
//  Usage:  PwdMeter.attach(document.getElementById('suPass'));
// ─────────────────────────────────────────────────────────
const PwdMeter = {
  _injected: false,

  injectStyles() {
    if (PwdMeter._injected) return;
    PwdMeter._injected = true;
    const s = document.createElement('style');
    s.id = 'pwdmeter-styles';
    s.textContent = `
.pwm{margin:6px 2px 2px;display:none}
.pwm-bars{display:flex;gap:4px;margin-bottom:5px}
.pwm-bar{height:4px;flex:1;border-radius:2px;background:rgba(255,255,255,.14);transition:background .25s ease}
.pwm-bar.on.weak{background:#E50914}
.pwm-bar.on.medium{background:#f5a623}
.pwm-bar.on.strong{background:#2ecc71}
.pwm-label{font-size:.7rem;font-weight:600;letter-spacing:.2px}
.pwm-label.weak{color:#E50914}
.pwm-label.medium{color:#f5a623}
.pwm-label.strong{color:#2ecc71}
    `;
    document.head.appendChild(s);
  },

  // 0 = empty, 1 = weak, 2 = medium, 3 = strong
  _score(pwd) {
    if (!pwd) return 0;
    let pts = 0;
    if (pwd.length >= 6)  pts++;
    if (pwd.length >= 10) pts++;
    if (pwd.length >= 14) pts++;
    if (/[a-z]/.test(pwd) && /[A-Z]/.test(pwd)) pts++;
    if (/[0-9]/.test(pwd)) pts++;
    if (/[^A-Za-z0-9]/.test(pwd)) pts++;
    if (pts <= 2) return 1;
    if (pts <= 4) return 2;
    return 3;
  },

  attach(input) {
    if (!input || input._pwmAttached) return;
    input._pwmAttached = true;
    PwdMeter.injectStyles();

    const wrap = document.createElement('div');
    wrap.className = 'pwm';
    wrap.innerHTML = `
      <div class="pwm-bars">
        <div class="pwm-bar" data-i="1"></div>
        <div class="pwm-bar" data-i="2"></div>
        <div class="pwm-bar" data-i="3"></div>
      </div>
      <div class="pwm-label"></div>`;
    // Netflix-style floating-label inputs (index.html's `.field`) position
    // the <label> absolutely and center it using the wrapper's height —
    // inserting the meter directly after the input would grow that
    // wrapper's height as the meter toggles and throw the label off.
    // Insert after the whole `.field` wrapper instead when present.
    const anchor = input.closest('.field') || input;
    anchor.insertAdjacentElement('afterend', wrap);

    const bars  = wrap.querySelectorAll('.pwm-bar');
    const label = wrap.querySelector('.pwm-label');
    const levels = {
      1: ['weak',   'Weak password'],
      2: ['medium', 'Medium strength'],
      3: ['strong', 'Strong password'],
    };

    const update = () => {
      const score = PwdMeter._score(input.value);
      if (score === 0) { wrap.style.display = 'none'; return; }
      wrap.style.display = 'block';
      const [cls, text] = levels[score];
      bars.forEach((b, idx) => { b.className = 'pwm-bar' + (idx < score ? ` on ${cls}` : ''); });
      label.className = 'pwm-label ' + cls;
      label.textContent = text;
    };

    input.addEventListener('input', update);
    update();
  },
};

// ─────────────────────────────────────────────────────────
//  SERVICE WORKER UPDATE HANDLER
//  When a new service worker activates, reload the page so
//  fresh files (including this config) are used immediately.
//  Prevents "XvNotif is not defined" from stale SW cache.
// ─────────────────────────────────────────────────────────
if ('serviceWorker' in navigator) {
  var _xvSwRefreshing = !navigator.serviceWorker.controller;   // first-ever install: nothing stale to refresh
  navigator.serviceWorker.addEventListener('controllerchange', function() {
    if (!_xvSwRefreshing) {
      _xvSwRefreshing = true;
      window.location.reload();
    }
  });
}

/* ═══════════════════════════════════════════════════════════════════════════
   XInstall — "Install the app" (PWA). Captures the browser's install prompt, offers a button anywhere
   (XInstall.prompt()), a gentle banner on /Home, and iPhone / other-browser instructions.
   ═══════════════════════════════════════════════════════════════════════════ */
const XInstall = {
  _evt: null, _cbs: [],
  isStandalone() { try { return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true; } catch (e) { return false; } },
  isIOS() { return /iphone|ipad|ipod/i.test(navigator.userAgent) && !window.MSStream; },
  canPrompt() { return !!this._evt && !this.isStandalone(); },
  onChange(cb) { this._cbs.push(cb); try { cb(); } catch (e) {} },
  _fire() { this._cbs.forEach(f => { try { f(); } catch (e) {} }); },
  _wait(ms) { return new Promise(res => { if (this._evt) return res(); const t = setTimeout(done, ms); const cb = () => { if (this._evt) done(); }; function done() { clearTimeout(t); res(); } this._cbs.push(cb); }); },
  async prompt() {
    if (!this._evt && !this.isStandalone() && !this.isIOS()) await this._wait(2500);   // Chrome may still be deciding
    if (this._evt) { const e = this._evt; this._evt = null; this._fire(); try { e.prompt(); await e.userChoice; } catch (x) {} return; }
    this.help();
  },
  // find out WHY the browser did not offer the install prompt
  async diagnose() {
    const out = [];
    try {
      if (this.isStandalone()) return ['You are already using the installed app.'];
      if (!window.isSecureContext) out.push('Page is not on HTTPS.');
      const ua = navigator.userAgent;
      if (/FBAN|FBAV|Instagram|Line\/|; wv\)|WhatsApp|Snapchat|GSA\//i.test(ua)) out.push('You are in an in-app browser (Instagram / WhatsApp / Google app…). Open the link in <b>Chrome</b>.');
      else if (/Firefox\//i.test(ua) && !/Android/i.test(ua)) out.push('Firefox on desktop cannot install web apps. Use Chrome or Edge.');
      else if (/Safari/i.test(ua) && !/Chrome|Chromium|CriOS|Edg|SamsungBrowser|OPR/i.test(ua) && !this.isIOS()) out.push('Safari on Mac cannot show an install button — use Chrome / Edge, or Safari → File → Add to Dock.');
      if (navigator.getInstalledRelatedApps) { try { const a = await navigator.getInstalledRelatedApps(); if (a && a.length) out.push('The app seems to be installed already — look for “XwerseMovies” on your home screen / app drawer, or tap ⋮ → <b>Open in app</b>.'); } catch (e) {} }
      let man = null;
      try { const r = await fetch('/manifest.json', { cache: 'no-store' }); if (!r.ok) out.push('manifest.json not reachable (' + r.status + ').'); else man = await r.json(); } catch (e) { out.push('manifest.json could not be loaded.'); }
      if (man) {
        for (const ic of (man.icons || [])) { try { const r = await fetch(ic.src, { cache: 'no-store' }); if (!r.ok) out.push('Icon missing on the server: <code>' + ic.src + '</code> (' + r.status + ') — upload the <b>icons</b> folder.'); } catch (e) { out.push('Icon not loadable: ' + ic.src); } }
      }
      if ('serviceWorker' in navigator) { try { const reg = await navigator.serviceWorker.getRegistration(); if (!reg) out.push('Service worker is not registered yet — reload once and wait 10 seconds.'); } catch (e) {} } else out.push('This browser has no service-worker support.');
      if (!out.length) out.push('Everything on our side is fine. Chrome only offers the install prompt after you have used the site for a short while, and it stays silent for weeks if the prompt was dismissed earlier. Use the browser menu (⋮) → <b>Install app</b> / <b>Add to Home screen</b>.');
    } catch (e) { out.push('Menu (⋮) → Install app / Add to Home screen.'); }
    return out;
  },
  help() {
    const old = document.getElementById('xvInstHelp'); if (old) old.remove();
    const ios = this.isIOS();
    const steps = ios
      ? 'Tap the <b>Share</b> button (square with an arrow) in Safari → <b>Add to Home Screen</b> → <b>Add</b>.'
      : 'Open the browser menu (⋮) → <b>Install app</b> or <b>Add to Home screen</b>.';
    const d = document.createElement('div'); d.id = 'xvInstHelp';
    d.style.cssText = 'position:fixed;inset:0;z-index:100000;background:rgba(0,0,0,.7);display:flex;align-items:center;justify-content:center;padding:20px';
    d.innerHTML = '<div style="background:#181818;color:#fff;border-radius:14px;max-width:380px;width:100%;padding:22px;font-family:Barlow,Arial,sans-serif;line-height:1.6;max-height:90vh;overflow:auto"><div style="font-size:1.1rem;font-weight:700;margin-bottom:8px">📲 Install XwerseMovies</div><div style="font-size:.92rem;color:#ccc">' + steps + '</div><div id="xvInstWhy" style="font-size:.8rem;color:#f5a623;margin-top:12px"></div><button style="margin-top:16px;background:#E50914;color:#fff;border:0;border-radius:6px;padding:10px 22px;font-weight:700;cursor:pointer">Got it</button></div>';
    d.onclick = (e) => { if (e.target === d || e.target.tagName === 'BUTTON') d.remove(); };
    document.body.appendChild(d);
    if (!ios) this.diagnose().then(list => { const w = document.getElementById('xvInstWhy'); if (w) w.innerHTML = '<b>Why no automatic install?</b><br>• ' + list.join('<br>• '); });
  },
  _banner() {
    try {
      if (this.isStandalone() || !/^\/(Home)?$|XwerseMovies_Home/.test(location.pathname) || location.pathname === '/') return;
      if (document.getElementById('xvInstBar')) return;
      const t = parseInt(localStorage.getItem('xv_inst_dismiss') || '0', 10);
      if (t && Date.now() - t < 14 * 86400000) return;
      if (!this._evt && !this.isIOS()) return;
      const b = document.createElement('div'); b.id = 'xvInstBar';
      b.style.cssText = 'position:fixed;left:12px;right:12px;bottom:76px;z-index:9000;background:#1c1c1c;border:1px solid rgba(255,255,255,.12);border-radius:12px;padding:12px 14px;display:flex;align-items:center;gap:12px;box-shadow:0 8px 30px rgba(0,0,0,.5);font-family:Barlow,Arial,sans-serif;max-width:520px;margin:0 auto';
      b.innerHTML = '<img src="/icons/icon-192.png" width="42" height="42" style="border-radius:10px" alt=""><div style="flex:1;min-width:0"><div style="color:#fff;font-weight:700;font-size:.92rem">Install XwerseMovies</div><div style="color:#aaa;font-size:.76rem">Full-screen app on your home screen</div></div><button id="xvInstGo" style="background:#E50914;color:#fff;border:0;border-radius:6px;padding:8px 16px;font-weight:700;cursor:pointer">Install</button><button id="xvInstX" aria-label="Close" style="background:none;border:0;color:#999;font-size:1.1rem;cursor:pointer">✕</button>';
      document.body.appendChild(b);
      document.getElementById('xvInstGo').onclick = () => { b.remove(); XInstall.prompt(); };
      document.getElementById('xvInstX').onclick = () => { b.remove(); try { localStorage.setItem('xv_inst_dismiss', String(Date.now())); } catch (e) {} };
    } catch (e) {}
  },
};
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); XInstall._evt = e; XInstall._fire(); setTimeout(() => XInstall._banner(), 6000); });
window.addEventListener('appinstalled', () => { XInstall._evt = null; XInstall._fire(); const b = document.getElementById('xvInstBar'); if (b) b.remove(); });
window.addEventListener('load', () => { if (XInstall.isIOS()) setTimeout(() => XInstall._banner(), 8000); });
window.XInstall = XInstall;

/* Netflix-style icon set (replaces emoji everywhere) — see xwerse-icons.js */
(function () { try { var s = document.createElement('script'); s.src = '/xwerse-icons.js?v=1'; s.defer = true; document.head.appendChild(s); } catch (e) {} })();
