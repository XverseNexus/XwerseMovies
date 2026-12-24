// lib/mailer.js — e-mail sending over SMTP: SendPulse first (if configured), Gmail as the backup, + the two e-mail designs.
// Env (set in Vercel): SMTP_USER (the Gmail address), SMTP_PASS (its Google "App password"), optional SMTP_HOST (default smtp.gmail.com), SMTP_PORT (default 465),
//      MAIL_FROM (optional display, e.g. "XwerseMovies <you@gmail.com>"; Gmail always sends from SMTP_USER), MAIL_REPLY_TO (optional; default xwersesupport@gmail.com),
//      MAIL_SECRET (optional; falls back to IP_HASH_SALT, then to a key derived from SUPABASE_SERVICE_ROLE_KEY) — signs the unsubscribe links, SITE_URL.
const crypto = require('crypto');

const SITE = () => String(process.env.SITE_URL || 'https://xwersemovies.bond').replace(/\/+$/, '');
// Two senders, tried in this order: 1) SendPulse (SP_SMTP_USER + SP_SMTP_PASS), 2) Gmail (SMTP_USER + SMTP_PASS) as the backup.
//   SendPulse env: SP_SMTP_USER (login shown on SendPulse → SMTP settings), SP_SMTP_PASS (its SMTP password), SP_FROM (a VERIFIED sender, e.g. "XwerseMovies <hello@xwersemovies.bond>"),
//                  optional SP_SMTP_HOST (default smtp-pulse.com), SP_SMTP_PORT (default 465).
const FROM = () => process.env.MAIL_FROM || `XwerseMovies <${process.env.SMTP_USER}>`;
const hasSP = () => !!(process.env.SP_SMTP_USER && process.env.SP_SMTP_PASS && process.env.SP_FROM);
const hasGmail = () => !!(process.env.SMTP_USER && process.env.SMTP_PASS);
// signing key for unsubscribe links: MAIL_SECRET, else IP_HASH_SALT, else derived (one-way) from the Supabase service key — so no extra env var is needed
const SECRET = () => process.env.MAIL_SECRET || process.env.IP_HASH_SALT ||
  (process.env.SUPABASE_SERVICE_ROLE_KEY ? crypto.createHash('sha256').update('xwerse-mail-unsub|' + process.env.SUPABASE_SERVICE_ROLE_KEY).digest('hex') : '');
const missing = () => (hasSP() || hasGmail() ? [] : ['SP_SMTP_USER / SP_SMTP_PASS / SP_FROM (or SMTP_USER / SMTP_PASS)']).concat(SECRET() ? [] : ['SUPABASE_SERVICE_ROLE_KEY']);
const configured = () => !!((hasSP() || hasGmail()) && SECRET());

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ── unsubscribe links (signed, so nobody can unsubscribe somebody else) ─────────────────────────
function sign(uid) { return crypto.createHmac('sha256', SECRET()).update('unsub:' + uid).digest('hex').slice(0, 32); }
function verify(uid, sig) {
  if (!uid || !sig || !SECRET()) return false;
  const a = Buffer.from(sign(uid)), b = Buffer.from(String(sig));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const unsubUrl = (uid) => `${SITE()}/api/partner?unsub=${encodeURIComponent(uid)}&s=${sign(uid)}`;

// ── sending: SMTP (nodemailer), a few mails at a time. SendPulse first, Gmail as backup ───────────
const _tr = {};
const _cool = {};   // provider → time until which we skip it (it just said "limit")
function providers() {
  const list = [];
  if (hasSP()) list.push({ name: 'sendpulse', from: process.env.SP_FROM, host: process.env.SP_SMTP_HOST || 'smtp-pulse.com', port: parseInt(process.env.SP_SMTP_PORT, 10) || 465, user: process.env.SP_SMTP_USER, pass: process.env.SP_SMTP_PASS });
  if (hasGmail()) list.push({ name: 'gmail', from: FROM(), host: process.env.SMTP_HOST || 'smtp.gmail.com', port: parseInt(process.env.SMTP_PORT, 10) || 465, user: process.env.SMTP_USER, pass: process.env.SMTP_PASS });
  return list;
}
function transportFor(pv) {
  if (_tr[pv.name]) return _tr[pv.name];
  const nodemailer = require('nodemailer');
  _tr[pv.name] = nodemailer.createTransport({ host: pv.host, port: pv.port, secure: pv.port === 465, auth: { user: pv.user, pass: pv.pass }, pool: true, maxConnections: 3, maxMessages: 50 });
  return _tr[pv.name];
}
// a provider-wide problem (limit / auth / connection), as opposed to one bad recipient address
const PROVIDER_DOWN = /5\.4\.5|sending limit|rate limit|too many|authentication|535|454|421|ETIMEDOUT|ECONNREFUSED|ECONNRESET|ESOCKET/i;
// mails: [{ to, subject, html, text, headers }]  → { ok (all sent), results:[{ok,via?,error?}], error? }.  `tr` (tests) forces one transport.
async function sendBatch(mails, tr) {
  if (!mails.length) return { ok: true, results: [] };
  if (!configured()) return { ok: false, results: mails.map(() => ({ ok: false, error: 'mail_not_configured' })), error: 'mail_not_configured' };
  const pvs = tr ? [{ name: 'custom', from: FROM(), tr }] : providers();
  const results = new Array(mails.length);
  let next = 0;
  const worker = async () => {
    while (next < mails.length) {
      const i = next++, m = mails[i];
      let lastErr = '', firstFail = null;
      for (const pv of pvs) {
        if (_cool[pv.name] && Date.now() < _cool[pv.name] && pvs.length > 1) continue;
        try {
          await (pv.tr || transportFor(pv)).sendMail({ from: pv.from, to: m.to, subject: m.subject, html: m.html, text: m.text, headers: m.headers,
            replyTo: process.env.MAIL_REPLY_TO || 'xwersesupport@gmail.com' });
          results[i] = { ok: true, via: pv.name, fallback_from: firstFail };
          break;
        } catch (e) {
          lastErr = String((e && (e.response || e.message)) || e).slice(0, 160);
          if (!firstFail) firstFail = pv.name;
          if (PROVIDER_DOWN.test(lastErr)) _cool[pv.name] = Date.now() + 30 * 60 * 1000;   // skip this provider for 30 min, the next one takes over
        }
      }
      if (!results[i]) results[i] = { ok: false, error: lastErr || 'all_providers_cooling_down' };
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  await logEvents(mails, results);
  const bad = results.find(r => !r.ok);
  return { ok: !bad, results, error: bad ? bad.error : undefined };
}

// One row per mail in mail_events (which provider carried it) — for the Admin report. Best effort: never breaks sending.
async function logEvents(mails, results) {
  try {
    const C = require('./partner-common');
    const rows = mails.map((m, i) => { const r = results[i] || {}; return { provider: r.via || 'none', kind: m.kind || 'other', to_email: String(m.to || '').slice(0, 200), ok: !!r.ok, fallback_from: r.fallback_from || null, error: r.ok ? null : String(r.error || '').slice(0, 200) }; });
    if (rows.length) await C.sb('mail_events', { method: 'POST', prefer: 'return=minimal', body: rows });
  } catch (e) { /* table missing → no report, mails still go */ }
}
// which senders are configured (for the Admin report)
const providerInfo = () => [
  { name: 'sendpulse', configured: hasSP(), from: process.env.SP_FROM || '', hourly_limit: 50 },
  { name: 'gmail', configured: hasGmail(), from: FROM(), hourly_limit: null },
];

// ── design ──────────────────────────────────────────────────────────────────────────────────────
const RED = '#e50914';
function shell({ preheader, title, bodyHtml, footerHtml }) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background:#0b0b0b;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:#0b0b0b;">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0b0b0b;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#141414;border-radius:14px;overflow:hidden;font-family:Arial,Helvetica,sans-serif;color:#e8e8e8;">
<tr><td style="padding:22px 28px;border-bottom:3px solid ${RED};"><span style="font-size:24px;font-weight:800;letter-spacing:1px;color:${RED};">XWERSE</span><span style="font-size:24px;font-weight:800;letter-spacing:1px;color:#fff;">MOVIES</span></td></tr>
<tr><td style="padding:28px;font-size:15px;line-height:1.65;">${bodyHtml}</td></tr>
<tr><td style="padding:18px 28px 26px;border-top:1px solid #262626;font-size:12px;line-height:1.6;color:#8a8a8a;">${footerHtml}</td></tr>
</table></td></tr></table></body></html>`;
}
const btn = (href, label, primary = true) =>
  `<a href="${esc(href)}" style="display:inline-block;margin:4px 6px 4px 0;padding:13px 24px;border-radius:6px;font-weight:700;font-size:15px;text-decoration:none;${primary ? `background:${RED};color:#fff;` : 'background:#2a2a2a;color:#fff;'}">${esc(label)}</a>`;
const h1 = (t) => `<h1 style="margin:0 0 14px;font-size:24px;line-height:1.25;color:#fff;">${t}</h1>`;
const p = (t) => `<p style="margin:0 0 14px;">${t}</p>`;
const step = (n, t, d) => `<tr><td valign="top" style="padding:0 12px 14px 0;width:34px;"><div style="width:30px;height:30px;line-height:30px;border-radius:50%;background:${RED};color:#fff;text-align:center;font-weight:800;">${n}</div></td><td valign="top" style="padding-bottom:14px;"><div style="color:#fff;font-weight:700;">${t}</div><div style="color:#b5b5b5;font-size:14px;">${d}</div></td></tr>`;

// Welcome (+ a small Plans strip — plans are NOT a separate e-mail, to keep inboxes clean)
function welcomeMail({ name }) {
  const n = esc(name || 'there');
  const bodyHtml =
    h1(`Welcome to XwerseMovies, ${n}! 🎬`) +
    p('Your account is ready. Movies and web series stream <b style="color:#fff">free</b> here — pick something and press play.') +
    `<div style="margin:18px 0 22px;">${btn(SITE() + '/Home', '▶ Start watching')}</div>` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#1c1c1c;border-radius:10px;margin:0 0 18px;"><tr><td style="padding:16px 18px;">
      <div style="color:#fff;font-weight:700;margin-bottom:6px;">Want a title that is not free? 💎</div>
      <div style="color:#b5b5b5;font-size:14px;margin-bottom:10px;">Buy only what you need — a Movie <b style="color:#fff">₹9</b> · a Season <b style="color:#fff">₹29</b> · a Complete Web Series <b style="color:#fff">₹59</b>. One-time payment, access is instant.</div>
      <a href="${SITE()}/Plans" style="color:${RED};font-weight:700;text-decoration:none;">See plans →</a></div></td></tr></table>` +
    p('<span style="color:#b5b5b5;font-size:14px;">Tip: add titles to <b>My List</b> and create a <b>Kids profile</b> from Settings for the family.</span>');
  const footerHtml = `You are receiving this because you created an account on XwerseMovies.<br>Need help? Just reply to this e-mail.`;
  return {
    subject: 'Welcome to XwerseMovies 🎬',
    html: shell({ preheader: 'Your account is ready — start watching free movies and series.', title: 'Welcome to XwerseMovies', bodyHtml, footerHtml }),
    text: `Welcome to XwerseMovies, ${name || 'there'}!\n\nYour account is ready. Movies and web series stream free: ${SITE()}/Home\n\nTitles that are not free: Movie Rs 9, Season Rs 29, Complete Web Series Rs 59 (one-time): ${SITE()}/Plans\n\nNeed help? Reply to this e-mail.`,
  };
}

// Partner-program invite (promotional → carries an unsubscribe link + List-Unsubscribe headers)
function partnerMail({ name, uid, share, minUsd, minInr, holdDays }) {
  const n = esc(name || 'there');
  const un = unsubUrl(uid);
  const bodyHtml =
    h1(`${n}, earn from the movies you already share 💸`) +
    p(`You watch free on XwerseMovies — now you can <b style="color:#fff">earn from it</b>. Our <b style="color:#fff">Partner Program</b> pays you <b style="color:${RED}">${esc(share)}% of the real ad revenue</b> earned from the views you bring.`) +
    `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:18px 0 6px;width:100%;">` +
    step(1, 'Learn &amp; join (about 5 minutes)', 'Read the short guide, pass the 10-question quiz — no fee, no approval wait.') +
    step(2, 'Share your link', 'Pick any eligible movie or series, copy your personal link and post it on WhatsApp, Telegram or Instagram.') +
    step(3, 'Get paid weekly', `Earnings are settled every week. Withdraw by UPI or USDT (minimum ₹${esc(minInr)} / $${esc(minUsd)}, after a ${esc(holdDays)}-day safety hold).`) +
    `</table>` +
    `<div style="margin:12px 0 20px;">${btn(SITE() + '/Partner', 'Join the Partner Program')}${btn(SITE() + '/PartnerGuide', 'How it works', false)}</div>` +
    p(`<span style="color:#8a8a8a;font-size:13px;">Fair play: only genuine views count (verified e-mail, no VPN or ad-blocker, at least 60 seconds watched). Earnings depend on real views and are not guaranteed.</span>`);
  const footerHtml = `You are receiving this because you have an XwerseMovies account.<br><a href="${esc(un)}" style="color:#b5b5b5;">Unsubscribe from promotional e-mails</a> (you will still get important account and payment mails).`;
  return {
    subject: 'Earn from the movies you share — XwerseMovies Partner Program',
    html: shell({ preheader: `Earn ${share}% of the real ad revenue from the views you bring. Free to join.`, title: 'XwerseMovies Partner Program', bodyHtml, footerHtml }),
    text: `Hi ${name || 'there'},\n\nYou watch free on XwerseMovies — now you can earn from it. The Partner Program pays you ${share}% of the real ad revenue earned from the views you bring.\n\n1) Read the short guide and pass the 10-question quiz (about 5 minutes)\n2) Copy your personal link for any eligible title and share it\n3) Weekly settlement, withdraw by UPI or USDT (minimum Rs ${minInr} / $${minUsd}, after a ${holdDays}-day hold)\n\nJoin: ${SITE()}/PartnerGuide\n\nOnly genuine views count (verified e-mail, no VPN/ad-blocker, 60 s watched). Earnings are not guaranteed.\n\nUnsubscribe from promotional e-mails: ${un}`,
    headers: { 'List-Unsubscribe': `<${un}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
  };
}

// Staff: a paid order arrived
// Why staff replaced a link → what we tell the buyer (staff picks the reason in Manage Requests, so we never claim an upgrade that did not happen).
function updateCopy(why, title) {
  const t = title || 'your title';
  const C = {
    better:   { head: 'Better quality & audio is live', line: `"${t}" has been updated with a better version: improved picture quality and clearer audio. Open My Purchases and tap Watch Now.`,
                p: `We replaced the video for <b style="color:#fff">${esc(t)}</b> with a better version, with improved picture quality and clearer audio, so it plays even better than before.`, subject: `"${t}" just got better 🎬` },
    audio:    { head: 'More audio options added', line: `More audio options were added to "${t}". Open My Purchases, tap Watch Now and pick your audio in the player.`,
                p: `We added more audio options to <b style="color:#fff">${esc(t)}</b>. Open it and choose your preferred audio from the player's settings.`, subject: `More audio added to "${t}" 🎧` },
    fixed:    { head: 'We fixed your link', line: `We replaced the link for "${t}" with a working one. Sorry for the trouble. Open My Purchases and tap Watch Now.`,
                p: `If <b style="color:#fff">${esc(t)}</b> was not playing properly for you, that is fixed now. We replaced it with a working version. Sorry for the trouble!`, subject: `Fixed: "${t}" is ready to watch 🎬` },
    episodes: { head: 'New episodes added', line: `New episodes were added to "${t}". Open My Purchases and tap Watch Now.`,
                p: `New episodes of <b style="color:#fff">${esc(t)}</b> are now available in your account.`, subject: `New episodes of "${t}" 🎬` },
  };
  return C[why] || C.better;
}
// To the BUYER when staff UPDATES the link of an order that already has access.
function updateMail({ name, title, why }) {
  const U = updateCopy(why, title), n = esc(name || 'there');
  const bodyHtml = h1(`${esc(U.head)} 🎬`) + p(`Hi ${n},`) + p(U.p) +
    `<div style="margin:18px 0 22px;">${btn(SITE() + '/MyPurchases', '▶ Watch now')}</div>` +
    p('<span style="color:#b5b5b5;font-size:14px;">Your access is unchanged. Open My Purchases and tap Watch Now.</span>');
  return {
    subject: U.subject,
    html: shell({ preheader: U.line, title: U.head, bodyHtml, footerHtml: 'You are receiving this because you bought this title on XwerseMovies.<br>Need help? Just reply to this e-mail.' }),
    text: `Hi ${name || 'there'},\n\n${U.line}\n${SITE()}/MyPurchases\n\nNeed help? Reply to this e-mail.`,
  };
}

// To the BUYER when staff gives access to a paid title (transactional: no unsubscribe link, it is about their own order).
function accessMail({ name, title }) {
  const n = esc(name || 'there'), t = esc(title || 'your title');
  const bodyHtml =
    h1(`Your order is ready, ${n}! 🎬`) +
    p(`<b style="color:#fff">${t}</b> is now unlocked for you. Open <b>My Purchases</b> and tap <b>Watch Now</b>.`) +
    `<div style="margin:18px 0 22px;">${btn(SITE() + '/MyPurchases', '▶ Watch now')}</div>` +
    p('<span style="color:#b5b5b5;font-size:14px;">Tip: sign in with the same account you used to place the order.</span>');
  return {
    subject: `Your order is ready: ${title || 'your title'} 🎬`,
    html: shell({ preheader: `${title || 'Your title'} is ready to watch.`, title: 'Your order is ready', bodyHtml, footerHtml: 'You are receiving this because you placed an order on XwerseMovies.<br>Need help? Just reply to this e-mail.' }),
    text: `Your order is ready, ${name || 'there'}!\n\n"${title}" is now unlocked. Open My Purchases and tap Watch Now: ${SITE()}/MyPurchases\n\nNeed help? Reply to this e-mail.`,
  };
}

function orderMail({ row, who, price, type }) {
  const r = (k, v) => `<tr><td style="padding:6px 12px 6px 0;color:#8a8a8a;white-space:nowrap;">${k}</td><td style="padding:6px 0;color:#fff;font-weight:600;">${esc(v)}</td></tr>`;
  const bodyHtml =
    h1('🛒 New order received') +
    `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 18px;font-size:14px;">` +
    r('Title', row.title || '-') + r('Type', type) + r('Amount', price || '-') + r('Buyer', who) + (row.user_email && who !== row.user_email ? r('E-mail', row.user_email) : '') +
    r('Time', new Date(row.created_at || Date.now()).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) + ' IST') + `</table>` +
    `<div>${btn(SITE() + '/Admin', 'Open Admin → Manage Requests')}</div>`;
  return {
    subject: `🛒 New order: ${row.title || 'Title'}${price ? ' — ' + price : ''}`,
    html: shell({ preheader: `${who} bought ${row.title || 'a title'} (${type}).`, title: 'New order', bodyHtml, footerHtml: 'Staff notification — sent to all admins and moderators.' }),
    text: `New order\nTitle: ${row.title}\nType: ${type}\nAmount: ${price}\nBuyer: ${who}\n\n${SITE()}/Admin`,
  };
}

module.exports = { providerInfo, updateCopy, updateMail, accessMail, orderMail, configured, missing, esc, sign, verify, unsubUrl, sendBatch, welcomeMail, partnerMail, SITE };
