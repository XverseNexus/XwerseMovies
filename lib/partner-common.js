// lib/partner-common.js — helpers shared by api/partner.js and api/partner-admin.js
const crypto = require('crypto');

const URL_  = () => process.env.SUPABASE_URL;
const KEY_  = () => process.env.SUPABASE_SERVICE_ROLE_KEY;
const hdr   = (extra) => ({ apikey: KEY_(), Authorization: `Bearer ${KEY_()}`, 'Content-Type': 'application/json', ...(extra || {}) });

// REST call to Supabase with the service-role key. → { ok, status, data }
async function sb(path, { method = 'GET', body, prefer } = {}) {
  const r = await fetch(`${URL_()}/rest/v1/${path}`, {
    method,
    headers: hdr(prefer ? { Prefer: prefer } : undefined),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data = null;
  const txt = await r.text();
  if (txt) { try { data = JSON.parse(txt); } catch (e) { data = txt; } }
  return { ok: r.ok, status: r.status, data };
}

// Supabase returns max 1000 rows per request → page through.
// STRICT: a failed page throws (never return a partial list — it would silently change money maths).
// `order` = a stable unique sort key (offset paging without it can repeat/skip rows).
async function sbAll(path, maxRows = 30000, order) {
  if (order && !/[?&]order=/.test(path)) path += (path.includes('?') ? '&' : '?') + 'order=' + order;
  const out = [];
  for (let off = 0; off < maxRows; off += 1000) {
    const r = await sb(`${path}${path.includes('?') ? '&' : '?'}limit=1000&offset=${off}`);
    if (!r.ok || !Array.isArray(r.data)) throw new Error('db_read_failed:' + r.status);
    out.push(...r.data);
    if (r.data.length < 1000) break;
  }
  return out;
}

// Who is calling? → { id, email, verified } or null
const _uc = new Map();   // token -> { u, exp }  (only used by READ-only dashboard calls, 30 s)
async function getUser(req, opts) {
  const h = req.headers['authorization'] || '';
  const token = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  if (!token) return null;
  const useCache = !!(opts && opts.cache);
  if (useCache) { const c = _uc.get(token); if (c && c.exp > Date.now()) return c.u; }
  const u = await _getUser(token);
  if (useCache && u) { if (_uc.size > 500) _uc.clear(); _uc.set(token, { u, exp: Date.now() + 30000 }); }
  return u;
}
async function _getUser(token) {
  const r = await fetch(`${URL_()}/auth/v1/user`, { headers: { apikey: KEY_(), Authorization: `Bearer ${token}` } });
  if (!r.ok) return null;
  const u = await r.json();
  if (!u?.id) return null;
  return { id: u.id, email: u.email || '', verified: !!(u.email_confirmed_at || u.confirmed_at), created_at: u.created_at || null };
}

async function isStaff(userId) {
  const r = await sb(`profiles?id=eq.${encodeURIComponent(userId)}&select=is_admin,role`);
  const me = Array.isArray(r.data) ? r.data[0] : null;
  return !!(me && (me.is_admin === true || me.role === 'admin' || me.role === 'moderator'));
}

// 'admin' | 'moderator' | null
async function staffRole(userId) {
  const r = await sb(`profiles?id=eq.${encodeURIComponent(userId)}&select=is_admin,role`);
  const me = Array.isArray(r.data) ? r.data[0] : null;
  if (!me) return null;
  if (me.is_admin === true || me.role === 'admin') return 'admin';
  return me.role === 'moderator' ? 'moderator' : null;
}

// ── Staff access toggles ────────────────────────────────────────────────────────────────────────
// Founder (= is_admin / role 'admin') always has everything. Everyone else is a 'moderator' row in profiles
// plus a staff_perms row (post + toggles) that the Founder edits.
const PERM_KEYS = ['content', 'export', 'requests', 'refund', 'delete_order', 'partner', 'settle', 'payouts', 'settings', 'notify', 'mail', 'alerts', 'staff'];
const _on = (list) => { const o = {}; PERM_KEYS.forEach(k => { o[k] = list.includes(k); }); return o; };
const PRESETS = {
  ceo:       _on(['content', 'export', 'requests', 'refund', 'partner', 'settle', 'payouts', 'settings', 'notify', 'mail', 'alerts', 'staff']),
  moderator: _on(['content']),   // new movies / series + embed links only
  agent:     _on(['requests']),   // "Access Agent": friends who only give paid access
};
const ALL_ON = _on(PERM_KEYS);

// → { role:'admin'|'moderator', post, perms:{key:bool} } or null (not staff). Never throws.
async function staffAccess(userId) {
  const role = await staffRole(userId);
  if (!role) return null;
  if (role === 'admin') return { role, post: 'founder', perms: { ...ALL_ON } };
  let post = 'moderator', perms = { ...PRESETS.moderator };
  try {
    const r = await sb(`partner_settings?key=eq.${encodeURIComponent('staff:' + userId)}&select=value`);
    const row = Array.isArray(r.data) && r.data[0] ? r.data[0].value : null;
    if (row) {
      post = PRESETS[row.post] ? row.post : 'moderator';
      perms = { ...PRESETS[post], ...(row.perms || {}) };   // keys added later (not saved yet) follow the post's recommendation
      PERM_KEYS.forEach(k => { perms[k] = perms[k] === true; });
    }
  } catch (e) { /* table missing → default Moderator preset */ }
  return { role, post, perms };
}

// "Friend" post: a normal user (NOT staff, no admin panel) who may switch on "Paid access" on the site.
async function isVip(userId) {
  try { const r = await sb(`partner_settings?key=eq.${encodeURIComponent('vip:' + userId)}&select=value`); return !!(Array.isArray(r.data) && r.data[0]); }
  catch (e) { return false; }
}

const clientIp = (req) => {
  const xf = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  let ip = xf || String(req.headers['x-real-ip'] || '') || (req.socket && req.socket.remoteAddress) || '';
  ip = ip.replace(/^::ffff:/i, '');
  // IPv6: one home connection hands out many addresses (privacy extensions) → count the whole /64 as one
  if (ip.includes(':')) {
    const parts = ip.split('::')[0].split(':');
    ip = parts.slice(0, 4).join(':') + '::/64';
  }
  return ip;
};
const hashIp = (ip) => crypto.createHash('sha256').update((process.env.IP_HASH_SALT || KEY_() || 'x') + '|' + ip).digest('hex').slice(0, 32);
const country = (req) => String(req.headers['x-vercel-ip-country'] || '').toUpperCase().slice(0, 2) || null;
const utcDay = (d = new Date()) => d.toISOString().slice(0, 10);

// VPN / proxy / Tor / datacenter check (ipapi.is, free key = 1000 lookups per day). Cached 24h per IP hash.
// No key set → { checked:false } and nothing is blocked.
async function vpnCheck(ip, ipHash) {
  const key = process.env.IPAPI_KEY;
  if (!key || !ip) return { checked: false, vpn: false };
  const cached = await sb(`ip_checks?ip_hash=eq.${ipHash}&select=vpn,checked_at`);
  const c = Array.isArray(cached.data) ? cached.data[0] : null;
  if (c && Date.now() - new Date(c.checked_at).getTime() < 24 * 3600 * 1000) return { checked: true, vpn: !!c.vpn };
  try {
    const r = await fetch(`https://api.ipapi.is/?q=${encodeURIComponent(ip)}&key=${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(3500) });
    if (!r.ok) return { checked: false, vpn: false };
    const d = await r.json();
    const vpn = !!(d.is_vpn || d.is_proxy || d.is_tor || d.is_datacenter);
    await sb('ip_checks?on_conflict=ip_hash', { method: 'POST', body: { ip_hash: ipHash, vpn, checked_at: new Date().toISOString() }, prefer: 'resolution=merge-duplicates' });
    return { checked: true, vpn };
  } catch (e) { return { checked: false, vpn: false }; }
}

// Which titles can earn? AUTOMATIC: every ACTIVE movie uploaded in the admin panel whose own video link is a free
// VOE one (host contains a word from `hosts`, default ["voe"]). partner_titles is only an override
// (enabled=false → switched off, enabled=true → extra title allowed).
const _pc = { k: '', exp: 0, v: null, p: null };
function clearCaches() { _pc.exp = 0; _pc.v = null; _pc.p = null; _uc.clear(); }
// cached 60 s per warm server (the dashboard calls this on every open; it pages the whole movies table)
async function promotable(hosts, opts) {
  if (opts && opts.fresh) return _promotable(hosts);      // admin / money paths never use the cache
  const key = JSON.stringify(hosts || null);
  if (_pc.v && _pc.k === key && _pc.exp > Date.now()) return _pc.v;
  if (_pc.p && _pc.k === key) return _pc.p;               // a call is already running → share it
  _pc.k = key;
  const run = _promotable(hosts).then(v => { _pc.v = v; _pc.exp = Date.now() + 60000; _pc.p = null; return v; }, e => { _pc.p = null; throw e; });
  _pc.p = run; return run;
}
async function _promotable(hosts) {
  const words = (Array.isArray(hosts) && hosts.length ? hosts : ['voe']).map(x => String(x).toLowerCase());
  const [ms, ov] = await Promise.all([
    sbAll('movies?select=tmdb_id,type,embed_url,ep_links,status,title&tmdb_id=not.is.null', 20000, 'id.asc'),
    sbAll('partner_titles?select=tmdb_id,media_type,enabled,created_at', 2000, 'tmdb_id.asc,media_type.asc'),
  ]);
  const set = new Map();   // 'movie:123' -> { tmdb_id, media_type, auto, enabled }
  for (const m of ms) {
    if (m.status && m.status !== 'active') continue;
    const type = m.type === 'tv' ? 'tv' : 'movie';
    if (type === 'tv') {
      // Series: promotable when the whole-show link or at least one per-episode link ("S1E2 https://voe.sx/e/xx") is on our free host.
      const urls = (String(m.ep_links || '') + '\n' + String(m.embed_url || '')).match(/https?:\/\/[^\s"'<>]+/gi) || [];
      const ok = urls.some(u => {
        if (/\.(m3u8|mp4|webm)(\?|#|$)/i.test(u)) return false;
        try { const h = new URL(u).hostname.toLowerCase(); return words.some(w => h.includes(w)); } catch (e) { return false; }
      });
      if (!ok) continue;
      set.set(type + ':' + m.tmdb_id, { tmdb_id: m.tmdb_id, media_type: type, title: m.title || '', auto: true, enabled: true });
      continue;
    }
    let host = ''; try { host = new URL(String(m.embed_url || '').trim()).hostname.toLowerCase(); } catch (e) { continue; }
    if (/\.(m3u8|mp4|webm)(\?|#|$)/i.test(m.embed_url)) continue;
    if (!words.some(w => host.includes(w))) continue;
    set.set(type + ':' + m.tmdb_id, { tmdb_id: m.tmdb_id, media_type: type, title: m.title || '', auto: true, enabled: true });
  }
  for (const o of ov) {
    const k = o.media_type + ':' + o.tmdb_id, cur = set.get(k);
    if (o.enabled) set.set(k, { tmdb_id: o.tmdb_id, media_type: o.media_type, title: cur ? cur.title : '', auto: !!cur, enabled: true, manual: true });
    else set.set(k, { tmdb_id: o.tmdb_id, media_type: o.media_type, title: cur ? cur.title : '', auto: !!cur, enabled: false, manual: true });
  }
  return set;
}

// Does this counted view earn Voe money? Films: the title is on our free host. Series: the played EPISODE must itself have
// been served from a promo host (other episodes may fall back to the open web player, which pays nothing).
function viewEligible(prom, hosts, r) {
  const t = prom.get((r.media_type === 'tv' ? 'tv' : 'movie') + ':' + r.tmdb_id);
  if (!(t && t.enabled)) return false;
  if (r.media_type !== 'tv') return true;
  const words = (Array.isArray(hosts) && hosts.length ? hosts : ['voe']).map(x => String(x).toLowerCase());
  const h = String(r.host || '').toLowerCase();
  return !!h && words.some(w => h.includes(w));
}

module.exports = { isVip, PERM_KEYS, PRESETS, staffAccess, clearCaches, promotable, viewEligible, sb, sbAll, getUser, isStaff, staffRole, clientIp, hashIp, country, utcDay, vpnCheck };
