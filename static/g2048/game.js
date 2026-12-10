/* 2048 2.0 — классика (4×4/5×5/6×6), кампания 40 уровней (цели: плитка, камни, картина, очки), забег дня (100 ходов),
 * спецплитки (камень, джокер, бомба), бустеры (отмена, молот, обмен), темы плиток (цифры и цепочки эмодзи).
 * Движок: static/g2048/engine.js (M2048), уровни: static/g2048/levels.js, тексты: window.G2048_UI (g2048.html).
 * Отладка: ?debug=1 → window.__g2048 { B(), move(d), start(mode, arg), set(rows), win(), lose(), boost(k, n) } — ничего не сохраняется.
 */
(function () {
  "use strict";
  const E = window.M2048, LV = window.G2048_LEVELS.LEVELS;
  const UIALL = window.G2048_UI;
  let LANG = "ru";
  try { LANG = localStorage.getItem("jg_lang") || "ru"; } catch (_) {}
  if (!UIALL[LANG]) LANG = "ru";
  const UI = UIALL[LANG];
  const fmt = (s, o) => String(s).replace(/\{(\w+)\}/g, (_, k) => (o[k] !== undefined ? o[k] : ""));
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
  const DEBUG = /[?&]debug=1/.test(location.search);
  const isRM = () => !!((window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches) || document.documentElement.classList.contains("rm"));
  const $ = (id) => document.getElementById(id);

  document.documentElement.lang = LANG;
  document.querySelectorAll("[data-i18n]").forEach((el) => { const v = UI[el.dataset.i18n]; if (v) el.textContent = v; });
  document.querySelectorAll("[data-i18n-aria]").forEach((el) => { const v = UI[el.dataset.i18nAria]; if (v) el.setAttribute("aria-label", v); });
  document.title = UI.page_title;
  document.querySelectorAll("#langbar button").forEach((b) => {
    b.classList.toggle("active", b.dataset.lang === LANG);
    b.onclick = () => { try { localStorage.setItem("jg_lang", b.dataset.lang); } catch (_) {} location.reload(); };
  });

  // ── сохранение ─────────────────────────────────────────────
  const SAVE_KEY = "g2048v2";
  let save = { camp: {}, theme: "neon", size: 4, boost: { undo: 3, hammer: 2, swap: 2 }, best: {}, daily: {}, dailyGift: "" };
  try { save = Object.assign(save, JSON.parse(localStorage.getItem(SAVE_KEY) || "{}")); } catch (_) {}
  for (const k of ["camp", "best", "daily"]) if (!save[k] || typeof save[k] !== "object") save[k] = {};
  if (!save.boost || typeof save.boost !== "object") save.boost = { undo: 3, hammer: 2, swap: 2 };
  save.best[4] = Math.max(save.best[4] || 0, +(localStorage.getItem("jg_best_2048") || localStorage.getItem("g2048_best") || 0) || 0);
  const persist = () => { if (DEBUG) return; try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (_) {} };
  const isAuth = () => { try { return !!localStorage.getItem("jg_auth_user"); } catch (_) { return false; } };
  async function pullServer() {
    if (DEBUG || !isAuth()) return;
    try {
      const r = await fetch("/games/progress?game=g2048", { credentials: "include" });
      if (r.status === 401) { try { localStorage.removeItem("jg_auth_user"); } catch (_) {} return; }
      if (!r.ok) return;
      const d = await r.json();
      let changed = false;
      for (const [k, v] of Object.entries((d && d.levels) || {})) {
        const i = Number(k) - 1;
        if (i >= 0 && i < LV.length && (save.camp[i] || 0) < v) { save.camp[i] = v; changed = true; }
      }
      if (changed) { persist(); if ($("home").classList.contains("on")) renderHome(); }
    } catch (e) { console.warn("[2048] progress sync failed", e); }
  }
  function pushServer(i, stars) {
    if (DEBUG || !isAuth()) return;
    fetch("/games/progress", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ game: "g2048", level: i + 1, stars }) })
      .catch((e) => console.warn("[2048] progress save failed", e));
  }

  const tone = (f, type, d, v, f2) => { try { if (window.sfx && sfx.playTone) sfx.playTone(f, type, d, v, f2); } catch (_) {} };
  const buzz = (p) => { try { if (window.ArcadeFX && ArcadeFX.vibrate) ArcadeFX.vibrate(p); } catch (_) {} };
  const fx = () => (window.ArcadeFX && !isRM() ? ArcadeFX : null);

  // ── темы плиток ───────────────────────────────────────────
  const THEMES = [
    { id: "neon", need: 0, chain: null },
    { id: "street", need: 10, chain: ["👟", "🧢", "🕶️", "🛹", "🎧", "🎤", "💿", "🏆", "💎", "👑", "🔥", "🚀", "🌟"] },
    { id: "zoo", need: 25, chain: ["🥚", "🐣", "🐥", "🐔", "🦊", "🐺", "🐯", "🦁", "🐲", "🐉", "🦄", "👾", "🌟"] },
    { id: "space", need: 45, chain: ["🪨", "☄️", "🌑", "🌕", "🌍", "🪐", "⭐", "☀️", "🌟", "🌌", "🛸", "👽", "🚀"] },
    { id: "sweets", need: 70, chain: ["🍬", "🍭", "🍪", "🍩", "🧁", "🍰", "🎂", "🍫", "🍦", "🍨", "🍯", "👑", "🌟"] },
  ];
  const totalStars = () => Object.values(save.camp).reduce((a, b) => a + b, 0);
  const themeOpen = (t) => totalStars() >= t.need || DEBUG;
  const theme = () => { const t = THEMES.find((x) => x.id === save.theme) || THEMES[0]; return themeOpen(t) ? t : THEMES[0]; };
  // цвет по степени: 2 — холодный тёмный … 2048 — фиолетово-золотой
  const TCOL = ["#1c2235", "#253150", "#2f4a7a", "#00a6c8", "#00c98f", "#8ee000", "#ffc21a", "#ff9418", "#ff5a36", "#ff2e63", "#d23cff", "#7b5cff", "#ffd23f", "#ffffff"];
  const tcol = (v) => TCOL[Math.min(v, TCOL.length - 1)];

  // ── холст и раскладка ─────────────────────────────────────
  const cv = $("cv"), ctx = cv.getContext("2d", { alpha: false });
  let W = 0, H = 0, dpr = 1, cs = 60, gap = 8, bx = 0, by = 0, bw = 0, bh = 0;
  let sprites = new Map();
  const pics = {};
  function pic(name) {
    if (!name) return null;
    if (!pics[name]) { const im = new Image(); im.onload = () => { bgKey = ""; requestDraw(); }; im.src = "/games/static/g2048/pics/" + name + ".jpg"; pics[name] = im; }
    return pics[name].complete && pics[name].naturalWidth ? pics[name] : null;
  }

  function layout() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth; H = window.innerHeight;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    const B = G && G.b;
    const cw = B ? B.w : 4, ch = B ? B.h : 4;
    const top = 128, bottom = 96;
    const availW = Math.min(W - 24, 560), availH = H - top - bottom;
    const unit = Math.max(20, Math.floor(Math.min(availW / (cw + 0.12 * (cw + 1)), availH / (ch + 0.12 * (ch + 1)))));
    cs = unit; gap = Math.max(4, Math.round(unit * 0.12));
    bw = cw * cs + (cw + 1) * gap; bh = ch * cs + (ch + 1) * gap;
    bx = Math.round((W - bw) / 2);
    by = Math.round(top + Math.max(0, (availH - bh) / 2));
    sprites = new Map(); bgKey = "";
    requestDraw();
  }
  const cellXY = (i) => { const B = G.b; const x = i % B.w, y = (i / B.w) | 0; return { x: bx + gap + x * (cs + gap), y: by + gap + y * (cs + gap) }; };

  function rr(c, x, y, w, h, r) { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }

  // спрайт плитки рисуется один раз (с тенью-свечением) и кэшируется
  function sprite(t) {
    const th = theme();
    const key = th.id + "|" + t.k + "|" + t.v + "|" + (t.hp || 0) + "|" + cs;
    let s = sprites.get(key);
    if (s) return s;
    const pad = Math.round(cs * 0.3), size = cs + pad * 2;
    s = document.createElement("canvas"); s.width = s.height = Math.round(size * dpr);
    const c = s.getContext("2d"); c.scale(dpr, dpr);
    const r = cs * 0.18;
    if (t.k === "s") {
      const g = c.createLinearGradient(pad, pad, pad, pad + cs); g.addColorStop(0, "#7d7f8c"); g.addColorStop(1, "#3c3e4a");
      c.fillStyle = g; rr(c, pad, pad, cs, cs, r); c.fill();
      c.fillStyle = "rgba(0,0,0,.22)"; for (let k = 0; k < 7; k++) { c.beginPath(); c.arc(pad + cs * ((k * 37 % 90) / 100 + 0.05), pad + cs * ((k * 53 % 90) / 100 + 0.05), cs * 0.04, 0, 7); c.fill(); }
      c.strokeStyle = "rgba(255,255,255,.18)"; c.lineWidth = 2; rr(c, pad + 1, pad + 1, cs - 2, cs - 2, r); c.stroke();
      c.font = `1000 ${cs * 0.2}px system-ui, sans-serif`; c.fillStyle = "rgba(255,46,99,.55)"; c.textAlign = "center"; c.textBaseline = "middle";
      c.save(); c.translate(pad + cs / 2, pad + cs * 0.62); c.rotate(-0.25); c.fillText("ROCK", 0, 0); c.restore();
      if (t.hp <= 1) { c.strokeStyle = "#16161c"; c.lineWidth = Math.max(2, cs * 0.04); c.lineJoin = "round"; c.beginPath();
        c.moveTo(pad + cs * 0.2, pad + cs * 0.1); c.lineTo(pad + cs * 0.42, pad + cs * 0.42); c.lineTo(pad + cs * 0.33, pad + cs * 0.6); c.lineTo(pad + cs * 0.6, pad + cs * 0.9);
        c.moveTo(pad + cs * 0.42, pad + cs * 0.42); c.lineTo(pad + cs * 0.78, pad + cs * 0.3); c.stroke(); }
      sprites.set(key, s); return s;
    }
    let col = tcol(t.v);
    if (t.k === "j") col = "#ffffff";
    if (t.k === "b") col = "#2a0a12";
    const glow = t.k === "n" ? Math.min(1, Math.max(0, (t.v - 3) / 8)) : 0.8;
    c.shadowColor = t.k === "b" ? "#ff2e63" : col; c.shadowBlur = cs * 0.08 + glow * cs * 0.32;
    if (t.k === "j") {
      const g = c.createLinearGradient(pad, pad, pad + cs, pad + cs);
      ["#ff2e63", "#ffd23f", "#c6ff3d", "#3de2ff", "#b26bff"].forEach((x, i) => g.addColorStop(i / 4, x));
      c.fillStyle = g;
    } else {
      const g = c.createLinearGradient(pad, pad, pad, pad + cs);
      g.addColorStop(0, shade(col, 0.18)); g.addColorStop(1, shade(col, -0.18)); c.fillStyle = g;
    }
    rr(c, pad, pad, cs, cs, r); c.fill();
    c.shadowBlur = 0;
    c.fillStyle = "rgba(255,255,255,.16)"; rr(c, pad + cs * 0.06, pad + cs * 0.05, cs * 0.88, cs * 0.3, r * 0.8); c.fill();
    c.strokeStyle = "rgba(0,0,0,.25)"; c.lineWidth = 2; rr(c, pad + 1, pad + 1, cs - 2, cs - 2, r); c.stroke();
    c.textAlign = "center"; c.textBaseline = "middle"; c.fillStyle = "#ffffff"; // эмодзи берут прозрачность из fillStyle
    const cx = pad + cs / 2, cy = pad + cs / 2;
    if (t.k === "j") {
      c.font = `1000 ${cs * 0.5}px system-ui, sans-serif`; c.fillStyle = "#0a0a10"; c.fillText("★", cx, cy + cs * 0.03);
    } else if (t.k === "b") {
      c.font = `${cs * 0.5}px system-ui, "Noto Color Emoji", sans-serif`; c.fillText("💣", cx, cy + cs * 0.04);
    } else {
      const num = String(Math.pow(2, t.v));
      if (th.chain) {
        const e = th.chain[Math.min(t.v - 1, th.chain.length - 1)];
        c.font = `${cs * 0.48}px system-ui, "Noto Color Emoji", sans-serif`; c.fillText(e, cx, cy - cs * 0.04);
        c.font = `900 ${cs * (num.length > 3 ? 0.15 : 0.18)}px system-ui, sans-serif`; c.fillStyle = "rgba(255,255,255,.92)";
        c.strokeStyle = "rgba(0,0,0,.55)"; c.lineWidth = 3; c.strokeText(num, cx, pad + cs * 0.86); c.fillText(num, cx, pad + cs * 0.86);
      } else {
        const fs = cs * (num.length <= 2 ? 0.46 : num.length === 3 ? 0.38 : num.length === 4 ? 0.3 : 0.24);
        c.font = `1000 ${fs}px system-ui, sans-serif`;
        const light = t.v <= 2;
        c.fillStyle = light ? "#c9d4ff" : "#0a0a10";
        if (t.v >= 10) { c.fillStyle = "#fff"; c.shadowColor = "#000"; c.shadowBlur = 6; }
        c.fillText(num, cx, cy + cs * 0.03);
      }
    }
    sprites.set(key, s);
    return s;
  }
  function shade(hex, k) {
    const n = parseInt(hex.slice(1), 16); let r = n >> 16, g = (n >> 8) & 255, b = n & 255;
    const f = (x) => Math.max(0, Math.min(255, Math.round(k >= 0 ? x + (255 - x) * k : x * (1 + k))));
    return `rgb(${f(r)},${f(g)},${f(b)})`;
  }

  // фон: картинка уровня, размытая и затемнённая; + само поле
  let bgLayer = null, bgKey = "";
  function buildBg() {
    const g = G;
    const name = g && g.pic;
    const im = pic(name);
    const key = [W, H, dpr, cs, g ? g.mode + g.lvl : "", !!im].join("|");
    if (bgKey === key && bgLayer) return;
    bgKey = key;
    bgLayer = document.createElement("canvas"); bgLayer.width = cv.width; bgLayer.height = cv.height;
    const b = bgLayer.getContext("2d"); b.scale(dpr, dpr);
    b.fillStyle = "#07070c"; b.fillRect(0, 0, W, H);
    if (im) { // дешёвое размытие: уменьшили → растянули
      const t = document.createElement("canvas"); t.width = 24; t.height = Math.max(8, Math.round(24 * im.height / im.width));
      t.getContext("2d").drawImage(im, 0, 0, t.width, t.height);
      const s = Math.max(W / t.width, H / t.height);
      b.imageSmoothingEnabled = true; b.imageSmoothingQuality = "high";
      b.globalAlpha = 0.55; b.drawImage(t, (W - t.width * s) / 2, (H - t.height * s) / 2, t.width * s, t.height * s); b.globalAlpha = 1;
      b.fillStyle = "rgba(7,7,12,.55)"; b.fillRect(0, 0, W, H);
    } else {
      let gr = b.createRadialGradient(W * 0.15, H * 0.1, 10, W * 0.15, H * 0.1, H * 0.6);
      gr.addColorStop(0, "rgba(255,46,99,.18)"); gr.addColorStop(1, "rgba(0,0,0,0)"); b.fillStyle = gr; b.fillRect(0, 0, W, H);
      gr = b.createRadialGradient(W * 0.9, H, 10, W * 0.9, H, H * 0.7);
      gr.addColorStop(0, "rgba(61,226,255,.16)"); gr.addColorStop(1, "rgba(0,0,0,0)"); b.fillStyle = gr; b.fillRect(0, 0, W, H);
      b.save(); b.translate(W / 2, H * 0.56); b.rotate(-0.3); b.font = `1000 ${Math.round(Math.min(W, H) * 0.42)}px system-ui, sans-serif`;
      b.textAlign = "center"; b.textBaseline = "middle"; b.fillStyle = "rgba(198,255,61,.04)"; b.fillText("2048", 0, 0); b.restore();
    }
    if (!g) return;
    const B = g.b;
    // рамка поля
    b.shadowColor = g.mode === "campaign" ? "#3de2ff" : "#ff2e63"; b.shadowBlur = 30;
    b.fillStyle = "rgba(12,12,20,.86)"; rr(b, bx, by, bw, bh, cs * 0.22); b.fill(); b.shadowBlur = 0;
    b.strokeStyle = "rgba(255,255,255,.1)"; b.lineWidth = 1.5; rr(b, bx + 0.5, by + 0.5, bw - 1, bh - 1, cs * 0.22); b.stroke();
    // дырки — прозрачные «окна» в фон
    for (let i = 0; i < B.mask.length; i++) {
      const p = cellXY(i);
      if (!B.mask[i]) { b.save(); rr(b, p.x - gap / 2, p.y - gap / 2, cs + gap, cs + gap, cs * 0.16); b.clip(); b.clearRect(p.x - gap, p.y - gap, cs + gap * 2, cs + gap * 2);
        b.fillStyle = "#07070c"; b.fillRect(p.x - gap, p.y - gap, cs + gap * 2, cs + gap * 2); b.restore(); continue; }
      b.fillStyle = "rgba(255,255,255,.05)"; rr(b, p.x, p.y, cs, cs, cs * 0.16); b.fill();
    }
  }

  // ── партия ────────────────────────────────────────────────
  let G = null;
  const FULL = (n) => Array.from({ length: n }, () => ".".repeat(n));
  function todayNum() { const d = new Date(); return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000); }
  function todayKey() { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }
  const DAILY_MOVES = 100;

  function newGame(mode, arg) {
    let spec, rnd = Math.random, picName = null, lvl = 0;
    if (mode === "campaign") { lvl = arg | 0; spec = LV[lvl]; picName = spec.pic; }
    else if (mode === "daily") {
      const pn = window.G2048_LEVELS.PICS;
      spec = { m: ["....", ".s..", "..s.", "...."], goal: "none", joker: 0.03, moves: DAILY_MOVES };
      rnd = E.rngOf(todayNum() * 31 + 11); picName = pn[todayNum() % pn.length];
    } else { mode = "classic"; const n = [4, 5, 6].includes(+arg) ? +arg : 4; spec = { m: FULL(n), goal: "none" }; lvl = n; }
    const b = E.newBoard(spec, rnd);
    return { mode, lvl, b, pic: picName, prev: null, anim: null, over: false, won: false, paused: false, tool: null, swapA: -1, got2048: false, undoFree: mode === "classic" ? 2 : 0, t0: performance.now() };
  }

  function movesLeft(g) { return g.b.spec.moves ? g.b.spec.moves - g.b.moves : Infinity; }

  function doMove(dir) {
    const g = G;
    if (!g || g.over || g.paused || !playing() || modalOn) return;
    if (g.tool) { setTool(null); }
    finishAnim();
    const snap = E.clone(g.b);
    const prevTiles = g.b.t.map((x, i) => x && { tile: x, i }).filter(Boolean);
    const res = E.move(g.b, dir);
    if (!res.moved) { nudge(dir); return; }
    g.prev = snap;
    g.anim = { t0: performance.now(), res, prevTiles, fired: false };
    tone(220 + Math.min(10, res.merges.length) * 40, "triangle", 0.05, 0.06);
    if (res.merges.length) buzz(6);
    hudDirty = true;
    requestDraw();
    checkEnd();
  }

  function nudge(dir) { // ход не сдвинул ничего — лёгкий толчок поля
    const d = E.DIRS[dir];
    bump = { dx: d[0] * 6, dy: d[1] * 6, t0: performance.now() };
    tone(140, "sine", 0.05, 0.04);
    requestDraw();
  }
  let bump = null;

  const SLIDE = 105, POP = 170;
  function finishAnim() { if (G && G.anim) { fireEffects(G.anim); G.anim = null; } }

  function fireEffects(a) {
    if (a.fired) return; a.fired = true;
    const f = fx(), r = a.res;
    let big = 0;
    for (const m of r.merges) {
      const p = cellXY(m.cell), cx = p.x + cs / 2, cy = p.y + cs / 2;
      if (f && m.v >= 3) f.burst(cx, cy, { canvas: cv, count: 6 + Math.min(18, m.v * 2), speed: 110 + m.v * 12, size: 3 + m.v * 0.2, colors: [tcol(m.v), "#ffffff"], shape: "spark" });
      if (f && m.v >= 7) f.floatText(cx, cy - cs * 0.3, "+" + Math.pow(2, m.v), { canvas: cv, color: tcol(m.v), size: 16 + m.v });
      big = Math.max(big, m.v);
    }
    if (r.merges.length) tone(330 * Math.pow(2, Math.min(big, 12) / 12), "square", 0.07, 0.07);
    if (r.merges.length >= 3 && f) { const p = cellXY(r.merges[0].cell); f.floatText(W / 2, by - 8, fmt(UI.combo, { n: r.merges.length }), { canvas: cv, color: "#ffd23f", size: 20 }); }
    if (big >= 9 && f) { f.shake(cv, 5 + big - 9, 260); buzz([15, 20, 15]); }
    for (const c of r.blasts) {
      const p = cellXY(c);
      if (f) { f.burst(p.x + cs / 2, p.y + cs / 2, { canvas: cv, count: 40, speed: 280, size: 5, colors: ["#ff2e63", "#ffd23f", "#ffffff"], shape: "spark" }); f.shake(cv, 9, 320); f.flash("#ff2e63", 0.2, 160); }
      tone(90, "sawtooth", 0.3, 0.14, 40); buzz([30, 20, 30]);
    }
    for (const s of r.broke) { const p = cellXY(s.i); if (f) f.burst(p.x + cs / 2, p.y + cs / 2, { canvas: cv, count: 22, speed: 200, size: 5, colors: ["#8a8c99", "#c9cbd6", "#3c3e4a"], shape: "spark" }); tone(120, "square", 0.12, 0.1, 60); }
    for (const s of r.cracked) { const p = cellXY(s.i); if (f) f.burst(p.x + cs / 2, p.y + cs / 2, { canvas: cv, count: 8, speed: 120, size: 3, colors: ["#c9cbd6"], shape: "spark" }); tone(200, "square", 0.05, 0.06); }
    for (const c of r.uncovered) { const p = cellXY(c); if (f) f.burst(p.x + cs / 2, p.y + cs / 2, { canvas: cv, count: 6, speed: 90, size: 2.5, colors: ["#ffffff", "#3de2ff"], shape: "spark" }); }
    if (r.broke.length || r.uncovered.length) hudDirty = true;
    // 2048 в классике — праздник, играем дальше
    if (G && G.mode === "classic" && !G.got2048 && E.maxTile(G.b) >= 11) {
      G.got2048 = true; toastMsg(UI.got2048, 2200); if (window.ArcadeFX && !isRM()) ArcadeFX.confetti(); tone(784, "triangle", 0.3, 0.16);
    }
  }

  function checkEnd() {
    const g = G, b = g.b;
    if (g.mode === "campaign") {
      if (E.goal(b).done) return finish(true);
      if (movesLeft(g) <= 0) return finish(false, "moves");
    }
    if (g.mode === "daily" && movesLeft(g) <= 0) return finish(false, "moves");
    if (!E.canMove(b)) return finish(false, "stuck");
  }

  function finish(win, why) {
    const g = G; if (!g || g.over) return;
    g.over = true; g.won = win; g.why = why;
    const delay = isRM() ? 30 : SLIDE + POP + (win ? 450 : 350);
    if (win) { tone(523, "triangle", 0.12, 0.15); setTimeout(() => tone(659, "triangle", 0.12, 0.15), 110); setTimeout(() => tone(988, "triangle", 0.25, 0.17), 220); buzz([20, 30, 20]); }
    else { tone(196, "sawtooth", 0.35, 0.12, 70); buzz([30, 20, 40]); }
    if (win && g.mode === "campaign") g.reveal = performance.now() + delay * 0.4;
    setTimeout(() => { if (G === g) showResult(g); }, delay + (win && g.mode === "campaign" ? 700 : 0));
    requestDraw();
  }

  // ── рисование ─────────────────────────────────────────────
  let raf = 0;
  function requestDraw() { if (!raf) raf = requestAnimationFrame(frame); }
  const easeOut = (t) => 1 - Math.pow(1 - t, 3);
  const backOut = (t) => { const c = 1.9; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); };

  function frame(now) {
    raf = 0;
    buildBg();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(bgLayer, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    let more = false;
    if (G && playing()) more = drawBoard(now);
    if (hudDirty && playing()) renderHud();
    if (more) requestDraw();
  }

  function drawBoard(now) {
    const g = G, B = g.b;
    let more = false;
    let ox = 0, oy = 0;
    if (bump) { const k = (now - bump.t0) / 160; if (k >= 1) bump = null; else { const s = Math.sin(k * Math.PI); ox = bump.dx * s; oy = bump.dy * s; more = true; } }
    ctx.save(); ctx.translate(ox, oy);
    // картинка под клетками (уровни «открой картину») и финальное раскрытие
    const im = pic(g.pic);
    const revealK = g.reveal ? Math.min(1, Math.max(0, (now - g.reveal) / 600)) : 0;
    if (g.reveal && revealK < 1) more = true;
    if (im && (B.spec.goal === "reveal" || revealK > 0)) {
      const s = Math.max(bw / im.width, bh / im.height), iw = im.width * s, ih = im.height * s;
      ctx.save(); rr(ctx, bx + 2, by + 2, bw - 4, bh - 4, cs * 0.2); ctx.clip();
      for (let i = 0; i < B.mask.length; i++) {
        if (!B.mask[i]) continue;
        const p = cellXY(i);
        const open = !B.cover[i] || revealK > 0;
        ctx.save(); rr(ctx, p.x, p.y, cs, cs, cs * 0.14); ctx.clip();
        if (open) { ctx.globalAlpha = 0.95; ctx.drawImage(im, bx + (bw - iw) / 2, by + (bh - ih) / 2, iw, ih); ctx.globalAlpha = 1; }
        else { ctx.fillStyle = "#151827"; ctx.fillRect(p.x, p.y, cs, cs); ctx.fillStyle = "rgba(61,226,255,.18)"; ctx.font = `1000 ${cs * 0.34}px system-ui`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText("?", p.x + cs / 2, p.y + cs / 2); }
        ctx.restore();
      }
      if (revealK > 0) { ctx.globalAlpha = revealK; ctx.drawImage(im, bx + (bw - iw) / 2, by + (bh - ih) / 2, iw, ih); ctx.globalAlpha = 1; if (revealK < 1) more = true; }
      ctx.restore();
    }
    const tileAlpha = revealK > 0 ? 1 - revealK : 1;
    if (tileAlpha > 0) {
      ctx.globalAlpha = tileAlpha;
      const a = g.anim;
      const k = a ? now - a.t0 : 1e9;
      const pad = Math.round(cs * 0.3);
      const put = (t, x, y, sc) => { const s = sprite(t), sz = (cs + pad * 2) * sc; ctx.drawImage(s, x + cs / 2 - sz / 2, y + cs / 2 - sz / 2, sz, sz); };
      if (a && k < SLIDE && !isRM()) {
        const e = easeOut(k / SLIDE);
        for (const s of a.res.slides) {
          const p0 = cellXY(s.from), p1 = cellXY(s.to);
          put(s.tile, p0.x + (p1.x - p0.x) * e, p0.y + (p1.y - p0.y) * e, 1);
        }
        for (const pt of a.prevTiles) if (pt.tile.k === "s") { const p = cellXY(pt.i); put(pt.tile, p.x, p.y, 1); }
        more = true;
      } else {
        if (a && !a.fired) fireEffects(a);
        const merged = a ? new Set(a.res.merges.map((m) => m.tile.id)) : new Set();
        const spawned = a && a.res.spawned ? a.res.spawned.tile.id : -1;
        for (let i = 0; i < B.t.length; i++) {
          const t = B.t[i]; if (!t) continue;
          const p = cellXY(i);
          let sc = 1;
          if (a && !isRM()) {
            const q = k - SLIDE;
            if (merged.has(t.id) && q < POP) { sc = 1 + 0.22 * Math.sin(Math.PI * Math.min(1, q / POP)); more = true; }
            if (t.id === spawned) { const z = (q - 50) / 170; sc = z <= 0 ? 0 : z >= 1 ? 1 : backOut(z); if (z < 1) more = true; }
          }
          if (g.tool && (g.tool === "hammer" || (g.tool === "swap" && t.k !== "s"))) sc *= 0.94 + 0.04 * Math.sin(now / 120 + i);
          if (sc > 0) put(t, p.x, p.y, sc);
          if (g.tool === "swap" && g.swapA === i) { ctx.strokeStyle = "#c6ff3d"; ctx.lineWidth = 3; rr(ctx, p.x - 2, p.y - 2, cs + 4, cs + 4, cs * 0.2); ctx.stroke(); }
        }
        if (a && k > SLIDE + POP + 250) g.anim = null;
        if (g.tool) more = true;
      }
      ctx.globalAlpha = 1;
    }
    ctx.restore();
    return more || !!(g.anim);
  }

  // ── HUD ───────────────────────────────────────────────────
  let hudDirty = true;
  const GOAL_ICO = { tile: "🎯", stones: "🧱", reveal: "🖼️", score: "⭐" };
  function renderHud() {
    hudDirty = false;
    const g = G; if (!g) return;
    const b = g.b;
    $("score").textContent = b.score;
    if (g.mode === "campaign") {
      const gl = E.goal(b);
      $("sub").textContent = fmt(UI.lvl_short, { n: g.lvl + 1 }) + " · " + GOAL_ICO[b.spec.goal] + " " + goalText(b.spec, gl);
      $("gbarFill").style.transform = `scaleX(${gl.frac})`;
      $("sideL").textContent = UI.moves;
      const left = movesLeft(g);
      $("best").textContent = left;
      $("side").classList.toggle("warn", left <= 10);
    } else if (g.mode === "daily") {
      $("sub").textContent = UI.mode_daily + " · " + todayKey();
      $("gbarFill").style.transform = `scaleX(${b.moves / DAILY_MOVES})`;
      $("sideL").textContent = UI.moves; $("best").textContent = movesLeft(g);
      $("side").classList.toggle("warn", movesLeft(g) <= 10);
    } else {
      $("sub").textContent = UI.mode_classic + " " + b.w + "×" + b.h;
      $("gbarFill").style.transform = `scaleX(${Math.min(1, E.maxTile(b) / 11)})`;
      $("sideL").textContent = UI.best; $("best").textContent = Math.max(save.best[b.w] || 0, b.score);
      $("side").classList.remove("warn");
    }
    const daily = g.mode === "daily";
    const undoN = g.undoFree + (save.boost.undo || 0);
    setBoost("bUndo", daily ? 0 : undoN, !g.prev);
    setBoost("bHammer", daily ? 0 : save.boost.hammer || 0, false, g.tool === "hammer");
    setBoost("bSwap", daily ? 0 : save.boost.swap || 0, false, g.tool === "swap");
    $("tools").classList.toggle("daily", daily);
    $("toolTip").textContent = g.tool === "hammer" ? UI.tip_hammer : g.tool === "swap" ? UI.tip_swap : "";
    $("toolTip").classList.toggle("on", !!g.tool);
  }
  function setBoost(id, n, disabled, active) {
    const el = $(id); el.querySelector(".n").textContent = n;
    el.disabled = n <= 0 || disabled; el.classList.toggle("on", !!active);
  }
  function goalText(spec, gl) {
    if (spec.goal === "tile") return fmt(UI.goal_tile, { n: gl.target });
    if (spec.goal === "stones") return fmt(UI.goal_stones, { a: gl.cur, b: gl.target });
    if (spec.goal === "reveal") return fmt(UI.goal_reveal, { a: gl.cur, b: gl.target });
    return fmt(UI.goal_score, { a: gl.cur, b: gl.target });
  }

  // ── бустеры ───────────────────────────────────────────────
  function undo() {
    const g = G; if (!g || g.over || !g.prev || g.mode === "daily") return;
    if (g.undoFree > 0) g.undoFree--; else if ((save.boost.undo || 0) > 0) save.boost.undo--; else return;
    finishAnim();
    const rnd = g.b.rnd; g.b = g.prev; g.b.rnd = rnd; g.prev = null;
    persist(); tone(440, "sine", 0.1, 0.1, 300); hudDirty = true; requestDraw();
  }
  function setTool(t) {
    const g = G; if (!g || g.over || g.mode === "daily") return;
    if (t && (save.boost[t] || 0) <= 0) return;
    g.tool = g.tool === t ? null : t; g.swapA = -1; renderHud(); requestDraw();
  }
  function cellAt(clientX, clientY) {
    const B = G.b;
    for (let i = 0; i < B.mask.length; i++) {
      if (!B.mask[i]) continue;
      const p = cellXY(i);
      if (clientX >= p.x - gap / 2 && clientX <= p.x + cs + gap / 2 && clientY >= p.y - gap / 2 && clientY <= p.y + cs + gap / 2) return i;
    }
    return -1;
  }
  function useTool(i) {
    const g = G, B = g.b, t = B.t[i];
    if (i < 0 || !t) return;
    finishAnim();
    if (g.tool === "hammer") {
      g.prev = null;
      B.t[i] = null; save.boost.hammer--;
      const p = cellXY(i), f = fx();
      if (f) { f.burst(p.x + cs / 2, p.y + cs / 2, { canvas: cv, count: 26, speed: 220, size: 4, colors: [t.k === "s" ? "#9a9ca8" : tcol(t.v), "#fff"], shape: "spark" }); f.shake(cv, 6, 220); }
      tone(110, "square", 0.15, 0.12, 60); buzz(25);
      g.tool = null; persist(); hudDirty = true; requestDraw();
      checkEnd();
    } else if (g.tool === "swap") {
      if (t.k === "s") return;
      if (g.swapA < 0) { g.swapA = i; tone(520, "sine", 0.05, 0.06); requestDraw(); return; }
      if (g.swapA === i) { g.swapA = -1; requestDraw(); return; }
      g.prev = null;
      const a = g.swapA; [B.t[a], B.t[i]] = [B.t[i], B.t[a]];
      save.boost.swap--; g.tool = null; g.swapA = -1;
      tone(660, "sine", 0.08, 0.08, 880); buzz(10);
      persist(); hudDirty = true; requestDraw();
    }
  }

  // ── экраны ────────────────────────────────────────────────
  const playing = () => document.body.classList.contains("playing");
  function show(id) {
    document.querySelectorAll(".screen").forEach((s) => s.classList.toggle("on", s.id === id));
    document.body.classList.toggle("playing", !id);
    closeModal();
    layout();
  }

  function renderHome() {
    $("mClassicV").textContent = fmt(UI.best_n, { n: save.best[save.size] || 0 });
    $("mCampV").textContent = "⭐ " + totalStars() + "/" + LV.length * 3;
    const db = save.daily[todayKey()];
    $("mDailyV").textContent = db ? fmt(UI.best_n, { n: db }) : UI.daily_new;
    document.querySelectorAll("#size button").forEach((b) => b.classList.toggle("on", +b.dataset.n === save.size));
    $("homeBoost").textContent = `↶ ${save.boost.undo}  ·  🔨 ${save.boost.hammer}  ·  ⇄ ${save.boost.swap}`;
    drawHomeTiles();
  }
  function drawHomeTiles() {
    const c = $("homeTiles"); if (!c) return;
    const d = Math.min(window.devicePixelRatio || 1, 2), w = c.clientWidth || 300, h = c.clientHeight || 70;
    c.width = w * d; c.height = h * d;
    const x = c.getContext("2d"); x.scale(d, d);
    const old = cs; cs = Math.min(56, h - 10); sprites = new Map();
    const n = Math.floor((w + 8) / (cs + 8)), start = (w - (n * cs + (n - 1) * 8)) / 2, pad = Math.round(cs * 0.3);
    for (let k = 0; k < n; k++) { const s = sprite({ k: "n", v: k + 1 }); x.drawImage(s, start + k * (cs + 8) - pad, (h - cs) / 2 - pad, cs + pad * 2, cs + pad * 2); }
    cs = old; sprites = new Map();
  }

  function renderLevels() {
    const grid = $("lvGrid"); grid.innerHTML = "";
    let firstOpen = LV.length - 1;
    for (let i = 0; i < LV.length; i++) if (!save.camp[i]) { firstOpen = i; break; }
    LV.forEach((spec, i) => {
      const st = save.camp[i] || 0;
      const locked = !DEBUG && i > 0 && !save.camp[i - 1];
      const b = document.createElement("button");
      b.type = "button"; b.className = "tile" + (locked ? " locked" : "") + (i === firstOpen ? " cur" : "") + (spec.goal === "reveal" ? " pic" : "");
      const c = document.createElement("canvas"); const h = spec.m.length, w = spec.m[0].length; c.width = w * 6; c.height = h * 6;
      const x = c.getContext("2d");
      for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) {
        const ch = spec.m[yy][xx]; if (ch === "#") continue;
        x.fillStyle = ch === "S" || ch === "s" ? "#8a8c99" : "rgba(255,255,255,.16)"; x.fillRect(xx * 6 + 0.5, yy * 6 + 0.5, 5, 5);
      }
      b.appendChild(c);
      if (spec.goal === "reveal" && st) { b.style.backgroundImage = `url(/games/static/g2048/pics/${spec.pic}.jpg)`; }
      b.insertAdjacentHTML("beforeend", `<span class="num">${i + 1}</span><span class="gi">${GOAL_ICO[spec.goal]}</span><span class="st">${locked ? "🔒" : "★".repeat(st) + "☆".repeat(3 - st)}</span>`);
      b.setAttribute("aria-label", fmt(UI.lvl_short, { n: i + 1 }) + " · " + UI["g_" + spec.goal] + (locked ? " · " + UI.locked : ""));
      b.onclick = () => { if (locked) { toastMsg(UI.locked, 1400); return; } startMode("campaign", i); };
      grid.appendChild(b);
    });
  }

  function renderThemes() {
    const grid = $("thGrid"); grid.innerHTML = "";
    const ts = totalStars();
    for (const t of THEMES) {
      const open = themeOpen(t);
      const b = document.createElement("button");
      b.type = "button"; b.className = "scard" + (save.theme === t.id ? " cur" : "") + (open ? "" : " locked");
      const strip = t.chain ? t.chain.slice(0, 6).join("") : "2 4 8 16 32 64";
      b.innerHTML = `<span class="strip">${esc(strip)}</span><b>${esc(UI["th_" + t.id])}</b><small>${open ? (save.theme === t.id ? "✓ " + esc(UI.th_on) : esc(UI.th_pick)) : "🔒 ⭐ " + t.need}</small>`;
      b.onclick = () => {
        if (!open) { toastMsg(fmt(UI.th_need, { n: t.need - ts }), 1500); return; }
        save.theme = t.id; sprites = new Map(); persist(); renderThemes(); tone(660, "triangle", 0.08, 0.12);
      };
      grid.appendChild(b);
    }
    $("thCount").textContent = fmt(UI.stars_total, { n: ts });
  }

  function startMode(mode, arg) {
    G = newGame(mode, arg);
    if (mode === "daily" && save.dailyGift !== todayKey() && !DEBUG) { save.dailyGift = todayKey(); save.boost.undo++; persist(); setTimeout(() => toastMsg(UI.daily_gift, 1800), 400); }
    show(null);
    hudDirty = true; renderHud();
    if (mode === "campaign") toastMsg(GOAL_ICO[G.b.spec.goal] + " " + UI["g_" + G.b.spec.goal] + " · " + goalText(G.b.spec, E.goal(G.b)), 2200);
    requestDraw();
  }

  // ── итоги ─────────────────────────────────────────────────
  let modalOn = false;
  function openModal(html, cls) {
    const m = $("modal"); $("mCard").innerHTML = html; m.className = "on" + (cls ? " " + cls : ""); modalOn = true; document.body.classList.add("modal");
    const first = $("mCard").querySelector("button"); if (first) setTimeout(() => { try { first.focus({ preventScroll: true }); } catch (_) {} }, 50);
  }
  function closeModal() { $("modal").className = ""; modalOn = false; document.body.classList.remove("modal"); }

  function showResult(g) {
    const b = g.b, mt = E.maxTile(b);
    const chips = `<div class="chips"><span>${esc(UI.max_tile)}: <b>${mt ? Math.pow(2, mt) : 0}</b></span><span>${esc(UI.moves)}: <b>${b.moves}</b></span><span>${esc(UI.merges)}: <b>${b.merges}</b></span></div>`;
    let html, stars = 0;
    if (g.mode === "campaign" && g.won) {
      const par = b.spec.par || [0, 0];
      stars = b.moves <= par[0] ? 3 : b.moves <= par[1] ? 2 : 1;
      const prev = save.camp[g.lvl] || 0;
      let gift = "";
      if (stars > prev) { save.camp[g.lvl] = stars; pushServer(g.lvl, stars); }
      if (stars === 3 && prev < 3) { const k = ["undo", "hammer", "swap"][g.lvl % 3]; save.boost[k] = (save.boost[k] || 0) + 1; gift = `<p class="gift">${esc(fmt(UI.gift, { b: UI["b_" + k] }))}</p>`; }
      persist();
      const last = g.lvl >= LV.length - 1;
      const picLine = b.spec.goal === "reveal" ? `<p class="picname">🖼️ ${esc(UI["pic_" + g.pic])}</p>` : "";
      html = `<h3>${esc(UI.win)}</h3><div class="pname">${esc(fmt(UI.lvl_long, { n: g.lvl + 1 }))}</div>${picLine}
        <div class="stars">${[0, 1, 2].map((k) => `<span class="${k < stars ? "on" : ""}" style="animation-delay:${0.15 + k * 0.18}s">⭐</span>`).join("")}</div>
        <p>${esc(fmt(UI.moves_used, { n: b.moves, p: par[0] }))}</p>${gift}
        <div class="btns">${last ? "" : `<button class="cta" id="mNext" type="button">${esc(UI.next)}</button>`}
          <div class="pair"><button class="sub" id="mRetry" type="button">${esc(UI.retry)}</button><button class="sub" id="mLevels" type="button">${esc(UI.levels)}</button></div>
          <button class="sub share" id="mShare" type="button">🔗 ${esc(UI.share)}</button></div>`;
    } else if (g.mode === "campaign") {
      const gl = E.goal(b);
      html = `<h3>${esc(g.why === "moves" ? UI.out_moves : UI.stuck)}</h3><div class="pname">${esc(fmt(UI.lvl_long, { n: g.lvl + 1 }))}</div>
        <p>${esc(GOAL_ICO[b.spec.goal] + " " + goalText(b.spec, gl))}</p>
        <div class="btns"><button class="cta" id="mRetry" type="button">${esc(UI.retry)}</button>
          <div class="pair"><button class="sub" id="mLevels" type="button">${esc(UI.levels)}</button><button class="sub" id="mMenu" type="button">${esc(UI.menu)}</button></div></div>`;
    } else {
      const daily = g.mode === "daily";
      const prevBest = daily ? save.daily[todayKey()] || 0 : save.best[b.w] || 0;
      const rec = b.score > prevBest;
      if (rec) {
        if (daily) save.daily = { [todayKey()]: b.score };
        else {
          save.best[b.w] = b.score;
          if (b.w === 4 && !DEBUG) { try { localStorage.setItem("jg_best_2048", String(b.score)); localStorage.setItem("g2048_best", String(b.score)); } catch (_) {} }
        }
        persist();
        if (window.ArcadeFX && !isRM() && b.score > 0) ArcadeFX.confetti();
      }
      html = `<h3>${esc(rec && b.score > 0 ? UI.new_record : daily ? UI.out_moves : UI.stuck)}</h3>
        ${rec && b.score > 0 ? `<div class="badge" id="recBadge">🔥 ${esc(UI.new_record)}</div>` : ""}
        <div class="pname">${esc(daily ? UI.mode_daily + " · " + todayKey() : UI.mode_classic + " " + b.w + "×" + b.h)}</div>
        <div class="big"><b>${b.score}</b><small>${esc(UI.best)}: ${Math.max(prevBest, b.score)}</small></div>${chips}
        <div class="btns"><button class="cta" id="mRetry" type="button">${esc(UI.again)}</button>
          <div class="pair"><button class="sub" id="mMenu" type="button">${esc(UI.menu)}</button><button class="sub share" id="mShare" type="button">🔗 ${esc(UI.share)}</button></div></div>`;
    }
    openModal(html, g.won ? "win" : "");
    const on = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
    on("mNext", () => startMode("campaign", g.lvl + 1));
    on("mRetry", () => startMode(g.mode, g.lvl));
    on("mLevels", () => { renderLevels(); show("levels"); });
    on("mMenu", () => toMenu());
    on("mShare", () => {
      let text;
      if (g.mode === "campaign") text = fmt(UI.share_camp, { n: g.lvl + 1, stars: "⭐".repeat(stars), m: b.moves });
      else if (g.mode === "daily") text = fmt(UI.share_daily, { d: todayKey(), s: b.score, t: mt ? Math.pow(2, mt) : 0 });
      else text = fmt(UI.share_classic, { s: b.score, t: mt ? Math.pow(2, mt) : 0, n: b.w });
      const url = location.origin + "/games/g2048";
      if (window.LobbyUI && LobbyUI.shareResult) LobbyUI.shareResult({ title: document.title, text, url });
      else if (navigator.share) navigator.share({ title: document.title, text, url }).catch(() => {});
    });
  }

  function toMenu() { G = null; persist(); renderHome(); show("home"); }
  window.addEventListener("pagehide", persist);

  function pause(on) {
    if (!G || G.over) return;
    if (on && !G.paused) {
      G.paused = true;
      openModal(`<h3>${esc(UI.paused)}</h3><div class="btns"><button class="cta" id="pGo" type="button">${esc(UI.resume)}</button>
        <div class="pair"><button class="sub" id="pRe" type="button">${esc(UI.retry)}</button><button class="sub" id="pMenu" type="button">${esc(UI.menu)}</button></div></div>`);
      $("pGo").onclick = () => pause(false);
      $("pRe").onclick = () => startMode(G.mode, G.lvl);
      $("pMenu").onclick = () => toMenu();
    } else if (!on && G.paused) { G.paused = false; closeModal(); requestDraw(); }
  }

  let toastT = 0;
  function toastMsg(s, ms) {
    const el = $("toast"); el.textContent = s; el.classList.add("on");
    clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove("on"), ms || 1500);
  }

  // ── управление ────────────────────────────────────────────
  let sx = null, sy = null, swiped = false;
  const blockSel = "button, a, select, input, .screen, #modal, #hud, #tools";
  document.addEventListener("pointerdown", (e) => {
    if (!playing() || e.target.closest(blockSel)) return;
    sx = e.clientX; sy = e.clientY; swiped = false;
  }, { passive: true });
  document.addEventListener("pointermove", (e) => {
    if (sx == null || swiped || (G && G.tool)) return;
    const dx = e.clientX - sx, dy = e.clientY - sy;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 26) return;
    swiped = true;
    doMove(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : (dy > 0 ? "down" : "up"));
  }, { passive: true });
  document.addEventListener("pointerup", (e) => {
    if (sx != null && !swiped && G && G.tool && playing()) useTool(cellAt(e.clientX, e.clientY));
    sx = sy = null;
  }, { passive: true });
  document.addEventListener("pointercancel", () => { sx = sy = null; }, { passive: true });

  window.addEventListener("keydown", (e) => {
    if (!playing() || !G) return;
    const k = e.key;
    const d = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down", a: "left", d: "right", w: "up", s: "down", A: "left", D: "right", W: "up", S: "down" }[k];
    if (d) { e.preventDefault(); doMove(d); return; }
    if ((k === "z" || k === "Z") && !modalOn) { e.preventDefault(); undo(); return; }
    if (k === "Escape" || k === "p" || k === "P" || k === " ") {
      e.preventDefault();
      if (G.tool) { setTool(null); return; }
      if (!G.over) pause(!G.paused);
      return;
    }
    if ((k === "Enter" || k === "r" || k === "R") && G.over && modalOn) { const r = $("mNext") || $("mRetry"); if (r) { e.preventDefault(); r.click(); } }
  });

  $("bUndo").onclick = undo;
  $("bHammer").onclick = () => setTool("hammer");
  $("bSwap").onclick = () => setTool("swap");
  $("mClassic").onclick = () => startMode("classic", save.size);
  $("mCamp").onclick = () => { renderLevels(); show("levels"); };
  $("mDaily").onclick = () => startMode("daily", 0);
  $("bThemes").onclick = () => { renderThemes(); show("themes"); };
  document.querySelectorAll("#size button").forEach((b) => { b.onclick = () => { save.size = +b.dataset.n; persist(); renderHome(); }; });
  $("bLvBack").onclick = () => toMenu();
  $("bThBack").onclick = () => toMenu();
  $("bPause").onclick = () => pause(true);
  $("bHow").onclick = () => {
    const li = (ico, txt) => `<li><i>${ico}</i><span>${esc(txt)}</span></li>`;
    openModal(`<h3>${esc(UI.how_title)}</h3><ul>${li("👆", UI.how_1)}${li("🧱", UI.how_stone)}${li("★", UI.how_joker)}${li("💣", UI.how_bomb)}${li("🖼️", UI.how_reveal)}${li("↶", UI.how_boost)}</ul>
      <div class="btns"><button class="cta" id="hOk" type="button">${esc(UI.ok)}</button></div>`);
    $("hOk").onclick = closeModal;
  };
  $("modal").addEventListener("click", (e) => {
    if (e.target !== $("modal")) return;
    if (G && G.paused) pause(false); else if (!playing()) closeModal();
  });
  document.addEventListener("visibilitychange", () => { if (document.hidden) pause(true); });
  window.addEventListener("resize", () => { layout(); if ($("home").classList.contains("on")) drawHomeTiles(); });

  // ── совместимость (browser_click_all) ─────────────────────
  window.LANG = LANG;
  window.t = (k) => (UI[k] !== undefined ? UI[k] : k);
  window.setup = () => startMode("classic", save.size);
  window.endGame = () => { if (!G) startMode("classic", save.size); finish(false, "stuck"); };

  if (DEBUG) {
    window.__g2048 = {
      B: () => G && G.b,
      move: (d) => { doMove(d); finishAnim(); return G && { score: G.b.score, moves: G.b.moves, over: G.over }; },
      start: (mode, arg) => startMode(mode || "classic", arg),
      // rows: массив строк, как в levels.js m, — ставит плитки поверх текущего поля
      set: (rows) => { const B = G.b; B.t = B.t.map(() => null); rows.forEach((r, y) => [...r].forEach((ch, x) => { const i = y * B.w + x; if (!B.mask[i]) return; if (ch === "S" || ch === "s") B.t[i] = { id: B.nextId++, k: "s", hp: ch === "S" ? 2 : 1, v: 0 }; else if (ch === "J") B.t[i] = { id: B.nextId++, k: "j", v: 0 }; else if (ch === "B") B.t[i] = { id: B.nextId++, k: "b", v: 0 }; else if (/[1-9a-c]/.test(ch)) B.t[i] = { id: B.nextId++, k: "n", v: parseInt(ch, 16) }; })); B.stones0 = E.countStones(B); hudDirty = true; requestDraw(); },
      win: () => finish(true),
      lose: () => finish(false, "stuck"),
      center: (i) => { const q = cellXY(i); return { x: q.x + cs / 2, y: q.y + cs / 2 }; },
      boost: (k, n) => { save.boost[k] = n; hudDirty = true; renderHud(); },
      state: () => G && { mode: G.mode, lvl: G.lvl, over: G.over, won: G.won, tool: G.tool, moves: G.b.moves, score: G.b.score, undoFree: G.undoFree, boost: Object.assign({}, save.boost) },
    };
  }

  renderHome();
  show("home");
  pullServer();
  [...new Set(LV.map((l) => l.pic))].forEach((n) => setTimeout(() => pic(n), 1500)); // прогрев картинок для офлайна
})();
