// lib/push.js — Web Push (VAPID) to devices stored in public.push_subs.
// Env: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY (create them once from Admin → Manage Requests → "Generate keys"), VAPID_SUBJECT (optional mailto:)
const C = require('./partner-common');

const configured = () => !!(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
const publicKey = () => process.env.VAPID_PUBLIC_KEY || '';
const subject = () => process.env.VAPID_SUBJECT || ('mailto:' + (process.env.SMTP_USER || 'admin@xwersemovies.bond'));
let _wp = null;
function wp() {
  if (!_wp) { _wp = require('web-push'); _wp.setVapidDetails(subject(), process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY); }
  return _wp;
}
function generateKeys() { return require('web-push').generateVAPIDKeys(); }

async function saveSub(userId, role, sub, ua) {
  if (!sub || typeof sub.endpoint !== 'string' || !/^https:\/\//.test(sub.endpoint) || sub.endpoint.length > 1000) return { ok: false, error: 'Bad subscription' };
  const k = sub.keys || {};
  if (!k.p256dh || !k.auth) return { ok: false, error: 'Bad subscription keys' };
  const r = await C.sb('push_subs?on_conflict=endpoint', {
    method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal',
    body: { user_id: userId, role, endpoint: sub.endpoint, p256dh: String(k.p256dh), auth: String(k.auth), ua: String(ua || '').slice(0, 200) },
  });
  return r.ok ? { ok: true } : { ok: false, error: 'Could not save (' + r.status + '). Did you run sql/push_stage1.sql?' };
}
const removeEndpoint = (endpoint) => C.sb('push_subs?endpoint=eq.' + encodeURIComponent(endpoint), { method: 'DELETE' });

// payload: { title, body, url, tag, kind, sticky }.  Dead devices (404/410) are removed automatically.
async function sendToUsers(userIds, payload) {
  if (!configured() || !userIds.length) return { sent: 0, failed: 0 };
  const rows = [];
  for (let i = 0; i < userIds.length; i += 50) {
    const r = await C.sb('push_subs?select=endpoint,p256dh,auth&user_id=in.(' + userIds.slice(i, i + 50).map(encodeURIComponent).join(',') + ')');
    if (Array.isArray(r.data)) rows.push(...r.data);
  }
  const body = JSON.stringify(payload);
  let sent = 0, failed = 0;
  await Promise.all(rows.map(async (s) => {
    try {
      await wp().sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body, { TTL: 3600, urgency: 'high' });
      sent++;
    } catch (e) {
      failed++;
      if (e && (e.statusCode === 404 || e.statusCode === 410)) await removeEndpoint(s.endpoint).catch(() => {});
    }
  }));
  return { sent, failed };
}

module.exports = { configured, publicKey, generateKeys, saveSub, removeEndpoint, sendToUsers };
