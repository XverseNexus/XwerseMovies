/* xwerse-venom.js — "venom" buttons (black symbiote goo that reaches for the cursor).
   Effect: Venom Button © 2026 exteestudio, MIT (https://github.com/exteestudio/venom-button), adapted in /venom-embed.html.
   Usage:  <a href="/Plans" data-venom data-venom-label="Premium" data-venom-scale="0.58">…</a>
   - Desktop (mouse, WebGL2, motion allowed): the live 3D effect runs in a small transparent iframe over the button.
   - Phones / touch / reduced motion / weak devices: a glossy black pill with a silver label (no extra download, no GPU cost).
   The real <a>/<button> stays in charge of clicks, keyboard and screen readers. */
(function () {
  'use strict';
  if (window.XVenom) return;
  var PAD = 96;                        // px of room around the pill for the tendrils
  var fine = matchMedia('(hover:hover) and (pointer:fine)').matches;
  var reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var weak = !!((navigator.connection && navigator.connection.saveData) || (navigator.hardwareConcurrency && navigator.hardwareConcurrency < 4) || (navigator.deviceMemory && navigator.deviceMemory < 4));
  var gl2 = false; try { gl2 = !!document.createElement('canvas').getContext('webgl2'); } catch (e) {}
  var LIVE = fine && !reduced && !weak && gl2;

  var css = document.createElement('style');
  css.textContent =
    '.xv-v{position:relative;display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;border:0!important;border-radius:999px!important;' +
    'background:radial-gradient(120% 140% at 30% 20%,#3a3a42,#131316 62%)!important;color:#ececf0!important;text-decoration:none;font-weight:700;letter-spacing:.2px;cursor:pointer;white-space:nowrap;' +
    'box-shadow:0 10px 18px -10px rgba(0,0,0,.75),inset 0 1px 0 rgba(255,255,255,.2),inset 0 -1px 0 rgba(255,255,255,.04)!important;-webkit-tap-highlight-color:transparent;transition:transform .15s,filter .15s}' +
    '.xv-v:hover{filter:brightness(1.12)}.xv-v:active{transform:translateY(1px) scale(.985)}' +
    '.xv-v:focus-visible{outline:2px solid #fff;outline-offset:4px}' +
    '.xv-v.xv-live{background:transparent!important;box-shadow:none!important;color:transparent!important;filter:none!important;transform:none!important}' +
    '.xv-v.xv-live *{color:transparent!important}' +
    '.xv-v iframe{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);border:0;pointer-events:none;background:transparent;opacity:0;transition:opacity .35s;z-index:5}' +
    '.xv-v.xv-live iframe{opacity:1}' +
    'html.xv-engaged,html.xv-engaged *{cursor:none!important}';
  document.head.appendChild(css);

  var all = [], engaged = {};

  function post(v, o) { try { v.frame.contentWindow.postMessage(Object.assign({ xv: 'in' }, o), location.origin); } catch (e) {} }

  function mount(el, o) {
    o = o || {};
    if (!el || el._xv) return;
    var label = o.label || el.getAttribute('data-venom-label') || (el.textContent || '').replace(/\s+/g, ' ').trim();
    var scale = Number(o.scale || el.getAttribute('data-venom-scale')) || 0.7;
    el._xv = true;
    el.classList.add('xv-v');
    if (!el.getAttribute('aria-label')) el.setAttribute('aria-label', label);
    if (!LIVE) return;                                   // touch / weak device: the glossy black pill is the final look
    var v = { el: el, inside: false, id: all.length, frame: null, live: false };
    all.push(v);
    var go = function () {
      var f = document.createElement('iframe');
      f.setAttribute('aria-hidden', 'true'); f.setAttribute('tabindex', '-1'); f.setAttribute('title', '');
      f.style.width = '320px'; f.style.height = '200px';
      f.src = '/venom-embed.html?v=1&scale=' + scale + '&l=' + encodeURIComponent(label);
      el.appendChild(f); v.frame = f;
      v.timer = setTimeout(function () { if (!v.live) { f.remove(); v.frame = null; } }, 9000);   // never loaded: keep the fallback pill
    };
    var start = function () { setTimeout(function () { (window.requestIdleCallback || function (c) { c(); })(go, { timeout: 2500 }); }, 700); };
    if (document.readyState === 'complete') start(); else addEventListener('load', start, { once: true });
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (es) { v.visible = es[0].isIntersecting; if (v.frame) post(v, { t: 'sleep', on: !v.visible }); }).observe(el);
    }
  }

  addEventListener('message', function (e) {
    if (e.origin !== location.origin) return;
    var d = e.data; if (!d) return;
    for (var i = 0; i < all.length; i++) {
      var v = all[i]; if (!v.frame || e.source !== v.frame.contentWindow) continue;
      if (d.xv === 'dims' && d.pw > 20) {
        v.el.style.width = Math.round(d.pw) + 'px'; v.el.style.height = Math.round(d.ph) + 'px';
        v.el.style.padding = '0'; v.el.style.minWidth = '0';
        v.frame.style.width = Math.round(d.pw + PAD * 2) + 'px'; v.frame.style.height = Math.round(d.ph + PAD * 2) + 'px';
        if (!v.live) { v.live = true; clearTimeout(v.timer); setTimeout(function (x) { x.el.classList.add('xv-live'); }, 350, v); }
      } else if (d.xv === 'engaged') {
        if (d.on) engaged[v.id] = 1; else delete engaged[v.id];
        document.documentElement.classList.toggle('xv-engaged', Object.keys(engaged).length > 0);
      }
    }
  });

  // one global pointer pipe for all venom buttons
  var raf = 0, px = 0, py = 0;
  function pump() {
    raf = 0;
    for (var i = 0; i < all.length; i++) {
      var v = all[i]; if (!v.frame || !v.live) continue;
      var r = v.frame.getBoundingClientRect();
      var inn = px >= r.left && px <= r.right && py >= r.top && py <= r.bottom;
      if (inn) { post(v, { t: 'move', x: px - r.left, y: py - r.top }); v.inside = true; }
      else if (v.inside) { post(v, { t: 'leave' }); v.inside = false; }
    }
  }
  addEventListener('pointermove', function (e) { if (e.pointerType === 'touch') return; px = e.clientX; py = e.clientY; if (!raf) raf = requestAnimationFrame(pump); }, { passive: true });
  function btnEvt(type) {
    return function (e) {
      for (var i = 0; i < all.length; i++) {
        var v = all[i]; if (!v.frame || !v.live) continue;
        if (type === 'down' && !v.el.contains(e.target)) continue;
        if (type === 'up' && !v.down && !v.el.contains(e.target)) continue;
        var r = v.frame.getBoundingClientRect();
        v.down = type === 'down';
        post(v, { t: type, x: e.clientX - r.left, y: e.clientY - r.top });
      }
    };
  }
  addEventListener('pointerdown', btnEvt('down'), true);
  addEventListener('pointerup', btnEvt('up'), true);
  document.documentElement.addEventListener('pointerleave', function () { all.forEach(function (v) { if (v.frame && v.inside) { post(v, { t: 'leave' }); v.inside = false; } }); });
  addEventListener('blur', function () { all.forEach(function (v) { if (v.frame) post(v, { t: 'leave' }); }); });

  window.XVenom = { mount: mount, live: LIVE };
  var auto = function () { Array.prototype.forEach.call(document.querySelectorAll('[data-venom]'), function (el) { mount(el); }); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', auto); else auto();
})();
