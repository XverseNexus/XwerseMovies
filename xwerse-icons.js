/* xwerse-icons.js — one consistent, Netflix-style icon set (thin outline, single colour) for the whole site.
   No library, no network: small inline SVGs. Every page that loads xwerse-config.js gets it automatically.
   It swaps emoji characters (also those that other scripts write into the page later) for SVG icons that take
   the colour and size of the surrounding text, so they look identical on every phone and PC.
   Add data-noicon to an element to leave its text untouched. */
(function () {
  'use strict';
  if (window.XIcons) return;
  var P = {
    diamond: '<path d="M6 3h12l4 6-10 12L2 9z"/><path d="M2 9h20M9 3l3 6 3-6M9 9l3 12 3-12"/>',
    bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    okc: '<circle cx="12" cy="12" r="10"/><path d="m8 12 3 3 5-6"/>',
    nok: '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6M9 9l6 6"/>',
    warn: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
    film: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M7 3v18M17 3v18M3 8h4M3 12h18M3 16h4M17 8h4M17 16h4"/>',
    tv: '<rect x="2" y="7" width="20" height="14" rx="2"/><path d="m17 2-5 5-5-5"/>',
    lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    trash: '<path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
    user: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
    users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
    clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
    home: '<path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 22V12h6v10"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
    mail: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 6L2 7"/>',
    phone: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/>',
    building: '<rect x="4" y="2" width="16" height="20" rx="2"/><path d="M9 22v-4h6v4M8 6h.01M12 6h.01M16 6h.01M8 10h.01M12 10h.01M16 10h.01M8 14h.01M12 14h.01M16 14h.01"/>',
    card: '<rect x="1" y="4" width="22" height="16" rx="2"/><path d="M1 10h22"/>',
    scale: '<path d="M12 3v18M5 21h14M5 7h14M5 7l-3 8a4 4 0 0 0 6 0zM19 7l-3 8a4 4 0 0 0 6 0z"/>',
    coin: '<circle cx="12" cy="12" r="10"/><path d="M8 8h8M8 12h8M8 8c5 0 5 4 0 4l5 5"/>',
    chart: '<path d="M18 20V10M12 20V4M6 20v-6"/>',
    save: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><path d="M17 21v-8H7v8M7 3v5h8"/>',
    star: '<path fill="currentColor" stroke="none" d="m12 2 3.1 6.6 7 .8-5.2 4.8 1.4 7L12 17.5 5.7 21.2l1.4-7L1.9 9.4l7-.8z"/>',
    bolt: '<path d="M13 2 3 14h9l-1 8 10-12h-9z"/>',
    mute: '<path d="M11 5 6 9H2v6h4l5 4zM23 9l-6 6M17 9l6 6"/>',
    vol: '<path d="M11 5 6 9H2v6h4l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/>',
    up: '<path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.3a2 2 0 0 0 2-1.7l1.4-9a2 2 0 0 0-2-2.3zM7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3"/>',
    down: '<g transform="rotate(180 12 12)"><path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.3a2 2 0 0 0 2-1.7l1.4-9a2 2 0 0 0-2-2.3zM7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3"/></g>',
    heart: '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1L12 21l7.8-7.6 1-1a5.5 5.5 0 0 0 0-7.8z"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    minus: '<path d="M5 12h14"/>',
    dl: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
    clip: '<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/>',
    edit: '<path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V2H6.5A2.5 2.5 0 0 0 4 4.5zM4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5"/>',
    chat: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    mega: '<path d="M3 11v3a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1zM15 8a5 5 0 0 1 0 8"/>',
    menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
    refresh: '<path d="M23 4v6h-6M1 20v-6h6"/><path d="M3.5 9a9 9 0 0 1 14.9-3.4L23 10M1 14l4.6 4.4A9 9 0 0 0 20.5 15"/>',
    undo: '<path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-15-6.7L3 13"/>',
    cart: '<circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.7 13.4a2 2 0 0 0 2 1.6h9.7a2 2 0 0 0 2-1.6L23 6H6"/>',
    cal: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
    bank: '<path d="M3 21h18M5 21V10M9 21V10M15 21V10M19 21V10M2 10l10-7 10 7z"/>',
    help: '<circle cx="12" cy="12" r="10"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01"/>',
    eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8S1 12 1 12z"/><circle cx="12" cy="12" r="3"/>',
    info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
    mask: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>'
  };
  // character → [icon, colour|'', optional extra style]
  var G = {
    '💎': ['diamond'], '🔔': ['bell'], '🔕': ['bell'], '🔍': ['search'], '🔎': ['search'],
    '✓': ['check'], '✔': ['check'], '✔️': ['check'], '✕': ['x'], '✖': ['x'], '✖️': ['x'], '✗': ['x'],
    '✅': ['okc', '#46d369'], '❌': ['nok', '#e50914'], '⚠️': ['warn', '#f5a623'], '⚠': ['warn', '#f5a623'],
    '🎬': ['film'], '📺': ['tv'], '🔒': ['lock'], '🔐': ['lock'], '🔓': ['lock'], '🗑️': ['trash'], '🗑': ['trash'],
    '⚙️': ['gear'], '⚙': ['gear'], '👤': ['user'], '👥': ['users'], '🤝': ['users'], '🕐': ['clock'], '⏱️': ['clock'], '⏰': ['clock'], '🕒': ['clock'],
    '🏠': ['home'], '🛡️': ['shield'], '🛡': ['shield'], '📧': ['mail'], '✉️': ['mail'], '📞': ['phone'], '🏢': ['building'],
    '💳': ['card'], '⚖️': ['scale'], '⚖': ['scale'], '💰': ['coin'], '💸': ['coin'], '💵': ['coin'], '📊': ['chart'], '📈': ['chart'],
    '💾': ['save'], '⭐': ['star'], '★': ['star'], '⚡': ['bolt'], '🔇': ['mute'], '🔊': ['vol'], '🔉': ['vol'], '👍': ['up'], '👎': ['down'], '❤️': ['heart'], '❤': ['heart'],
    '➕': ['plus'], '➖': ['minus'], '⬇️': ['dl'], '⬇': ['dl'], '🔗': ['link'], '📋': ['clip'], '📝': ['edit'], '✏️': ['edit'], '📘': ['book'], '📖': ['book'],
    '💬': ['chat'], '📢': ['mega'], '📣': ['mega'], '☰': ['menu'], '↻': ['refresh'], '🔄': ['refresh'], '↩️': ['undo'], '↩': ['undo'],
    '🛒': ['cart'], '📅': ['cal'], '🏦': ['bank'], '❓': ['help'], '👁️': ['eye'], 'ℹ️': ['info']
  };
  // decorative emoji that Netflix would never show next to a row / button title: dropped when they follow a word
  var DROP = '🔥💥😂😱🎭👻🚀🔪🌺🦁🌴👶👆🎉✨🎁📌🙌👇👉😊🥳💫🌟';
  var keys = Object.keys(G).sort(function (a, b) { return b.length - a.length; });
  var esc = function (s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); };
  var RE = new RegExp('(' + keys.map(esc).join('|') + ')\\uFE0F?', 'gu');
  var DROP_RE = new RegExp('[' + DROP + ']\\uFE0F?', 'gu');
  var CHECK = /[🔥💥😂😱🎭👻🚀🔪🌺🦁🌴👶👆🎉✨🎁📌🙌👇👉😊🥳💫🌟✓✔✕✖✗☰↻🔔🔕🔍🔎💎🎬📺🔒🔐🔓🗑⚙👤👥🤝🕐⏱⏰🕒🏠🛡📧✉📞🏢💳⚖💰💸💵📊📈💾⭐★⚡🔇🔊🔉👍👎❤➕➖⬇🔗📋📝✏📘📖💬📢📣🔄↩🛒📅🏦❓👁ℹ✅❌⚠]/u;
  var SKIP = { SCRIPT: 1, STYLE: 1, TEXTAREA: 1, OPTION: 1, TITLE: 1, NOSCRIPT: 1, SVG: 1, INPUT: 1, SELECT: 1, CODE: 1, PRE: 1 };

  function svg(name, color) {
    var st = 'width:1.1em;height:1.1em;vertical-align:-.2em;display:inline-block;flex:none' + (color ? ';color:' + color : '');
    return '<svg class="xv-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" style="' + st + '" aria-hidden="true">' + P[name] + '</svg>';
  }
  function skip(el) { for (; el && el.nodeType === 1; el = el.parentNode) { if (SKIP[el.tagName.toUpperCase()] || el.hasAttribute('data-noicon') || el.isContentEditable) return true; } return false; }

  function fixText(n) {
    var t = n.nodeValue; if (!t || !CHECK.test(t)) return;
    var p = n.parentNode; if (!p || skip(p)) return;
    // 1) decorative emoji after a word ("Trending Now 🔥") → removed
    if (/[A-Za-z0-9ऀ-ॿ]/.test(t)) t = t.replace(DROP_RE, '').replace(/[ \t]+$/g, '').replace(/[ \t]{2,}/g, ' ');
    // 2) real icons → inline SVG
    if (!RE.test(t)) { RE.lastIndex = 0; if (t !== n.nodeValue) n.nodeValue = t; return; }
    RE.lastIndex = 0;
    var frag = document.createDocumentFragment(), last = 0, m;
    while ((m = RE.exec(t))) {
      if (m.index > last) frag.appendChild(document.createTextNode(t.slice(last, m.index)));
      var g = G[m[1]] || G[m[0].replace(/️$/, '')];
      var tpl = document.createElement('span'); tpl.innerHTML = svg(g[0], g[1]);
      frag.appendChild(tpl.firstChild);
      last = m.index + m[0].length;
    }
    if (last < t.length) frag.appendChild(document.createTextNode(t.slice(last)));
    p.replaceChild(frag, n);
  }
  function walk(root) {
    if (!root) return;
    if (root.nodeType === 3) return fixText(root);
    if (root.nodeType !== 1 || skip(root)) return;
    var w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null), list = [], n;
    while ((n = w.nextNode())) { if (n.nodeValue && CHECK.test(n.nodeValue)) list.push(n); }
    list.forEach(fixText);
  }
  var queue = [], busy = false;
  function flush() { busy = false; var q = queue; queue = []; q.forEach(function (n) { if (n.isConnected !== false) walk(n); }); }
  function schedule(n) { queue.push(n); if (!busy) { busy = true; (window.requestAnimationFrame || setTimeout)(flush); } }

  function start() {
    walk(document.body);
    new MutationObserver(function (ms) {
      for (var i = 0; i < ms.length; i++) {
        var m = ms[i];
        if (m.type === 'characterData') schedule(m.target);
        else for (var j = 0; j < m.addedNodes.length; j++) { var a = m.addedNodes[j]; if (a.nodeType === 3 || (a.nodeType === 1 && a.tagName !== 'svg')) schedule(a); }
      }
    }).observe(document.body, { childList: true, characterData: true, subtree: true });
  }
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
  window.XIcons = { svg: svg, names: Object.keys(P), scan: function (r) { walk(r || document.body); } };
})();
