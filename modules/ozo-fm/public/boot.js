/* ozo fm's first script: plain ES5 on purpose, so a browser too old for the page still runs it and shows a dark,
   friendly page instead of a blank one. It stands down as soon as the page's own script starts
   (window.__fmBooted); the page calls window.__fmFallback(why) itself when the device can't run the music
   (tier.ts). Otherwise it shows the page when the main script fails to parse, or nothing has started after 12 s, or
   the page started but drew nothing in 10 s. */
/* Small fills for what the page uses that Chrome 80 to 98 and Safari 14.1 to 15 lack (the syntax is lowered at
   build time; these are the library calls): String replaceAll, at() on arrays, strings and typed arrays,
   structuredClone (plain data only, which is all the page clones), Object.hasOwn, and canvas roundRect. */
(function () {
  function def(o, k, v) { if (o && !o[k]) try { Object.defineProperty(o, k, { value: v, writable: true, configurable: true }); } catch (e) { /* frozen */ } }
  def(String.prototype, 'replaceAll', function (a, b) {
    if (a instanceof RegExp) return this.replace(a, b);
    return String(this).split(String(a)).join(typeof b === 'function' ? b(String(a)) : String(b));
  });
  function at(n) { n = Math.trunc(n) || 0; if (n < 0) n += this.length; return n < 0 || n >= this.length ? undefined : this[n]; }
  def(Array.prototype, 'at', at);
  def(String.prototype, 'at', at);
  if (typeof Int8Array !== 'undefined') def(Object.getPrototypeOf(Int8Array.prototype), 'at', at);
  def(Object, 'hasOwn', function (o, k) { return Object.prototype.hasOwnProperty.call(o, k); });
  if (typeof window.structuredClone !== 'function') window.structuredClone = function (v) { return v === undefined ? v : JSON.parse(JSON.stringify(v)); };
  var C = window.CanvasRenderingContext2D;
  if (C) def(C.prototype, 'roundRect', function (x, y, w, h, r) {
    var q = typeof r === 'number' ? r : r && r.length ? (typeof r[0] === 'number' ? r[0] : (r[0] && r[0].x) || 0) : 0;
    q = Math.max(0, Math.min(q, Math.abs(w) / 2, Math.abs(h) / 2));
    this.moveTo(x + q, y); this.arcTo(x + w, y, x + w, y + h, q); this.arcTo(x + w, y + h, x, y + h, q);
    this.arcTo(x, y + h, x, y, q); this.arcTo(x, y, x + w, y, q); this.closePath();
  });
})();

(function () {
  var shown = false;
  function show(why) {
    if (shown) return;
    shown = true;
    var el = document.getElementById('fm-fallback');
    var root = document.getElementById('root');
    if (root) root.style.display = 'none';
    if (!el) return;
    var w = document.getElementById('fm-fallback-why');
    if (w && why) w.textContent = 'What stopped it: ' + why + '.';
    el.hidden = false;
  }
  window.__fmFallback = show;
  window.addEventListener('error', function (e) {
    if (window.__fmBooted) return;
    var m = String((e && e.message) || '');
    if (/SyntaxError|Unexpected token|Unexpected identifier|expected/i.test(m)) show('this browser could not read the page');
  });
  var ready = function () {
    setTimeout(function () { if (!window.__fmBooted) show('this browser could not start the page'); }, 12000);
    setTimeout(function () {
      var root = document.getElementById('root');
      if (window.__fmBooted && root && !root.firstChild && !shown) show('the page could not start here');
    }, 10000);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready); else ready();
})();
