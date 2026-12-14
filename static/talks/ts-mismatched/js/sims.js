/* sims.js — the animated scenes of the talk.
 * Notation follows the thesis defense: A_t, X_t, mu, theta_t, a^1 (best, mu_1),
 * a^2 (mu_2), m drugs per set, B-CTS (Beta posteriors), BG-CTS.
 * Every random quantity comes from a seeded RNG: each rehearsal looks the same.
 */
(function () {
  "use strict";
  const A = Anim, C = Anim.C;
  const DRUGS = [
    { c1: "#3465A4", c2: "#c9d7ea", name: "A" },
    { c1: "#14867A", c2: "#c4e3df", name: "B" },
    { c1: "#EB811B", c2: "#fbdcc0", name: "C" },
  ];
  const MU3 = [0.45, 0.6, 0.75];
  /* distance from the end of an x axis to its label (the arrow tip ends at +30) */
  const XLAB = 44;
  const argmax = a => a.reduce((bi, v, i) => (v > a[bi] ? i : bi), 0);
  const sum = a => a.reduce((s, v) => s + v, 0);
  /* run a never-ending background loop that dies quietly when the scene stops */
  const bg = p => p.catch(e => { if (!(e && e.cancelled)) console.error(e); });
  const fmtSci = function (p) {
    if (p >= 0.01 && p < 1000) return p >= 100 ? p.toFixed(0) : p.toFixed(2);
    if (p <= 0) return "0";
    const e = Math.floor(Math.log10(p)), mant = p / Math.pow(10, e);
    return `${mant.toFixed(1)}\\times 10^{${e}}`;
  };
  /* inverse-CDF sampler for a gridded density */
  function sampler(xs, ys) {
    const n = xs.length, c = new Float64Array(n);
    for (let i = 1; i < n; i++) c[i] = c[i - 1] + 0.5 * (ys[i] + ys[i - 1]) * (xs[i] - xs[i - 1]);
    const tot = c[n - 1];
    return u => {
      const t = u * tot;
      let lo = 0, hi = n - 1;
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (c[mid] < t) lo = mid; else hi = mid; }
      const f = (t - c[lo]) / ((c[hi] - c[lo]) || 1);
      return xs[lo] + f * (xs[hi] - xs[lo]);
    };
  }
  const betaCurve = (xs, a, b) => Float64Array.from(xs, x => A.betaPdf(x, a, b));
  const peak = ys => ys.reduce((m, v) => Math.max(m, v), 0);

  /* ======================================================================
   * TITLE: ambient Thompson sampling on three arms
   * ==================================================================== */
  A.define("title", {
    ambient: true,                      // loops forever: → never fast-forwards it
    setup(s, sc) {
      s.ax = A.axes({ x: 30, y: 120, w: sc.W - 70, h: sc.H - 260, xr: [0, 1], yr: [0, 10] });
      s.xs = A.linspace(0, 1, 241);
      s.mu = [0.35, 0.6, 0.8];
      s.cols = [C.blue, C.a2, C.a1];
      s.ab = s.mu.map(() => [1, 1]);
      s.ys = s.mu.map(() => betaCurve(s.xs, 1, 1));
      s.fade = 0; s.th = null; s.sp = 1; s.chosen = -1;
    },
    async script(s, sc) {
      const rng = A.rng(11);
      await sc.play(1.4, p => { s.fade = p; });
      const N = sc.instant ? 45 : 1e6;
      for (let k = 0; k < N; k++) {
        if (k % 90 === 89 && !sc.instant) {
          const old = s.ys.map(y => y.slice());
          s.ab = s.mu.map(() => [1, 1]);
          const tgt = s.ys.map(() => betaCurve(s.xs, 1, 1));
          s.th = null;
          await sc.play(1.6, p => { s.ys = old.map((o, i) => A.lerpArr(o, tgt[i], p)); });
          continue;
        }
        const th = s.ab.map(([a, b]) => rng.beta(a, b)), i = argmax(th), x = rng.bern(s.mu[i]);
        s.th = th; s.chosen = i;
        s.ab[i][0] += x; s.ab[i][1] += 1 - x;
        const old = s.ys[i], tgt = betaCurve(s.xs, s.ab[i][0], s.ab[i][1]);
        await sc.play(0.6, p => { s.ys[i] = A.lerpArr(old, tgt, p); s.sp = p; });
      }
    },
    draw(ctx, s) {
      const ax = s.ax;
      A.drawAxes(ctx, ax, s.fade, { noY: true, color: "#c9d1d3", width: 2 });
      s.ys.forEach((y, i) => A.drawCurve(ctx, ax, s.xs, y, { color: s.cols[i], width: 4, fill: 0.16, alpha: 0.9 * s.fade }));
      if (s.th) s.th.forEach((t, i) => {
        const a = (i === s.chosen ? 1 : 0.55) * (1 - 0.7 * s.sp) * s.fade;
        A.dot(ctx, ax.X(t), ax.Y(0) + 18, i === s.chosen ? 9 : 6, s.cols[i], a);
      });
    },
  });

  /* ======================================================================
   * CLINIC: patients arrive, one drug given, only its outcome is seen
   * ==================================================================== */
  A.define("clinic", {
    setup(s, sc) {
      const W = sc.W, H = sc.H;
      s.pillY = H * 0.6;
      s.pos = [0.27, 0.53, 0.79].map(f => ({ x: W * f, y: s.pillY }));
      s.queueY = H * 0.13;
      s.patientY = s.pillY - 215;
      s.badgeY = s.pillY - 105;
      s.tally = [[0, 0], [0, 0], [0, 0]];
      s.appear = 0;
      s.patient = null;
      s.badges = null;
      s.chosen = -1;
      s.muLabels = s.pos.map((p, i) => sc.label(`\\mu_{${i + 1}} = ${MU3[i]}`, p.x, s.pillY + 160, { size: 32, opacity: 0, color: DRUGS[i].c1 }));
      s.hidden = sc.label("\\text{(hidden from the doctor)}", W * 0.53, s.pillY + 215, { size: 24, opacity: 0, color: C.muted });
      s.waiting = sc.label("\\text{waiting room}", 120, s.queueY + 62, { size: 20, opacity: 0, color: C.muted });
      s.tLabel = sc.label("t = 0", W - 20, 24, { size: 30, anchor: "r", opacity: 0 });
    },
    async script(s, sc) {
      const rng = A.rng(3);
      let t = 0;
      await sc.play(1.0, p => { s.appear = p; s.waiting.opacity = p; s.tLabel.opacity = p; });
      const round = async k => {
        const i = Math.floor(rng.u() * 3), x = rng.bern(MU3[i]);
        t++;
        s.tLabel.set(`t = ${t}`);
        s.chosen = i;
        s.patient = { x: 120, y: s.queueY, alpha: 1, cured: null };
        await sc.play(0.7 * k, p => {
          s.patient.x = A.lerp(120, s.pos[i].x, p);
          s.patient.y = A.lerp(s.queueY, s.patientY, p) - Math.sin(Math.PI * p) * 30;
        });
        s.badges = s.pos.map((_, j) => ({ ok: x, q: j !== i, a: 0 }));
        s.patient.cured = x;
        await sc.play(0.35 * k, p => { s.badges.forEach(b => { b.a = p; }); }, "out");
        s.tally[i][x ? 0 : 1]++;
        await sc.wait(0.65 * k);
        await sc.play(0.3 * k, p => { s.badges.forEach(b => { b.a = 1 - p; }); s.patient.alpha = 1 - p; });
        s.patient = null; s.badges = null; s.chosen = -1;
      };
      for (let r = 0; r < 4; r++) await round(1.3);
      await sc.beat();
      sc.fragment();
      const fast = bg((async () => {
        for (let r = 0; r < (sc.instant ? 0 : 400); r++) await round(0.45);
      })());
      await sc.beat();
      await sc.play(0.8, p => { s.muLabels.forEach(L => { L.opacity = p; }); s.hidden.opacity = p; });
      if (sc.instant) await fast;
    },
    draw(ctx, s) {
      const a = s.appear;
      for (let q = 0; q < 3; q++) A.patient(ctx, 70 + q * 50 - (q === 0 ? 0 : 0), s.queueY + 8, 40, "#b8c2c4", a * 0.9);
      s.pos.forEach((p, i) => {
        const d = DRUGS[i], sel = i === s.chosen;
        A.pill(ctx, p.x, p.y, 150, 58, d.c1, d.c2, { rot: -0.45, alpha: a, glow: sel ? A.rgba(d.c1, 0.8) : null });
        A.text(ctx, "drug " + (i + 1), p.x, p.y + 62, { size: 26, alpha: a, color: d.c1, weight: "600" });
        const [S, F] = s.tally[i];
        A.check(ctx, p.x - 50, p.y + 108, 13, true, a);
        A.text(ctx, String(S), p.x - 28, p.y + 108, { size: 26, align: "left", alpha: a });
        A.check(ctx, p.x + 22, p.y + 108, 13, false, a);
        A.text(ctx, String(F), p.x + 44, p.y + 108, { size: 26, align: "left", alpha: a });
      });
      if (s.badges) s.badges.forEach((b, j) => {
        const p = s.pos[j];
        if (b.q) {
          ctx.save(); ctx.globalAlpha = b.a;
          ctx.fillStyle = "#e3e8e9"; ctx.beginPath(); ctx.arc(p.x, s.badgeY, 28, 0, 2 * Math.PI); ctx.fill();
          ctx.restore();
          A.text(ctx, "?", p.x, s.badgeY + 2, { size: 36, color: C.muted, alpha: b.a, weight: "600" });
        } else A.check(ctx, p.x, s.badgeY, 30 * (0.6 + 0.4 * b.a), !!b.ok, b.a);
      });
      if (s.patient) {
        const col = s.patient.cured == null ? "#7d8b8e" : (s.patient.cured ? C.good : "#b56b6b");
        A.patient(ctx, s.patient.x, s.patient.y, 70, col, s.patient.alpha);
      }
    },
  });

  /* ======================================================================
   * REGRET: oracle vs us (cumulative cures), then regret of two learners
   * ==================================================================== */
  function tsRun(mu, T, rng) {               // Bernoulli TS, returns per-round mu_{A_t}
    const ab = mu.map(() => [1, 1]), out = new Float64Array(T);
    for (let t = 0; t < T; t++) {
      const i = argmax(ab.map(([a, b]) => rng.beta(a, b)));
      const x = rng.bern(mu[i]);
      ab[i][0] += x; ab[i][1] += 1 - x;
      out[t] = mu[i];
    }
    return out;
  }
  A.define("regret", {
    setup(s, sc) {
      const W = sc.W, H = sc.H, rng = A.rng(5);
      const best = Math.max(...MU3);
      s.T1 = 200; s.T2 = 1000;
      s.top = A.axes({ x: 90, y: 40, w: W - 150, h: H * 0.36, xr: [0, s.T1], yr: [0, best * s.T1 * 1.08] });
      s.bot = A.axes({ x: 90, y: H * 0.56, w: W - 150, h: H * 0.32, xr: [0, s.T2], yr: [0, 160] });
      // top: one run of a good learner
      const run = tsRun(MU3, s.T1, rng);
      s.x1 = A.linspace(0, s.T1, s.T1 + 1);
      s.oracle = Float64Array.from(s.x1, t => best * t);
      s.us = new Float64Array(s.T1 + 1);
      for (let t = 0; t < s.T1; t++) s.us[t + 1] = s.us[t] + run[t];
      // bottom: expected regret of random choices vs a good algorithm (avg of 60 runs)
      s.x2 = A.linspace(0, s.T2, s.T2 + 1);
      s.rand = Float64Array.from(s.x2, t => (best - sum(MU3) / 3) * t);
      const R = 60, good = new Float64Array(s.T2 + 1);
      for (let r = 0; r < R; r++) {
        const run2 = tsRun(MU3, s.T2, rng);
        let c = 0;
        for (let t = 0; t < s.T2; t++) { c += best - run2[t]; good[t + 1] += c / R; }
      }
      s.good = good;
      s.p = { ax1: 0, c1: 0, shade: 0, ax2: 0, c2: 0 };
      s.L = {
        y1: sc.label("\\text{patients cured}", 100, 22, { anchor: "l", size: 24, opacity: 0, color: C.muted }),
        t1: sc.label("t", s.top.x + s.top.w + XLAB, s.top.y + s.top.h, { anchor: "l", size: 28, opacity: 0 }),
        or: sc.label("\\text{oracle}", 0, 0, { anchor: "l", size: 28, opacity: 0, color: C.a1 }),
        us: sc.label("\\text{us}", 0, 0, { anchor: "l", size: 28, opacity: 0, color: C.a2 }),
        R: sc.label("\\mathcal{R}_T", 0, 0, { anchor: "l", size: 34, opacity: 0, color: C.prior }),
        y2: sc.label("\\text{regret } \\mathcal{R}_t", 100, s.bot.y - 22, { anchor: "l", size: 24, opacity: 0, color: C.muted }),
        t2: sc.label("t", s.bot.x + s.bot.w + XLAB, s.bot.y + s.bot.h, { anchor: "l", size: 28, opacity: 0 }),
        rd: sc.label("\\text{random: } \\propto T", 0, 0, { anchor: "r", size: 28, opacity: 0, color: C.prior }),
        gd: sc.label("\\text{good algorithm: } \\propto \\log T", 0, 0, { anchor: "r", size: 28, opacity: 0, color: C.a1 }),
      };
    },
    async script(s, sc) {
      const L = s.L, top = s.top, bot = s.bot;
      await sc.play(0.9, p => { s.p.ax1 = p; L.y1.opacity = p; L.t1.opacity = p; });
      await sc.play(3.0, p => { s.p.c1 = p; }, "linear");
      L.or.x = top.X(s.T1) + 12; L.or.y = top.Y(s.oracle[s.T1]) - 4;
      L.us.x = top.X(s.T1) + 12; L.us.y = top.Y(s.us[s.T1]) + 10;
      const tm = Math.round(s.T1 * 0.55); L.R.x = top.X(tm) - 20; L.R.y = top.Y(s.oracle[tm]) - 34;
      await sc.play(0.8, p => { s.p.shade = p; L.or.opacity = p; L.us.opacity = p; L.R.opacity = p; });
      await sc.beat();
      sc.fragment();
      await sc.beat();
      sc.fragment();
      await sc.play(0.9, p => { s.p.ax2 = p; L.y2.opacity = p; L.t2.opacity = p; });
      L.rd.x = bot.X(s.T2 * 0.97); L.rd.y = bot.Y(s.rand[Math.round(s.T2 * 0.97)]) - 26;
      L.gd.x = bot.X(s.T2 * 0.97); L.gd.y = bot.Y(s.good[Math.round(s.T2 * 0.97)]) - 26;
      await sc.play(3.0, p => { s.p.c2 = p; L.rd.opacity = A.clamp(p * 3 - 2, 0, 1); L.gd.opacity = L.rd.opacity; }, "linear");
    },
    draw(ctx, s) {
      const top = s.top, bot = s.bot, P = s.p;
      A.drawAxes(ctx, top, P.ax1, { ticks: P.ax1 > 0 ? [0, 100, 200] : null });
      if (P.shade > 0) {
        ctx.save(); ctx.globalAlpha = 0.25 * P.shade; ctx.fillStyle = C.prior;
        ctx.beginPath();
        for (let t = 0; t <= s.T1; t++) ctx.lineTo(top.X(t), top.Y(s.oracle[t]));
        for (let t = s.T1; t >= 0; t--) ctx.lineTo(top.X(t), top.Y(s.us[t]));
        ctx.closePath(); ctx.fill(); ctx.restore();
      }
      A.drawCurve(ctx, top, s.x1, s.oracle, { color: C.a1, width: 4, progress: P.c1, dash: [12, 8] });
      A.drawCurve(ctx, top, s.x1, s.us, { color: C.a2, width: 4, progress: P.c1 });
      A.drawAxes(ctx, bot, P.ax2, { ticks: P.ax2 > 0 ? [0, 500, 1000] : null });
      A.drawCurve(ctx, bot, s.x2, s.rand, { color: C.prior, width: 4, progress: P.c2 });
      A.drawCurve(ctx, bot, s.x2, s.good, { color: C.a1, width: 4, progress: P.c2 });
    },
  });

  /* ======================================================================
   * SETS OF DRUGS (scene "cocktail"): choose m drugs among d, observe each of them (semi-bandit)
   * ==================================================================== */
  A.define("cocktail", {
    setup(s, sc) {
      const W = sc.W, H = sc.H, rng = A.rng(21);
      s.d = 12; s.m = 4;
      s.mu = Array.from({ length: s.d }, () => 0.3 + 0.6 * rng.u());
      const cols = 4, rows = 3, gx = W / (cols + 0.4), gy = H * 0.5 / rows;
      s.pos = Array.from({ length: s.d }, (_, i) => ({ x: gx * (0.7 + (i % cols)), y: 50 + gy * (0.5 + Math.floor(i / cols)) }));
      s.palette = Array.from({ length: s.d }, (_, i) => A.mix("#3465A4", "#EB811B", i / (s.d - 1)));
      s.sel = new Array(s.d).fill(0);
      s.obs = new Array(s.d).fill(-1);
      s.glow = 0; s.badge = 0; s.appear = 0;
      s.cellY1 = H * 0.66; s.cellY2 = H * 0.66 + 70;
      s.cellX0 = 190; s.cellW = (W - s.cellX0 - 20) / s.d;
      s.L = {
        A: sc.label("A_t", s.cellX0 - 20, s.cellY1, { anchor: "r", size: 32, opacity: 0 }),
        O: sc.label("A_t \\odot X_t", s.cellX0 - 20, s.cellY2, { anchor: "r", size: 32, opacity: 0 }),
        r: sc.label("A_t^\\top X_t = 0", W / 2, s.cellY2 + 80, { size: 34, opacity: 0 }),
      };
    },
    async script(s, sc) {
      const rng = A.rng(8);
      await sc.play(1.0, p => { s.appear = p; Object.values(s.L).forEach(L => { L.opacity = p; }); });
      const round = async k => {
        const idx = Array.from({ length: s.d }, (_, i) => i);
        for (let i = s.d - 1; i > 0; i--) { const j = Math.floor(rng.u() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
        const pick = new Set(idx.slice(0, s.m));
        s.sel = s.sel.map((_, i) => (pick.has(i) ? 1 : 0));
        s.obs = s.sel.map((v, i) => (v ? rng.bern(s.mu[i]) : -1));
        await sc.play(0.5 * k, p => { s.glow = p; });
        await sc.play(0.4 * k, p => { s.badge = p; }, "out");
        s.L.r.set(`A_t^\\top X_t = ${s.obs.filter(v => v === 1).length}`);
        await sc.wait(1.0 * k);
        await sc.play(0.35 * k, p => { s.glow = 1 - p; s.badge = 1 - p; });
      };
      const loop = bg((async () => {
        for (let r = 0; r < (sc.instant ? 1 : 300); r++) await round(1);
        if (sc.instant) { s.glow = 1; s.badge = 1; }
      })());
      await sc.beat(); sc.fragment();
      await sc.beat(); sc.fragment();
      if (sc.instant) await loop;
    },
    draw(ctx, s) {
      const a = s.appear;
      s.pos.forEach((p, i) => {
        const on = s.sel[i] ? s.glow : 0;
        const c = s.palette[i];
        A.pill(ctx, p.x, p.y, 110 * (1 + 0.12 * on), 42 * (1 + 0.12 * on), c, A.mix(c, "#ffffff", 0.7),
          { rot: -0.45, alpha: a * (1 - 0.6 * s.glow * (1 - s.sel[i])), glow: on > 0.05 ? A.rgba(c, on) : null });
        if (s.sel[i] && s.badge > 0) A.check(ctx, p.x + 55, p.y - 34, 17, s.obs[i] === 1, s.badge);
      });
      for (let i = 0; i < s.d; i++) {
        const x = s.cellX0 + s.cellW * (i + 0.5);
        ctx.save(); ctx.globalAlpha = a;
        ctx.strokeStyle = "#cfd6d8"; ctx.lineWidth = 2;
        ctx.strokeRect(x - s.cellW / 2 + 3, s.cellY1 - 26, s.cellW - 6, 52);
        ctx.strokeRect(x - s.cellW / 2 + 3, s.cellY2 - 26, s.cellW - 6, 52);
        ctx.restore();
        const on = s.sel[i] && s.glow > 0.5;
        A.text(ctx, on ? "1" : "0", x, s.cellY1 + 2, { size: 30, font: "math", color: on ? C.a2 : "#b0babd", alpha: a, weight: on ? "bold" : "" });
        if (s.sel[i] && s.badge > 0) A.check(ctx, x, s.cellY2, 15, s.obs[i] === 1, s.badge);
        else A.text(ctx, "·", x, s.cellY2, { size: 30, color: "#b0babd", alpha: a });
      }
    },
  });

  /* ======================================================================
   * DILEMMA: the greedy doctor gets stuck; regret of three strategies
   * ==================================================================== */
  A.define("dilemma", {
    setup(s, sc) {
      const W = sc.W, H = sc.H;
      s.mu = [0.5, 0.7];
      s.est = [0, 0]; s.n = [0, 0];
      s.barX = 190; s.barW = W - 360; s.rowY = [120, 220];
      s.p = { ax: 0, c: 0, bars: 0 };
      // expected regret over 300 runs
      const T = 500, R = 300, rng = A.rng(17), best = 0.7;
      s.T = T; s.xs = A.linspace(0, T, T + 1);
      const greedy = new Float64Array(T + 1), unif = new Float64Array(T + 1), ts = new Float64Array(T + 1);
      for (let r = 0; r < R; r++) {
        let S = [0, 0], N = [0, 0], c = 0;
        for (let t = 0; t < T; t++) {
          const i = t < 2 ? t : (S[0] / N[0] === S[1] / N[1] ? Math.floor(rng.u() * 2) : argmax([S[0] / N[0], S[1] / N[1]]));
          const x = rng.bern(s.mu[i]); S[i] += x; N[i]++;
          c += best - s.mu[i]; greedy[t + 1] += c / R;
        }
        const run = tsRun(s.mu, T, rng); c = 0;
        for (let t = 0; t < T; t++) { c += best - run[t]; ts[t + 1] += c / R; }
      }
      for (let t = 0; t <= T; t++) unif[t] = (best - 0.6) * t;
      s.curves = { greedy, unif, ts };
      s.ax = A.axes({ x: 90, y: H * 0.47, w: W - 150, h: H * 0.42, xr: [0, T], yr: [0, 55] });
      s.L = {
        title: sc.label("\\text{The greedy algorithm}", 20, 40, { anchor: "l", size: 30, opacity: 0 }),
        a: sc.label("\\text{drug 1}", s.barX - 20, s.rowY[0], { anchor: "r", size: 28, opacity: 0, color: DRUGS[0].c1 }),
        b: sc.label("\\text{drug 2}", s.barX - 20, s.rowY[1], { anchor: "r", size: 28, opacity: 0, color: DRUGS[1].c1 }),
        na: sc.label("", s.barX + s.barW + 20, s.rowY[0], { anchor: "l", size: 26, opacity: 0, html: true }),
        nb: sc.label("", s.barX + s.barW + 20, s.rowY[1], { anchor: "l", size: 26, opacity: 0, html: true }),
        stuck: sc.label("\\text{first patient on drug 2 was unlucky: never tried again!}", s.barX, s.rowY[1] + 52, { anchor: "l", size: 24, opacity: 0, color: C.prior }),
        yl: sc.label("\\text{regret}", 100, s.ax.y - 20, { anchor: "l", size: 24, opacity: 0, color: C.muted }),
        g: sc.label("\\text{greedy}", 0, 0, { anchor: "r", size: 26, opacity: 0, color: C.prior }),
        u: sc.label("\\text{explore uniformly}", 0, 0, { anchor: "r", size: 26, opacity: 0, color: C.blue }),
        t: sc.label("\\text{good balance}", 0, 0, { anchor: "r", size: 26, opacity: 0, color: C.a1 }),
      };
    },
    async script(s, sc) {
      const L = s.L, rng = A.rng(2);
      await sc.play(0.8, p => { s.p.bars = p; [L.title, L.a, L.b, L.na, L.nb].forEach(l => { l.opacity = p; }); });
      const S = [0, 0];
      const step = async (i, x, k) => {
        S[i] += x; s.n[i]++;
        const old = s.est.slice(), tgt = old.slice(); tgt[i] = S[i] / s.n[i];
        L.na.set(`given <b>${s.n[0]}</b>×`); L.nb.set(`given <b>${s.n[1]}</b>×`);
        await sc.play(k, p => { s.est = A.lerpArr(old, tgt, p); });
      };
      L.na.set("given <b>0</b>×"); L.nb.set("given <b>0</b>×");
      await step(0, 1, 0.9);
      await step(1, 0, 0.9);
      await sc.play(0.6, p => { L.stuck.opacity = p; });
      for (let t = 0; t < 40; t++) await step(0, rng.bern(0.5), 0.16);
      await sc.beat();
      sc.fragment();
      const ax = s.ax, T = s.T, at = c => ax.Y(c[Math.round(T * 0.97)]) - 24;
      L.g.x = L.u.x = L.t.x = ax.X(T * 0.97);
      L.g.y = at(s.curves.greedy); L.u.y = at(s.curves.unif); L.t.y = at(s.curves.ts) + 4;
      if (Math.abs(L.g.y - L.u.y) < 34) L.g.y = L.u.y + 40;
      await sc.play(0.8, p => { s.p.ax = p; L.yl.opacity = p; });
      await sc.play(3.0, p => { s.p.c = p; const o = A.clamp(3 * p - 2, 0, 1); L.g.opacity = L.u.opacity = L.t.opacity = o; }, "linear");
    },
    draw(ctx, s) {
      const b = s.p.bars;
      [0, 1].forEach(i => {
        const y = s.rowY[i];
        ctx.save(); ctx.globalAlpha = b;
        ctx.fillStyle = "#e9eeef"; A.roundRect(ctx, s.barX, y - 20, s.barW, 40, 8); ctx.fill();
        ctx.fillStyle = DRUGS[i].c1; A.roundRect(ctx, s.barX, y - 20, Math.max(0.001, s.barW * s.est[i]), 40, 8); ctx.fill();
        ctx.restore();
        A.vline(ctx, A.axes({ x: s.barX, y: y - 32, w: s.barW, h: 64, xr: [0, 1], yr: [0, 1] }), s.mu[i], 1,
          { color: C.truth, width: 4, dash: [7, 5], alpha: b });
      });
      A.text(ctx, "estimated cure rate (bar) vs truth (dashed)", s.barX + s.barW / 2, s.rowY[0] - 48, { size: 20, color: C.muted, alpha: b });
      A.drawAxes(ctx, s.ax, s.p.ax, { ticks: s.p.ax > 0 ? [0, 250, 500] : null });
      A.drawCurve(ctx, s.ax, s.xs, s.curves.greedy, { color: C.prior, width: 4, progress: s.p.c });
      A.drawCurve(ctx, s.ax, s.xs, s.curves.unif, { color: C.blue, width: 4, progress: s.p.c });
      A.drawCurve(ctx, s.ax, s.xs, s.curves.ts, { color: C.a1, width: 4, progress: s.p.c });
    },
  });

  /* ======================================================================
   * BETA: Bayesian update of one drug, uniform prior -> Beta(S+1, F+1)
   * ==================================================================== */
  A.define("beta", {
    setup(s, sc) {
      const W = sc.W, H = sc.H;
      s.mu = 0.7; s.N = 40;
      s.ax = A.axes({ x: 70, y: 150, w: W - 130, h: H - 260, xr: [0, 1], yr: [0, 6.2] });
      s.xs = A.linspace(0, 1, 301);
      s.prior = betaCurve(s.xs, 1, 1);
      s.cur = s.prior; s.col = C.prior;
      s.chips = []; s.p = { ax: 0, prior: 0, truth: 0 };
      s.chipX = i => 80 + i * ((s.ax.x + s.ax.w - 40) / s.N);
      s.L = {
        prior: sc.label("\\text{prior}", s.ax.X(0.12), s.ax.Y(1) - 28, { size: 28, color: C.prior, opacity: 0 }),
        mu: sc.label("\\mu", s.ax.X(1) + XLAB, s.ax.Y(0), { anchor: "l", size: 30, opacity: 0 }),
        truth: sc.label("\\text{true } \\mu", s.ax.X(s.mu), s.ax.Y(6.2) - 16, { size: 26, color: "#8a8a08", opacity: 0 }),
        post: sc.label("\\mathrm{Beta}(1, 1)", s.ax.x + 30, s.ax.y + 10, { anchor: "l", size: 32, opacity: 0 }),
        sf: sc.label("S = 0,\\; F = 0", s.ax.x + 30, s.ax.y + 60, { anchor: "l", size: 28, opacity: 0, color: C.muted }),
        times: sc.label("", 0, 74, { anchor: "t", size: 36, opacity: 0, color: C.ink }),
      };
    },
    async script(s, sc) {
      const L = s.L, rng = A.rng(4);
      await sc.play(0.9, p => { s.p.ax = p; L.mu.opacity = p; });
      await sc.play(1.0, p => { s.p.prior = p; L.prior.opacity = p; L.post.opacity = p; L.sf.opacity = p; });
      await sc.play(0.6, p => { s.p.truth = p; L.truth.opacity = p; });
      let S = 0, F = 0;
      for (let n = 0; n < s.N; n++) {
        const slow = n < 5, x = rng.bern(s.mu);
        x ? S++ : F++;
        const chip = { ok: x, a: 0 };
        s.chips.push(chip);
        await sc.play(slow ? 0.4 : 0.12, p => { chip.a = p; }, "out");
        if (slow) {
          L.times.set(x ? "\\times\\, \\mu" : "\\times\\, (1-\\mu)");
          L.times.x = s.chipX(n);
          L.times.color = x ? C.good : C.bad;
          L.times.el.style.color = x ? C.good : C.bad;
          await sc.play(0.35, p => { L.times.opacity = p; });
        }
        const old = s.cur, tgt = betaCurve(s.xs, S + 1, F + 1), c0 = s.col, c1 = A.grad(n / (s.N - 1));
        L.post.set(`\\mathrm{Beta}(${S + 1}, ${F + 1})`);
        L.sf.set(`S = ${S},\\; F = ${F}`);
        await sc.play(slow ? 1.0 : 0.22, p => {
          s.cur = A.lerpArr(old, tgt, p); s.col = A.mix(c0, c1, p);
          if (slow) L.times.opacity = 1 - p;
        });
      }
      await sc.beat();
      sc.fragment();
    },
    draw(ctx, s) {
      const ax = s.ax;
      s.chips.forEach((c, i) => A.check(ctx, s.chipX(i), 50, 11, !!c.ok, c.a));
      A.drawAxes(ctx, ax, s.p.ax, { ticks: s.p.ax > 0 ? [0, 0.5, 1] : null, noY: false });
      A.drawCurve(ctx, ax, s.xs, s.prior, { color: C.prior, width: 3, dash: [8, 8], alpha: 0.5 * s.p.prior, progress: 1 });
      A.drawCurve(ctx, ax, s.xs, s.cur, { color: s.col, width: 5, fill: 0.3, progress: s.p.prior });
      A.vline(ctx, ax, s.mu, 6.0, { color: C.truth, width: 4, alpha: s.p.truth });
    },
  });

  /* ======================================================================
   * TS: Thompson sampling on two drugs (same instance as the greedy slide),
   * the algorithm's steps revealed on the left in sync, regret below.
   * ==================================================================== */
  A.define("ts", {
    setup(s, sc) {
      const W = sc.W, H = sc.H;
      s.mu = [0.5, 0.7]; s.T = 1000;
      s.xs = A.linspace(0, 1, 241);
      const rowH = H * 0.25;
      s.axes = [0, 1].map(i => A.axes({ x: 150, y: 40 + i * (rowH + 22), w: W - 340, h: rowH - 30, xr: [0, 1], yr: [0, 3] }));
      s.rax = A.axes({ x: 150, y: H * 0.66, w: W - 230, h: H * 0.25, xr: [0, s.T], yr: [0, 40] });
      s.ab = [[1, 1], [1, 1]];
      s.ys = s.ab.map(() => betaCurve(s.xs, 1, 1));
      s.ymax = [1.6, 1.6];
      s.th = null; s.dotA = 0; s.chosen = -1; s.ring = 0; s.res = null; s.resA = 0;
      s.appear = 0; s.rAppear = 0;
      s.N = [0, 0];
      s.reg = [0]; s.regX = [0];
      s.randX = A.linspace(0, s.T, 201);
      s.rand = Float64Array.from(s.randX, t => (s.mu[1] - 0.6) * t);
      s.steps = Array.from(sc.host.closest("section").querySelectorAll(".step"));
      s.steps.forEach(e => e.classList.remove("shown", "now"));
      const rax = s.rax;
      s.L = {
        n: [0, 1].map(i => sc.label(`N_${i + 1} = 0`, W - 20, s.axes[i].y + s.axes[i].h / 2, { anchor: "r", size: 28, opacity: 0, color: DRUGS[i].c1 })),
        th: sc.label("\\theta_t(a)", 0, 0, { size: 26, opacity: 0, color: C.ink }),
        t: sc.label("t = 0", W - 20, 14, { anchor: "r", size: 26, opacity: 0, color: C.muted }),
        rl: sc.label("\\text{regret}", rax.x + 10, rax.y - 14, { anchor: "l", size: 24, opacity: 0, color: C.muted }),
        rt: sc.label("t", rax.x + rax.w + XLAB, rax.y + rax.h, { anchor: "l", size: 26, opacity: 0 }),
        rand: sc.label("\\text{random}", rax.X(400) - 10, rax.y + 6, { anchor: "r", size: 24, opacity: 0, color: C.prior }),
        ts: sc.label("\\text{Thompson sampling}", rax.x + rax.w, rax.y + rax.h - 30, { anchor: "r", size: 24, opacity: 0, color: C.a1 }),
      };
    },
    async script(s, sc) {
      const rng = A.rng(9), L = s.L;
      let t = 0, c = 0;
      const step = k => s.steps.forEach((e, i) => { if (i < k) e.classList.add("shown"); e.classList.toggle("now", i === k - 1); });
      const record = (i, x) => {
        s.ab[i][0] += x; s.ab[i][1] += 1 - x; s.N[i]++;
        t++; c += s.mu[1] - s.mu[i];
        s.regX.push(t); s.reg.push(c);
      };
      const labels = () => {
        s.N.forEach((n, i) => L.n[i].set(`N_${i + 1} = ${n}`));
        L.t.set(`t = ${t}`);
        L.ts.y = Math.min(s.rax.y + s.rax.h - 30, s.rax.Y(c) - 22);
      };
      const morph = async (dur) => {
        const old = s.ys.map(y => y.slice()), tgt = s.ab.map(([a, b]) => betaCurve(s.xs, a, b));
        const y0 = s.ymax.slice(), y1 = tgt.map(y => Math.max(1.6, 1.15 * peak(y)));
        await sc.play(dur, p => { s.ys = old.map((o, i) => A.lerpArr(o, tgt[i], p)); s.ymax = y0.map((v, i) => A.lerp(v, y1[i], p)); });
      };
      await sc.play(1.0, p => { s.appear = p; L.n.forEach(l => { l.opacity = p; }); L.t.opacity = p; });
      /* one round, slowly; with beats the presenter walks through the 3 steps */
      const round = async (k, beats, hl, showTheta) => {
        const th = s.ab.map(([a, b]) => rng.beta(a, b)), i = argmax(th), x = rng.bern(s.mu[i]);
        s.th = th; s.chosen = i; s.res = x;
        if (hl) step(1);
        if (showTheta) { L.th.x = s.axes[0].X(th[0]); L.th.y = s.axes[0].y - 6; }
        await sc.play(0.5 * k, p => { s.dotA = p; if (showTheta) L.th.opacity = p; }, "out");
        if (beats) await sc.beat();
        if (hl) step(2);
        await sc.play(0.4 * k, p => { s.ring = p; });
        if (beats) await sc.beat();
        if (hl) step(3);
        await sc.play(0.3 * k, p => { s.resA = p; });
        record(i, x); labels();
        await morph(0.6 * k);
        await sc.play(0.25 * k, p => { s.dotA = 1 - p; s.ring = 1 - p; s.resA = 1 - p; if (showTheta) L.th.opacity = 1 - p; });
      };
      await round(1.3, true, true, true);
      await sc.play(0.6, p => { s.rAppear = p; [L.rl, L.rt, L.rand, L.ts].forEach(l => { l.opacity = p; }); });
      for (let r = 0; r < 2; r++) await round(1.0, false, true, false);
      s.steps.forEach(e => e.classList.remove("now"));
      const fast = bg((async () => {
        for (let r = 0; r < 25 && t < s.T; r++) await round(0.16, false, false, false);
        s.th = null;
        while (t < s.T) {                     // then 10 patients per frame
          for (let r = 0; r < 10 && t < s.T; r++) {
            const i = argmax(s.ab.map(([a, b]) => rng.beta(a, b)));
            record(i, rng.bern(s.mu[i]));
          }
          labels();
          await morph(0.1);
        }
      })());
      await sc.beat(); sc.fragment();
      await sc.beat(); sc.fragment();
      await sc.beat(); sc.fragment();
      if (sc.instant) { await fast; step(3); s.steps.forEach(e => e.classList.remove("now")); }
    },
    draw(ctx, s) {
      s.axes.forEach((ax0, i) => {
        const ax = A.axes(Object.assign({}, ax0, { yr: [0, s.ymax[i]] }));
        A.drawAxes(ctx, ax, s.appear, { noY: true, ticks: i === 1 && s.appear > 0 ? [0, 0.5, 1] : null, width: 2, fontSize: 18 });
        A.pill(ctx, 70, ax.y + ax.h * 0.6, 80, 32, DRUGS[i].c1, DRUGS[i].c2, { rot: -0.45, alpha: s.appear });
        A.vline(ctx, ax, s.mu[i], s.ymax[i], { color: C.truth, width: 3, dash: [6, 5], alpha: 0.9 * s.appear });
        A.drawCurve(ctx, ax, s.xs, s.ys[i], { color: DRUGS[i].c1, width: 4, fill: 0.22, alpha: s.appear });
        if (s.th && s.dotA > 0) {
          const x = ax.X(s.th[i]), y = ax.Y(0);
          A.dot(ctx, x, y - 9, 10, i === s.chosen ? C.ink : "#7d8b8e", s.dotA);
          if (i === s.chosen && s.ring > 0) {
            ctx.save(); ctx.globalAlpha = s.ring; ctx.strokeStyle = C.a2; ctx.lineWidth = 4;
            ctx.beginPath(); ctx.arc(x, y - 9, 18 + 6 * (1 - s.ring), 0, 2 * Math.PI); ctx.stroke(); ctx.restore();
          }
          if (i === s.chosen && s.resA > 0) A.check(ctx, ax.x + ax.w + 40, ax.y + ax.h * 0.5, 18, !!s.res, s.resA);
        }
      });
      const r = s.rAppear;
      A.drawAxes(ctx, s.rax, r, { ticks: r > 0 ? [0, 500, 1000] : null, width: 2, fontSize: 18 });
      A.drawCurve(ctx, s.rax, s.randX, s.rand, { color: C.prior, width: 3, dash: [8, 6], alpha: 0.7 * r });
      if (s.reg.length > 1) A.drawCurve(ctx, s.rax, s.regX, s.reg, { color: C.a1, width: 4, alpha: r });
    },
  });

  /* ======================================================================
   * TRAP: sum of m Beta posteriors. a^1 never tried (Irwin-Hall at m/2),
   * a^2 played and concentrating at m*mu_2.  (port of TSposterior.py)
   * ==================================================================== */
  const MU1 = 0.9, MU2 = 0.8;
  A.define("trap", {
    setup(s, sc) {
      const W = sc.W, H = sc.H;
      s.m = 20;
      s.ax = A.axes({ x: 60, y: 70, w: W - 130, h: H - 190, xr: [0, s.m], yr: [0, 1.35] });
      s.xs = A.linspace(0, s.m, 801);
      const ih = A.sumOfBetas(new Array(s.m).fill(1), new Array(s.m).fill(1));
      s.ih = A.resample(ih.x, ih.y, s.xs);
      s.a2 = s.ih; s.a2col = C.prior;
      s.dots = []; s.p = { ax: 0, a1: 0, lines: 0, a2: 0, inset: 0 };
      // a^2's observations, shared by all frames
      const rng = A.rng(42);
      s.obs = [];
      for (let t = 0; t < 30; t++) s.obs.push(Array.from({ length: s.m }, () => rng.bern(MU2)));
      s.post = t => {
        const a = new Array(s.m).fill(1), b = new Array(s.m).fill(1);
        for (let r = 0; r < t; r++) for (let i = 0; i < s.m; i++) { a[i] += s.obs[r][i]; b[i] += 1 - s.obs[r][i]; }
        const d = A.sumOfBetas(a, b);
        return A.resample(d.x, d.y, s.xs);
      };
      const X = v => s.ax.X(v), Y0 = s.ax.Y(0) + 26;
      s.L = {
        t0: sc.label("0", X(0), Y0, { size: 26, opacity: 0 }),
        tm2: sc.label("m/2", X(s.m / 2), Y0, { size: 26, opacity: 0 }),
        tmu2: sc.label("m\\mu_2", X(s.m * MU2), Y0, { size: 26, opacity: 0, color: C.a2 }),
        tmu1: sc.label("m\\mu_1", X(s.m * MU1), Y0, { size: 26, opacity: 0, color: C.a1 }),
        tm: sc.label("m", X(s.m), Y0, { size: 26, opacity: 0 }),
        xl: sc.label("a^\\top\\theta", s.ax.x + s.ax.w + 30, s.ax.Y(0) - 30, { anchor: "r", size: 28, opacity: 0 }),
        a1: sc.label("\\text{posterior of } a^1 \\text{ (= prior)}", X(s.m / 2) - 30, s.ax.Y(0.36), { anchor: "r", size: 26, opacity: 0, color: C.prior }),
        a2: sc.label("a^2", 0, 0, { size: 30, opacity: 0, color: C.a2 }),
        real: sc.label("\\text{where } a^1 \\text{ really is}", X(s.m * MU1) + 8, s.ax.Y(1.2), { anchor: "l", size: 22, opacity: 0, color: C.a1 }),
        t: sc.label("", s.ax.x + 10, s.ax.y - 30, { anchor: "l", size: 28, opacity: 0, color: C.muted }),
        race: sc.label("", s.ax.x + 10, s.ax.y + 10, { anchor: "l", size: 28, opacity: 0, html: true }),
        prob: sc.label("", s.ax.x + 10, s.ax.y - 20, { anchor: "l", size: 30, opacity: 0 }),
        once: sc.label("", s.ax.x + 10, s.ax.y + 28, { anchor: "l", size: 24, opacity: 0, color: C.muted }),
        inset: sc.label("\\text{chance to try } a^1 \\text{ vs } m", 0, 0, { size: 20, opacity: 0, color: C.muted }),
      };
      // slider (shown in the last phase)
      const ctl = document.createElement("div");
      ctl.className = "controls";
      ctl.style.cssText = "position:absolute;left:" + (s.ax.x + 10) + "px;top:" + (s.ax.y + 60) + "px;opacity:0;transition:opacity .5s";
      ctl.innerHTML = '<span>m =</span><input type="range" min="2" max="40" step="1" value="20"><b>20</b>';
      sc.overlay.appendChild(ctl);
      s.ctl = ctl;
    },
    async script(s, sc) {
      const L = s.L, ax = s.ax;
      await sc.play(1.0, p => { s.p.ax = p; [L.t0, L.tm, L.xl].forEach(l => { l.opacity = p; }); });
      await sc.play(1.4, p => { s.p.a1 = p; }, "smooth");
      await sc.play(0.6, p => { L.a1.opacity = p; L.tm2.opacity = p; s.p.lines = p; });
      await sc.beat();
      sc.fragment();
      await sc.beat();
      // a^2 is played: its posterior moves to m*mu_2 and sharpens
      await sc.play(0.6, p => { L.tmu2.opacity = p; L.tmu1.opacity = p; L.real.opacity = p; s.p.a2 = p; L.a2.opacity = p; L.t.opacity = p; });
      const steps = [1, 2, 3, 4, 5, 6, 8, 10, 15, 20, 30];
      for (let k = 0; k < steps.length; k++) {
        const t = steps[k], old = s.a2, tgt = s.post(t), c0 = s.a2col, c1 = A.grad(k / (steps.length - 1));
        L.t.set(`\\text{after } t = ${t} \\text{ rounds}`);
        await sc.play(k < 3 ? 1.3 : 0.8, p => {
          s.a2 = A.lerpArr(old, tgt, p); s.a2col = A.mix(c0, c1, p);
          const j = argmax(Array.from(s.a2)); L.a2.x = ax.X(s.xs[j]) + 26; L.a2.y = ax.Y(s.a2[j]) - 6;
        });
      }
      await sc.beat();
      // sampling race: who has the larger sample?
      const rng = A.rng(1234), s1 = sampler(s.xs, s.ih), s2 = sampler(s.xs, s.a2);
      let wins = 0;
      L.race.set(`a<sup>1</sup> sampled higher: <b>0</b> / 0`);
      await sc.play(0.4, p => { L.race.opacity = p; L.t.opacity = 1 - p; });
      const R = sc.instant ? 1 : 30;
      for (let r = 0; r < R; r++) {
        const u = s1(rng.u()), v = s2(rng.u());
        const d = { u, v, a: 0, win: u > v ? 1 : 2 };
        if (u > v) wins++;
        s.dots.push(d);
        if (s.dots.length > 6) s.dots.shift();
        await sc.play(r < 3 ? 0.7 : 0.22, p => { d.a = p; });
        L.race.set(`a<sup>1</sup> sampled higher: <b>${wins}</b> / ${r + 1}`);
        if (r < 3) await sc.wait(0.5);
      }
      await sc.beat();
      // last phase: slider on m, exponential decay of the chance to try a^1
      s.dots = [];
      s.tails = [];
      let dens = { y: Float64Array.from(A.linspace(0, 1, 101), () => 1), dx: 0.01 };
      const unif = Float64Array.from(A.linspace(0, 1, 101), () => 1);
      s.ihm = {};
      for (let m = 1; m <= 40; m++) {
        if (m > 1) { dens.y = A.convolve(dens.y, unif, 0.01); const z = A.trapz(dens.y, 0.01); for (let k = 0; k < dens.y.length; k++) dens.y[k] /= z; }
        const xs = A.linspace(0, m, dens.y.length);
        const d = { x: xs, y: dens.y.slice() };
        s.ihm[m] = d;
        if (m >= 2) s.tails.push([m, Math.max(1e-300, A.ihSurvival(MU2 * m, m))]);
      }
      s.inset = A.axes({ x: ax.x + 70, y: ax.y + 150, w: 250, h: 110, xr: [0, 40], yr: [Math.floor(Math.log10(s.tails[s.tails.length - 1][1])) - 1, 0] });
      L.inset.x = s.inset.x + s.inset.w / 2; L.inset.y = s.inset.y - 18;
      const setM = (m, animate) => {
        s.m = m;
        const ih = s.ihm[m];
        const xs = A.linspace(0, m, 801);
        const sd = Math.sqrt(m * MU2 * (1 - MU2) / 30);
        const a2 = Float64Array.from(xs, x => A.normPdf(x, m * MU2, sd));
        const oldIh = s.ih, oldA2 = s.a2;
        s.xs = xs;
        s.ax = A.axes(Object.assign({}, ax, { xr: [0, m], yr: [0, 1.15 * peak(a2)] }));
        const nIh = A.resample(ih.x, ih.y, xs);
        s.ih = nIh; s.a2 = a2;
        const X = v => s.ax.X(v);
        L.tm2.x = X(m / 2); L.tmu2.x = X(m * MU2); L.tmu1.x = X(m * MU1); L.tm.x = X(m);
        L.real.x = X(m * MU1) + 8; L.real.y = s.ax.y + 250;
        const P = s.tails.find(q => q[0] === m)[1];
        s.curP = [m, P];
        L.prob.set(`\\mathbb{P}(\\text{try } a^1) \\approx ${fmtSci(P)}`);
        L.once.set(P < 0.5 ? `\\text{about once every } ${fmtSci(1 / P)} \\text{ patients}` : "");
        s.ctl.querySelector("b").textContent = m;
        const j = argmax(Array.from(s.a2)); L.a2.x = s.ax.X(s.xs[j]) - 34; L.a2.y = s.ax.Y(s.a2[j] * 0.6);
        L.a1.x = X(m / 2) - 30; L.a1.y = s.ax.Y(peak(nIh) * 1.1);
        void oldIh; void oldA2; void animate;
      };
      const input = s.ctl.querySelector("input");
      input.oninput = () => { setM(parseInt(input.value, 10)); if (!sc.running) sc.render(); };
      input.onchange = () => input.blur();
      setM(20);
      await sc.play(0.6, p => { s.ctl.style.opacity = p; L.prob.opacity = p; L.once.opacity = p; L.race.opacity = 1 - p; L.inset.opacity = p; s.p.inset = p; });
    },
    draw(ctx, s) {
      const ax = s.ax, P = s.p;
      A.drawAxes(ctx, ax, P.ax, { noY: true });
      A.vline(ctx, ax, s.m / 2, ax.yr[1] * 0.9, { color: "#b9c2c4", width: 2, alpha: P.lines });
      A.vline(ctx, ax, s.m * MU2, ax.yr[1] * 0.9, { color: C.a2, width: 3, dash: [8, 6], alpha: P.a2 });
      A.vline(ctx, ax, s.m * MU1, ax.yr[1] * 0.9, { color: C.a1, width: 3, dash: [8, 6], alpha: P.a2 });
      A.drawCurve(ctx, ax, s.xs, s.ih, { color: C.prior, width: 5, fill: 0.3, progress: P.a1 });
      if (P.a2 > 0) A.drawCurve(ctx, ax, s.xs, s.a2, { color: s.a2col, width: 5, fill: 0.35, alpha: P.a2 });
      s.dots.forEach(d => {
        const yu = ax.Y(A.resample(s.xs, s.ih, [d.u])[0]), yv = ax.Y(A.resample(s.xs, s.a2, [d.v])[0]);
        A.dot(ctx, ax.X(d.u), A.lerp(ax.y, yu, d.a), d.win === 1 ? 13 : 9, C.prior, d.a);
        A.dot(ctx, ax.X(d.v), A.lerp(ax.y, yv, d.a), d.win === 2 ? 13 : 9, C.a2, d.a);
      });
      if (P.inset > 0 && s.tails) {
        const ins = s.inset;
        ctx.save(); ctx.globalAlpha = P.inset;
        ctx.fillStyle = "rgba(255,255,255,0.9)"; ctx.fillRect(ins.x - 50, ins.y - 34, ins.w + 70, ins.h + 80);
        ctx.restore();
        A.drawAxes(ctx, ins, P.inset, { width: 1.5, ticks: [10, 20, 30, 40], fontSize: 16 });
        const xs = s.tails.map(q => q[0]), ys = s.tails.map(q => Math.log10(q[1]));
        ctx.save(); ctx.globalAlpha = P.inset;
        ctx.font = "16px KaTeX_Main, serif"; ctx.fillStyle = C.ink; ctx.textAlign = "right"; ctx.textBaseline = "middle";
        for (let e = ins.yr[0]; e <= 0; e += Math.max(1, Math.round(-ins.yr[0] / 4))) ctx.fillText("1e" + e, ins.x - 6, ins.Y(e));
        ctx.restore();
        A.drawCurve(ctx, ins, xs, ys, { color: C.prior, width: 3, alpha: P.inset, clip: false });
        if (s.curP) A.dot(ctx, ins.X(s.curP[0]), ins.Y(Math.log10(s.curP[1])), 7, C.ink, P.inset);
      }
    },
  });

  /* ======================================================================
   * GAUSS: mismatched TS, Gaussian likelihood + flat prior on R.
   * The simulation runs BG-CTS exactly as in the paper (sampling variance
   * inflated by g_t); the talk does not discuss the boost.
   * ==================================================================== */
  function gBoost(t, m) {
    const tt = Math.max(t, Math.E);
    const f = 2 * (Math.log(tt) + (m + 2) * Math.log(Math.log(tt)));
    return t < 2 ? f : f / Math.log(tt);
  }
  /* one BG-CTS run on the two-set instance; X(t) shared through rngX */
  function bgcts(m, T, rngX, rngA, record) {
    const mus = [...new Array(m).fill(MU1), ...new Array(m).fill(MU2)];
    const S = new Float64Array(2 * m), N = new Float64Array(2 * m);
    const acts = new Uint8Array(T), hist = [];
    for (let t = 1; t <= T; t++) {
      const x = mus.map(p => rngX.bern(p));
      let k, samp = null;
      if (t === 1) k = 1;
      else {
        const g = Math.sqrt(gBoost(t, m)), th = new Float64Array(2 * m);
        for (let i = 0; i < 2 * m; i++) {
          const sd = N[i] > 0 ? 0.5 / Math.sqrt(N[i]) : 1e8;
          th[i] = (N[i] > 0 ? S[i] / N[i] : 0) + g * sd * rngA.normal();
        }
        let s1 = 0, s2 = 0;
        for (let i = 0; i < m; i++) { s1 += th[i]; s2 += th[m + i]; }
        k = s2 > s1 ? 1 : 0;
        samp = [s1, s2];
      }
      for (let i = k * m; i < (k + 1) * m; i++) { S[i] += x[i]; N[i]++; }
      acts[t - 1] = k;
      if (record) hist.push({ t, k, samp, S: S.slice(), N: N.slice() });
    }
    return { acts, hist };
  }
  /* B-CTS (uniform prior, Bernoulli likelihood) on the same instance */
  function bcts(m, T, rngX, rngA) {
    const mus = [...new Array(m).fill(MU1), ...new Array(m).fill(MU2)];
    const a = new Float64Array(2 * m).fill(1), b = new Float64Array(2 * m).fill(1);
    const acts = new Uint8Array(T);
    for (let t = 1; t <= T; t++) {
      const x = mus.map(p => rngX.bern(p));
      let k;
      if (t === 1) k = 1;
      else {
        let s1 = 0, s2 = 0;
        for (let i = 0; i < m; i++) { s1 += rngA.beta(a[i], b[i]); s2 += rngA.beta(a[m + i], b[m + i]); }
        k = s2 > s1 ? 1 : 0;
      }
      for (let i = k * m; i < (k + 1) * m; i++) { a[i] += x[i]; b[i] += 1 - x[i]; }
      acts[t - 1] = k;
    }
    return { acts };
  }
  A.sims = { bgcts, bcts, gBoost, MU1, MU2 };

  A.define("gauss", {
    setup(s, sc) {
      const W = sc.W, H = sc.H;
      s.m = 20;
      s.ax = A.axes({ x: 50, y: 90, w: W - 120, h: H - 210, xr: [-0.3 * s.m, 1.3 * s.m], yr: [0, 0.6] });
      s.xs = A.linspace(-0.3 * s.m, 1.3 * s.m, 801);
      s.run = bgcts(s.m, 2000, A.rng(101), A.rng(202), true);
      s.flat = [true, true];
      s.ys = [new Float64Array(801), new Float64Array(801)];
      s.flatA = [1, 1];
      s.p = { ax: 0, band: 0, curves: 0 };
      s.dots = null;
      const X = v => s.ax.X(v), Y0 = s.ax.Y(0) + 26;
      s.L = {
        t0: sc.label("0", X(0), Y0, { size: 26, opacity: 0 }),
        tm: sc.label("m", X(s.m), Y0, { size: 26, opacity: 0 }),
        tmu2: sc.label("m\\mu_2", X(s.m * MU2) - 4, Y0 + 34, { anchor: "r", size: 24, opacity: 0, color: C.a2 }),
        tmu1: sc.label("m\\mu_1", X(s.m * MU1) + 4, Y0 + 34, { anchor: "l", size: 24, opacity: 0, color: C.a1 }),
        band: sc.label("\\text{possible values } [0, m]", X(s.m / 2), s.ax.y + 4, { size: 22, opacity: 0, color: C.muted }),
        flat: sc.label("\\text{flat: never tried, mass everywhere}", X(0.5 * s.m), s.ax.Y(0) - 40, { size: 26, opacity: 0, color: C.a1 }),
        a1: sc.label("a^1", 0, 0, { size: 30, opacity: 0, color: C.a1 }),
        a2: sc.label("a^2", 0, 0, { size: 30, opacity: 0, color: C.a2 }),
        t: sc.label("", s.ax.x + 10, s.ax.y - 40, { anchor: "l", size: 28, opacity: 0, color: C.muted }),
        n: sc.label("", W - 20, s.ax.y - 40, { anchor: "r", size: 26, opacity: 0, html: true }),
        far: sc.label("", 0, 0, { size: 24, opacity: 0, html: true }),
      };
    },
    async script(s, sc) {
      const L = s.L, m = s.m, run = s.run;
      const gauss = h => {
        const out = [];
        for (let k = 0; k < 2; k++) {
          const n = h.N[k * m];
          if (n === 0) { out.push(null); continue; }
          let mean = 0, v = 0;
          for (let i = k * m; i < (k + 1) * m; i++) { mean += h.S[i] / h.N[i]; v += 0.25 / h.N[i]; }
          const sd = Math.sqrt(gBoost(h.t + 1, m) * v);
          out.push(Float64Array.from(s.xs, x => A.normPdf(x, mean, sd)));
        }
        return out;
      };
      const flatH = k => s.ax.yr[1] * 0.045 * (k === 0 ? 1 : 1.9);
      const setCounts = h => {
        const n1 = h.N[0], n2 = h.N[m];
        L.n.set(`<span style="color:${C.a1}">a¹ played ${n1}×</span> &nbsp; <span style="color:${C.a2}">a² played ${n2}×</span>`);
        L.t.set(`t = ${h.t}`);
      };
      const placeLabels = () => {
        [0, 1].forEach(k => {
          const Lk = k === 0 ? L.a1 : L.a2;
          if (s.flat[k]) { Lk.x = s.ax.X(k === 0 ? -0.2 * m : 1.2 * m); Lk.y = s.ax.Y(flatH(k)) - 22; return; }
          const j = argmax(Array.from(s.ys[k]));
          Lk.x = s.ax.X(s.xs[j]) + (k === 0 ? 28 : -28); Lk.y = s.ax.Y(s.ys[k][j]) - 8;
        });
      };
      // morph to the posterior after round index r of the run
      const morphTo = async (r, dur) => {
        const h = run.hist[r], tg = gauss(h);
        const old = s.ys.map(y => y.slice()), y0 = s.ax.yr[1];
        const pk = Math.max(...tg.filter(Boolean).map(peak), 0.1);
        const y1 = Math.max(0.15, 1.2 * pk);
        const wasFlat = s.flat.slice();
        for (let k = 0; k < 2; k++) {
          if (wasFlat[k]) old[k] = Float64Array.from(s.xs, () => flatH(k));
          if (tg[k]) s.flat[k] = false;
        }
        setCounts(h);
        await sc.play(dur, p => {
          s.ax = A.axes(Object.assign({}, s.ax, { yr: [0, A.lerp(y0, y1, p)] }));
          for (let k = 0; k < 2; k++) if (tg[k]) s.ys[k] = A.lerpArr(old[k], tg[k], p);
          if (!s.flat[0]) L.flat.opacity = Math.min(L.flat.opacity, 1 - p);
          placeLabels();
        });
      };
      await sc.play(1.0, p => { s.p.ax = p; s.p.band = p; [L.t0, L.tm, L.band].forEach(l => { l.opacity = p; }); });
      placeLabels();
      await sc.play(1.0, p => { s.p.curves = p; L.flat.opacity = p; L.a1.opacity = p; L.a2.opacity = p; });
      await sc.wait(0.6);
      // round 1: a^2 is given (as for B-CTS)
      L.t.opacity = 1; L.n.opacity = 1;
      await sc.play(0.5, p => { L.tmu1.opacity = p; L.tmu2.opacity = p; });
      await morphTo(0, 1.3);
      // slow rounds until a^1 has been tried twice
      let r = 1;
      while (r < 30) {
        const h = run.hist[r];
        s.dots = { s: h.samp, a: 0, win: h.k };
        L.far.set("");
        const offR = Math.max(...h.samp) > s.ax.xr[1] || Math.min(...h.samp) < s.ax.xr[0];
        if (offR) {
          const big = h.samp[0];
          L.far.set(`<span style="color:${C.a1}">sample of a¹: ${big > 0 ? "+" : "−"}${Math.abs(big).toExponential(0)} ${big > 0 ? "→" : "←"}</span>`);
          L.far.x = big > 0 ? s.ax.X(s.ax.xr[1]) - 150 : s.ax.X(s.ax.xr[0]) + 150; L.far.y = s.ax.y + 60;
        }
        await sc.play(0.6, p => { s.dots.a = p; L.far.opacity = offR ? p : 0; });
        await sc.wait(0.5);
        await morphTo(r, 0.9);
        await sc.play(0.3, p => { s.dots.a = 1 - p; L.far.opacity = offR ? 1 - p : 0; });
        s.dots = null;
        r++;
        if (run.hist[r - 1].N[0] >= 2) break;
      }
      await sc.beat();
      sc.fragment();
      for (const t of [5, 10, 20, 50, 100, 200, 500, 1000, 2000]) {
        if (t - 1 < r) continue;
        await morphTo(t - 1, 0.9);
        await sc.wait(0.2);
      }
    },
    draw(ctx, s) {
      const ax = s.ax, P = s.p;
      if (P.band > 0) {
        ctx.save(); ctx.globalAlpha = 0.5 * P.band; ctx.fillStyle = "#e9eeef";
        ctx.fillRect(ax.X(0), ax.y - 10, ax.X(s.m) - ax.X(0), ax.h + 10); ctx.restore();
      }
      A.drawAxes(ctx, ax, P.ax, { noY: true });
      A.vline(ctx, ax, s.m * MU2, ax.yr[1] * 0.92, { color: C.a2, width: 2, dash: [6, 6], alpha: 0.7 * P.ax });
      A.vline(ctx, ax, s.m * MU1, ax.yr[1] * 0.92, { color: C.a1, width: 2, dash: [6, 6], alpha: 0.7 * P.ax });
      [0, 1].forEach(k => {
        const col = k === 0 ? C.a1 : C.a2;
        if (s.flat[k]) {
          const y = ax.yr[1] * 0.045 * (k === 0 ? 1 : 1.9);
          const ys = Float64Array.from(s.xs, () => y);
          A.drawCurve(ctx, ax, s.xs, ys, { color: col, width: 5, fill: 0.25, progress: P.curves });
          if (P.curves > 0.98) {
            ctx.save(); ctx.fillStyle = col;
            [[ax.X(ax.xr[0]) - 2, -1], [ax.X(ax.xr[1]) + 2, 1]].forEach(([x, d]) => {
              const yy = ax.Y(y);
              ctx.beginPath(); ctx.moveTo(x + d * 16, yy); ctx.lineTo(x, yy - 9); ctx.lineTo(x, yy + 9); ctx.closePath(); ctx.fill();
            });
            ctx.restore();
          }
        } else A.drawCurve(ctx, ax, s.xs, s.ys[k], { color: col, width: 5, fill: 0.3 });
      });
      if (s.dots) {
        [0, 1].forEach(k => {
          const v = s.dots.s[k];
          if (v < ax.xr[0] || v > ax.xr[1]) return;
          const col = k === 0 ? C.a1 : C.a2, win = s.dots.win === k;
          A.dot(ctx, ax.X(v), ax.Y(0) - 12, win ? 13 : 9, col, s.dots.a);
          if (win) { ctx.save(); ctx.globalAlpha = s.dots.a; ctx.strokeStyle = C.ink; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(ax.X(v), ax.Y(0) - 12, 19, 0, 2 * Math.PI); ctx.stroke(); ctx.restore(); }
        });
      }
    },
  });

  /* ======================================================================
   * RACE: B-CTS vs BG-CTS on the same patients
   * ==================================================================== */
  A.define("race", {
    setup(s, sc) {
      const W = sc.W, H = sc.H;
      s.m = 20; s.T = 3000;
      const seedX = 7;
      s.B = bcts(s.m, s.T, A.rng(seedX), A.rng(303)).acts;
      s.G = bgcts(s.m, s.T, A.rng(seedX), A.rng(404), false).acts;
      const reg = acts => { const r = new Float64Array(s.T + 1); for (let t = 0; t < s.T; t++) r[t + 1] = r[t] + (acts[t] === 1 ? s.m * (MU1 - MU2) : 0); return r; };
      s.rB = reg(s.B); s.rG = reg(s.G);
      s.xs = A.linspace(0, s.T, s.T + 1);
      s.stripX = 330; s.stripW = W - s.stripX - 30; s.stripY = [44, 140]; s.stripH = 60;
      s.ax = A.axes({ x: s.stripX, y: 300, w: s.stripW - 20, h: H - 380, xr: [0, s.T], yr: [0, Math.max(s.rB[s.T], s.rG[s.T]) * 1.08] });
      s.t = 0; s.appear = 0;
      const lab = (t, y, c) => sc.label(t, s.stripX - 20, y, { anchor: "r", size: 28, color: c, opacity: 0, html: true });
      s.L = {
        b: lab("<b>Bernoulli TS</b> (B-CTS)", s.stripY[0] + s.stripH / 2, C.prior),
        g: lab("<b>Gaussian TS</b> (BG-CTS)", s.stripY[1] + s.stripH / 2, C.blue),
        leg: sc.label(`each stripe = one patient: <span style="color:${C.a1}">■ a¹ (best)</span> &nbsp; <span style="color:${C.a2}">■ a²</span>`, s.stripX, s.stripY[1] + s.stripH + 34, { anchor: "l", size: 24, html: true, opacity: 0, color: C.muted }),
        yl: sc.label("\\text{regret } \\mathcal{R}_t", s.stripX - 20, s.ax.y + s.ax.h / 2, { anchor: "r", size: 24, opacity: 0, color: C.muted }),
        rb: sc.label("", 0, 0, { anchor: "r", size: 28, opacity: 0, color: C.prior }),
        rg: sc.label("", 0, 0, { anchor: "r", size: 28, opacity: 0, color: C.blue }),
        t: sc.label("t = 0", W - 30, 14, { anchor: "r", size: 26, opacity: 0, color: C.muted }),
        params: sc.label("m = 20,\\ \\mu_1 = 0.9,\\ \\mu_2 = 0.8,\\ A_1 = a^2", W - 30, s.stripY[1] + s.stripH + 34, { anchor: "r", size: 24, opacity: 0, color: C.muted }),
      };
    },
    async script(s, sc) {
      const L = s.L;
      await sc.play(0.8, p => { s.appear = p; Object.values(L).forEach(l => { l.opacity = p; }); });
      await sc.wait(0.4);
      await sc.play(10, p => {
        s.t = Math.round(p * s.T);
        L.t.set(`t = ${s.t}`);
        const X = s.ax.X(s.t);
        L.rb.set(`${Math.round(s.rB[s.t])}`); L.rb.x = X - 8; L.rb.y = s.ax.Y(s.rB[s.t]) - 22;
        L.rg.set(`${Math.round(s.rG[s.t])}`); L.rg.x = X - 8; L.rg.y = s.ax.Y(s.rG[s.t]) - 22;
      }, "linear");
    },
    draw(ctx, s) {
      const a = s.appear;
      [s.B, s.G].forEach((acts, j) => {
        const y = s.stripY[j];
        ctx.save(); ctx.globalAlpha = a;
        ctx.fillStyle = "#eef1f1"; ctx.fillRect(s.stripX, y, s.stripW, s.stripH);
        let start = 0;
        for (let t = 1; t <= s.t; t++) {
          if (t === s.t || acts[t] !== acts[start]) {
            ctx.fillStyle = acts[start] === 0 ? C.a1 : C.a2;
            const x0 = s.stripX + s.stripW * start / s.T, x1 = s.stripX + s.stripW * t / s.T;
            ctx.fillRect(x0, y, Math.max(1, x1 - x0), s.stripH);
            start = t;
          }
        }
        ctx.restore();
      });
      A.drawAxes(ctx, s.ax, a, { ticks: a > 0 ? [0, 1000, 2000, 3000] : null });
      const pr = s.t / s.T;
      A.drawCurve(ctx, s.ax, s.xs, s.rB, { color: C.prior, width: 5, progress: pr });
      A.drawCurve(ctx, s.ax, s.xs, s.rG, { color: C.blue, width: 5, progress: pr });
    },
  });
})();
