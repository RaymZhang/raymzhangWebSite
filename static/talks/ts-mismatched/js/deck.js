/* deck.js — minimal slide engine: 1600x900 slides scaled to the window,
 * fragments, scene beats, speaker-notes window, print mode, tab recording.
 *
 * Keys:  → ↓ space PageDown : next step (scene beat, fragment, slide)
 *        ← ↑ PageUp          : previous slide
 *        Home / End          : first / last slide
 *        p : pause/resume animations    r : replay the animation of this slide
 *        e : jump to the end of this slide's animation
 *        + / - : animation speed        s : speaker notes window
 *        f, F5 : fullscreen             g : go to slide number
 *        b or . : pause/resume animations (clicker "blank" button)
 *        Shift+B : black screen, any key to come back
 *        k : key tester (shows which key your clicker sends)
 *        Shift+R : start/stop recording this tab to a .webm (Chrome)
 * URL:   #12 opens slide 12;  ?print renders every slide in its final state.
 */
(function () {
  "use strict";
  const W = 1600, H = 900;
  const D = {};
  window.Deck = D;

  const params = new URLSearchParams(location.search);
  D.print = params.has("print") || params.has("print-pdf");

  let slides = [], idx = 0, scale = 1;
  const scenes = new Map();
  let notesWin = null, startTime = null;

  function sceneOf(slide) {
    const host = slide.querySelector("[data-scene]");
    if (!host) return null;
    if (!scenes.has(host)) {
      const def = Anim.defs[host.dataset.scene];
      if (!def) { console.warn("no scene", host.dataset.scene); return null; }
      const sc = new Anim.Scene(host, def);
      sc.onFragment = () => showFragment(slide);
      scenes.set(host, sc);
    }
    return scenes.get(host);
  }
  function frags(slide) { return Array.from(slide.querySelectorAll(".fragment")); }
  function showFragment(slide) {
    const f = frags(slide).find(e => !e.classList.contains("visible"));
    if (f) { f.classList.add("visible"); return true; }
    return false;
  }

  function layout() {
    scale = Math.min(window.innerWidth / W, window.innerHeight / H);
    const deck = document.getElementById("deck");
    if (D.print) { scale = 1; deck.style.transform = "none"; }
    else {
      deck.style.transform = `translate(-50%, -50%) scale(${scale})`;
    }
    Anim.getScale = () => scale;
    scenes.forEach(sc => sc.resize());
  }

  function go(n, backwards) {
    n = Math.max(0, Math.min(slides.length - 1, n));
    const old = slides[idx];
    if (old) { const sc = sceneOf(old); if (sc) sc.stop(); old.classList.remove("active"); }
    idx = n;
    const s = slides[idx];
    s.classList.add("active");
    frags(s).forEach(f => f.classList.toggle("visible", !!backwards));
    const sc = sceneOf(s);
    if (sc) {
      sc.resize();
      if (backwards) sc.final(); else sc.start();
    }
    history.replaceState(null, "", "#" + (idx + 1));
    document.getElementById("progress").style.width = (100 * idx / (slides.length - 1)) + "%";
    document.getElementById("slidenum").textContent = s.classList.contains("title-slide") ? "" : (idx + 1) + " / " + slides.length;
    updateNotes();
  }
  function next() {
    const s = slides[idx], sc = sceneOf(s);
    if (sc && sc.release()) { updateNotes(); return; }
    if (sc && sc.skip()) { updateNotes(); return; }   // animation still running: jump to its next beat
    if (showFragment(s)) { updateNotes(); return; }
    if (idx < slides.length - 1) go(idx + 1);
  }
  function prev() { if (idx > 0) go(idx - 1, true); }

  /* ---------- speaker notes window ---------- */
  function notesHTML() {
    return `<!DOCTYPE html><html><head><title>Speaker notes</title><style>
      body{font-family:"Fira Sans","Segoe UI",Helvetica,Arial,sans-serif;margin:0;background:#1e2a2d;color:#eee;display:flex;flex-direction:column;height:100vh}
      header{display:flex;gap:2em;align-items:baseline;padding:.6em 1em;background:#23373B;font-size:22px}
      #clock{font-size:40px;font-variant-numeric:tabular-nums;color:#EB811B}
      #budget{color:#aaa}
      main{flex:1;display:flex;gap:1em;padding:1em;overflow:hidden}
      #notes{flex:2;font-size:26px;line-height:1.45;overflow:auto}
      #side{flex:1;font-size:18px;color:#bbb}
      .cur{font-size:28px;color:#fff;font-weight:600;margin-bottom:.5em}
      button{font-size:18px;margin-right:.4em}
    </style></head><body>
    <header><span id="clock">00:00</span><span id="budget"></span><span id="title"></span></header>
    <main><div id="notes"></div><div id="side"><div>Next: <b id="next"></b></div><div id="state" style="margin-top:1em"></div>
      <div style="margin-top:1em"><button id="b">◀</button><button id="f">▶</button><button id="z">reset timer</button></div>
      <p style="margin-top:2em;font-size:15px">Keys work in this window too.</p></div></main></body></html>`;
  }
  function openNotes() {
    notesWin = window.open("", "ts-notes", "width=1100,height=700");
    if (!notesWin) return;
    notesWin.document.open(); notesWin.document.write(notesHTML()); notesWin.document.close();
    notesWin.document.addEventListener("keydown", onKey);
    notesWin.document.getElementById("b").onclick = prev;
    notesWin.document.getElementById("f").onclick = next;
    notesWin.document.getElementById("z").onclick = () => { startTime = Date.now(); };
    if (!startTime) startTime = Date.now();
    updateNotes();
  }
  function updateNotes() {
    if (!notesWin || notesWin.closed) return;
    const d = notesWin.document, s = slides[idx];
    const n = s.querySelector("aside.notes");
    d.getElementById("notes").innerHTML = n && n.textContent.trim() ? n.innerHTML : "<i>(no notes)</i>";
    d.getElementById("title").textContent = (idx + 1) + ". " + (s.dataset.title || "");
    const nx = slides[idx + 1];
    d.getElementById("next").textContent = nx ? (nx.dataset.title || "") : "— end —";
    d.getElementById("budget").textContent = s.dataset.time ? "target " + s.dataset.time : "";
    const sc = sceneOf(s), hidden = frags(s).filter(f => !f.classList.contains("visible")).length;
    d.getElementById("state").textContent =
      (sc && sc.waitingBeat ? "▶ animation waiting for you. " : "") + (hidden ? hidden + " fragment(s) left" : "");
  }
  setInterval(() => {
    if (!notesWin || notesWin.closed || !startTime) return;
    const s = Math.floor((Date.now() - startTime) / 1000);
    notesWin.document.getElementById("clock").textContent =
      String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
    updateNotes();
  }, 500);

  /* ---------- recording (Chrome: shares this tab) ---------- */
  let rec = null;
  async function toggleRecord() {
    if (rec) { rec.stop(); return; }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 60 }, audio: false, preferCurrentTab: true });
      const chunks = [];
      rec = new MediaRecorder(stream, { mimeType: "video/webm;codecs=vp9", videoBitsPerSecond: 12e6 });
      rec.ondataavailable = e => chunks.push(e.data);
      rec.onstop = () => {
        stream.getTracks().forEach(t => t.stop());
        const a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob(chunks, { type: "video/webm" }));
        a.download = `slide${idx + 1}-${(slides[idx].dataset.title || "").replace(/\W+/g, "_")}.webm`;
        a.click();
        rec = null;
        document.body.classList.remove("recording");
      };
      rec.start();
      document.body.classList.add("recording");
      const sc = sceneOf(slides[idx]); if (sc) sc.restart();
    } catch (e) { console.warn("recording unavailable", e); rec = null; }
  }

  function toEnd() {
    const s = slides[idx];
    frags(s).forEach(f => f.classList.add("visible"));
    const sc = sceneOf(s); if (sc) sc.final();
    updateNotes();
  }
  let pausedBeforeBlack = false;
  function toggleBlack() {
    const on = document.body.classList.toggle("black");
    if (on) { pausedBeforeBlack = Anim.paused; Anim.paused = true; }
    else Anim.paused = pausedBeforeBlack;
  }
  function onKey(e) {
    if (e.target && (e.target.tagName === "INPUT" && e.target.type !== "range")) return;
    const k = e.key;
    if (document.body.classList.contains("keytest")) {
      const kt = document.getElementById("keytest");
      kt.textContent = `key: "${k}"   code: ${e.code}` + (e.shiftKey ? "  +Shift" : "") + "\n(press k to close)";
      if (k !== "k") { e.preventDefault(); return; }   // the tester only displays keys
    }
    if (document.body.classList.contains("black") && k !== "B") { toggleBlack(); e.preventDefault(); return; }
    if (["ArrowRight", "ArrowDown", " ", "PageDown", "Enter"].includes(k)) { e.preventDefault(); next(); }
    else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace"].includes(k)) { e.preventDefault(); prev(); }
    else if (k === "Home") go(0);
    else if (k === "End") go(slides.length - 1, true);
    else if (k === "p" || k === "b" || k === ".") { e.preventDefault(); Anim.paused = !Anim.paused; document.body.classList.toggle("paused", Anim.paused); }
    else if (k === "r") { const sc = sceneOf(slides[idx]); if (sc) { frags(slides[idx]).forEach(f => f.classList.remove("visible")); sc.restart(); } }
    else if (k === "e") toEnd();
    else if (k === "B") { e.preventDefault(); toggleBlack(); }
    else if (k === "k") { document.body.classList.toggle("keytest"); document.getElementById("keytest").textContent = "press any clicker button…"; }
    else if (k === "F5") { e.preventDefault(); if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {}); }
    else if (k === "R") toggleRecord();
    else if (k === "+" || k === "=") Anim.speed = Math.min(8, Anim.speed * 1.5);
    else if (k === "-") Anim.speed = Math.max(0.25, Anim.speed / 1.5);
    else if (k === "0") Anim.speed = 1;
    else if (k === "s") openNotes();
    else if (k === "f") { if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {}); else document.exitFullscreen(); }
    else if (k === "g") { const n = parseInt(prompt("Go to slide:"), 10); if (n) go(n - 1); }
  }

  D.next = next; D.prev = prev; D.go = go; D.toEnd = toEnd;
  D.current = () => idx;
  D.scene = () => sceneOf(slides[idx]);

  async function init() {
    slides = Array.from(document.querySelectorAll("#deck > section.slide"));
    for (const id of ["blackout", "keytest"]) { const el = document.createElement("div"); el.id = id; document.body.appendChild(el); }
    document.getElementById("keytest").style.whiteSpace = "pre";
    if (window.renderMathInElement) {
      renderMathInElement(document.body, {
        delimiters: [{ left: "$$", right: "$$", display: true }, { left: "\\[", right: "\\]", display: true }, { left: "$", right: "$", display: false }],
        ignoredClasses: ["notes"],
        throwOnError: false,
      });
    }
    try { await document.fonts.ready; await document.fonts.load("22px KaTeX_Main"); } catch (e) { /* offline fonts fine */ }
    if (D.print) {
      document.body.classList.add("print");
      layout();
      slides.forEach(s => { s.classList.add("active"); frags(s).forEach(f => f.classList.add("visible")); });
      for (const s of slides) { const sc = sceneOf(s); if (sc) { sc.resize(); await sc.final(); } }
      document.body.classList.add("print-ready");
      return;
    }
    layout();
    window.addEventListener("resize", layout);
    document.addEventListener("keydown", onKey);
    const h = parseInt(location.hash.slice(1), 10);
    go(h ? h - 1 : 0);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
