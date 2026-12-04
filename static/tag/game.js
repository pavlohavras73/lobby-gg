/* Тэг — движок. Клякса летит рывком до стены, красит пол, собирает баллончики.
 * Слои: static (кирпич + стены, запекается при загрузке уровня), paint (краска текущей попытки),
 * stains (пятна от смертей — копятся между попытками), динамика (предметы, пилы, растворитель, клякса, частицы).
 * Отладка: ?debug=1 → window.__tag { state, go(n), win(), dash(d) } — ничего не сохраняется.
 */
(function () {
  "use strict";
  const LEVELS = window.TAG_LEVELS, RULES = window.TAG_RULES, COLORS = window.TAG_COLORS, DIST = window.TAG_DISTRICTS;
  const UIALL = window.TAG_UI;
  let LANG = "ru";
  try { LANG = localStorage.getItem("jg_lang") || "ru"; } catch (_) {}
  if (!UIALL[LANG]) LANG = "ru";
  const UI = UIALL[LANG];
  const tr = (o) => (o && (o[LANG] || o.ru)) || "";
  const DEBUG = /[?&]debug=1/.test(location.search);
  const RM = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;

  document.documentElement.lang = LANG;
  document.querySelectorAll("[data-i18n]").forEach((el) => { const v = UI[el.dataset.i18n]; if (v) el.textContent = v; });
  document.title = (UI.logo || "Тэг") + " — Lobby.gg";

  const $ = (id) => document.getElementById(id);
  const cv = $("cv"), ctx = cv.getContext("2d");
  const HUD_H = 64;

  // ── сохранение ─────────────────────────────────────────────
  const SAVE_KEY = "tag_progress_v1";
  let save = { stars: {}, best: {} };
  try { save = Object.assign(save, JSON.parse(localStorage.getItem(SAVE_KEY) || "{}")); } catch (_) {}
  const persist = () => { if (DEBUG) return; try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (_) {} };

  // ── звук и вибрация (уважают настройки сайта) ──────────────
  const tone = (f, type, d, v, f2) => { try { if (window.sfx && sfx.playTone) sfx.playTone(f, type, d, v, f2); } catch (_) {} };
  const buzz = (p) => { try { if (window.ArcadeFX && ArcadeFX.vibrate) ArcadeFX.vibrate(p); } catch (_) {} };
  const SND = {
    dash: () => tone(240, "triangle", 0.07, 0.03, 520),
    hit: () => tone(150, "sine", 0.07, 0.05, 80),
    bump: () => tone(110, "sine", 0.04, 0.03, 90),
    can: () => tone(880, "square", 0.06, 0.025, 1420),
    bucket: () => tone(420, "sine", 0.12, 0.04, 980),
    die: () => tone(220, "sawtooth", 0.2, 0.045, 50),
    win: () => { try { if (window.sfx && sfx.win) sfx.win(); } catch (_) {} },
  };

  // ── детерминированный шум для узоров ──────────────────────
  const hash = (x, y, s) => { let h = (x * 374761393 + y * 668265263 + (s | 0) * 2147483647) | 0; h = (h ^ (h >>> 13)) * 1274126177; return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };

  // ── состояние ─────────────────────────────────────────────
  const S = {
    li: 0, lv: null, grid: null, cols: 0, rows: 0, start: [1, 1], floorTotal: 0,
    tile: 32, ox: 0, oy: 0, camY: 0, camTarget: 0, tall: false,
    p: null, cans: new Set(), cansTotal: 0, painted: new Map(),
    deaths: 0, attemptT: 0, runT: 0, ghosts: [], cur: [],
    saws: [], chase: null, particles: [], shake: 0, flash: 0,
    mode: "title", queued: null, won: false, replay: null, tipT: 0,
  };
  let W = 0, H = 0, dpr = 1;
  let layerStatic = null, layerPaint = null, layerStains = null;

  const cell = (x, y) => (S.grid[y] && S.grid[y][x]) ?? "#";
  const district = () => DIST[S.lv.district || 0] || DIST[0];

  // ── загрузка уровня ───────────────────────────────────────
  function loadLevel(i) {
    S.li = Math.max(0, Math.min(LEVELS.length - 1, i));
    S.lv = LEVELS[S.li];
    S.rows = S.lv.map.length;
    S.cols = Math.max(...S.lv.map.map((r) => r.length));
    S.grid = S.lv.map.map((r) => r.padEnd(S.cols, "#").split(""));
    S.floorTotal = 0; S.cansTotal = 0;
    // клетки полос пил не входят в «покрась всё»: вдоль полосы проехать нельзя
    const sawRows = new Set(S.lv.map.map((r, y) => (r.includes("o") ? y : -1)).filter((y) => y >= 0));
    for (let y = 0; y < S.rows; y++) for (let x = 0; x < S.cols; x++) {
      const c = S.grid[y][x];
      if (c === "S") S.start = [x, y];
      if (c === "c") S.cansTotal++;
      if (RULES.isFloor(c) && !sawRows.has(y)) S.floorTotal++;
    }
    S.deaths = 0; S.ghosts = []; S.won = false; S.replay = null; S.runT = 0;
    layout();
    layerStatic = mkLayer(); drawStatic(layerStatic.getContext("2d"));
    layerStains = mkLayer();
    resetAttempt();
    $("hName").textContent = (S.li + 1) + ". " + tr(S.lv.name);
    showTip(tr(S.lv.tip));
    setMode("play");
  }

  function resetAttempt() {
    S.p = { x: S.start[0], y: S.start[1], fx: S.start[0], fy: S.start[1], color: S.lv.color || "y",
      moving: false, path: null, pi: 0, speed: 0, dx: 0, dy: 1, sq: 0, sqDir: [0, 1], blink: 2 + Math.random() * 3, dead: false };
    S.cans = new Set();
    for (let y = 0; y < S.rows; y++) for (let x = 0; x < S.cols; x++) if (S.grid[y][x] === "c") S.cans.add(x + "," + y);
    S.painted = new Map();
    layerPaint = mkLayer();
    paintCell(S.start[0], S.start[1], S.p.color);
    S.saws = [];
    for (let y = 0; y < S.rows; y++) for (let x = 0; x < S.cols; x++) if (S.grid[y][x] === "o") S.saws.push({ x, y, fx: x, dir: (x + y) % 2 ? 1 : -1, sp: 2.6, rot: 0 });
    S.chase = S.lv.chase ? { y: S.rows + 0.6, armed: false, t: 0 } : null;
    S.attemptT = 0; S.cur = []; S.queued = null;
    S.camY = S.camTarget = camFor(S.p.fy);
    hud();
  }

  // ── раскладка ─────────────────────────────────────────────
  function resize() {
    dpr = Math.min(2.5, window.devicePixelRatio || 1);
    W = window.innerWidth; H = window.innerHeight;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    if (S.lv) { layout(); rebuildLayers(); }
  }
  function layout() {
    const top = HUD_H + 8, bottom = 24, side = 10;
    const fitW = (W - side * 2) / S.cols, fitH = (H - top - bottom) / S.rows;
    S.tall = fitH < fitW * 0.82 && S.rows > 12;
    S.tile = Math.floor(Math.min(64, S.tall ? Math.min(fitW, (H - top - bottom) / 11) : Math.min(fitW, fitH)));
    S.ox = Math.round((W - S.cols * S.tile) / 2);
    S.oy = S.tall ? top : Math.round(top + (H - top - bottom - S.rows * S.tile) / 2);
  }
  function camFor(fy) {
    if (!S.tall) return 0;
    const viewH = H - S.oy - 24;
    const want = (fy + 0.5) * S.tile - viewH * 0.6;
    return Math.max(0, Math.min(S.rows * S.tile - viewH, want));
  }
  function mkLayer() {
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(S.cols * S.tile * dpr)); c.height = Math.max(1, Math.round(S.rows * S.tile * dpr));
    const g = c.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    return c;
  }
  function rebuildLayers() {
    layerStatic = mkLayer(); drawStatic(layerStatic.getContext("2d"));
    const oldPaint = S.painted; layerPaint = mkLayer(); S.painted = new Map();
    for (const [k, col] of oldPaint) { const [x, y] = k.split(",").map(Number); paintCell(x, y, col); }
    layerStains = layerStains && layerStains.width === layerStatic.width ? layerStains : mkLayer();
  }

  // ── статичный слой: кирпич, стены с неоновой кромкой ──────
  function drawStatic(g) {
    const T = S.tile, d = district();
    g.fillStyle = "#0b0a10"; g.fillRect(0, 0, S.cols * T, S.rows * T);
    // кирпичная кладка по всему полю (видна на полу сквозь краску)
    const bh = T / 2.2, bw = T * 1.1;
    for (let r = 0; r * bh < S.rows * T; r++) {
      const off = (r % 2) * bw / 2;
      for (let c = -1; c * bw < S.cols * T; c++) {
        const v = hash(c, r, 7);
        g.fillStyle = `rgba(${40 + v * 20},${30 + v * 12},${44 + v * 16},${0.35 + v * 0.25})`;
        g.fillRect(c * bw + off + 1, r * bh + 1, bw - 2, bh - 2);
      }
    }
    // стены
    for (let y = 0; y < S.rows; y++) for (let x = 0; x < S.cols; x++) {
      if (cell(x, y) !== "#") continue;
      const v = hash(x, y, 3);
      const grd = g.createLinearGradient(0, y * T, 0, (y + 1) * T);
      grd.addColorStop(0, `hsl(250,10%,${13 + v * 4}%)`); grd.addColorStop(1, `hsl(250,12%,${8 + v * 3}%)`);
      g.fillStyle = grd; g.fillRect(x * T, y * T, T, T);
      // трещины и пятна бетона
      g.fillStyle = "rgba(255,255,255,.035)";
      if (v > 0.6) g.fillRect(x * T + T * 0.2, y * T + T * hash(x, y, 9) * 0.7, T * 0.35, 2);
    }
    // неоновая кромка там, где стена граничит с полом
    g.save();
    g.strokeStyle = d.accent; g.lineWidth = Math.max(2, T * 0.07); g.lineCap = "round";
    g.shadowColor = d.glow; g.shadowBlur = T * 0.35;
    g.beginPath();
    for (let y = 0; y < S.rows; y++) for (let x = 0; x < S.cols; x++) {
      if (cell(x, y) !== "#") continue;
      const X = x * T, Y = y * T, o = g.lineWidth / 2;
      if (cell(x, y - 1) !== "#" && y > 0) { g.moveTo(X, Y + o); g.lineTo(X + T, Y + o); }
      if (cell(x, y + 1) !== "#" && y < S.rows - 1) { g.moveTo(X, Y + T - o); g.lineTo(X + T, Y + T - o); }
      if (cell(x - 1, y) !== "#" && x > 0) { g.moveTo(X + o, Y); g.lineTo(X + o, Y + T); }
      if (cell(x + 1, y) !== "#" && x < S.cols - 1) { g.moveTo(X + T - o, Y); g.lineTo(X + T - o, Y + T); }
    }
    g.stroke();
    g.restore();
    // шипы — тоже статичны
    for (let y = 0; y < S.rows; y++) for (let x = 0; x < S.cols; x++) if (cell(x, y) === "x") drawSpikes(g, x, y);
  }
  function drawSpikes(g, x, y) {
    const T = S.tile, X = x * T, Y = y * T;
    g.fillStyle = "#1a0a10"; g.fillRect(X + 2, Y + 2, T - 4, T - 4);
    g.save(); g.shadowColor = "rgba(255,40,70,.8)"; g.shadowBlur = T * 0.25;
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      const cx = X + T * (0.22 + i * 0.28), cy = Y + T * (0.22 + j * 0.28), s = T * 0.13;
      g.fillStyle = (i + j) % 2 ? "#ff2a4d" : "#ffd5dc";
      g.beginPath(); g.moveTo(cx, cy - s); g.lineTo(cx + s, cy + s * 0.8); g.lineTo(cx - s, cy + s * 0.8); g.closePath(); g.fill();
    }
    g.restore();
  }

  // ── краска ────────────────────────────────────────────────
  function paintCell(x, y, colKey) {
    const k = x + "," + y;
    const ch = cell(x, y);
    if (!RULES.isFloor(ch)) return;
    if (S.painted.get(k) === colKey) return;
    S.painted.set(k, colKey);
    const g = layerPaint.getContext("2d"), T = S.tile, col = COLORS[colKey] || COLORS.y;
    const cx = (x + 0.5) * T, cy = (y + 0.5) * T, seed = S.painted.size;
    g.save(); g.globalAlpha = 0.78; g.fillStyle = col;
    // основная клякса + брызги
    g.beginPath(); g.arc(cx, cy, T * 0.46, 0, Math.PI * 2); g.fill();
    for (let i = 0; i < 6; i++) {
      const a = hash(x, y, i + seed) * Math.PI * 2, r = T * (0.3 + hash(y, x, i) * 0.3);
      g.beginPath(); g.arc(cx + Math.cos(a) * r, cy + Math.sin(a) * r, T * (0.08 + hash(x + i, y, 2) * 0.12), 0, Math.PI * 2); g.fill();
    }
    // подтёк вниз
    if (hash(x, y, 11) > 0.55) { const dx = cx + (hash(x, y, 12) - 0.5) * T * 0.6, len = T * (0.3 + hash(x, y, 13) * 0.5); g.fillRect(dx - T * 0.04, cy, T * 0.08, len); g.beginPath(); g.arc(dx, cy + len, T * 0.07, 0, Math.PI * 2); g.fill(); }
    g.globalAlpha = 0.18; g.fillStyle = "#fff"; g.beginPath(); g.arc(cx - T * 0.14, cy - T * 0.14, T * 0.12, 0, Math.PI * 2); g.fill();
    g.restore();
  }
  function wallSplat(x, y, dx, dy, colKey) {
    // пятно на грани стены, куда врезалась клякса
    const g = layerPaint.getContext("2d"), T = S.tile, col = COLORS[colKey];
    const cx = (x + 0.5 + dx * 0.5) * T, cy = (y + 0.5 + dy * 0.5) * T;
    g.save(); g.fillStyle = col; g.globalAlpha = 0.9;
    for (let i = 0; i < 9; i++) {
      const a = (dx ? (dx > 0 ? Math.PI : 0) : (dy > 0 ? -Math.PI / 2 : Math.PI / 2)) + (Math.random() - 0.5) * 2.4;
      const r = T * Math.random() * 0.45;
      g.beginPath(); g.arc(cx + Math.cos(a) * r, cy + Math.sin(a) * r, T * (0.05 + Math.random() * 0.12), 0, Math.PI * 2); g.fill();
    }
    g.restore();
  }
  function stain(fx, fy, colKey) {
    const g = layerStains.getContext("2d"), T = S.tile;
    g.save(); g.globalAlpha = 0.35; g.fillStyle = COLORS[colKey];
    for (let i = 0; i < 14; i++) { const a = Math.random() * 6.28, r = Math.random() * T * 0.9; g.beginPath(); g.arc((fx + 0.5) * T + Math.cos(a) * r, (fy + 0.5) * T + Math.sin(a) * r, T * (0.04 + Math.random() * 0.14), 0, 6.28); g.fill(); }
    g.restore();
  }

  // ── частицы ───────────────────────────────────────────────
  function burst(fx, fy, col, n, sp, life) {
    if (RM) n = Math.ceil(n / 3);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, v = sp * (0.3 + Math.random());
      S.particles.push({ x: fx + 0.5, y: fy + 0.5, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: life * (0.6 + Math.random() * 0.6), max: life, r: 0.05 + Math.random() * 0.1, col });
    }
  }

  // ── ввод ──────────────────────────────────────────────────
  const DIRS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
  function input(dir) {
    if (S.mode === "replay") { finishReplay(); return; }
    if (S.mode !== "play" || S.won || S.p.dead) return;
    if (S.p.moving) { S.queued = dir; return; }
    startDash(dir);
  }
  function startDash(dir) {
    const [dx, dy] = DIRS[dir];
    const p = S.p;
    const r = RULES.dash(cell, p.x, p.y, p.color, dx, dy);
    p.dx = dx; p.dy = dy;
    if (!r.moved) { p.sq = 0.5; p.sqDir = [dx, dy]; SND.bump(); return; }
    if (S.chase && !S.chase.armed) S.chase.armed = true;
    p.path = r.cells; p.pi = 0; p.moving = true; p.speed = 14;
    SND.dash();
  }
  window.addEventListener("keydown", (e) => {
    const k = e.key.toLowerCase();
    const map = { arrowup: "up", w: "up", arrowdown: "down", s: "down", arrowleft: "left", a: "left", arrowright: "right", d: "right" };
    if (map[k] && S.mode === "play") { e.preventDefault(); input(map[k]); }
    else if (map[k] && S.mode === "replay") { e.preventDefault(); finishReplay(); }
    else if (k === "r" && S.mode === "play") restart();
    else if (k === "escape" && S.mode === "play") openLevels();
  });
  let tp = null;
  cv.addEventListener("pointerdown", (e) => { tp = { x: e.clientX, y: e.clientY, fired: false }; if (S.mode === "replay") finishReplay(); });
  cv.addEventListener("pointermove", (e) => {
    if (!tp || tp.fired) return;
    const dx = e.clientX - tp.x, dy = e.clientY - tp.y;
    if (Math.hypot(dx, dy) < 18) return;
    tp.fired = true;
    input(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : (dy > 0 ? "down" : "up"));
  });
  const endTouch = () => { tp = null; };
  cv.addEventListener("pointerup", endTouch); cv.addEventListener("pointercancel", endTouch);

  // ── обновление ────────────────────────────────────────────
  function update(dt) {
    if (S.mode === "replay") { S.replay.t += dt * S.replay.rate; if (S.replay.t > S.replay.dur + 0.6) finishReplay(); }
    for (const q of S.particles) { q.x += q.vx * dt; q.y += q.vy * dt; q.vy += 9 * dt; q.vx *= 0.96; q.life -= dt; }
    S.particles = S.particles.filter((q) => q.life > 0);
    S.shake = Math.max(0, S.shake - dt * 30); S.flash = Math.max(0, S.flash - dt * 3);
    if (S.tipT > 0) { S.tipT -= dt; if (S.tipT <= 0) $("tip").classList.remove("on"); }
    if (S.mode !== "play" || !S.p) return;
    const p = S.p;
    p.sq = Math.max(0, p.sq - dt * 4.5);
    p.blink -= dt; if (p.blink < -0.12) p.blink = 2 + Math.random() * 3.5;
    if (p.dead || S.won) return;
    S.attemptT += dt; S.runT += dt;
    // пилы
    for (const s of S.saws) {
      s.rot += dt * 14;
      const nx = s.fx + s.dir * s.sp * dt;
      const ahead = Math.floor(nx + 0.5 + s.dir * 0.5);
      if (RULES.isSolid(cell(ahead, s.y), "#")) s.dir *= -1; else s.fx = nx;
    }
    // растворитель
    if (S.chase && S.chase.armed) { S.chase.t += dt; if (S.chase.t > S.lv.chase.delay) S.chase.y -= S.lv.chase.speed * dt; }
    // движение кляксы
    if (p.moving) {
      p.speed = Math.min(36, p.speed + 140 * dt);
      let dist = p.speed * dt;
      while (dist > 0 && p.moving) {
        const [tx, ty] = p.path[p.pi];
        const ddx = tx - p.fx, ddy = ty - p.fy, len = Math.abs(ddx) + Math.abs(ddy);
        if (len <= dist) {
          p.fx = tx; p.fy = ty; p.x = tx; p.y = ty; dist -= len;
          enterCell(tx, ty);
          if (p.dead || S.won) return;
          p.pi++;
          if (p.pi >= p.path.length) arrive();
        } else { p.fx += Math.sign(ddx) * dist; p.fy += Math.sign(ddy) * dist; dist = 0; }
      }
      if (!RM && Math.random() < 0.9) S.particles.push({ x: p.fx + 0.5 - p.dx * 0.3, y: p.fy + 0.5 - p.dy * 0.3, vx: (Math.random() - 0.5) * 1.5, vy: (Math.random() - 0.5) * 1.5, life: 0.35, max: 0.35, r: 0.08 + Math.random() * 0.08, col: COLORS[p.color] });
    }
    // смертельные касания
    for (const s of S.saws) if (Math.hypot(s.fx - p.fx, s.y - p.fy) < 0.72) return die();
    if (S.chase && p.fy + 0.75 > S.chase.y) return die();
    S.camTarget = camFor(p.fy);
    S.camY += (S.camTarget - S.camY) * Math.min(1, dt * 7);
    S.cur.push([S.attemptT, p.fx, p.fy]);
    hud();
  }
  function enterCell(x, y) {
    const c = cell(x, y), p = S.p;
    if (c === "r" || c === "g" || c === "b") { if (p.color !== c) { p.color = c; SND.bucket(); burst(x, y, COLORS[c], 16, 4, 0.5); buzz(8); } }
    paintCell(x, y, p.color);
    const k = x + "," + y;
    if (c === "c" && S.cans.has(k)) { S.cans.delete(k); SND.can(); burst(x, y, "#fff", 12, 5, 0.45); burst(x, y, COLORS[p.color], 10, 3, 0.6); buzz(10); }
    if (c === "x") return die();
    if (c === "E") return win();
  }
  function arrive() {
    const p = S.p;
    p.moving = false; p.sq = 1; p.sqDir = [p.dx, p.dy];
    wallSplat(p.x, p.y, p.dx, p.dy, p.color);
    burst(p.x + p.dx * 0.4, p.y + p.dy * 0.4, COLORS[p.color], 10, 3.5, 0.4);
    if (!RM) S.shake = Math.min(6, S.shake + 2.5);
    SND.hit(); buzz(6);
    if (S.queued) { const q = S.queued; S.queued = null; startDash(q); }
  }
  function die() {
    const p = S.p;
    if (p.dead) return;
    p.dead = true; p.moving = false;
    S.deaths++;
    S.ghosts.push({ pts: S.cur, died: true });
    stain(p.fx, p.fy, p.color);
    burst(p.fx, p.fy, COLORS[p.color], 34, 7, 0.8);
    burst(p.fx, p.fy, "#ffffff", 8, 5, 0.4);
    if (!RM) { S.shake = 10; S.flash = 1; }
    SND.die(); buzz([30, 20, 30]);
    hud();
    setTimeout(() => { if (S.mode === "play" && S.p === p) resetAttempt(); }, 380);
  }
  function restart() { if (S.p && !S.p.dead && !S.won) { S.ghosts.push({ pts: S.cur, died: false }); } resetAttempt(); }

  function win() {
    const p = S.p;
    S.won = true; p.moving = false;
    S.ghosts.push({ pts: S.cur, died: false, final: true });
    burst(p.fx, p.fy, COLORS[p.color], 46, 8, 1.1);
    burst(p.fx, p.fy, district().accent, 30, 6, 1);
    SND.win(); buzz([15, 30, 15, 30, 40]);
    const cansAll = S.cans.size === 0;
    const paintAll = S.painted.size >= S.floorTotal;
    const stars = [true, cansAll, paintAll];
    const id = S.lv.id;
    const prev = save.stars[id] || [false, false, false];
    save.stars[id] = prev.map((v, i) => v || stars[i]);
    if (!save.best[id] || S.attemptT < save.best[id]) save.best[id] = Math.round(S.attemptT * 10) / 10;
    persist();
    S.result = { stars, time: S.attemptT };
    setTimeout(startReplay, 650);
  }

  // ── повтор всех попыток ───────────────────────────────────
  function startReplay() {
    if (S.ghosts.length < 2) return showResult();
    const dur = Math.max(...S.ghosts.map((g) => (g.pts.length ? g.pts[g.pts.length - 1][0] : 0)));
    S.replay = { t: 0, dur, rate: Math.max(1, dur / 4.5) };
    setMode("replay");
    showTip(UI.replay + " · " + UI.tap_skip, 5);
  }
  function finishReplay() { if (S.mode !== "replay") return; S.replay = null; showResult(); }
  function ghostAt(g, t) {
    const a = g.pts;
    if (!a.length) return null;
    if (t >= a[a.length - 1][0]) return { x: a[a.length - 1][1], y: a[a.length - 1][2], end: true };
    let lo = 0, hi = a.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (a[m][0] <= t) lo = m; else hi = m; }
    return { x: a[lo][1], y: a[lo][2], end: false };
  }

  // ── экраны ────────────────────────────────────────────────
  function setMode(m) {
    S.mode = m;
    document.body.classList.toggle("playing", m === "play" || m === "replay");
    $("title").classList.toggle("on", m === "title");
    $("levels").classList.toggle("on", m === "levels");
    $("result").classList.toggle("on", m === "result");
  }
  function showResult() {
    setMode("result");
    const r = S.result, last = S.li === LEVELS.length - 1;
    $("rTitle").textContent = last ? UI.last : UI.win;
    for (let i = 0; i < 3; i++) { const el = $("st" + i); el.classList.remove("on"); if (r.stars[i]) setTimeout(() => el.classList.add("on"), 160 + i * 180); }
    $("rDeaths").textContent = S.deaths;
    $("rTime").textContent = r.time.toFixed(1);
    $("bNext").style.display = last ? "none" : "";
    (last ? $("bAgain") : $("bNext")).focus({ preventScroll: true });
  }
  function unlocked(i) { return i === 0 || DEBUG || !!save.stars[LEVELS[i - 1].id]; }
  function openLevels() {
    const box = $("lvList"); box.textContent = "";
    DIST.forEach((d, di) => {
      const h = document.createElement("div"); h.className = "district"; h.style.color = d.accent; h.textContent = tr(d.name); box.appendChild(h);
      const grid = document.createElement("div"); grid.className = "grid"; box.appendChild(grid);
      LEVELS.forEach((lv, i) => {
        if ((lv.district || 0) !== di) return;
        const b = document.createElement("button"); b.type = "button"; b.className = "lv"; b.style.color = d.accent;
        const st = save.stars[lv.id];
        const open = unlocked(i);
        if (!open) b.classList.add("locked"); if (st) b.classList.add("done");
        b.innerHTML = `<span style="color:var(--text)">${i + 1}</span><small>${st ? st.map((v) => (v ? "★" : "☆")).join("") : open ? "" : "🔒"}</small>`;
        b.setAttribute("aria-label", tr(lv.name));
        b.disabled = !open;
        b.onclick = () => loadLevel(i);
        grid.appendChild(b);
      });
    });
    setMode("levels");
  }
  function firstOpen() { for (let i = 0; i < LEVELS.length; i++) if (!save.stars[LEVELS[i].id]) return i; return 0; }
  const hudCache = {};
  const setText = (id, v) => { if (hudCache[id] !== v) { hudCache[id] = v; $(id).textContent = v; } };
  function hud() {
    setText("hDeaths", String(S.deaths));
    setText("hCans", (S.cansTotal - S.cans.size) + "/" + S.cansTotal);
    setText("hPaint", Math.min(100, Math.floor((S.painted.size / Math.max(1, S.floorTotal)) * 100)) + "%");
  }
  function showTip(text, sec) { if (!text) return; const t = $("tip"); t.textContent = text; t.classList.add("on"); S.tipT = sec || 3.2; }

  $("bPlay").onclick = () => loadLevel(firstOpen());
  $("bLevels").onclick = openLevels;
  $("bLvBack").onclick = () => setMode("title");
  $("bMenu").onclick = openLevels;
  $("bRestart").onclick = () => { if (S.mode === "play") restart(); };
  $("bNext").onclick = () => loadLevel(S.li + 1);
  $("bAgain").onclick = () => loadLevel(S.li);
  $("bToLevels").onclick = openLevels;

  // ── отрисовка ─────────────────────────────────────────────
  function draw(now) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#07060b"; ctx.fillRect(0, 0, W, H);
    if (!S.lv || S.mode === "title" || S.mode === "levels") { drawAttract(now); return; }
    const T = S.tile;
    let sx = 0, sy = 0;
    if (S.shake > 0) { sx = (Math.random() - 0.5) * S.shake; sy = (Math.random() - 0.5) * S.shake; }
    const OX = S.ox + sx, OY = S.oy - S.camY + sy;
    const bw = S.cols * T, bh = S.rows * T;
    ctx.drawImage(layerStatic, OX, OY, bw, bh);
    ctx.drawImage(layerStains, OX, OY, bw, bh);
    ctx.drawImage(layerPaint, OX, OY, bw, bh);
    const t = now / 1000;
    const P = (fx, fy) => [OX + (fx + 0.5) * T, OY + (fy + 0.5) * T];
    // предметы
    for (let y = 0; y < S.rows; y++) for (let x = 0; x < S.cols; x++) {
      const c = S.grid[y][x];
      if (c === "E") drawExit(...P(x, y), T, t);
      else if (c === "c" && (S.mode === "replay" || S.cans.has(x + "," + y))) drawCan(...P(x, y), T, t + x);
      else if (c === "r" || c === "g" || c === "b") drawBucket(...P(x, y), T, COLORS[c], t + y);
      else if (c === "R" || c === "G" || c === "B") drawGate(...P(x, y), T, COLORS[c.toLowerCase()], S.p && S.p.color === c.toLowerCase(), x, y);
    }
    for (const s of S.saws) drawSaw(...P(s.fx, s.y), T, s.rot);
    // растворитель
    if (S.chase && S.mode === "play") drawGoo(OX, OY + S.chase.y * T, bw, t);
    // призраки повтора
    if (S.mode === "replay") {
      S.ghosts.forEach((g, i) => {
        const q = ghostAt(g, S.replay.t); if (!q) return;
        const [gx, gy] = P(q.x, q.y);
        ctx.globalAlpha = g.final ? 1 : 0.42;
        if (q.end && g.died) { ctx.fillStyle = COLORS.r; ctx.font = `900 ${T * 0.6}px system-ui`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText("✕", gx, gy); }
        else drawBlob(gx, gy, T, g.final ? COLORS[S.p.color] : `hsl(${(i * 47) % 360},90%,65%)`, 0, [0, 1], [0, 0], false, !g.final);
        ctx.globalAlpha = 1;
      });
    } else if (S.p && !S.p.dead) {
      const p = S.p, [px, py] = P(p.fx, p.fy);
      const st = p.moving ? Math.min(1, p.speed / 30) : 0;
      drawBlob(px, py, T, COLORS[p.color], st, [p.dx, p.dy], [p.sq, p.sqDir], p.blink < 0, false, t);
    }
    // частицы
    for (const q of S.particles) {
      const [qx, qy] = P(q.x - 0.5, q.y - 0.5);
      ctx.globalAlpha = Math.max(0, q.life / q.max); ctx.fillStyle = q.col;
      ctx.beginPath(); ctx.arc(qx, qy, q.r * T, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
    if (S.flash > 0) { ctx.fillStyle = `rgba(255,40,70,${S.flash * 0.22})`; ctx.fillRect(0, 0, W, H); }
    // виньетка
    const vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
    vg.addColorStop(0, "rgba(0,0,0,0)"); vg.addColorStop(1, "rgba(0,0,0,.55)");
    ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);
  }
  function drawBlob(x, y, T, col, stretch, dir, sq, blink, ghost, t) {
    const [sqv, sqd] = Array.isArray(sq) ? sq : [0, [0, 1]];
    let ax = 1, ay = 1, ang = 0;
    if (stretch > 0) { ang = Math.atan2(dir[1], dir[0]); ax = 1 + 0.35 * stretch; ay = 1 - 0.22 * stretch; }
    else if (sqv > 0) { ang = Math.atan2(sqd[1], sqd[0]); const w = Math.sin(sqv * 9) * sqv; ax = 1 - 0.38 * w; ay = 1 + 0.3 * w; }
    else if (!RM && t) { const b = Math.sin(t * 3) * 0.035; ax = 1 + b; ay = 1 - b; }
    const r = T * 0.38;
    ctx.save(); ctx.translate(x, y); ctx.rotate(ang); ctx.scale(ax, ay);
    if (!ghost) { ctx.shadowColor = col; ctx.shadowBlur = T * 0.5; }
    ctx.fillStyle = col; ctx.beginPath();
    // клякса — неровный круг
    for (let i = 0; i <= 12; i++) { const a = (i / 12) * Math.PI * 2, rr = r * (1 + Math.sin(a * 3 + (t || 0) * 2) * 0.04); i ? ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr) : ctx.moveTo(rr, 0); }
    ctx.fill(); ctx.shadowBlur = 0;
    ctx.fillStyle = "rgba(255,255,255,.35)"; ctx.beginPath(); ctx.arc(-r * 0.3, -r * 0.35, r * 0.22, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    if (ghost) return;
    // глаза смотрят туда, куда летим
    const ex = dir[0] * T * 0.07, ey = dir[1] * T * 0.07;
    for (const s of [-1, 1]) {
      const gx = x + s * T * 0.13 + ex, gy = y - T * 0.06 + ey;
      ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.ellipse(gx, gy, T * 0.085, blink ? T * 0.015 : T * 0.1, 0, 0, Math.PI * 2); ctx.fill();
      if (!blink) { ctx.fillStyle = "#0b0a10"; ctx.beginPath(); ctx.arc(gx + dir[0] * T * 0.03, gy + dir[1] * T * 0.03, T * 0.045, 0, Math.PI * 2); ctx.fill(); }
    }
  }
  function drawExit(x, y, T, t) {
    const d = district();
    ctx.save(); ctx.translate(x, y);
    if (!RM) ctx.rotate(t * 0.8);
    ctx.shadowColor = d.glow; ctx.shadowBlur = T * 0.6;
    ctx.strokeStyle = d.accent; ctx.lineWidth = T * 0.08;
    const pulse = RM ? 1 : 1 + Math.sin(t * 5) * 0.07;
    ctx.beginPath(); for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2, rr = (i % 2 ? 0.22 : 0.42) * T * pulse; i ? ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr) : ctx.moveTo(rr, 0); } ctx.closePath(); ctx.stroke();
    ctx.restore();
  }
  function drawCan(x, y, T, t) {
    const bob = RM ? 0 : Math.sin(t * 4) * T * 0.05;
    ctx.save(); ctx.translate(x, y + bob); ctx.rotate(-0.2);
    ctx.shadowColor = "rgba(255,255,255,.6)"; ctx.shadowBlur = T * 0.3;
    ctx.fillStyle = "#e9e9f2"; ctx.fillRect(-T * 0.14, -T * 0.18, T * 0.28, T * 0.42);
    ctx.fillStyle = "#ff3bd4"; ctx.fillRect(-T * 0.14, -T * 0.02, T * 0.28, T * 0.12);
    ctx.fillStyle = "#9a9aa8"; ctx.fillRect(-T * 0.09, -T * 0.27, T * 0.18, T * 0.1);
    ctx.fillStyle = "#fff"; ctx.fillRect(-T * 0.03, -T * 0.33, T * 0.06, T * 0.07);
    ctx.restore();
  }
  function drawBucket(x, y, T, col, t) {
    ctx.save(); ctx.translate(x, y);
    ctx.fillStyle = "#2a2833"; ctx.beginPath(); ctx.moveTo(-T * 0.3, -T * 0.18); ctx.lineTo(T * 0.3, -T * 0.18); ctx.lineTo(T * 0.22, T * 0.3); ctx.lineTo(-T * 0.22, T * 0.3); ctx.closePath(); ctx.fill();
    ctx.shadowColor = col; ctx.shadowBlur = T * 0.4; ctx.fillStyle = col;
    ctx.beginPath(); ctx.ellipse(0, -T * 0.18, T * 0.3, T * 0.09, 0, 0, Math.PI * 2); ctx.fill();
    const drip = RM ? 0.5 : (t * 0.7) % 1;
    ctx.fillRect(T * 0.12, -T * 0.16, T * 0.06, T * (0.12 + drip * 0.25));
    ctx.restore();
  }
  function drawGate(x, y, T, col, open, gx, gy) {
    ctx.save(); ctx.translate(x - T / 2, y - T / 2);
    // коридор горизонтальный (стены сверху и снизу) → прутья вертикальные, и наоборот
    const vertical = RULES.isSolid(cell(gx, gy - 1), "#") && RULES.isSolid(cell(gx, gy + 1), "#");
    ctx.globalAlpha = open ? 0.28 : 1;
    ctx.fillStyle = "rgba(10,10,16,.85)"; ctx.fillRect(1, 1, T - 2, T - 2);
    ctx.shadowColor = col; ctx.shadowBlur = open ? 0 : T * 0.35; ctx.fillStyle = col;
    for (let i = 0; i < 4; i++) {
      if (vertical) ctx.fillRect(T * (0.14 + i * 0.22), T * 0.08, T * 0.1, T * 0.84);
      else ctx.fillRect(T * 0.08, T * (0.14 + i * 0.22), T * 0.84, T * 0.1);
    }
    ctx.restore();
  }
  function drawSaw(x, y, T, rot) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(rot);
    ctx.shadowColor = "rgba(255,60,80,.7)"; ctx.shadowBlur = T * 0.3;
    ctx.fillStyle = "#c9cbd6"; ctx.beginPath();
    for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2, rr = (i % 2 ? 0.3 : 0.42) * T; i ? ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr) : ctx.moveTo(rr, 0); }
    ctx.closePath(); ctx.fill(); ctx.shadowBlur = 0;
    ctx.fillStyle = "#ff2a4d"; ctx.beginPath(); ctx.arc(0, 0, T * 0.1, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  function drawGoo(x, y, w, t) {
    const T = S.tile;
    ctx.save();
    const g = ctx.createLinearGradient(0, y, 0, y + T * 4);
    g.addColorStop(0, "rgba(150,255,60,.92)"); g.addColorStop(1, "rgba(40,90,10,.96)");
    ctx.fillStyle = g; ctx.shadowColor = "rgba(160,255,60,.8)"; ctx.shadowBlur = T * 0.6;
    ctx.beginPath(); ctx.moveTo(x, H + 10);
    for (let i = 0; i <= 24; i++) { const px = x + (w * i) / 24; ctx.lineTo(px, y + Math.sin(i * 1.3 + t * 4) * T * 0.12); }
    ctx.lineTo(x + w, H + 10); ctx.closePath(); ctx.fill();
    ctx.shadowBlur = 0; ctx.fillStyle = "rgba(220,255,180,.55)";
    for (let i = 0; i < 7; i++) { const bx = x + w * hash(i, 3, 1), by = y + T * (0.4 + ((t * 0.6 + hash(i, 1, 2)) % 1) * 2); ctx.beginPath(); ctx.arc(bx, by, T * 0.06, 0, Math.PI * 2); ctx.fill(); }
    ctx.restore();
  }
  // фон меню: летающие кляксы
  const attract = Array.from({ length: 14 }, (_, i) => ({ x: Math.random(), y: Math.random(), vx: (Math.random() - 0.5) * 0.05, vy: (Math.random() - 0.5) * 0.05, c: Object.values(COLORS)[i % 4] }));
  function drawAttract(now) {
    const t = now / 1000;
    for (const a of attract) {
      if (!RM) { a.x = (a.x + a.vx / 60 + 1) % 1; a.y = (a.y + a.vy / 60 + 1) % 1; }
      ctx.globalAlpha = 0.18; drawBlob(a.x * W, a.y * H, 60, a.c, 0, [0, 1], [0, [0, 1]], false, true, t + a.x * 9); ctx.globalAlpha = 1;
    }
  }

  // ── цикл ──────────────────────────────────────────────────
  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    update(dt); draw(now);
    requestAnimationFrame(frame);
  }
  window.addEventListener("resize", resize);
  resize();
  requestAnimationFrame(frame);

  // для бота: прокрутить рывок вперёд и проверить, не заденет ли пила
  function sawSafe(dir) {
    const p = S.p, [dx, dy] = DIRS[dir];
    const r = RULES.dash(cell, p.x, p.y, p.color, dx, dy);
    if (!r.moved || !S.saws.length) return true;
    const saws = S.saws.map((s) => ({ fx: s.fx, y: s.y, dir: s.dir, sp: s.sp }));
    let fx = p.x, fy = p.y, sp = 14, pi = 0;
    const h = 1 / 240;
    for (let t = 0; t < 3 && pi < r.cells.length; t += h) {
      for (const s of saws) { const nx = s.fx + s.dir * s.sp * h; const ahead = Math.floor(nx + 0.5 + s.dir * 0.5); if (RULES.isSolid(cell(ahead, s.y), "#")) s.dir *= -1; else s.fx = nx; }
      sp = Math.min(36, sp + 140 * h);
      let dist = sp * h;
      while (dist > 0 && pi < r.cells.length) { const [tx, ty] = r.cells[pi]; const len = Math.abs(tx - fx) + Math.abs(ty - fy); if (len <= dist) { fx = tx; fy = ty; dist -= len; pi++; } else { fx += Math.sign(tx - fx) * dist; fy += Math.sign(ty - fy) * dist; dist = 0; } }
      for (const s of saws) if (Math.hypot(s.fx - fx, s.y - fy) < 0.95) return false;
    }
    return true;
  }
  if (DEBUG) window.__tag = { state: S, go: (n) => loadLevel(n - 1), win: () => win(), dash: (d) => input(d), sawSafe, levels: LEVELS };
})();
