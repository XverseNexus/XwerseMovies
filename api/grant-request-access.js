// ═══════════════════════════════════════════════════════════
//  POST /api/grant-request-access        (admin / moderator only)
//
//  One call that finishes a paid request from the Admin panel:
//    action: "grant"  → saves the watch link(s), marks the request
//                       'completed' and notifies the user.
//    action: "reject" → marks the request 'rejected' and notifies the
//                       user that a refund is on its way.
//    action: "delete" → ADMIN ONLY. Permanently removes the request (used for
//                       test orders). The buyer loses access to it. With
//                       clear_embed:true the title's saved paid link is
//                       removed too, so a later buyer is not auto-granted it.
//
//  Runs server-side with the service-role key because inserting a
//  notification FOR ANOTHER USER is (rightly) blocked by RLS from the
//  browser. Same auth pattern as api/notify-new-movie.js.
//
//  Required env vars: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
// ═══════════════════════════════════════════════════════════

// One link per line, optionally prefixed with an episode tag (S1E2 / E2 / 2).
function validWatchLinks(text) {
  const lines = String(text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (!lines.length) return false;
  return lines.every(l =>
    /^https:\/\/\S+$/i.test(l) ||
    /^(?:S\d+\s*[ ._-]?)?E?\d+\s*[:=\s-]\s*https:\/\/\S+$/i.test(l)
  );
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const SUPABASE_URL = process.env.SUPABASE_URL;
  const SERVICE_KEY  = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!SUPABASE_URL || !SERVICE_KEY) {
    console.error('grant-request-access: missing Supabase env vars');
    return res.status(500).json({ error: 'Server not configured' });
  }
  const H = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' };

  try {
    // ── AUTH: admin / moderator only ──
    const authHeader = req.headers['authorization'] || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) return res.status(401).json({ error: 'Login required' });

    const uRes = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${token}` } });
    if (!uRes.ok) return res.status(401).json({ error: 'Invalid session' });
    const caller = await uRes.json();
    if (!caller?.id) return res.status(401).json({ error: 'Invalid session' });

    const rRes = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(caller.id)}&select=is_admin,role`, { headers: H });
    const rRows = rRes.ok ? await rRes.json() : [];
    const me = Array.isArray(rRows) ? rRows[0] : null;
    if (!(me && (me.is_admin === true || me.role === 'admin' || me.role === 'moderator'))) {
      return res.status(403).json({ error: 'Admins only' });
    }
    const A = await require('../lib/partner-common').staffAccess(caller.id);
    if (!A || !A.perms.requests) return res.status(403).json({ error: 'You do not have access to orders. Ask the Founder to turn it on.' });

    // ── Input ──
    const { id, action, watch_url } = req.body || {};
    const why = ['better', 'audio', 'fixed', 'episodes'].includes((req.body || {}).why) ? req.body.why : '';   // reason for a link UPDATE (staff picks it)
    if (!id || !/^[0-9a-f-]{8,}$/i.test(String(id))) return res.status(400).json({ error: 'Invalid request id' });
    if (action !== 'grant' && action !== 'reject' && action !== 'delete') return res.status(400).json({ error: 'Invalid action' });

    const gRes = await fetch(`${SUPABASE_URL}/rest/v1/requests?id=eq.${encodeURIComponent(id)}&select=*`, { headers: H });
    const gRows = gRes.ok ? await gRes.json() : [];
    const row = Array.isArray(gRows) ? gRows[0] : null;
    if (!row) return res.status(404).json({ error: 'Request not found' });
    if (action !== 'delete' && row.payment_status !== 'paid') return res.status(400).json({ error: 'This request is not paid' });

    if (action === 'delete') {
      if (!A.perms.delete_order) return res.status(403).json({ error: 'You cannot delete orders. Ask the Founder to turn it on.' });
      let cleared = 0;
      if (req.body.clear_embed === true && row.tmdb_id) {
        // find the title's row in `movies`, then remove its saved paid link (movie_paid_embeds)
        const mt = row.request_type === 'movie' ? 'movie' : 'tv';
        const mv = await fetch(`${SUPABASE_URL}/rest/v1/movies?tmdb_id=eq.${encodeURIComponent(row.tmdb_id)}&type=eq.${mt}&select=id`, { headers: H });
        const mrows = mv.ok ? await mv.json() : [];
        for (const m of (Array.isArray(mrows) ? mrows : [])) {
          const d = await fetch(`${SUPABASE_URL}/rest/v1/movie_paid_embeds?movie_id=eq.${m.id}`, { method: 'DELETE', headers: { ...H, Prefer: 'return=representation' } });
          if (d.ok) { const r = await d.json().catch(() => []); cleared += Array.isArray(r) ? r.length : 0; }
        }
      }
      const del = await fetch(`${SUPABASE_URL}/rest/v1/requests?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE', headers: H });
      if (!del.ok) {
        console.error('grant-request-access: delete failed', del.status, (await del.text()).slice(0, 200));
        return res.status(500).json({ error: 'Could not delete the request' });
      }
      // other buyers of the same title (they keep their own access) — so the admin knows
      let others = 0;
      if (row.tmdb_id) {
        const o = await fetch(`${SUPABASE_URL}/rest/v1/requests?tmdb_id=eq.${encodeURIComponent(row.tmdb_id)}&payment_status=eq.paid&select=id&limit=200`, { headers: H });
        const orows = o.ok ? await o.json() : [];
        others = Array.isArray(orows) ? orows.length : 0;
      }
      return res.status(200).json({ success: true, deleted: true, cleared_embeds: cleared, other_orders: others });
    }

    let patch, notif, updateWhy = '';
    if (action === 'grant') {
      if (!validWatchLinks(watch_url)) {
        return res.status(400).json({ error: 'Invalid watch link(s). Use https:// links, one per line (E1 https://… for episodes).' });
      }
      patch = { watch_url: String(watch_url).split(/\r?\n/).map(l => l.trim()).filter(Boolean).join('\n'), status: 'completed' };
      // Only notify the first time access is given (not on later link edits)
      if (row.status !== 'completed') {
        notif = {
          title: 'Your request is ready',
          body: `"${row.title}" is ready to watch. Open My Purchases and tap Watch Now.`,
        };
      } else if (why && patch.watch_url !== String(row.watch_url || '').trim()) {
        // a real LINK UPDATE with a reason picked by staff → tell the buyer what improved (same wording as the e-mail)
        updateWhy = why;
        const U = require('../lib/mailer').updateCopy(why, row.title);
        notif = { title: U.head, body: U.line };
      }
    } else {
      if (!A.perms.refund) return res.status(403).json({ error: 'You cannot reject / refund orders. Ask the Founder to turn it on.' });
      patch = { status: 'rejected' };
      notif = {
        title: 'Request could not be fulfilled',
        body: `Sorry, we couldn't arrange "${row.title}". Your payment of ₹${row.price} will be refunded to the original payment method within 5–7 business days.`,
      };
    }

    const pRes = await fetch(`${SUPABASE_URL}/rest/v1/requests?id=eq.${encodeURIComponent(id)}`, {
      method: 'PATCH', headers: H, body: JSON.stringify(patch),
    });
    if (!pRes.ok) {
      console.error('grant-request-access: update failed', await pRes.text());
      return res.status(500).json({ error: 'Could not update the request' });
    }

    if (notif) {
      await fetch(`${SUPABASE_URL}/rest/v1/notifications`, {
        method: 'POST',
        headers: { ...H, Prefer: 'return=minimal' },
        body: JSON.stringify([{ user_id: row.user_id, ...notif, image_url: row.poster_url || null, is_read: false }]),
      }).catch(e => console.error('grant-request-access: notification failed (non-fatal)', e));
    }

    // E-mail the buyer (first time access is given, or a link update with a reason). Best effort: never blocks or fails the grant.
    let emailed = false;
    if (action === 'grant' && notif) {
      try {
        const M = require('../lib/mailer');
        if (M.configured()) {
          let to = row.user_email, name = '';
          const pr = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(row.user_id)}&select=name,email`, { headers: H });
          const pj = pr.ok ? await pr.json() : [];
          if (Array.isArray(pj) && pj[0]) { to = to || pj[0].email; name = String(pj[0].name || '').split(' ')[0]; }
          if (to) {
            const mailBody = updateWhy ? M.updateMail({ name, title: row.title, why: updateWhy }) : M.accessMail({ name, title: row.title });
            const r = await Promise.race([M.sendBatch([{ kind: updateWhy ? 'access_updated' : 'access_ready', to, ...mailBody }]), new Promise(ok => setTimeout(() => ok({ ok: false, error: 'timeout' }), 8000))]);
            emailed = !!r.ok;
            if (!r.ok) console.error('grant-request-access: buyer e-mail failed', r.error);
          }
        }
      } catch (e) { console.error('grant-request-access: buyer e-mail error (non-fatal)', e && e.message); }
    }

    return res.status(200).json({ success: true, status: patch.status, emailed });
  } catch (err) {
    console.error('grant-request-access error:', err);
    return res.status(500).json({ error: 'Unexpected server error' });
  }
};
