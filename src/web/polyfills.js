// Fills in newer JavaScript features that older browsers (smart TVs, set-top boxes, old Android WebViews) lack and that the PDF
// reader needs. Each one is added only if missing. Plain script, no imports: it is loaded first in the app AND copied to the
// front of the PDF worker (a worker is a separate world and needs its own copy). See vite.config.ts.
(function () {
  var g = typeof globalThis !== "undefined" ? globalThis : self;
  function def(obj, name, fn) { if (obj && typeof obj[name] !== "function") Object.defineProperty(obj, name, { value: fn, writable: true, configurable: true }); }

  // bytes <-> hex and base64 (the PDF worker's file fingerprint needs toHex)
  var U8 = g.Uint8Array;
  def(U8.prototype, "toHex", function () { var s = ""; for (var i = 0; i < this.length; i++) s += (this[i] < 16 ? "0" : "") + this[i].toString(16); return s; });
  def(U8.prototype, "toBase64", function (o) {
    var s = "", step = 0x8000;
    for (var i = 0; i < this.length; i += step) s += String.fromCharCode.apply(null, this.subarray(i, i + step));
    var b = btoa(s);
    if (o && o.alphabet === "base64url") b = b.replace(/\+/g, "-").replace(/\//g, "_");
    if (o && o.omitPadding) b = b.replace(/=+$/, "");
    return b;
  });
  def(U8, "fromBase64", function (str, o) {
    var t = String(str).replace(/[\t\n\f\r ]+/g, "");
    if (o && o.alphabet === "base64url") t = t.replace(/-/g, "+").replace(/_/g, "/");
    while (t.length % 4) t += "=";
    var bin = atob(t), out = new U8(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  });
  def(U8, "fromHex", function (str) {
    var s = String(str);
    if (s.length % 2 || /[^0-9a-f]/i.test(s)) throw new SyntaxError("Invalid hex string");
    var out = new U8(s.length / 2);
    for (var i = 0; i < out.length; i++) out[i] = parseInt(s.substr(i * 2, 2), 16);
    return out;
  });

  def(Promise, "withResolvers", function () { var resolve, reject; var promise = new Promise(function (a, b) { resolve = a; reject = b; }); return { promise: promise, resolve: resolve, reject: reject }; });

  // Map / WeakMap "get it or add it"
  [g.Map, g.WeakMap].forEach(function (C) {
    if (!C) return;
    def(C.prototype, "getOrInsert", function (k, v) { if (!this.has(k)) this.set(k, v); return this.get(k); });
    def(C.prototype, "getOrInsertComputed", function (k, f) { if (!this.has(k)) this.set(k, f(k)); return this.get(k); });
  });

  // Set algebra
  var SP = g.Set.prototype;
  function keysOf(o) { var out = [], it = o.keys(); for (var r = it.next(); !r.done; r = it.next()) out.push(r.value); return out; }
  def(SP, "union", function (o) { var r = new Set(this); keysOf(o).forEach(function (x) { r.add(x); }); return r; });
  def(SP, "intersection", function (o) { var r = new Set(), self = this; keysOf(o).forEach(function (x) { if (self.has(x)) r.add(x); }); return r; });
  def(SP, "difference", function (o) { var r = new Set(this); keysOf(o).forEach(function (x) { r.delete(x); }); return r; });
  def(SP, "symmetricDifference", function (o) { var r = new Set(this), self = this; keysOf(o).forEach(function (x) { if (self.has(x)) r.delete(x); else r.add(x); }); return r; });
  def(SP, "isSubsetOf", function (o) { var ok = true; this.forEach(function (x) { if (!o.has(x)) ok = false; }); return ok; });
  def(SP, "isSupersetOf", function (o) { var self = this; return keysOf(o).every(function (x) { return self.has(x); }); });
  def(SP, "isDisjointFrom", function (o) { var self = this; return !keysOf(o).some(function (x) { return self.has(x); }); });

  if (typeof g.URL === "function") def(g.URL, "parse", function (u, b) { try { return b === undefined ? new URL(u) : new URL(u, b); } catch (e) { return null; } });

  // small array / string / object helpers
  var AP = Array.prototype;
  def(AP, "at", function (n) { n = Math.trunc(n) || 0; if (n < 0) n += this.length; return this[n]; });
  def(AP, "findLast", function (f, t) { for (var i = this.length - 1; i >= 0; i--) if (f.call(t, this[i], i, this)) return this[i]; return undefined; });
  def(AP, "findLastIndex", function (f, t) { for (var i = this.length - 1; i >= 0; i--) if (f.call(t, this[i], i, this)) return i; return -1; });
  def(AP, "toSorted", function (f) { return AP.slice.call(this).sort(f); });
  def(AP, "toReversed", function () { return AP.slice.call(this).reverse(); });
  def(String.prototype, "at", function (n) { n = Math.trunc(n) || 0; if (n < 0) n += this.length; return n < 0 || n >= this.length ? undefined : this.charAt(n); });
  def(String.prototype, "replaceAll", function (s, r) {
    if (s instanceof RegExp) { if (!s.global) throw new TypeError("replaceAll must be called with a global RegExp"); return this.replace(s, r); }
    return this.replace(new RegExp(String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g"), r);
  });
  def(Object, "hasOwn", function (o, k) { return Object.prototype.hasOwnProperty.call(o, k); });
  def(Array, "fromAsync", function (it) { return (async function () { var out = []; for await (var x of it) out.push(x); return out; })(); });
})();
