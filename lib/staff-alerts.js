// lib/staff-alerts.js — a paid order arrived → tell every admin + moderator (e-mail + push). Never throws.
const C = require('./partner-common');
const M = require('./mailer');
const P = require('./push');

async function listStaff() {
  const r = await C.sb('profiles?select=id,name,email,role,is_admin&or=(is_admin.eq.true,role.in.(admin,moderator))');
  const all = Array.isArray(r.data) ? r.data : [];
  // moderators who had "order alerts" switched off by the Founder are skipped (founders always get them)
  let off = new Set();
  try {
    const pr = await C.sb('partner_settings?key=like.staff:*&select=key,value');
    if (Array.isArray(pr.data)) for (const y of pr.data) { const x = { user_id: String(y.key).slice(6), post: y.value && y.value.post, perms: y.value && y.value.perms }; const on = x.perms && Object.prototype.hasOwnProperty.call(x.perms, 'alerts') ? x.perms.alerts === true : (C.PRESETS[x.post] || C.PRESETS.moderator).alerts === true; if (!on) off.add(x.user_id); }
  } catch (e) {}
  return all.filter(s => s.is_admin === true || s.role === 'admin' || !off.has(s.id));
}
const typeLabel = (row) => row.request_type === 'series' ? 'Complete series' : row.request_type === 'season' ? ('Season ' + (row.season_number || '')).trim() : 'Movie';

async function orderPaid(row) {
  const out = { email: 0, push: 0 };
  try {
    const staff = await listStaff();
    if (!staff.length) return out;
    const who = row.user_name || row.user_email || 'A user';
    const price = row.price != null ? '₹' + row.price : '';
    const jobs = [];
    if (M.configured()) {
      const mails = staff.filter(s => s.email).map(s => ({ kind: 'order_alert', to: s.email, ...M.orderMail({ row, who, price, type: typeLabel(row) }) }));
      jobs.push(M.sendBatch(mails).then(r => { out.email = (r.results || []).filter(x => x.ok).length; if (r.error) console.error('staff-alerts: mail error', r.error); }).catch((e) => console.error('staff-alerts: mail failed', e && e.message)));
    }
    if (P.configured()) {
      jobs.push(P.sendToUsers(staff.map(s => s.id), {
        kind: 'order', title: '🛒 New order' + (price ? ' · ' + price : ''), body: `${row.title || 'Title'} (${typeLabel(row)}) — ${who}`,
        url: '/Admin#requests', tag: 'order-' + row.id, sticky: true,
      }).then(r => { out.push = r.sent; }).catch(() => {}));
    }
    await Promise.race([Promise.all(jobs), new Promise(res => setTimeout(res, 8000))]);
  } catch (e) { console.error('staff-alerts: failed', e && e.message); }
  return out;
}

module.exports = { orderPaid, listStaff, typeLabel };
