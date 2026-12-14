/* anim.js — a tiny manim-like animation engine for canvas slides.
 *
 * A Scene owns a canvas (drawn every frame from its state) and an overlay of
 * KaTeX labels. Its `script` is an async timeline:
 *     await sc.play(1.2, p => { state.x = lerp(0, 1, p) })   // eased tween
 *     await sc.wait(0.5)
 *     await sc.beat()        // waits for the presenter (→ / space / clicker)
 * In "instant" mode (print / going back) every primitive resolves at once so
 * the script runs straight to its final frame.
 * Plain script (no ES modules) so that index.html works from file://.
 */
(function () {
  "use strict";
  const A = {};
  window.Anim = A;

  /* ---------------- seeded randomness ---------------- */
  A.rng = function (seed) {
    let s = seed >>> 0;
    const r = {};
    r.u = function () {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    r.normal = function () {
      let u = 0;
      while (u === 0) u = r.u();
      return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r.u());
    };
    r.gamma = function (a) {
      if (a < 1) return r.gamma(1 + a) * Math.pow(r.u(), 1 / a);
      const d = a - 1 / 3, c = 1 / Math.sqrt(9 * d);
      for (;;) {
        let x, v;
        do { x = r.normal(); v = 1 + c * x; } while (v <= 0);
        v = v * v * v;
        const u = r.u();
        if (u < 1 - 0.0331 * x * x * x * x) return d * v;
        if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
      }
    };
    r.beta = function (a, b) { const x = r.gamma(a), y = r.gamma(b); return x / (x + y); };
    r.bern = function (p) { return r.u() < p ? 1 : 0; };
    return r;
  };

  /* ---------------- maths ---------------- */
  const LG = [0.99999999999980993, 676.5203681218851, -1259.1392167224028,
    771.32342877765313, -176.61502916214059, 12.507343278686905,
    -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  A.lgamma = function lgamma(x) {
    if (x < 0.5) return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * x))) - lgamma(1 - x);
    x -= 1;
    let a = LG[0];
    const t = x + 7.5;
    for (let i = 1; i < 9; i++) a += LG[i] / (x + i);
    return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
  };
  A.betaPdf = function (x, a, b) {
    if (x <= 0 || x >= 1) {
      if (x === 0 && a === 1) return b;
      if (x === 1 && b === 1) return a;
      return 0;
    }
    return Math.exp((a - 1) * Math.log(x) + (b - 1) * Math.log(1 - x) +
      A.lgamma(a + b) - A.lgamma(a) - A.lgamma(b));
  };
  A.normPdf = function (x, m, s) {
    const z = (x - m) / s;
    return Math.exp(-0.5 * z * z) / (s * Math.sqrt(2 * Math.PI));
  };
  A.linspace = function (a, b, n) {
    const out = new Float64Array(n);
    for (let i = 0; i < n; i++) out[i] = a + (b - a) * i / (n - 1);
    return out;
  };
  /* full discrete convolution, multiplied by dx (density of a sum) */
  A.convolve = function (f, g, dx) {
    const n = f.length, m = g.length, out = new Float64Array(n + m - 1);
    for (let i = 0; i < n; i++) {
      const fi = f[i];
      if (fi === 0) continue;
      for (let j = 0; j < m; j++) out[i + j] += fi * g[j];
    }
    for (let k = 0; k < out.length; k++) out[k] *= dx;
    return out;
  };
  A.trapz = function (y, dx) {
    let s = 0;
    for (let i = 1; i < y.length; i++) s += 0.5 * (y[i] + y[i - 1]);
    return s * dx;
  };
  /* density of sum_i theta_i with theta_i ~ Beta(a_i, b_i), on the grid
     k*dx, k = 0..n*(K-1), K = 1/dx + 1 points per factor (as TSposterior.py) */
  A.sumOfBetas = function (as, bs, K) {
    K = K || 101;
    const x = A.linspace(0, 1, K), dx = 1 / (K - 1);
    const fac = (a, b) => {
      const y = new Float64Array(K);
      for (let i = 0; i < K; i++) y[i] = A.betaPdf(x[i], a, b);
      // integrable endpoint singularities (a or b < 1): use the average density
      // over the half cell at the endpoint, ∫_0^{dx/2} c x^{a-1} dx / (dx/2) ≈ pdf(dx/2) / a
      if (a < 1) y[0] = A.betaPdf(dx / 2, a, b) / a;
      if (b < 1) y[K - 1] = A.betaPdf(1 - dx / 2, a, b) / b;
      return y;
    };
    let p = fac(as[0], bs[0]);
    for (let i = 1; i < as.length; i++) {
      p = A.convolve(p, fac(as[i], bs[i]), dx);
      const z = A.trapz(p, dx);
      for (let k = 0; k < p.length; k++) p[k] /= z;
    }
    if (as.length === 1) { const z = A.trapz(p, dx); for (let k = 0; k < p.length; k++) p[k] /= z; }
    return { x: A.linspace(0, as.length, p.length), y: p, dx: dx };
  };
  /* exact Irwin-Hall survival P(U_1 + ... + U_m > x), for x >= m/2:
     P(S > x) = P(S < m - x) = (1/m!) sum_{k <= y} (-1)^k C(m,k) (y-k)^m, y = m - x */
  A.ihSurvival = function (x, m) {
    const y = m - x;
    if (y <= 0) return 0;
    let s = 0, logC = 0;
    for (let k = 0; k <= Math.floor(y) && k <= m; k++) {
      if (k > 0) logC += Math.log(m - k + 1) - Math.log(k);
      s += (k % 2 ? -1 : 1) * Math.exp(logC + m * Math.log(y - k) - A.lgamma(m + 1));
    }
    return Math.max(s, 0);
  };
  /* tail probability P(S > c) of a gridded density */
  A.tail = function (dens, c) {
    let s = 0;
    for (let k = 1; k < dens.y.length; k++) {
      const x0 = dens.x[k - 1], x1 = dens.x[k];
      if (x1 <= c) continue;
      const w = x0 >= c ? (x1 - x0) : (x1 - c);
      s += 0.5 * (dens.y[k] + dens.y[k - 1]) * w;
    }
    return s;
  };

  /* ---------------- easing & colours ---------------- */
  A.ease = {
    linear: p => p,
    smooth: p => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2),
    out: p => 1 - Math.pow(1 - p, 3),
    in: p => p * p * p,
    back: p => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2); },
  };
  A.lerp = (a, b, p) => a + (b - a) * p;
  A.clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  A.lerpArr = function (a, b, p) {
    const n = Math.min(a.length, b.length), out = new Float64Array(n);
    for (let i = 0; i < n; i++) out[i] = a[i] + (b[i] - a[i]) * p;
    return out;
  };
  /* resample a curve (xs, ys) onto a target x grid (zero outside) */
  A.resample = function (xs, ys, grid) {
    const out = new Float64Array(grid.length);
    let j = 0;
    for (let i = 0; i < grid.length; i++) {
      const g = grid[i];
      if (g < xs[0] || g > xs[xs.length - 1]) { out[i] = 0; continue; }
      while (j < xs.length - 2 && xs[j + 1] < g) j++;
      const t = (g - xs[j]) / (xs[j + 1] - xs[j] || 1);
      out[i] = ys[j] + (ys[j + 1] - ys[j]) * A.clamp(t, 0, 1);
    }
    return out;
  };
  function hex2rgb(h) {
    h = h.replace("#", "");
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  A.mix = function (c1, c2, p) {
    const a = hex2rgb(c1), b = hex2rgb(c2);
    return "#" + a.map((v, i) => Math.round(v + (b[i] - v) * p).toString(16).padStart(2, "0")).join("");
  };
  A.rgba = function (c, alpha) { const a = hex2rgb(c); return `rgba(${a[0]},${a[1]},${a[2]},${alpha})`; };
  /* posterior gradient of the defense (TSposterior.py) */
  A.GRAD = ["#3B1F52", "#5A2F73", "#7B3B8C", "#9C4A9B", "#B85C93", "#D4747D", "#EA9162", "#F4B44A"];
  A.grad = function (p) {
    p = A.clamp(p, 0, 1) * (A.GRAD.length - 1);
    const i = Math.min(Math.floor(p), A.GRAD.length - 2);
    return A.mix(A.GRAD[i], A.GRAD[i + 1], p - i);
  };
  A.C = {
    ink: "#23373B", muted: "#6b7c80", grid: "#e3e8e9", bg: "#FAFAFA",
    prior: "#C62828", truth: "#B4B40C", a1: "#14867A", a2: "#EB811B",
    good: "#2E7D32", bad: "#C62828", blue: "#3465A4",
  };

  /* ---------------- axes ---------------- */
  A.axes = function (o) {
    const ax = Object.assign({ x: 0, y: 0, w: 400, h: 300, xr: [0, 1], yr: [0, 1] }, o);
    ax.X = v => ax.x + (v - ax.xr[0]) / (ax.xr[1] - ax.xr[0]) * ax.w;
    ax.Y = v => ax.y + ax.h - (v - ax.yr[0]) / (ax.yr[1] - ax.yr[0]) * ax.h;
    ax.invX = px => ax.xr[0] + (px - ax.x) / ax.w * (ax.xr[1] - ax.xr[0]);
    return ax;
  };
  /* draw axes lines growing with progress p in [0,1] (manim's Create) */
  A.drawAxes = function (ctx, ax, p, opt) {
    opt = opt || {};
    if (p <= 0) return;
    ctx.save();
    ctx.strokeStyle = opt.color || A.C.ink;
    ctx.fillStyle = opt.color || A.C.ink;
    ctx.lineWidth = opt.width || 2.5;
    ctx.lineCap = "round";
    const x0 = ax.x, y0 = ax.y + ax.h;
    const xl = ax.w + 18, yl = ax.h + 18;
    ctx.beginPath();
    ctx.moveTo(x0, y0); ctx.lineTo(x0 + xl * p, y0);
    if (!opt.noY) { ctx.moveTo(x0, y0); ctx.lineTo(x0, y0 - yl * p); }
    ctx.stroke();
    if (p > 0.98) {
      const tip = (x, y, dx, dy) => {
        ctx.beginPath();
        ctx.moveTo(x + dx * 12, y + dy * 12);
        ctx.lineTo(x - dy * 6, y + dx * 6);
        ctx.lineTo(x + dy * 6, y - dx * 6);
        ctx.closePath(); ctx.fill();
      };
      tip(x0 + xl, y0, 1, 0);
      if (!opt.noY) tip(x0, y0 - yl, 0, -1);
    }
    if (opt.ticks && p > 0.5) {
      ctx.globalAlpha = A.clamp((p - 0.5) * 2, 0, 1);
      ctx.font = `${opt.fontSize || 22}px KaTeX_Main, serif`;
      ctx.textAlign = "center"; ctx.textBaseline = "top";
      opt.ticks.forEach(t => {
        const px = ax.X(t);
        ctx.beginPath(); ctx.moveTo(px, y0); ctx.lineTo(px, y0 + 7); ctx.stroke();
        ctx.fillText(String(t), px, y0 + 12);
      });
    }
    ctx.restore();
  };
  /* polyline + optional area, drawn up to fraction `progress` of its length */
  A.drawCurve = function (ctx, ax, xs, ys, o) {
    o = Object.assign({ color: A.C.ink, width: 4, fill: 0, progress: 1, alpha: 1, dash: null, clip: true }, o);
    if (o.progress <= 0 || o.alpha <= 0) return;
    const n = Math.max(2, Math.round(xs.length * o.progress));
    ctx.save();
    if (o.clip) { ctx.beginPath(); ctx.rect(ax.x, ax.y - 30, ax.w + 4, ax.h + 30); ctx.clip(); }
    ctx.globalAlpha = o.alpha;
    if (o.fill > 0) {
      ctx.beginPath();
      ctx.moveTo(ax.X(xs[0]), ax.Y(0));
      for (let i = 0; i < n; i++) ctx.lineTo(ax.X(xs[i]), ax.Y(ys[i]));
      ctx.lineTo(ax.X(xs[n - 1]), ax.Y(0));
      ctx.closePath();
      ctx.fillStyle = A.rgba(o.color, o.fill);
      ctx.fill();
    }
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const px = ax.X(xs[i]), py = ax.Y(ys[i]);
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.strokeStyle = o.color; ctx.lineWidth = o.width;
    ctx.lineJoin = "round"; ctx.lineCap = "round";
    if (o.dash) ctx.setLineDash(o.dash);
    ctx.stroke();
    ctx.restore();
  };
  A.vline = function (ctx, ax, x, y1, o) {
    o = Object.assign({ color: A.C.ink, width: 3, dash: null, alpha: 1, y0: ax.yr[0] }, o);
    if (o.alpha <= 0) return;
    ctx.save();
    ctx.globalAlpha = o.alpha;
    ctx.strokeStyle = o.color; ctx.lineWidth = o.width;
    if (o.dash) ctx.setLineDash(o.dash);
    ctx.beginPath(); ctx.moveTo(ax.X(x), ax.Y(o.y0)); ctx.lineTo(ax.X(x), ax.Y(y1)); ctx.stroke();
    ctx.restore();
  };
  A.dot = function (ctx, x, y, r, color, alpha) {
    if (alpha === 0) return;
    ctx.save();
    ctx.globalAlpha = alpha == null ? 1 : alpha;
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.arc(x, y, r, 0, 2 * Math.PI); ctx.fill();
    ctx.restore();
  };
  A.roundRect = function (ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  };
  /* a capsule pill, rotated by `rot`, coloured halves */
  A.pill = function (ctx, cx, cy, len, thick, c1, c2, o) {
    o = o || {};
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(o.rot || 0);
    ctx.globalAlpha = o.alpha == null ? 1 : o.alpha;
    if (o.glow) { ctx.shadowColor = o.glow; ctx.shadowBlur = 25; }
    A.roundRect(ctx, -len / 2, -thick / 2, len, thick, thick / 2);
    ctx.fillStyle = c2; ctx.fill();
    ctx.shadowBlur = 0;
    ctx.save();
    ctx.clip();
    ctx.fillStyle = c1; ctx.fillRect(-len / 2, -thick / 2, len / 2, thick);
    ctx.fillStyle = "rgba(255,255,255,0.35)";
    ctx.fillRect(-len / 2 + thick * 0.3, -thick * 0.32, len - thick * 0.6, thick * 0.16);
    ctx.restore();
    A.roundRect(ctx, -len / 2, -thick / 2, len, thick, thick / 2);
    ctx.strokeStyle = o.stroke || "rgba(0,0,0,0.25)"; ctx.lineWidth = o.strokeW || 2; ctx.stroke();
    ctx.restore();
  };
  /* a simple patient glyph */
  A.patient = function (ctx, cx, cy, s, color, alpha) {
    ctx.save();
    ctx.globalAlpha = alpha == null ? 1 : alpha;
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.arc(cx, cy - s * 0.55, s * 0.28, 0, 2 * Math.PI); ctx.fill();
    A.roundRect(ctx, cx - s * 0.38, cy - s * 0.2, s * 0.76, s * 0.75, s * 0.3); ctx.fill();
    ctx.restore();
  };
  A.check = function (ctx, x, y, s, ok, alpha) {
    if (alpha <= 0) return;
    ctx.save();
    ctx.globalAlpha = alpha == null ? 1 : alpha;
    ctx.fillStyle = ok ? A.C.good : A.C.bad;
    ctx.beginPath(); ctx.arc(x, y, s, 0, 2 * Math.PI); ctx.fill();
    ctx.strokeStyle = "#fff"; ctx.lineWidth = s * 0.28; ctx.lineCap = "round"; ctx.lineJoin = "round";
    ctx.beginPath();
    if (ok) { ctx.moveTo(x - s * 0.45, y + s * 0.02); ctx.lineTo(x - s * 0.1, y + s * 0.38); ctx.lineTo(x + s * 0.48, y - s * 0.35); }
    else { ctx.moveTo(x - s * 0.38, y - s * 0.38); ctx.lineTo(x + s * 0.38, y + s * 0.38); ctx.moveTo(x + s * 0.38, y - s * 0.38); ctx.lineTo(x - s * 0.38, y + s * 0.38); }
    ctx.stroke();
    ctx.restore();
  };
  A.text = function (ctx, str, x, y, o) {
    o = Object.assign({ size: 24, color: A.C.ink, align: "center", base: "middle", font: "var", weight: "", alpha: 1 }, o);
    if (o.alpha <= 0) return;
    ctx.save();
    ctx.globalAlpha = o.alpha;
    if (!A._bodyFont) A._bodyFont = getComputedStyle(document.body).fontFamily;
    const fam = o.font === "math" ? "KaTeX_Main, serif" : A._bodyFont;
    ctx.font = `${o.weight} ${o.size}px ${fam}`;
    ctx.fillStyle = o.color; ctx.textAlign = o.align; ctx.textBaseline = o.base;
    ctx.fillText(str, x, y);
    ctx.restore();
  };

  /* ---------------- Scene ---------------- */
  const CANCEL = { cancelled: true };
  A.getScale = () => 1; // replaced by the deck

  class Scene {
    constructor(host, def) {
      this.host = host;
      this.def = def;
      host.classList.add("scene-host");
      this.canvas = document.createElement("canvas");
      this.overlay = document.createElement("div");
      this.overlay.className = "scene-overlay";
      host.appendChild(this.canvas);
      host.appendChild(this.overlay);
      this.ctx = this.canvas.getContext("2d");
      this.running = false;
      this.instant = false;
      this.labels = [];
      this.resize();
    }
    get W() { return this.host.offsetWidth; }
    get H() { return this.host.offsetHeight; }
    resize() {
      const s = A.getScale() * (window.devicePixelRatio || 1);
      this.pxScale = s;
      this.canvas.width = Math.max(1, Math.round(this.W * s));
      this.canvas.height = Math.max(1, Math.round(this.H * s));
      this.canvas.style.width = this.W + "px";
      this.canvas.style.height = this.H + "px";
      if (!this.running) this.render();
    }
    /* KaTeX (or html) label in scene coordinates */
    label(tex, x, y, o) {
      o = Object.assign({ anchor: "c", size: 30, color: A.C.ink, opacity: 1, html: false }, o);
      const el = document.createElement("div");
      el.className = "scene-label";
      el.style.fontSize = o.size + "px";
      el.style.color = o.color;
      if (o.html) el.innerHTML = tex;
      else if (window.katex) katex.render(tex, el, { throwOnError: false });
      else el.textContent = tex;
      this.overlay.appendChild(el);
      const L = { el, x, y, opacity: o.opacity, anchor: o.anchor, dy: 0 };
      L.set = (t) => {
        if (o.html) el.innerHTML = t;
        else if (window.katex) katex.render(t, el, { throwOnError: false });
        else el.textContent = t;
      };
      this.labels.push(L);
      return L;
    }
    syncLabels() {
      const tr = { c: "-50%,-50%", l: "0,-50%", r: "-100%,-50%", t: "-50%,0", b: "-50%,-100%", tl: "0,0", bl: "0,-100%", tr: "-100%,0", br: "-100%,-100%" };
      for (const L of this.labels) {
        L.el.style.opacity = L.opacity;
        L.el.style.transform = `translate(${L.x}px, ${L.y + L.dy}px) translate(${tr[L.anchor] || tr.c})`;
      }
    }
    clearLabels() { this.overlay.innerHTML = ""; this.labels = []; }

    /* ---- timeline primitives ---- */
    check() { if (this.token && this.token.cancelled) throw CANCEL; }
    play(dur, fn, ease) {
      this.check();
      ease = typeof ease === "function" ? ease : A.ease[ease || "smooth"];
      if (this.instant || dur <= 0 || (this.skipping && this.skipBudget-- > 0)) { fn(1); return Promise.resolve(); }
      return new Promise((res, rej) => {
        this.anims.push({ t0: this.time, dur, fn, ease, res, rej, token: this.token });
      });
    }
    /* several animations in parallel: sc.all(sc.play(..), sc.play(..)) */
    all() { return Promise.all(arguments); }
    wait(dur) { return this.play(dur, () => {}, "linear"); }
    beat() {
      this.check();
      if (this.instant) return Promise.resolve();
      this.skipping = false;
      this.waitingBeat = true;
      this.host.classList.add("awaiting");
      return new Promise((res, rej) => { this.beatRes = res; this.beatRej = rej; });
    }
    release() {
      if (!this.waitingBeat) return false;
      this.waitingBeat = false;
      this.host.classList.remove("awaiting");
      const r = this.beatRes; this.beatRes = null; r();
      return true;
    }
    fragment() { if (this.onFragment) this.onFragment(); }
    /* fast-forward to the next beat (→ pressed while the animation runs).
       Scenes that loop forever without beats set `ambient: true` and are never skipped. */
    skip() {
      if (!this.running || this.done || this.waitingBeat || this.def.ambient) return false;
      this.skipping = true;
      this.skipBudget = 20000;
      const live = this.anims; this.anims = [];
      for (const a of live) { a.fn(1); a.res(); }
      return true;
    }

    /* ---- lifecycle ---- */
    reset() {
      if (this.token) this.token.cancelled = true;
      for (const a of this.anims || []) a.rej(CANCEL);
      if (this.beatRej) this.beatRej(CANCEL);
      this.beatRes = this.beatRej = null;
      this.waitingBeat = false;
      this.skipping = false;
      this.host.classList.remove("awaiting");
      this.anims = [];
      this.time = 0;
      this.token = { cancelled: false };
      this.clearLabels();
      this.state = {};
      if (this.def.setup) this.def.setup.call(this, this.state, this);
    }
    runScript() {
      const tok = this.token;
      const p = this.def.script ? this.def.script.call(this, this.state, this) : Promise.resolve();
      return Promise.resolve(p).then(() => { if (!tok.cancelled) { this.done = true; this.skipping = false; } }, e => {
        if (e !== CANCEL) console.error(e);
      });
    }
    start() {
      this.reset();
      this.instant = false;
      this.done = false;
      this.running = true;
      this.runScript();
      this.loop();
    }
    async final() {
      this.stop();
      this.reset();
      this.instant = true;
      this.done = false;
      await this.runScript();
      this.instant = false;
      this.render();
    }
    stop() {
      this.running = false;
      if (this.raf) cancelAnimationFrame(this.raf);
      this.raf = null;
      if (this.token) this.token.cancelled = true;
      for (const a of this.anims || []) a.rej(CANCEL);
      this.anims = [];
      if (this.beatRej) this.beatRej(CANCEL);
      this.beatRes = this.beatRej = null;
      this.waitingBeat = false;
      this.host.classList.remove("awaiting");
    }
    restart() { this.stop(); this.start(); }
    loop() {
      let last = performance.now();
      const frame = (now) => {
        if (!this.running) return;
        let dt = Math.min(0.1, (now - last) / 1000);
        last = now;
        if (A.paused) dt = 0;
        this.time += dt * (A.speed || 1);
        const live = this.anims;
        this.anims = [];
        for (const a of live) {
          if (a.token.cancelled) continue;
          const p = A.clamp((this.time - a.t0) / a.dur, 0, 1);
          a.fn(a.ease(p));
          if (p >= 1) a.res(); else this.anims.push(a);
        }
        this.render();
        this.raf = requestAnimationFrame(frame);
      };
      this.raf = requestAnimationFrame(frame);
    }
    render() {
      const ctx = this.ctx;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      ctx.setTransform(this.pxScale, 0, 0, this.pxScale, 0, 0);
      if (this.def.draw && this.state) this.def.draw.call(this, ctx, this.state, this);
      this.syncLabels();
    }
  }
  A.Scene = Scene;
  A.defs = {};
  A.define = function (name, def) { A.defs[name] = def; };
  A.speed = 1;
  A.paused = false;
})();
