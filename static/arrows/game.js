/* Стрелки 2.0 — поле складывается в картинку из линий; тап по линии — она улетает по стрелке.
 * Уровни: static/arrows/levels.json (tools/arrows_bake.py), раскладка: ArrowsGen.generate (детерминирована по номеру).
 * Отладка: ?debug=1 → window.__arrows { G, free(), tapSnake(id), win() } — ничего не сохраняется.
 */
(function () {
  "use strict";
  const GEN = window.ArrowsGen;
  const UIALL = window.ARROWS_UI;
  let LANG = "ru";
  try { LANG = localStorage.getItem("jg_lang") || "ru"; } catch (_) {}
  if (!UIALL[LANG]) LANG = "ru";
  const UI = UIALL[LANG];
  const fmt = (s, o) => s.replace(/\{(\w+)\}/g, (_, k) => (o[k] !== undefined ? o[k] : ""));
  const DEBUG = /[?&]debug=1/.test(location.search);
  const RM = !!(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches);
  document.documentElement.lang = LANG;
  document.querySelectorAll("[data-i18n]").forEach((el) => { const v = UI[el.dataset.i18n]; if (v) el.textContent = v; });
  document.title = UI.logo.charAt(0) + UI.logo.slice(1).toLowerCase() + " — Lobby.gg";

  const $ = (id) => document.getElementById(id);
  const cv = $("cv"), ctx = cv.getContext("2d");
  let W = 0, H = 0, dpr = 1;
  let DATA = null;

  // ── сохранение (локально + сервер для вошедших) ────────────
  const SAVE_KEY = "arrows2_v1";
  let save = { stars: {} };
  try { save = Object.assign(save, JSON.parse(localStorage.getItem(SAVE_KEY) || "{}")); } catch (_) {}
  const persist = () => { if (DEBUG) return; try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (_) {} };
  const isAuth = () => { try { return !!localStorage.getItem("jg_auth_user"); } catch (_) { return false; } };
  async function pullServer() {
    if (DEBUG || !isAuth()) return;
    try {
      const r = await fetch("/games/progress?game=arrows", { credentials: "include" });
      if (r.status === 401) { try { localStorage.removeItem("jg_auth_user"); } catch (_) {} return; }
      if (!r.ok) return;
      const d = await r.json();
      let changed = false;
      for (const [k, v] of Object.entries((d && d.levels) || {})) {
        const i = Number(k) - 1;
        if (i >= 0 && (save.stars[i] || 0) < v) { save.stars[i] = v; changed = true; }
      }
      if (changed) { persist(); if ($("home").classList.contains("on")) renderHome(); }
    } catch (e) { console.warn("[arrows] progress sync failed", e); }
  }
  function pushServer(i, stars) {
    if (DEBUG || !isAuth()) return;
    fetch("/games/progress", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ game: "arrows", level: i + 1, stars }) })
      .catch((e) => console.warn("[arrows] progress save failed", e));
  }

  // ── звук и вибрация ───────────────────────────────────────
  const tone = (f, type, d, v, f2) => { try { if (window.sfx && sfx.playTone) sfx.playTone(f, type, d, v, f2); } catch (_) {} };
  const buzz = (p) => { try { if (window.ArcadeFX && ArcadeFX.vibrate) ArcadeFX.vibrate(p); } catch (_) {} };
  let combo = 0, comboT = 0;

  // ── уровень ───────────────────────────────────────────────
  const tierOf = (i) => (i < 15 ? "easy" : i < 40 ? "hard" : "super");
  const zonesOf = (lv) => lv.z.map((r) => [...r].map((c) => (c === "." ? -1 : +c)));
  function layoutFor(i) {
    const lv = DATA.levels[i];
    for (let k = 0; k < 6; k++) {
      const L = GEN.generate(zonesOf(lv), { seed: 1000 + i * 7919 + k * 31, minLen: 3, maxLen: 7 + Math.floor(i / 5) });
      if (L.ok) return L;
    }
    return GEN.generate(zonesOf(lv), { seed: 7, minLen: 2, maxLen: 6 });
  }

  let G = null; // текущая партия
  const MAX_HEARTS = 5;

  function openLevel(i) {
    if (!DATA) return;
    i = Math.max(0, Math.min(DATA.levels.length - 1, i));
    const lv = DATA.levels[i];
    const L = layoutFor(i);
    const snakes = L.snakes.map((s, id) => ({ id, dir: s.dir, tiles: s.tiles, zone: s.zone, st: "idle", t: 0, ph: 0, sp: 0, bump: null, flash: 0, appear: 0 }));
    const owner = new Int32Array(L.cols * L.rows).fill(-1);
    snakes.forEach((s) => s.tiles.forEach((t) => { owner[t.y * L.cols + t.x] = s.id; }));
    // появление: линии вырастают от центра
    const cx = L.cols / 2, cy = L.rows / 2, maxd = Math.hypot(cx, cy);
    snakes.forEach((s) => { const h = s.tiles[0]; s.appear = RM ? 0 : -(Math.hypot(h.x - cx, h.y - cy) / maxd) * 0.45; });
    G = { i, lv, cols: L.cols, rows: L.rows, snakes, owner, left: snakes.length, total: snakes.length, hearts: MAX_HEARTS, hints: 3,
      hint: null, hintT: 0, particles: [], shake: 0, reveal: -1, done: false, lost: false, cam: { s: 1, x: 0, y: 0, vx: 0, vy: 0 } };
    fitCamera(true);
    $("hLvl").textContent = "Lv. " + (i + 1);
    const tier = tierOf(i);
    $("hTier").textContent = UI[tier]; $("hTier").className = "tier " + tier;
    renderHearts(); $("hHints").textContent = G.hints; progress();
    hideModal(); setScreen(null);
    if (i === 0 || G.cols > 26) toast(UI.zoom_tip, 3.2);
  }

  // ── камера ────────────────────────────────────────────────
  function viewRect() { const st = 64, sb = G && G.done ? Math.min(300, H * 0.42) : 84; return { x: 8, y: st, w: W - 16, h: H - st - sb }; }
  function fitScale() { const r = viewRect(); return Math.min(r.w / G.cols, r.h / G.rows); }
  function fitCamera(hard) {
    const r = viewRect(), s = fitScale() * 0.96;
    const c = G.cam;
    c.s = s; c.x = r.x + (r.w - G.cols * s) / 2; c.y = r.y + (r.h - G.rows * s) / 2; c.vx = c.vy = 0;
    if (hard) c.fit = s;
  }
  function zoomAt(px, py, k) {
    const c = G.cam, minS = fitScale() * 0.7, maxS = Math.max(fitScale() * 7, 64);
    const ns = Math.max(minS, Math.min(maxS, c.s * k));
    c.x = px - (px - c.x) * (ns / c.s); c.y = py - (py - c.y) * (ns / c.s); c.s = ns; clampCam();
  }
  function clampCam() {
    const c = G.cam, r = viewRect(), bw = G.cols * c.s, bh = G.rows * c.s, m = 60;
    c.x = Math.min(r.x + r.w - m, Math.max(r.x + m - bw, c.x));
    c.y = Math.min(r.y + r.h - m, Math.max(r.y + m - bh, c.y));
  }
  const toWorld = (px, py) => [(px - G.cam.x) / G.cam.s, (py - G.cam.y) / G.cam.s];

  // ── игра: тап, полёт, удар ────────────────────────────────
  function obstacle(s) {
    const d = GEN.DIR[s.dir], h = s.tiles[0];
    let x = h.x + d.dx, y = h.y + d.dy, k = 1;
    while (x >= 0 && x < G.cols && y >= 0 && y < G.rows) {
      const o = G.owner[y * G.cols + x];
      if (o !== -1 && o !== s.id) return { id: o, k };
      x += d.dx; y += d.dy; k++;
    }
    return null;
  }
  function pickAt(px, py) {
    const [wx, wy] = toWorld(px, py);
    const cx = Math.floor(wx), cy = Math.floor(wy);
    if (cx >= 0 && cx < G.cols && cy >= 0 && cy < G.rows) { const o = G.owner[cy * G.cols + cx]; if (o !== -1) return G.snakes[o]; }
    // допуск для толстого пальца: ближайшая клетка линии в радиусе ~20px
    const R = Math.max(0.65, 20 / G.cam.s), rr = Math.ceil(R);
    let best = null, bd = R;
    for (let y = cy - rr; y <= cy + rr; y++) for (let x = cx - rr; x <= cx + rr; x++) {
      if (x < 0 || y < 0 || x >= G.cols || y >= G.rows) continue;
      const o = G.owner[y * G.cols + x]; if (o === -1) continue;
      const d = Math.hypot(x + 0.5 - wx, y + 0.5 - wy);
      if (d < bd) { bd = d; best = G.snakes[o]; }
    }
    return best;
  }
  function tapSnake(s) {
    if (!G || G.done || G.lost || !s || s.st !== "idle" || s.bump) return false;
    const ob = obstacle(s);
    if (!ob) {
      s.st = "fly"; s.ph = 0; s.sp = 9;
      for (const t of s.tiles) G.owner[t.y * G.cols + t.x] = -1;
      G.left--;
      if (G.hint === s) G.hint = null;
      combo = comboT > 0 ? Math.min(combo + 1, 14) : 0; comboT = 0.7;
      tone(330 + combo * 45, "triangle", 0.08, 0.035, 760 + combo * 60);
      buzz(7);
      progress();
      return true;
    }
    // удар: линия доезжает до препятствия и отскакивает
    s.bump = { t: 0, k: Math.max(0.25, ob.k - 0.62) };
    G.snakes[ob.id].flash = 1;
    G.hearts--;
    breakHeart(G.hearts);
    if (!RM) G.shake = 9;
    tone(150, "sawtooth", 0.14, 0.05, 70); buzz([30, 25, 40]);
    if (G.hearts <= 0) { G.lost = true; setTimeout(showLose, 650); }
    return false;
  }

  // ── обновление ────────────────────────────────────────────
  function update(dt) {
    if (comboT > 0) comboT -= dt;
    if (toastT > 0) { toastT -= dt; if (toastT <= 0) $("toast").classList.remove("on"); }
    if (!G) return;
    const c = G.cam;
    if (!drag && (Math.abs(c.vx) > 1 || Math.abs(c.vy) > 1)) { c.x += c.vx * dt; c.y += c.vy * dt; c.vx *= Math.pow(0.02, dt); c.vy *= Math.pow(0.02, dt); clampCam(); }
    G.shake = Math.max(0, G.shake - dt * 40);
    if (G.hintT > 0) { G.hintT -= dt; if (G.hintT <= 0) G.hint = null; }
    let flying = 0;
    for (const s of G.snakes) {
      if (s.appear < 1) s.appear = Math.min(1, s.appear + dt * 2.6);
      if (s.flash > 0) s.flash = Math.max(0, s.flash - dt * 2.5);
      if (s.bump) { s.bump.t += dt; if (s.bump.t > 0.34) s.bump = null; }
      if (s.st === "fly") {
        flying++;
        s.sp = Math.min(80, s.sp + 95 * dt); s.ph += s.sp * dt;
        if (!RM && Math.random() < 0.6) { const p = trackPos(s, s.ph + s.tiles.length - 1); G.particles.push({ x: p[0], y: p[1], vx: (Math.random() - 0.5) * 2, vy: (Math.random() - 0.5) * 2, life: 0.35, max: 0.35, col: color(s) }); }
        if (s.ph > s.tiles.length + G.cols + G.rows + 2) s.st = "gone";
      }
    }
    for (const p of G.particles) { p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt; }
    G.particles = G.particles.filter((p) => p.life > 0);
    if (G.left === 0 && !flying && !G.done) startReveal();
    if (G.reveal >= 0) {
      G.reveal += dt;
      if (G.reveal > G.revealDur && !G.cardShown) { G.cardShown = true; showWin(); }
    }
  }
  // позиция на треке: тело (хвост→голова) и дальше по направлению головы
  function trackPos(s, idx) {
    const n = s.tiles.length, d = GEN.DIR[s.dir];
    const at = (k) => {
      if (k <= n - 1) { const t = s.tiles[n - 1 - k]; return [t.x + 0.5, t.y + 0.5]; }
      const h = s.tiles[0], e = k - (n - 1); return [h.x + 0.5 + d.dx * e, h.y + 0.5 + d.dy * e];
    };
    const k0 = Math.floor(idx), f = idx - k0;
    if (k0 < 0) return at(0);
    const a = at(k0), b = at(k0 + 1);
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  }
  const color = (s) => G.lv.pal[s.zone] || "#fff";

  // ── отрисовка ─────────────────────────────────────────────
  function draw() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#07070c"; ctx.fillRect(0, 0, W, H);
    if (!G) return;
    const c = G.cam;
    const ox = c.x + (G.shake ? (Math.random() - 0.5) * G.shake : 0), oy = c.y + (G.shake ? (Math.random() - 0.5) * G.shake : 0);
    const S = c.s;
    const X = (wx) => ox + wx * S, Y = (wy) => oy + wy * S;
    // подложка: точки клеток картинки
    ctx.fillStyle = "rgba(255,255,255,.07)";
    const ds = Math.max(1, S * 0.08);
    const z = G.lv.z;
    for (let y = 0; y < G.rows; y++) { const row = z[y]; for (let x = 0; x < G.cols; x++) if (row[x] !== ".") ctx.fillRect(X(x + 0.5) - ds / 2, Y(y + 0.5) - ds / 2, ds, ds); }
    // раскрытая картинка
    if (G.reveal >= 0) drawReveal(X, Y, S);
    const lw = Math.max(1.4, S * 0.3);
    ctx.lineCap = "round"; ctx.lineJoin = "round";
    // неподвижные линии — пачками по цвету
    const byZone = new Map();
    for (const s of G.snakes) if (s.st === "idle" && !s.bump && s.flash <= 0 && s !== G.hint) { if (!byZone.has(s.zone)) byZone.set(s.zone, []); byZone.get(s.zone).push(s); }
    for (const [zone, list] of byZone) {
      const col = G.lv.pal[zone];
      ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = lw;
      ctx.beginPath();
      for (const s of list) pathSnake(s, X, Y, S, 0);
      ctx.stroke();
      ctx.beginPath();
      for (const s of list) headPath(s, X, Y, S, 0);
      ctx.fill();
    }
    // особые: подсказка, вспышка, удар, полёт
    for (const s of G.snakes) {
      if (s.st === "gone") continue;
      const special = s.st === "fly" || s.bump || s.flash > 0 || s === G.hint;
      if (!special) continue;
      const col = color(s);
      ctx.save();
      if (s === G.hint) { ctx.shadowColor = col; ctx.shadowBlur = 18 + Math.sin(performance.now() / 120) * 8; }
      if (s.st === "fly") { ctx.shadowColor = col; ctx.shadowBlur = 14; }
      ctx.strokeStyle = s.flash > 0 ? mix(col, "#ffffff", s.flash) : col; ctx.fillStyle = ctx.strokeStyle; ctx.lineWidth = lw * (s === G.hint ? 1.25 : 1);
      let off = 0;
      if (s.bump) { const t = s.bump.t / 0.34; off = (t < 0.45 ? easeOut(t / 0.45) : 1 - easeIn((t - 0.45) / 0.55)) * s.bump.k; }
      if (s.st === "fly") off = s.ph;
      ctx.beginPath(); pathSnake(s, X, Y, S, off); ctx.stroke();
      ctx.beginPath(); headPath(s, X, Y, S, off); ctx.fill();
      ctx.restore();
    }
    // искры
    for (const p of G.particles) { ctx.globalAlpha = p.life / p.max; ctx.fillStyle = p.col; ctx.beginPath(); ctx.arc(X(p.x), Y(p.y), Math.max(1, S * 0.09), 0, Math.PI * 2); ctx.fill(); }
    ctx.globalAlpha = 1;
  }
  function pathSnake(s, X, Y, S, off) {
    const n = s.tiles.length;
    const grow = s.appear < 1 ? Math.max(0, s.appear) : 1;
    if (grow <= 0) return;
    if (off === 0 && grow >= 1) {
      // быстрый путь: прямо по клеткам
      const t0 = s.tiles[n - 1];
      ctx.moveTo(X(t0.x + 0.5), Y(t0.y + 0.5));
      for (let k = n - 2; k >= 0; k--) { const t = s.tiles[k]; ctx.lineTo(X(t.x + 0.5), Y(t.y + 0.5)); }
      if (n === 1) { const d = GEN.DIR[s.dir]; ctx.lineTo(X(t0.x + 0.5 - d.dx * 0.18), Y(t0.y + 0.5 - d.dy * 0.18)); }
      return;
    }
    const start = off + (n - 1) * (1 - grow), end = off + n - 1;
    const steps = [];
    steps.push(start);
    for (let k = Math.ceil(start); k < end; k++) if (k > start) steps.push(k);
    steps.push(end);
    let first = true;
    for (const k of steps) { const p = trackPos(s, k); if (first) { ctx.moveTo(X(p[0]), Y(p[1])); first = false; } else ctx.lineTo(X(p[0]), Y(p[1])); }
    if (n === 1) { const p = trackPos(s, end), d = GEN.DIR[s.dir]; ctx.lineTo(X(p[0] - d.dx * 0.18), Y(p[1] - d.dy * 0.18)); }
  }
  function headPath(s, X, Y, S, off) {
    const grow = s.appear < 1 ? Math.max(0, s.appear) : 1;
    if (grow <= 0) return;
    const p = trackPos(s, off + s.tiles.length - 1), d = GEN.DIR[s.dir];
    const px = -d.dy, py = d.dx, L = 0.42, B = 0.05, Wd = 0.34 * grow;
    const tx = p[0] + d.dx * L, ty = p[1] + d.dy * L, bx = p[0] - d.dx * B, by = p[1] - d.dy * B;
    ctx.moveTo(X(tx), Y(ty)); ctx.lineTo(X(bx + px * Wd), Y(by + py * Wd)); ctx.lineTo(X(bx - px * Wd), Y(by - py * Wd)); ctx.closePath();
  }
  function drawReveal(X, Y, S) {
    const z = G.lv.z, pal = G.lv.pal, cx = G.cols / 2, cy = G.rows / 2, maxd = Math.hypot(cx, cy) || 1;
    const span = G.revealDur * 0.62;
    for (let y = 0; y < G.rows; y++) for (let x = 0; x < G.cols; x++) {
      const ch = z[y][x]; if (ch === ".") continue;
      const delay = (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) / maxd) * span;
      let t = RM ? 1 : Math.min(1, Math.max(0, (G.reveal - delay) / 0.32));
      if (t <= 0) continue;
      const k = backOut(t) * 0.92;
      ctx.fillStyle = pal[+ch];
      const sz = S * k, px = X(x + 0.5) - sz / 2, py = Y(y + 0.5) - sz / 2;
      ctx.fillRect(px, py, sz, sz);
    }
  }
  const easeOut = (t) => 1 - (1 - t) * (1 - t), easeIn = (t) => t * t;
  const backOut = (t) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); };
  function mix(a, b, f) {
    const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16)), pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
    return "#" + pa.map((v, i) => Math.round(v + (pb[i] - v) * f).toString(16).padStart(2, "0")).join("");
  }

  // ── победа / поражение ────────────────────────────────────
  function starsFor(h) { return h >= 5 ? 3 : h >= 3 ? 2 : 1; }
  function startReveal() {
    G.done = true; G.reveal = 0; G.revealDur = RM ? 0.3 : 1.5;
    fitCamera();
    try { if (window.sfx && sfx.win) sfx.win(); } catch (_) {}
    buzz([12, 30, 12, 30, 40]);
    const st = starsFor(G.hearts);
    if ((save.stars[G.i] || 0) < st) { save.stars[G.i] = st; persist(); pushServer(G.i, st); }
    G.starsWon = st;
    if (!RM) for (let i = 0; i < 70; i++) { const a = Math.random() * 6.28, v = 4 + Math.random() * 12; G.particles.push({ x: G.cols / 2, y: G.rows / 2, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1.2, max: 1.2, col: G.lv.pal[i % G.lv.pal.length] }); }
  }
  function showWin() {
    const last = G.i >= DATA.levels.length - 1;
    const st = G.starsWon;
    $("mCard").innerHTML = `<h3>${esc(UI.win)}</h3><div class="pname">${esc(G.lv.e)} ${esc(G.lv.n[LANG] || G.lv.n.ru)}</div>
      <div class="stars">${[0, 1, 2].map((k) => `<span class="${k < st ? "on" : ""}" style="animation-delay:${0.12 + k * 0.16}s">⭐</span>`).join("")}</div>
      <div class="btns">${last ? "" : `<button class="cta" id="mNext" type="button">${esc(UI.next)}</button>`}
      <div class="pair"><button class="sub" id="mRetry" type="button">${esc(UI.retry)}</button>
      <button class="sub" id="mAlbum" type="button">${esc(UI.to_album)}</button></div></div>`;
    showModal(true);
    if (!last) $("mNext").onclick = () => openLevel(G.i + 1);
    $("mRetry").onclick = () => openLevel(G.i);
    $("mAlbum").onclick = openAlbum;
    focusBtn(last ? $("mRetry") : $("mNext"));
  }
  function showLose() {
    $("mCard").innerHTML = `<h3>💔 ${esc(UI.lose)}</h3><p>${esc(UI.lose_sub)}</p>
      <div class="btns"><button class="cta" id="mRetry" type="button">${esc(UI.retry)}</button>
      <button class="sub" id="mLv" type="button">${esc(UI.to_levels)}</button></div>`;
    showModal();
    $("mRetry").onclick = () => openLevel(G.i);
    $("mLv").onclick = openLevels;
    focusBtn($("mRetry"));
  }
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const coarse = !!(window.matchMedia && matchMedia("(pointer: coarse)").matches);
  function showModal(win) { $("modal").classList.toggle("win", !!win); $("modal").classList.add("on"); }
  function hideModal() { $("modal").classList.remove("on", "win"); }
  const focusBtn = (el) => { if (el && !coarse) el.focus({ preventScroll: true }); };

  // ── HUD ───────────────────────────────────────────────────
  function renderHearts() {
    $("hHearts").innerHTML = Array.from({ length: MAX_HEARTS }, (_, k) => `<span class="heart${k >= G.hearts ? " lost" : ""}">❤️</span>`).join("");
  }
  function breakHeart(k) {
    const el = $("hHearts").children[k];
    if (el) { el.classList.add("breaking"); setTimeout(() => el.classList.add("lost"), 500); }
  }
  function progress() { $("progFill").style.width = ((1 - G.left / G.total) * 100).toFixed(1) + "%"; }
  let toastT = 0;
  function toast(text, sec) { const t = $("toast"); t.textContent = text; t.classList.add("on"); toastT = sec || 2; }
  function useHint() {
    if (!G || G.done || G.lost) return;
    if (G.hints <= 0) { toast(UI.hint_none); return; }
    const free = G.snakes.filter((s) => s.st === "idle" && !obstacle(s));
    if (!free.length) return;
    // самая длинная свободная — она больше всего освобождает
    free.sort((a, b) => b.tiles.length - a.tiles.length);
    G.hint = free[0]; G.hintT = 2.6; G.hints--; $("hHints").textContent = G.hints;
    // подвезти камеру к подсказке, если она за кадром
    const h = G.hint.tiles[0], c = G.cam, sx = c.x + (h.x + 0.5) * c.s, sy = c.y + (h.y + 0.5) * c.s, r = viewRect();
    if (sx < r.x || sx > r.x + r.w || sy < r.y || sy > r.y + r.h) { c.x += r.x + r.w / 2 - sx; c.y += r.y + r.h / 2 - sy; clampCam(); }
    tone(660, "sine", 0.1, 0.03, 990);
  }

  // ── экраны ────────────────────────────────────────────────
  function setScreen(id) {
    ["home", "levels", "album"].forEach((s) => $(s).classList.toggle("on", s === id));
    document.body.classList.toggle("playing", !id);
  }
  const firstOpen = () => { for (let i = 0; i < DATA.levels.length; i++) if (!save.stars[i]) return i; return 0; };
  const unlocked = (i) => i === 0 || DEBUG || !!save.stars[i - 1] || !!save.stars[i];
  function drawPic(canvas, lv, solved) {
    const g = canvas.getContext("2d"), cw = canvas.width, ch = canvas.height, s = Math.min(cw / lv.w, ch / lv.h) * 0.86;
    const ox = (cw - lv.w * s) / 2, oy = (ch - lv.h * s) / 2;
    g.clearRect(0, 0, cw, ch);
    for (let y = 0; y < lv.h; y++) for (let x = 0; x < lv.w; x++) {
      const c = lv.z[y][x]; if (c === ".") continue;
      g.fillStyle = solved ? lv.pal[+c] : "#262534";
      g.fillRect(Math.floor(ox + x * s), Math.floor(oy + y * s), Math.ceil(s), Math.ceil(s));
    }
    if (!solved) { g.fillStyle = "rgba(255,255,255,.55)"; g.font = `900 ${Math.round(cw * 0.3)}px system-ui`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("?", cw / 2, ch / 2); }
  }
  function renderHome() {
    const i = firstOpen();
    const doneAll = Object.keys(save.stars).length >= DATA.levels.length;
    $("bPlay").textContent = doneAll ? UI.again_all : fmt(UI.play, { n: i + 1 });
    drawPic($("nextPrev"), DATA.levels[i], !!save.stars[i]);
    $("homeCount").textContent = fmt(UI.collected, { a: Object.keys(save.stars).length, b: DATA.levels.length });
  }
  function openHome() { G = null; hideModal(); setScreen("home"); renderHome(); }
  function openLevels() {
    hideModal();
    const grid = $("lvGrid"); grid.textContent = "";
    const cur = firstOpen();
    DATA.levels.forEach((lv, i) => {
      const b = document.createElement("button"); b.type = "button"; b.className = "tile";
      const open = unlocked(i), st = save.stars[i] || 0;
      if (!open) b.classList.add("locked"); if (i === cur) b.classList.add("cur");
      const c = document.createElement("canvas"); c.width = 120; c.height = 120; drawPic(c, lv, st > 0);
      b.appendChild(c);
      b.insertAdjacentHTML("beforeend", `<span class="num">${i + 1}</span><span class="st">${st ? "★".repeat(st) : open ? "" : "🔒"}</span>`);
      b.setAttribute("aria-label", (i + 1) + (st ? " " + (lv.n[LANG] || lv.n.ru) : ""));
      b.onclick = () => (open ? openLevel(i) : toast(UI.locked));
      grid.appendChild(b);
    });
    G = null; setScreen("levels");
    const curEl = grid.children[cur]; if (curEl) curEl.scrollIntoView({ block: "center" });
  }
  function openAlbum() {
    hideModal();
    const grid = $("alGrid"); grid.textContent = "";
    const got = DATA.levels.map((lv, i) => [lv, i]).filter(([, i]) => save.stars[i]);
    if (!got.length) grid.innerHTML = `<div class="empty">${esc(UI.empty_album)}</div>`;
    for (const [lv, i] of got) {
      const d = document.createElement("div"); d.className = "acard";
      const c = document.createElement("canvas"); c.width = 220; c.height = 220; drawPic(c, lv, true);
      d.appendChild(c);
      d.insertAdjacentHTML("beforeend", `<b>${esc(lv.e)} ${esc(lv.n[LANG] || lv.n.ru)} · ${"★".repeat(save.stars[i])}</b>`);
      grid.appendChild(d);
    }
    G = null; setScreen("album");
  }

  // ── ввод: тап, перетаскивание с инерцией, щипок, колесо ───
  const ptrs = new Map();
  let drag = null, pinch = null, lastEmptyTap = 0;
  cv.addEventListener("pointerdown", (e) => {
    if (!G) return;
    cv.setPointerCapture(e.pointerId);
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size === 1) { drag = { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: false, t: performance.now(), vx: 0, vy: 0 }; G.cam.vx = G.cam.vy = 0; }
    if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 }; if (drag) drag.moved = true; }
  });
  cv.addEventListener("pointermove", (e) => {
    if (!G || !ptrs.has(e.pointerId)) return;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size >= 2 && pinch) {
      const [a, b] = [...ptrs.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      zoomAt(mx, my, d / pinch.d);
      G.cam.x += mx - pinch.mx; G.cam.y += my - pinch.my; clampCam();
      pinch = { d, mx, my };
      return;
    }
    if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 9) drag.moved = true;
      if (drag.moved) {
        const now = performance.now(), dt = Math.max(1, now - drag.t) / 1000;
        G.cam.x += dx; G.cam.y += dy; clampCam();
        drag.vx = dx / dt; drag.vy = dy / dt; drag.t = now;
      }
      drag.x = e.clientX; drag.y = e.clientY;
    }
  });
  function endPtr(e) {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.delete(e.pointerId);
    if (ptrs.size < 2) pinch = null;
    if (ptrs.size === 0 && drag && G) {
      if (!drag.moved) onTap(e.clientX, e.clientY);
      else if (!RM) { G.cam.vx = drag.vx * 0.9; G.cam.vy = drag.vy * 0.9; }
      drag = null;
    }
  }
  cv.addEventListener("pointerup", endPtr); cv.addEventListener("pointercancel", endPtr);
  cv.addEventListener("wheel", (e) => { if (!G) return; e.preventDefault(); zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0016)); }, { passive: false });
  function onTap(px, py) {
    if (G.done || G.lost) return;
    const s = pickAt(px, py);
    if (s) { tapSnake(s); return; }
    // двойной тап по пустому месту — приблизить / вернуть
    const now = performance.now();
    if (now - lastEmptyTap < 320) { if (G.cam.s > fitScale() * 1.3) fitCamera(); else zoomAt(px, py, 2.4); lastEmptyTap = 0; }
    else lastEmptyTap = now;
  }
  window.addEventListener("keydown", (e) => {
    if (!G) return;
    const k = e.key.toLowerCase();
    if (k === "h") useHint();
    else if (k === "r") openLevel(G.i);
    else if (k === "f" || k === "0") fitCamera();
    else if (k === "+" || k === "=") zoomAt(W / 2, H / 2, 1.25);
    else if (k === "-") zoomAt(W / 2, H / 2, 0.8);
    else if (k === "escape") openLevels();
  });

  document.querySelectorAll("#langbar button").forEach((b) => {
    b.classList.toggle("active", b.dataset.lang === LANG);
    b.onclick = () => { try { localStorage.setItem("jg_lang", b.dataset.lang); } catch (_) {} location.reload(); };
  });
  $("bPlay").onclick = () => openLevel(firstOpen());
  $("bToLevels").onclick = openLevels;
  $("bAlbum").onclick = openAlbum;
  $("bLvBack").onclick = openHome;
  $("bAlBack").onclick = openHome;
  $("bLevels").onclick = openLevels;
  $("bRestart").onclick = () => G && openLevel(G.i);
  $("bHint").onclick = useHint;
  $("bFit").onclick = () => G && fitCamera();

  // ── размер и цикл ─────────────────────────────────────────
  function resize() {
    dpr = Math.min(2.5, window.devicePixelRatio || 1);
    W = window.innerWidth; H = window.innerHeight;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    if (G) fitCamera();
  }
  window.addEventListener("resize", resize);
  resize();
  let last = performance.now();
  (function frame(now) { const dt = Math.min(0.05, (now - last) / 1000); last = now; update(dt); draw(); requestAnimationFrame(frame); })(last);

  // совместимость с общими тестами сайта (browser_click_all вызывает эти имена)
  window.startGame = () => DATA && openLevel(firstOpen());
  window.restartLevel = () => DATA && openLevel(G ? G.i : firstOpen());

  fetch("/games/static/arrows/levels.json").then((r) => r.json()).then((d) => {
    DATA = d;
    const m = location.search.match(/[?&]lvl=(\d+)/);
    if (m && DEBUG) openLevel(+m[1] - 1); else renderHome();
    pullServer();
  }).catch((e) => { console.error("[arrows] levels load failed", e); toast("⚠️ " + (e && e.message ? e.message : "load error"), 6); });

  if (DEBUG) window.__arrows = {
    get G() { return G; },
    free: () => (G ? G.snakes.filter((s) => s.st === "idle" && !obstacle(s)).map((s) => s.id) : []),
    blocked: () => (G ? G.snakes.filter((s) => s.st === "idle" && obstacle(s)).map((s) => s.id) : []),
    tapSnake: (id) => tapSnake(G.snakes[id]),
    screenOf: (id) => { const s = G.snakes[id], t = s.tiles[0]; return [G.cam.x + (t.x + 0.5) * G.cam.s, G.cam.y + (t.y + 0.5) * G.cam.s]; },
    open: (n) => openLevel(n - 1),
  };
})();
