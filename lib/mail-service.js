// lib/mail-service.js — who gets which e-mail, once only, within the daily sending limit.
// Used by api/partner.js (a new user's first login → welcome + partner invite) and api/partner-admin.js (invite all existing users, in batches).
// Table mail_log (sql/mail_stage1.sql): one row per (user, kind) = "this e-mail was claimed/sent" → never sent twice.
const C = require('./partner-common');
const S = require('./partner-settle');
const M = require('./mailer');

const DAILY_CAP = () => Math.max(1, parseInt(process.env.MAIL_DAILY_CAP, 10) || 500);  // Gmail allows ~500/day and Supabase sign-up mails share it
const SIGNUP_RESERVE = 60;                                                              // mails kept free for new sign-ups each day
const NEW_USER_DAYS = 3;                                                                // "welcome" only for accounts this young

const todayUTC = () => new Date().toISOString().slice(0, 10) + 'T00:00:00Z';

function firstName(u) {
  const md = u.user_metadata || {};
  let n = String(md.full_name || md.name || '').trim().split(/\s+/)[0];
  if (!n) n = String(u.email || '').split('@')[0].replace(/[._\-0-9]+/g, ' ').trim().split(/\s+/)[0];
  n = n.slice(0, 30);
  return n ? n.charAt(0).toUpperCase() + n.slice(1) : '';
}

async function sentToday() {
  const rows = await C.sbAll(`mail_log?select=id&created_at=gte.${todayUTC()}`, 20000, 'id.asc');
  return rows.length;
}
async function claim(uid, kind, email) {
  let r = await C.sb('mail_log', { method: 'POST', prefer: 'return=minimal', body: { user_id: uid, kind, email: email || null } });
  if (!r.ok && r.status === 400) r = await C.sb('mail_log', { method: 'POST', prefer: 'return=minimal', body: { user_id: uid, kind } });   // stage-2 column not added yet
  return r.ok;                     // 409 (already there) → false
}
async function unclaim(uid, kind) { await C.sb(`mail_log?user_id=eq.${encodeURIComponent(uid)}&kind=eq.${kind}`, { method: 'DELETE' }); }

async function optedOutSet() {
  const rows = await C.sbAll('user_settings?select=user_id&prefs->>notif_promo=eq.false', 50000, 'user_id.asc');
  return new Set(rows.map(r => r.user_id));
}
async function setOptOut(uid) {
  const cur = await C.sb(`user_settings?user_id=eq.${encodeURIComponent(uid)}&select=prefs`);
  const prefs = Object.assign({}, Array.isArray(cur.data) && cur.data[0] && cur.data[0].prefs || {}, { notif_promo: false });
  const r = await C.sb('user_settings?on_conflict=user_id', { method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal', body: { user_id: uid, prefs, updated_at: new Date().toISOString() } });
  return r.ok;
}
async function partnerIdSet() {
  const rows = await C.sbAll('partners?select=user_id', 50000, 'user_id.asc');
  return new Set(rows.map(r => r.user_id));
}
async function sentSet(kind) {
  const rows = await C.sbAll(`mail_log?select=user_id&kind=eq.${kind}`, 50000, 'id.asc');
  return new Set(rows.map(r => r.user_id));
}
async function partnerCtx() {
  const cfg = await S.getSettings({ cached: true });
  return { share: cfg.share_pct, minUsd: cfg.min_usd, minInr: cfg.min_inr, holdDays: cfg.hold_days };
}

// every confirmed, not-banned account (Supabase Auth admin API, 1000 per page)
async function listAuthUsers() {
  const out = [];
  for (let page = 1; page <= 30; page++) {
    const r = await fetch(`${process.env.SUPABASE_URL}/auth/v1/admin/users?page=${page}&per_page=1000`, {
      headers: { apikey: process.env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}` },
    });
    if (!r.ok) throw new Error('auth_list_failed:' + r.status);
    const d = await r.json();
    const us = Array.isArray(d.users) ? d.users : [];
    out.push(...us);
    if (us.length < 1000) break;
  }
  const now = Date.now();
  return out.filter(u => u.email && (u.email_confirmed_at || u.confirmed_at) && !(u.banned_until && new Date(u.banned_until).getTime() > now));
}

// ── a new user's first login: welcome + partner invite (each only once) ─────────────────────────
async function onFirstLogin(user) {
  if (!M.configured()) return { sent: 0, reason: 'not_configured' };
  if (!user.verified || !user.email) return { sent: 0, reason: 'unverified' };
  if (!user.created_at || Date.now() - new Date(user.created_at).getTime() > NEW_USER_DAYS * 86400000) return { sent: 0, reason: 'not_new' };
  if ((await sentToday()) + 2 > DAILY_CAP()) return { sent: 0, reason: 'daily_limit', retry: true };

  const mails = [], kinds = [];
  const name = firstName(user);
  if (await claim(user.id, 'welcome', user.email)) { kinds.push('welcome'); mails.push({ to: user.email, ...M.welcomeMail({ name }) }); }
  const opted = (await optedOutSet()).has(user.id);
  const isPartner = (await partnerIdSet()).has(user.id);
  if (!opted && !isPartner && await claim(user.id, 'partner_promo', user.email)) {
    kinds.push('partner_promo');
    mails.push({ to: user.email, ...M.partnerMail({ name, uid: user.id, ...(await partnerCtx()) }) });
  }
  if (!mails.length) return { sent: 0, reason: 'already' };
  const r = await M.sendBatch(mails);
  let ok = 0; r.results.forEach((x, i) => { if (x.ok) ok++; else unclaim(user.id, kinds[i]); });
  if (!ok) return { sent: 0, reason: r.error, retry: true };
  return { sent: ok };
}

// ── admin: invite existing users (limited per day, never twice, never to opted-out / partners) ──
async function pending() {
  const [users, opted, partners, done] = await Promise.all([listAuthUsers(), optedOutSet(), partnerIdSet(), sentSet('partner_promo')]);
  return { all: users.length, list: users.filter(u => !opted.has(u.id) && !partners.has(u.id) && !done.has(u.id)), opted: opted.size, partners: partners.size, done: done.size };
}
async function status() {
  const p = await pending(), today = await sentToday();
  const room = Math.max(0, DAILY_CAP() - SIGNUP_RESERVE - today);
  return { configured: M.configured(), missing: M.missing(), total_users: p.all, already_invited: p.done, partners: p.partners, opted_out: p.opted, pending: p.list.length, sent_today: today, daily_cap: DAILY_CAP(), can_send_now: Math.min(room, p.list.length) };
}
async function blast(limit) {
  if (!M.configured()) return { error: 'Mail is not configured (SMTP_USER / SMTP_PASS missing in Vercel, or not linked to this project / not redeployed yet)' };
  const p = await pending(), today = await sentToday();
  const room = Math.max(0, DAILY_CAP() - SIGNUP_RESERVE - today);
  const take = Math.min(Math.max(1, parseInt(limit, 10) || 5), 10, room, p.list.length);
  if (take <= 0) return { sent: 0, pending: p.list.length, note: room <= 0 ? 'Daily limit reached — try again tomorrow (UTC).' : 'Nobody left to invite.' };
  const ctx = await partnerCtx(), mails = [], ids = [], emails = [];
  for (const u of p.list) {
    if (mails.length >= take) break;
    if (!(await claim(u.id, 'partner_promo', u.email))) continue;
    ids.push(u.id); emails.push(u.email); mails.push({ to: u.email, ...M.partnerMail({ name: firstName(u), uid: u.id, ...ctx }) });
  }
  const r = await M.sendBatch(mails);
  let ok = 0; const fails = [];
  for (let i = 0; i < r.results.length; i++) { if (r.results[i].ok) ok++; else fails.push(ids[i]); }
  for (const id of fails) await unclaim(id, 'partner_promo');
  const items = r.results.map((x, i) => ({ email: emails[i], ok: !!x.ok, error: x.ok ? undefined : x.error }));
  if (!ok) return { error: 'Sending failed: ' + r.error, items };
  return { sent: ok, failed: fails.length, items, pending: Math.max(0, p.list.length - ok) };
}
async function history() {
  const r = await C.sb('mail_log?select=kind,email,created_at&order=id.desc&limit=100');
  return Array.isArray(r.data) ? r.data : [];
}
async function sendTest(user) {
  const name = firstName(user) || 'Test';
  const ctx = await partnerCtx();
  return M.sendBatch([{ to: user.email, ...M.welcomeMail({ name }) }, { to: user.email, ...M.partnerMail({ name, uid: user.id, ...ctx }) }]);
}

module.exports = { history, onFirstLogin, status, blast, sendTest, setOptOut, firstName };
