// lib/partner-settle.js — weekly settlement maths + wallet (shared by partner-admin.js and partner.js)
const C = require('./partner-common');

const DEFAULTS = {
  est_rate_default: 0.0007, est_rate_by_country: {}, share_pct: 50,
  country_weights: {}, default_weight: 10,   // Voe tier weights (45/30/20/15/10) by viewer country
  hold_days: 14, min_usd: 5, min_inr: 500, usd_inr: 85, usd_inr_auto: true, promo_hosts: ['voe'], est_auto: true, est_safety: 0.85,   // usd_inr = manual fallback
};
const _sc = { exp: 0, v: null };
function clearCaches() { _sc.exp = 0; _sc.v = null; _lb.exp = 0; _lb.v = null; _fx.until = 0; C.clearCaches(); }
// opts.cached → dashboard reads may be up to 20 s old (money paths always read fresh)
async function getSettings(opts) {
  if (opts && opts.cached && _sc.v && _sc.exp > Date.now()) return { ..._sc.v };
  const r = await C.sb('partner_settings?select=key,value');
  const out = { ...DEFAULTS };
  if (Array.isArray(r.data)) r.data.forEach(x => { if (x.key in out) out[x.key] = x.value; });
  _sc.v = out; _sc.exp = Date.now() + 20000;
  return { ...out };
}
const wOf = (cfg, country) => {
  const v = cfg.country_weights && cfg.country_weights[country];
  return v !== undefined && v !== null && v !== '' && Number.isFinite(+v) && +v >= 0 ? +v : +cfg.default_weight;
};
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const addDays = (d, n) => C.utcDay(new Date(new Date(d + 'T00:00:00Z').getTime() + n * 864e5));

// Pro-rata split of the REAL Voe money of that week over ALL counted views (partners + organic), weighted by viewer country.
async function compute(weekEnd, voeTotal, cfg) {
  const start = addDays(weekEnd, -6);
  const all = await C.sbAll(`view_events?qualified=eq.true&day=gte.${start}&day=lte.${weekEnd}&select=partner_id,user_id,country,ip_hash,tmdb_id,media_type`, 150000, 'id.asc');
  if (all.length >= 150000) throw new Error('too_many_rows');
  // only views of titles on our free host earn money from the ad network → only those are split
  const prom = await C.promotable(cfg.promo_hosts, { fresh: true });
  const rows = all.filter(r => { const t = prom.get((r.media_type || 'movie') + ':' + r.tmdb_id); return t && t.enabled; });
  const by = {}; let totalW = 0;
  for (const r of rows) {
    const w = wOf(cfg, r.country); totalW += w;
    if (!r.partner_id) continue;
    const p = by[r.partner_id] = by[r.partner_id] || { partner_id: r.partner_id, views: 0, weight: 0, users: new Set(), ips: new Set() };
    p.views++; p.weight += w; if (r.user_id) p.users.add(r.user_id); if (r.ip_hash) p.ips.add(r.ip_hash);
  }
  // networks the partners themselves watched from (self-referral check)
  const ownIps = {};
  // views of a partner who no longer exists can't be paid (FK) → they stay in the total but get no line
  const known = new Set((await C.sbAll('partners?select=user_id', 20000, 'user_id.asc')).map(x => x.user_id));
  for (const k of Object.keys(by)) if (!known.has(k)) delete by[k];
  const ids = Object.keys(by);
  for (let i = 0; i < ids.length; i += 40) {
    const own = await C.sbAll(`view_events?user_id=in.(${ids.slice(i, i + 40).join(',')})&day=gte.${addDays(start, -30)}&day=lte.${weekEnd}&select=user_id,ip_hash`, 20000, 'id.asc');
    for (const o of own) if (o.ip_hash) (ownIps[o.user_id] = ownIps[o.user_id] || new Set()).add(o.ip_hash);
  }
  const share = Math.min(100, Math.max(0, +cfg.share_pct || 50)) / 100;
  const lines = Object.values(by).map(p => {
    const amount = totalW > 0 ? voeTotal * share * (p.weight / totalW) : 0;
    const flags = [];
    if (p.views >= 10 && p.users.size / p.views < 0.3) flags.push('few_viewers');
    if (p.views >= 10 && p.ips.size / p.views < 0.3) flags.push('few_ips');
    const own = ownIps[p.partner_id]; if (own) { let n = 0; for (const ip of p.ips) if (own.has(ip)) n++; if (n) flags.push('same_network_as_partner'); }
    return { partner_id: p.partner_id, views: p.views, weight: Math.round(p.weight * 10000) / 10000, amount_usd: Math.round(amount * 1e6) / 1e6, viewers: p.users.size, ips: p.ips.size, flags };
  }).sort((a, b) => b.amount_usd - a.amount_usd);
  return { week_start: start, week_end: weekEnd, eligible_views: rows.length, total_views: rows.length, total_weight: Math.round(totalW * 10000) / 10000, share_pct: share * 100, lines };
}

// What a partner has earned / can take out
async function wallet(partnerId, cfg) {
  const [ls, ps] = await Promise.all([
    C.sbAll(`settlement_lines?partner_id=eq.${partnerId}&select=amount_usd,settlements!inner(status,voe_paid,voe_paid_at,approved_at,week_start,week_end)`, 30000, 'settlement_id.asc,partner_id.asc'),
    C.sbAll(`payouts?partner_id=eq.${partnerId}&select=id,amount_usd,status,method,created_at,decided_at,txn_ref,admin_note`, 30000, 'id.desc'),
  ]);
  const holdMs = (+cfg.hold_days || 0) * 864e5, now = Date.now();
  let available = 0, held = 0, waiting = 0;
  for (const l of ls) {
    const s = l.settlements; if (!s || s.status !== 'approved') { waiting += +l.amount_usd; continue; }
    const since = s.voe_paid_at || s.approved_at;
    if (s.voe_paid && since && now - new Date(since).getTime() >= holdMs) available += +l.amount_usd; else held += +l.amount_usd;
  }
  const reserved = ps.filter(p => p.status !== 'rejected').reduce((a, p) => a + +p.amount_usd, 0);
  const paid = ps.filter(p => p.status === 'paid').reduce((a, p) => a + +p.amount_usd, 0);
  const r4 = n => Math.round(n * 10000) / 10000;
  const weeks = ls.filter(l => l.settlements).map(l => ({ week_start: l.settlements.week_start, week_end: l.settlements.week_end, amount_usd: r4(+l.amount_usd), state: l.settlements.status !== 'approved' ? 'checking' : (l.settlements.voe_paid ? 'confirmed' : 'approved') }))
    .sort((a, b) => a.week_end < b.week_end ? 1 : -1).slice(0, 26);
  return { weeks, available: r4(Math.max(0, available - reserved)), held: r4(held), draft: r4(waiting), paid: r4(paid), requested: r4(ps.filter(p => p.status === 'requested').reduce((a, p) => a + +p.amount_usd, 0)), payouts: ps.slice(0, 50) };
}

// Live USD→INR (no key needed). Cached 6 h in partner_settings; falls back to the last good value, then to the manual rate.
const FX_SOURCES = [
  ['https://open.er-api.com/v6/latest/USD', j => j && j.rates && j.rates.INR],
  ['https://api.frankfurter.app/latest?from=USD&to=INR', j => j && j.rates && j.rates.INR],
];
const _fx = { until: 0 };   // after both live sources failed, do not retry for 10 min on this server
// opts.display → only for SHOWING a rate: never wait for the network, any cached rate is fine.
async function getUsdInr(cfg, opts) {
  const manual = +cfg.usd_inr || 85;
  if (cfg.usd_inr_auto === false) return { rate: manual, source: 'manual' };
  let cache = null;
  const r = await C.sb('partner_settings?key=eq.usd_inr_cache&select=value');
  if (Array.isArray(r.data) && r.data[0]) cache = r.data[0].value;
  if (cache && cache.rate && Date.now() - new Date(cache.at).getTime() < 6 * 3600e3) return { rate: +cache.rate, source: 'live', at: cache.at };
  if (opts && opts.display) return cache && cache.rate ? { rate: +cache.rate, source: 'last-known', at: cache.at } : { rate: manual, source: 'manual' };
  if (_fx.until > Date.now()) return cache && cache.rate ? { rate: +cache.rate, source: 'last-known', at: cache.at } : { rate: manual, source: 'manual' };
  for (const [url, pick] of FX_SOURCES) {
    try {
      const resp = await fetch(url, { signal: AbortSignal.timeout(2500) });
      if (!resp.ok) continue;
      const v = +pick(await resp.json());
      if (v >= 50 && v <= 200) {
        const at = new Date().toISOString();
        await C.sb('partner_settings?on_conflict=key', { method: 'POST', prefer: 'resolution=merge-duplicates', body: { key: 'usd_inr_cache', value: { rate: v, at }, updated_at: at } });
        return { rate: v, source: 'live', at };
      }
    } catch (e) {}
  }
  _fx.until = Date.now() + 10 * 60e3;
  if (cache && cache.rate) return { rate: +cache.rate, source: 'last-known', at: cache.at };
  return { rate: manual, source: 'manual' };
}

// Learn the real "$ per weighted view" from the latest approved settlements (money Voe really paid ÷ weight of our counted views).
const _lb = { exp: 0, v: null };
async function learnedBase() {
  if (_lb.exp > Date.now()) return _lb.v;
  const out = await _learnedBase(); _lb.v = out; _lb.exp = Date.now() + 30000; return out;
}
async function _learnedBase() {
  const r = await C.sb('settlements?status=eq.approved&select=voe_total_usd,total_weight,week_end&order=week_end.desc&limit=4');
  const rows = Array.isArray(r.data) ? r.data.filter(x => +x.total_weight > 0) : [];
  if (!rows.length) return null;
  const money = rows.reduce((a, x) => a + +x.voe_total_usd, 0), weight = rows.reduce((a, x) => a + +x.total_weight, 0);
  return weight > 0 ? { base: money / weight, weeks: rows.length } : null;
}

module.exports = { clearCaches, wOf, learnedBase, getUsdInr, DEFAULTS, getSettings, compute, wallet, DAY_RE, addDays };
