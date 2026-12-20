// lib/mail-service.js — who gets which e-mail, once only, within the daily sending limit.
// Used by api/partner.js (a new user's first login → welcome + partner invite) and api/partner-admin.js (invite all existing users, in batches).
// Table mail_log (sql/mail_stage1.sql): one row per (user, kind) = "this e-mail was claimed/sent" → never sent twice.
const C = require('./partner-common');
const S = require('./partner-settle');
const M = require('./mailer');

const DAILY_CAP = () => Math.max(1, parseInt(process.env.MAIL_DAILY_CAP, 10) || 500);  // Gmail allows ~500/day and Supabase sign-up mails share it
const SIGNUP_RESERVE = 60;                                                              // mails kept free for new sign-ups each day
const NEW_USER_DAYS = 3;                                                                // "welcome" only for accounts this young

const last24h = () => new Date(Date.now() - 24 * 3600 * 1000).toISOString();   // Gmail counts a rolling 24 hours, not a calendar day
const BLOCK_HOURS = 3;                                                          // after Gmail says "daily limit": wait this long, then try again
const LIMIT_RE = /5\.4\.5|daily user sending limit|sending limit|rate limit|too many/i;

async function blockedUntil() {
  const r = await C.sb('partner_settings?key=eq.mail_block&select=value');
  const v = Array.isArray(r.data) && r.data[0] && r.data[0].value;
  return v && v.until && new Date(v.until).getTime() > Date.now() ? v.until : null;
}
async function setBlock() {
  const until = new Date(Date.now() + BLOCK_HOURS * 3600 * 1000).toISOString();
  await C.sb('partner_settings?on_conflict=key', { method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal', body: { key: 'mail_block', value: { until }, updated_at: new Date().toISOString() } });
  return until;
}
const limitHit = (r) => !!(r && Array.isArray(r.results) && r.results.some(x => !x.ok && LIMIT_RE.test(String(x.error || ''))));
const fmtT = (iso) => new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' });

function firstName(u) {
  const md = u.user_metadata || {};
  let n = String(md.full_name || md.name || '').trim().split(/\s+/)[0];
  if (!n) n = String(u.email || '').split('@')[0].replace(/[._\-0-9]+/g, ' ').trim().split(/\s+/)[0];
  n = n.slice(0, 30);
  return n ? n.charAt(0).toUpperCase() + n.slice(1) : '';
}

async function sentToday() {
  const rows = await C.sbAll(`mail_log?select=id&created_at=gte.${last24h()}`, 20000, 'id.asc');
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
  if (await blockedUntil()) return { sent: 0, reason: 'daily_limit', retry: true };
  if ((await sentToday()) + 2 > DAILY_CAP()) return { sent: 0, reason: 'daily_limit', retry: true };

  const mails = [], kinds = [];
  const name = firstName(user);
  if (await claim(user.id, 'welcome', user.email)) { kinds.push('welcome'); mails.push({ kind: 'welcome', to: user.email, ...M.welcomeMail({ name }) }); }
  const opted = (await optedOutSet()).has(user.id);
  const isPartner = (await partnerIdSet()).has(user.id);
  if (!opted && !isPartner && await claim(user.id, 'partner_promo', user.email)) {
    kinds.push('partner_promo');
    mails.push({ kind: 'partner_invite', to: user.email, ...M.partnerMail({ name, uid: user.id, ...(await partnerCtx()) }) });
  }
  if (!mails.length) return { sent: 0, reason: 'already' };
  const r = await M.sendBatch(mails);
  if (limitHit(r)) await setBlock();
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
  const p = await pending(), today = await sentToday(), blocked = await blockedUntil();
  const room = blocked ? 0 : Math.max(0, DAILY_CAP() - SIGNUP_RESERVE - today);
  return { blocked_until: blocked, blocked_text: blocked ? fmtT(blocked) : null, configured: M.configured(), missing: M.missing(), total_users: p.all, already_invited: p.done, partners: p.partners, opted_out: p.opted, pending: p.list.length, sent_today: today, daily_cap: DAILY_CAP(), can_send_now: Math.min(room, p.list.length) };
}
async function blast(limit) {
  if (!M.configured()) return { error: 'Mail is not configured (SMTP_USER / SMTP_PASS missing in Vercel, or not linked to this project / not redeployed yet)' };
  const blocked = await blockedUntil();
  if (blocked) return { error: 'Gmail said its daily sending limit is reached. Gmail counts a rolling 24 hours, so wait. The system will allow sending again after ' + fmtT(blocked) + ' (nothing was lost: nobody was marked as invited).', blocked_until: blocked };
  const p = await pending(), today = await sentToday();
  const room = Math.max(0, DAILY_CAP() - SIGNUP_RESERVE - today);
  const take = Math.min(Math.max(1, parseInt(limit, 10) || 5), 10, room, p.list.length);
  if (take <= 0) return { sent: 0, pending: p.list.length, note: room <= 0 ? 'Daily limit reached — try again tomorrow (UTC).' : 'Nobody left to invite.' };
  const ctx = await partnerCtx(), mails = [], ids = [], emails = [];
  for (const u of p.list) {
    if (mails.length >= take) break;
    if (!(await claim(u.id, 'partner_promo', u.email))) continue;
    ids.push(u.id); emails.push(u.email); mails.push({ kind: 'partner_invite', to: u.email, ...M.partnerMail({ name: firstName(u), uid: u.id, ...ctx }) });
  }
  const r = await M.sendBatch(mails);
  const hit = limitHit(r);
  if (hit) await setBlock();
  let ok = 0; const fails = [];
  for (let i = 0; i < r.results.length; i++) { if (r.results[i].ok) ok++; else fails.push(ids[i]); }
  for (const id of fails) await unclaim(id, 'partner_promo');
  const items = r.results.map((x, i) => ({ email: emails[i], ok: !!x.ok, error: x.ok ? undefined : x.error }));
  if (!ok) return { error: hit ? 'Gmail daily sending limit reached. Wait about ' + BLOCK_HOURS + ' hours (Gmail counts a rolling 24 h; the invites already sent earlier still count). Nobody was marked as invited, so nothing is lost.' : 'Sending failed: ' + r.error, items, blocked: hit };
  return { sent: ok, failed: fails.length, items, pending: Math.max(0, p.list.length - ok) };
}
async function history() {
  const r = await C.sb('mail_log?select=kind,email,created_at&order=id.desc&limit=100');
  return Array.isArray(r.data) ? r.data : [];
}
async function sendTest(user) {
  const name = firstName(user) || 'Test';
  const ctx = await partnerCtx();
  return M.sendBatch([{ kind: 'test', to: user.email, ...M.welcomeMail({ name }) }, { kind: 'test', to: user.email, ...M.partnerMail({ name, uid: user.id, ...ctx }) }]);
}

// Sending report for the Admin: per provider (SendPulse / Gmail) and per kind, from mail_events (30 days) + the latest 100 mails.
async function report() {
  const now = Date.now();
  const since = new Date(now - 30 * 864e5).toISOString();
  let rows = [], missing = false;
  try { rows = await C.sbAll(`mail_events?select=created_at,provider,kind,ok,fallback_from&created_at=gte.${since}`, 30000, 'id.desc'); } catch (e) { missing = true; }
  const win = { h1: 36e5, h24: 864e5, d7: 7 * 864e5, d30: 30 * 864e5 };
  const mk = () => ({ h1: 0, h24: 0, d7: 0, d30: 0, failed: 0 });
  const by = {}, kinds = {}; let fallbacks = 0;
  for (const r of rows) {
    const t = new Date(r.created_at).getTime(), age = now - t;
    const p = by[r.provider] || (by[r.provider] = mk());
    if (r.ok) { for (const k in win) if (age <= win[k]) p[k]++; } else p.failed++;
    if (r.ok && r.fallback_from) fallbacks++;
    const kd = kinds[r.kind] || (kinds[r.kind] = { d24: 0, d30: 0 });
    if (r.ok) { kd.d30++; if (age <= win.h24) kd.d24++; }
  }
  const cfg = M.providerInfo();
  const providers = cfg.map(c => ({ ...c, ...(by[c.name] || mk()) }));
  if (by.none) providers.push({ name: 'none', configured: true, from: '', hourly_limit: null, ...by.none });
  let recent = [];
  if (!missing) { const r = await C.sb('mail_events?select=created_at,provider,kind,to_email,ok,fallback_from,error&order=id.desc&limit=100'); recent = Array.isArray(r.data) ? r.data : []; }
  return { missing_table: missing, providers, kinds, fallbacks, recent, tracking_note: 'Counts start from when this report was installed; older mails are not included.' };
}

module.exports = { report, history, onFirstLogin, status, blast, sendTest, setOptOut, firstName };
