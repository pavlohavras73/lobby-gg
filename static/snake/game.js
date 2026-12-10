/* Змейка 2.0 — классика с бонусами и комбо, кампания из 30 лабиринтов, забег дня, скины.
 * Карты: static/snake/levels.js (SnakeMaps). Тексты: window.SNAKE_UI (в snake.html).
 * Отладка: ?debug=1 → window.__snake { G(), step(n), turn(dx,dy), food(x,y), start(mode, lvl), win(), kill() } — ничего не сохраняется.
 * Совместимость со старыми тестами: глобальные LANG, t(), startGame(), restart(), gameOver(), score/best/dead, элемент #best.
 */
(function () {
  "use strict";
  const MAPS = window.SnakeMaps;
  const C = MAPS.C, R = MAPS.R;
  const UIALL = window.SNAKE_UI;
  let LANG = "ru";
  try { LANG = localStorage.getItem("jg_lang") || "ru"; } catch (_) {}
  if (!UIALL[LANG]) LANG = "ru";
  const UI = UIALL[LANG];
  const fmt = (s, o) => String(s).replace(/\{(\w+)\}/g, (_, k) => (o[k] !== undefined ? o[k] : ""));
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
  const DEBUG = /[?&]debug=1/.test(location.search);
  const isRM = () => !!((window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches) || document.documentElement.classList.contains("rm"));
  const finePtr = !!(window.matchMedia && matchMedia("(pointer: fine)").matches);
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
  const SAVE_KEY = "snake2_v1";
  let save = { skin: "neon", dpad: !finePtr, diff: "norm", apples: 0, camp: {}, daily: {} };
  try { save = Object.assign(save, JSON.parse(localStorage.getItem(SAVE_KEY) || "{}")); } catch (_) {}
  if (!save.camp || typeof save.camp !== "object") save.camp = {};
  if (!save.daily || typeof save.daily !== "object") save.daily = {};
  try { const old = localStorage.getItem("snake_dpad"); if (old !== null && save.dpadSet !== 1) { save.dpad = old !== "0"; save.dpadSet = 1; } } catch (_) {}
  const persist = () => { if (DEBUG) return; try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (_) {} };
  let best = +(localStorage.getItem("jg_best_snake") || localStorage.getItem("snake_best") || 0) || 0;
  const isAuth = () => { try { return !!localStorage.getItem("jg_auth_user"); } catch (_) { return false; } };
  async function pullServer() {
    if (DEBUG || !isAuth()) return;
    try {
      const r = await fetch("/games/progress?game=snake", { credentials: "include" });
      if (r.status === 401) { try { localStorage.removeItem("jg_auth_user"); } catch (_) {} return; }
      if (!r.ok) return;
      const d = await r.json();
      let changed = false;
      for (const [k, v] of Object.entries((d && d.levels) || {})) {
        const i = Number(k) - 1;
        if (i >= 0 && i < MAPS.LEVELS && (save.camp[i] || 0) < v) { save.camp[i] = v; changed = true; }
      }
      if (changed) { persist(); if ($("home").classList.contains("on")) renderHome(); }
    } catch (e) { console.warn("[snake] progress sync failed", e); }
  }
  function pushServer(i, stars) {
    if (DEBUG || !isAuth()) return;
    fetch("/games/progress", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ game: "snake", level: i + 1, stars }) })
      .catch((e) => console.warn("[snake] progress save failed", e));
  }

  // ── звук и вибрация ───────────────────────────────────────
  const tone = (f, type, d, v, f2) => { try { if (window.sfx && sfx.playTone) sfx.playTone(f, type, d, v, f2); } catch (_) {} };
  const buzz = (p) => { try { if (window.ArcadeFX && ArcadeFX.vibrate) ArcadeFX.vibrate(p); } catch (_) {} };
  const fx = () => (window.ArcadeFX && !isRM() ? ArcadeFX : null);

  // ── скины ─────────────────────────────────────────────────
  const hsl = (h, s, l) => `hsl(${h | 0},${s | 0}%,${l | 0}%)`;
  const SKINS = [
    { id: "neon", need: 0, glow: "#34d399", col: (i, n) => { const r = n > 1 ? i / (n - 1) : 0; return hsl(150 + r * 45, 85, 56 - r * 16); } },
    { id: "acid", need: 50, glow: "#c6ff3d", col: (i, n) => { const r = n > 1 ? i / (n - 1) : 0; return i % 4 === 2 ? "#1f2a05" : hsl(78 - r * 22, 100, 58 - r * 8); } },
    { id: "sunset", need: 150, glow: "#ff2e63", col: (i, n) => { const r = n > 1 ? i / (n - 1) : 0; return hsl(340 + r * 50, 95, 60 - r * 6); } },
    { id: "ice", need: 300, glow: "#3de2ff", col: (i, n) => { const r = n > 1 ? i / (n - 1) : 0; return i % 5 === 0 ? "#ffffff" : hsl(188 + r * 30, 90, 72 - r * 18); } },
    { id: "gold", need: 500, glow: "#ffd23f", col: (i) => (i % 4 < 2 ? "#ffd23f" : "#d18b00") },
    { id: "graffiti", need: 800, glow: "#ff2e63", col: (i) => ["#ff2e63", "#3de2ff", "#c6ff3d", "#ffd23f"][Math.floor(i / 3) % 4] },
    { id: "rainbow", need: 1200, glow: "#b26bff", col: (i, n, now) => hsl((i * 14 - now * 0.12) % 360 + 360, 95, 60) },
    { id: "lava", need: 2000, glow: "#ff6a00", col: (i, n, now) => (i % 3 === 0 ? hsl(22 + 10 * Math.sin(now / 180 + i), 100, 52 + 8 * Math.sin(now / 260 + i * 0.7)) : "#5b0d05") },
  ];
  const skinById = (id) => SKINS.find((s) => s.id === id) || SKINS[0];
  const skinOpen = (s) => save.apples >= s.need || DEBUG;
  if (!skinOpen(skinById(save.skin))) save.skin = "neon";

  // ── бонусы ────────────────────────────────────────────────
  const PU = {
    magnet: { ico: "🧲", col: "#3de2ff", dur: 70 },
    ghost: { ico: "👻", col: "#b26bff", dur: 60 },
    slow: { ico: "🐢", col: "#c6ff3d", dur: 60 },
    x2: { ico: "✖2", col: "#ffd23f", dur: 80 },
    cut: { ico: "✂️", col: "#ff2e63", dur: 0 },
  };
  const PU_KEYS = Object.keys(PU);
  const DIFF = { chill: 150, norm: 118, turbo: 88 };
  const COMBO_WIN = 22; // тиков между яблоками, чтобы комбо не сгорело
  const multOf = (combo) => Math.min(4, 1 + Math.floor((Math.max(1, combo) - 1) / 3)); // x2 с 4-го яблока подряд, x3 с 7-го, x4 с 10-го

  // ── холст и раскладка ─────────────────────────────────────
  const cv = $("cv"), ctx = cv.getContext("2d", { alpha: false });
  let W = 0, H = 0, dpr = 1, cell = 20, bx = 0, by = 0;
  let bgLayer = null, bgFor = null;
  let appleSpr = null;

  function layout() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth; H = window.innerHeight;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    const hud = ($("hud") && $("hud").getBoundingClientRect().height) || 64;
    const top = Math.max(hud + 6, 70);
    const land = W > H * 1.15 && W >= 700; // альбом: крестовина справа от поля, снизу место не нужно
    document.body.classList.toggle("land", land);
    const dpadOn = save.dpad && !land && document.body.classList.contains("playing");
    const bottom = dpadOn ? Math.min(210, H * 0.27) : 18;
    document.body.classList.toggle("dpad", !!save.dpad);
    cell = Math.max(8, Math.floor(Math.min((W - 16) / C, (H - top - bottom - 8) / R)));
    bx = Math.round((W - cell * C) / 2);
    by = Math.round(top + Math.max(0, (H - top - bottom - cell * R) / 2));
    bgFor = null;
    buildApple();
    requestDraw();
  }

  function buildApple() {
    const s = Math.max(24, Math.round(cell * 2 * dpr));
    appleSpr = document.createElement("canvas");
    appleSpr.width = appleSpr.height = s;
    const a = appleSpr.getContext("2d");
    const cx = s / 2, cy = s * 0.54, r = s * 0.27;
    const glow = a.createRadialGradient(cx, cy, r * 0.4, cx, cy, s * 0.5);
    glow.addColorStop(0, "rgba(255,46,99,.45)"); glow.addColorStop(1, "rgba(255,46,99,0)");
    a.fillStyle = glow; a.fillRect(0, 0, s, s);
    const g = a.createRadialGradient(cx - r * 0.35, cy - r * 0.35, r * 0.1, cx, cy, r);
    g.addColorStop(0, "#ff8aa0"); g.addColorStop(0.55, "#ff2e4d"); g.addColorStop(1, "#a3102a");
    a.fillStyle = g; a.beginPath(); a.arc(cx, cy, r, 0, 7); a.fill();
    a.fillStyle = "rgba(255,255,255,.5)"; a.beginPath(); a.ellipse(cx - r * 0.35, cy - r * 0.35, r * 0.24, r * 0.13, -0.6, 0, 7); a.fill();
    a.strokeStyle = "#6b3410"; a.lineWidth = Math.max(1.5, s * 0.045); a.lineCap = "round";
    a.beginPath(); a.moveTo(cx, cy - r * 0.85); a.quadraticCurveTo(cx + r * 0.1, cy - r * 1.3, cx + r * 0.3, cy - r * 1.35); a.stroke();
    a.fillStyle = "#c6ff3d"; a.beginPath(); a.ellipse(cx + r * 0.42, cy - r * 1.08, r * 0.3, r * 0.14, -0.5, 0, 7); a.fill();
  }

  // тема поля: цвет неона зависит от режима/уровня
  function themeOf(g) {
    if (!g) return { hue: 150 };
    if (g.mode === "campaign") return { hue: [150, 190, 280, 330, 40, 100][Math.floor(g.lvl / 5) % 6] };
    if (g.mode === "daily") return { hue: 45 };
    return { hue: 175 };
  }

  function buildBg(g) {
    const key = [W, H, dpr, cell, g ? g.mode : "", g ? g.lvl : "", g && g.map ? g.map.wrap : ""].join("|");
    if (bgFor === key && bgLayer) return;
    bgFor = key;
    bgLayer = document.createElement("canvas");
    bgLayer.width = cv.width; bgLayer.height = cv.height;
    const b = bgLayer.getContext("2d");
    b.setTransform(dpr, 0, 0, dpr, 0, 0);
    const th = themeOf(g);
    b.fillStyle = "#07070c"; b.fillRect(0, 0, W, H);
    let gr = b.createRadialGradient(W * 0.5, H * 1.05, 10, W * 0.5, H * 1.05, H * 0.8);
    gr.addColorStop(0, `hsla(${th.hue},90%,50%,.16)`); gr.addColorStop(1, "rgba(0,0,0,0)");
    b.fillStyle = gr; b.fillRect(0, 0, W, H);
    gr = b.createRadialGradient(W * 0.9, 0, 10, W * 0.9, 0, H * 0.5);
    gr.addColorStop(0, "rgba(255,46,99,.12)"); gr.addColorStop(1, "rgba(0,0,0,0)");
    b.fillStyle = gr; b.fillRect(0, 0, W, H);
    const PW = cell * C, PH = cell * R;
    // пол поля
    b.fillStyle = "rgba(10,12,22,.92)";
    roundRect(b, bx - 4, by - 4, PW + 8, PH + 8, 14); b.fill();
    // граффити-надпись на полу
    b.save();
    b.beginPath(); b.rect(bx, by, PW, PH); b.clip();
    b.translate(bx + PW / 2, by + PH / 2); b.rotate(-0.32);
    b.font = `1000 ${Math.round(PW * 0.42)}px system-ui, sans-serif`;
    b.textAlign = "center"; b.textBaseline = "middle";
    const tag = g && g.mode === "campaign" ? String(g.lvl + 1) : g && g.mode === "daily" ? UI.daily_tag : UI.logo;
    b.fillStyle = `hsla(${th.hue},90%,60%,.055)`;
    b.fillText(tag, 0, 0);
    b.lineWidth = 2; b.strokeStyle = `hsla(${th.hue},90%,65%,.07)`; b.strokeText(tag, 0, 0);
    b.restore();
    // сетка
    b.strokeStyle = "rgba(255,255,255,.045)"; b.lineWidth = 1; b.beginPath();
    for (let i = 1; i < C; i++) { const x = Math.round(bx + i * cell) + 0.5; b.moveTo(x, by); b.lineTo(x, by + PH); }
    for (let j = 1; j < R; j++) { const y = Math.round(by + j * cell) + 0.5; b.moveTo(bx, y); b.lineTo(bx + PW, y); }
    b.stroke();
    // точки на пересечениях
    b.fillStyle = `hsla(${th.hue},90%,70%,.14)`;
    for (let i = 0; i <= C; i += 2) for (let j = 0; j <= R; j += 2) b.fillRect(bx + i * cell - 1, by + j * cell - 1, 2, 2);
    // стены
    const m = g && g.map;
    if (m) {
      const wall = (x, y) => { if (m.wrap) { x = (x + C) % C; y = (y + R) % R; } else if (x < 0 || y < 0 || x >= C || y >= R) return true; return m.w[y * C + x] === 1; };
      for (let y = 0; y < R; y++) for (let x = 0; x < C; x++) {
        if (!m.w[y * C + x]) continue;
        const px = bx + x * cell, py = by + y * cell;
        const gg = b.createLinearGradient(px, py, px, py + cell);
        gg.addColorStop(0, `hsl(${th.hue},45%,20%)`); gg.addColorStop(1, `hsl(${th.hue},50%,11%)`);
        b.fillStyle = gg; b.fillRect(px, py, cell, cell);
        // кирпичный шов
        b.fillStyle = "rgba(0,0,0,.25)"; b.fillRect(px, py + cell / 2 - 0.5, cell, 1);
        b.fillRect(px + ((y % 2) ? cell * 0.25 : cell * 0.75), py, 1, cell / 2); b.fillRect(px + ((y % 2) ? cell * 0.75 : cell * 0.25), py + cell / 2, 1, cell / 2);
      }
      // неоновый контур по внешним краям стен
      for (const pass of [0, 1]) {
        b.strokeStyle = pass ? `hsl(${th.hue},100%,70%)` : `hsla(${th.hue},100%,60%,.25)`;
        b.lineWidth = pass ? 1.6 : 6; b.lineCap = "round";
        b.beginPath();
        for (let y = 0; y < R; y++) for (let x = 0; x < C; x++) {
          if (!m.w[y * C + x]) continue;
          const px = bx + x * cell, py = by + y * cell;
          if (!wall(x, y - 1) || y === 0) { b.moveTo(px, py); b.lineTo(px + cell, py); }
          if (!wall(x, y + 1) || y === R - 1) { b.moveTo(px, py + cell); b.lineTo(px + cell, py + cell); }
          if (!wall(x - 1, y) || x === 0) { b.moveTo(px, py); b.lineTo(px, py + cell); }
          if (!wall(x + 1, y) || x === C - 1) { b.moveTo(px + cell, py); b.lineTo(px + cell, py + cell); }
        }
        b.stroke();
      }
      if (m.wrap) { // края-порталы: пунктир
        b.setLineDash([cell * 0.5, cell * 0.5]); b.lineWidth = 2; b.strokeStyle = `hsla(${th.hue},100%,65%,.55)`;
        b.strokeRect(bx - 1, by - 1, PW + 2, PH + 2); b.setLineDash([]);
      }
    }
    // виньетка
    const vg = b.createRadialGradient(bx + PW / 2, by + PH / 2, Math.min(PW, PH) * 0.35, bx + PW / 2, by + PH / 2, Math.max(PW, PH) * 0.75);
    vg.addColorStop(0, "rgba(0,0,0,0)"); vg.addColorStop(1, "rgba(0,0,0,.35)");
    b.fillStyle = vg; b.fillRect(bx, by, PW, PH);
  }

  function roundRect(c, x, y, w, h, r) {
    c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  }

  // ── состояние партии ──────────────────────────────────────
  let G = null;      // текущая партия (или демо на главном экране)
  let demo = null;   // демо-партия для фона меню

  function todayNum() { const d = new Date(); return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000); }
  function todayKey() { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }

  function newGame(mode, lvl) {
    let map, rnd = Math.random, tick;
    if (mode === "campaign") { map = MAPS.level(lvl); tick = map.tick; }
    else if (mode === "daily") { map = MAPS.daily(todayNum()); rnd = MAPS.rngOf(todayNum() * 7 + 3); tick = DIFF.norm; }
    else if (mode === "demo") { map = { wrap: true, w: new Uint8Array(C * R), free: C * R }; tick = 95; }
    else { mode = "classic"; map = { wrap: true, w: new Uint8Array(C * R), free: C * R }; tick = DIFF[save.diff] || DIFF.norm; }
    const s = MAPS.START;
    const g = {
      mode, lvl: lvl | 0, map, rnd, baseTick: tick, tickMs: tick,
      snake: [{ x: s.x, y: s.y }, { x: s.x, y: s.y + 1 }, { x: s.x, y: s.y + 2 }],
      prev: null, dir: { x: 0, y: -1 }, pdir: { x: 0, y: -1 }, dq: [],
      food: null, gold: null, pu: null, act: { magnet: 0, ghost: 0, slow: 0, x2: 0 },
      score: 0, apples: 0, combo: 0, maxCombo: 0, lastEat: -999, ticks: 0,
      goldSeen: 0, goldGot: 0, lumps: [], ripples: [], waiting: mode !== "demo", lastTick: 0,
      dead: false, dying: null, won: false, over: false, paused: false, t0: 0,
    };
    g.prev = g.snake.map((p) => ({ x: p.x, y: p.y }));
    placeFood(g);
    return g;
  }

  const wallAt = (g, x, y) => {
    if (g.map.wrap) { x = (x + C) % C; y = (y + R) % R; }
    else if (x < 0 || y < 0 || x >= C || y >= R) return true;
    return g.map.w[y * C + x] === 1;
  };
  const onSnake = (g, x, y, skipTail) => {
    const n = g.snake.length - (skipTail ? 1 : 0);
    for (let i = 0; i < n; i++) if (g.snake[i].x === x && g.snake[i].y === y) return true;
    return false;
  };
  const itemAt = (g, x, y) => (g.food && g.food.x === x && g.food.y === y) || (g.gold && g.gold.x === x && g.gold.y === y) || (g.pu && g.pu.x === x && g.pu.y === y);
  const wd = (a, b, n) => { const d = Math.abs(a - b); return Math.min(d, n - d); };

  function freeCell(g, minDist) {
    const h = g.snake[0];
    for (let tries = 0; tries < 400; tries++) {
      const x = Math.floor(g.rnd() * C), y = Math.floor(g.rnd() * R);
      if (wallAt(g, x, y) || onSnake(g, x, y) || itemAt(g, x, y)) continue;
      const d = g.map.wrap ? wd(x, h.x, C) + wd(y, h.y, R) : Math.abs(x - h.x) + Math.abs(y - h.y);
      if (tries < 300 && d < minDist) continue;
      return { x, y };
    }
    for (let y = 0; y < R; y++) for (let x = 0; x < C; x++) if (!wallAt(g, x, y) && !onSnake(g, x, y) && !itemAt(g, x, y)) return { x, y };
    return null;
  }
  function placeFood(g) { const p = freeCell(g, 3); g.food = p ? { x: p.x, y: p.y, born: performance.now() } : null; }
  function spawnGold(g) { const p = freeCell(g, 4); if (p) g.gold = { x: p.x, y: p.y, ttl: 75, max: 75, born: performance.now() }; }
  function spawnPU(g) {
    const p = freeCell(g, 4); if (!p) return;
    let type = PU_KEYS[Math.floor(g.rnd() * PU_KEYS.length)];
    if (type === "cut" && g.snake.length < 12) type = "magnet";
    g.pu = { x: p.x, y: p.y, type, ttl: 90, max: 90, born: performance.now() };
  }

  // ── шаг игры ──────────────────────────────────────────────
  function step(g) {
    if (g.dead || g.won) return;
    g.ticks++;
    if (g.dq.length) g.dir = g.dq.shift();
    g.prev = g.snake.map((p) => ({ x: p.x, y: p.y }));
    g.pdirStep = g.pdir; g.pdir = g.dir;
    const h = g.snake[0];
    let nx = h.x + g.dir.x, ny = h.y + g.dir.y;
    if (g.map.wrap) { nx = (nx + C) % C; ny = (ny + R) % R; }
    if (wallAt(g, nx, ny)) return die(g, "wall");
    const eat = g.food && g.food.x === nx && g.food.y === ny;
    const eatGold = g.gold && g.gold.x === nx && g.gold.y === ny;
    const eatPU = g.pu && g.pu.x === nx && g.pu.y === ny;
    if (!g.act.ghost && onSnake(g, nx, ny, !eat)) return die(g, "self");
    g.snake.unshift({ x: nx, y: ny });
    if (!eat) g.snake.pop();
    for (const l of g.lumps) l.k += 1;
    g.lumps = g.lumps.filter((l) => l.k < g.snake.length + 2);
    for (const k of Object.keys(g.act)) if (g.act[k] > 0) g.act[k]--;
    if (g.gold && --g.gold.ttl <= 0) g.gold = null;
    if (g.pu && --g.pu.ttl <= 0) g.pu = null;

    if (eat) onApple(g, nx, ny);
    if (eatGold) onGold(g, nx, ny);
    if (eatPU) onPU(g, nx, ny);
    // кампания: 3 золотые звезды на 1/4, 2/4 и 3/4 цели; следующая — как только освободилось место
    if (g.mode === "campaign" && !g.gold && g.goldSeen < 3 && g.apples >= Math.floor((g.map.goal * (g.goldSeen + 1)) / 4)) { g.goldSeen++; spawnGold(g); }

    // магнит тянет яблоко к голове
    if (g.act.magnet > 0 && g.food) {
      const f = g.food, H = g.snake[0];
      let dx = H.x - f.x, dy = H.y - f.y;
      if (g.map.wrap) { if (dx > C / 2) dx -= C; if (dx < -C / 2) dx += C; if (dy > R / 2) dy -= R; if (dy < -R / 2) dy += R; }
      if (Math.abs(dx) + Math.abs(dy) <= 7 && Math.abs(dx) + Math.abs(dy) > 1) {
        const sx = Math.abs(dx) >= Math.abs(dy) ? Math.sign(dx) : 0, sy = sx ? 0 : Math.sign(dy);
        let tx = f.x + sx, ty = f.y + sy;
        if (g.map.wrap) { tx = (tx + C) % C; ty = (ty + R) % R; }
        if (!wallAt(g, tx, ty) && !onSnake(g, tx, ty) && !itemAt(g, tx, ty)) { f.x = tx; f.y = ty; }
      }
    }
    // скорость: классика разгоняется, замедление тормозит
    const ramp = g.mode === "campaign" ? Math.max(0.85, 1 - g.apples * 0.006) : Math.max(0.58, 1 - g.apples * 0.009);
    g.tickMs = g.baseTick * ramp * (g.act.slow > 0 ? 1.65 : 1);
    if (g.mode === "demo") return;
    if (g.mode === "campaign" && g.apples >= g.map.goal) winLevel(g);
    hudDirty = true;
  }

  const cellPx = (x, y) => ({ x: bx + (x + 0.5) * cell, y: by + (y + 0.5) * cell });

  function onApple(g, x, y) {
    g.apples++;
    if (g.ticks - g.lastEat <= COMBO_WIN) g.combo++; else g.combo = 1;
    g.lastEat = g.ticks;
    g.maxCombo = Math.max(g.maxCombo, g.combo);
    const mult = multOf(g.combo);
    const pts = mult * (g.act.x2 > 0 ? 2 : 1);
    g.score += pts;
    g.lumps.push({ k: 0 });
    g.ripples.push({ x, y, t0: performance.now(), col: "#ff2e63" });
    placeFood(g);
    if (g.mode === "demo") return;
    const p = cellPx(x, y), f = fx();
    if (f) {
      f.burst(p.x, p.y, { canvas: cv, count: 12 + mult * 3, speed: 170, size: 3.5, colors: ["#ff2e63", "#c6ff3d", "#ffd23f"], shape: "spark" });
      f.floatText(p.x, p.y - 10, "+" + pts + (mult > 1 ? "  x" + mult : ""), { canvas: cv, color: mult > 1 ? "#ffd23f" : "#c6ff3d", size: 14 + mult * 2 });
    }
    tone(392 * Math.pow(2, Math.min(g.combo - 1, 14) / 12), "triangle", 0.09, 0.16);
    buzz(8);
    if (g.combo >= 4 && (g.combo - 1) % 3 === 0 && mult > 1) toastMsg(fmt(UI.combo, { n: mult }), 900);
    save.apples++;
    if (g.mode !== "campaign") {
      if (!g.gold && g.apples % 5 === 0) spawnGold(g);
      if (!g.pu && g.apples >= 4 && g.apples % 6 === 4) spawnPU(g);
    }
  }

  function onGold(g, x, y) {
    const pts = 5 * (g.act.x2 > 0 ? 2 : 1);
    g.score += pts; g.goldGot++; g.gold = null;
    g.ripples.push({ x, y, t0: performance.now(), col: "#ffd23f" });
    if (g.mode === "demo") return;
    const p = cellPx(x, y), f = fx();
    if (f) {
      f.burst(p.x, p.y, { canvas: cv, count: 26, speed: 230, size: 4, colors: ["#ffd23f", "#fff3b0", "#ffffff"], shape: "spark" });
      f.floatText(p.x, p.y - 10, "+" + pts + " ★", { canvas: cv, color: "#ffd23f", size: 19 });
    }
    tone(660, "square", 0.08, 0.12); setTimeout(() => tone(990, "square", 0.12, 0.12), 80);
    buzz([10, 20, 10]);
  }

  function onPU(g, x, y) {
    const type = g.pu.type; g.pu = null;
    g.ripples.push({ x, y, t0: performance.now(), col: PU[type].col });
    if (type === "cut") {
      const cutN = Math.floor(g.snake.length / 3);
      const cut = g.snake.splice(g.snake.length - cutN, cutN);
      g.score += Math.ceil(cutN / 2);
      const f = fx();
      if (f) cut.forEach((s, i) => { if (i % 2 === 0) { const p = cellPx(s.x, s.y); f.burst(p.x, p.y, { canvas: cv, count: 6, speed: 120, size: 3, colors: [skinById(save.skin).glow, "#fff"], shape: "spark" }); } });
    } else g.act[type] = PU[type].dur;
    if (g.mode === "demo") return;
    toastMsg(PU[type].ico + " " + UI["pu_" + type], 1300);
    tone(520, "sine", 0.18, 0.14, 1040);
    buzz(15);
  }

  function die(g, why) {
    g.dead = true;
    g.dying = { t0: performance.now(), why, popped: 0 };
    if (g.mode === "demo") return;
    tone(220, "sawtooth", 0.4, 0.16, 55);
    buzz([30, 20, 40]);
    const f = fx();
    if (f) { f.shake(cv, 9, 360); f.flash("#ff2e63", 0.25, 200); }
    persist();
    syncCompat();
  }

  function winLevel(g) {
    g.won = true; g.over = true;
    const stars = 1 + (g.goldGot >= 2 ? 1 : 0) + (g.goldGot >= 3 ? 1 : 0);
    const prevStars = save.camp[g.lvl] || 0;
    if (stars > prevStars) { save.camp[g.lvl] = stars; pushServer(g.lvl, stars); }
    persist();
    tone(523, "triangle", 0.12, 0.16); setTimeout(() => tone(659, "triangle", 0.12, 0.16), 110); setTimeout(() => tone(784, "triangle", 0.22, 0.18), 220);
    buzz([20, 30, 20]);
    const f = fx();
    if (f) { const p = cellPx(g.snake[0].x, g.snake[0].y); f.burst(p.x, p.y, { canvas: cv, count: 40, speed: 260, size: 4, colors: ["#c6ff3d", "#ffd23f", "#3de2ff"], shape: "spark" }); }
    setTimeout(() => { if (G === g) showResult(g, stars); }, isRM() ? 50 : 650);
  }

  // ── рисование ─────────────────────────────────────────────
  let raf = 0;
  function requestDraw() { if (!raf) raf = requestAnimationFrame(frame); }

  function frame(now) {
    raf = 0;
    const g = playing() ? G : demo;
    if (g && !g.paused && !g.waiting && !g.dead && !g.won) {
      if (!g.lastTick || now - g.lastTick > 600) g.lastTick = now;
      let guard = 0;
      while (now - g.lastTick >= g.tickMs && guard++ < 4) {
        if (g.mode === "demo") demoSteer(g);
        step(g);
        g.lastTick += g.tickMs;
        if (g.dead || g.won) break;
      }
    }
    if (g && g.mode === "demo" && g.dead && now - g.dying.t0 > 900) { demo = newGame("demo"); demo.lastTick = now; }
    draw(g, now);
    if (hudDirty && playing()) renderHud();
    if (g && g.dying && g.mode !== "demo") deathAnim(g, now);
    const homeAnim = !playing() && $("home").classList.contains("on") && !isRM() && !document.hidden;
    if ((playing() && G && !G.paused && !G.over) || homeAnim || (g && g.ripples.length)) requestDraw();
  }

  function interp(g, now) {
    const t = g.dead || g.won || g.waiting ? 1 : Math.min(1, Math.max(0, (now - g.lastTick) / g.tickMs));
    const pts = [];
    for (let i = 0; i < g.snake.length; i++) {
      const c = g.snake[i], p = g.prev[i] || g.prev[g.prev.length - 1] || c;
      let dx = c.x - p.x, dy = c.y - p.y;
      if (dx > 1) dx -= C; if (dx < -1) dx += C; if (dy > 1) dy -= R; if (dy < -1) dy += R;
      let x = p.x + dx * t, y = p.y + dy * t;
      if (i > 0) { // разворачиваем через край, чтобы тело было непрерывным
        const q = pts[i - 1];
        while (x - q.x > C / 2) x -= C; while (q.x - x > C / 2) x += C;
        while (y - q.y > R / 2) y -= R; while (q.y - y > R / 2) y += R;
      }
      pts.push({ x, y });
    }
    return { pts, t };
  }

  function draw(g, now) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    buildBg(g);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(bgLayer, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!g) return;
    const PW = cell * C, PH = cell * R;
    ctx.save();
    ctx.beginPath(); ctx.rect(bx, by, PW, PH); ctx.clip();
    // волны от съеденного
    g.ripples = g.ripples.filter((r) => now - r.t0 < 650);
    for (const r of g.ripples) {
      const k = (now - r.t0) / 650, p = cellPx(r.x, r.y);
      ctx.globalAlpha = 0.55 * (1 - k); ctx.strokeStyle = r.col; ctx.lineWidth = 1 + 3 * (1 - k);
      ctx.beginPath(); ctx.arc(p.x, p.y, cell * (0.6 + 5.5 * k), 0, 7); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    drawItems(g, now);
    const { pts, t } = interp(g, now);
    const popped = g.dying ? g.dying.popped : 0;
    if (popped < pts.length) {
      const offs = [[0, 0]];
      if (g.map.wrap) {
        let mnx = 1e9, mxx = -1e9, mny = 1e9, mxy = -1e9;
        for (const p of pts) { if (p.x < mnx) mnx = p.x; if (p.x > mxx) mxx = p.x; if (p.y < mny) mny = p.y; if (p.y > mxy) mxy = p.y; }
        const ox = [0]; if (mnx < 0.6) ox.push(C); if (mxx > C - 1.6) ox.push(-C);
        const oy = [0]; if (mny < 0.6) oy.push(R); if (mxy > R - 1.6) oy.push(-R);
        offs.length = 0; for (const a of ox) for (const b of oy) offs.push([a, b]);
      }
      for (const [ox, oy] of offs) drawSnake(g, pts, t, now, ox, oy, popped);
    }
    ctx.restore();
    // ожидание первого свайпа
    if (g.waiting && g.mode !== "demo") {
      const h = cellPx(g.snake[0].x, g.snake[0].y);
      const a = 0.55 + 0.45 * Math.sin(now / 220);
      ctx.strokeStyle = `rgba(198,255,61,${a})`; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(h.x, h.y, cell * (0.9 + 0.15 * Math.sin(now / 220)), 0, 7); ctx.stroke();
    }
  }

  function drawItems(g, now) {
    if (g.food && appleSpr) {
      const p = cellPx(g.food.x, g.food.y);
      const age = Math.min(1, (now - g.food.born) / 260);
      const pop = isRM() ? 1 : 1 + 0.7 * Math.pow(1 - age, 2) * Math.sin(age * 9) * (age < 1 ? 1 : 0);
      const s = cell * 2 * (age < 1 ? Math.max(0.2, age) * pop : 1 + 0.07 * Math.sin(now / 150));
      ctx.drawImage(appleSpr, p.x - s / 2, p.y - s * 0.54, s, s);
    }
    if (g.gold) {
      const p = cellPx(g.gold.x, g.gold.y), rem = g.gold.ttl / g.gold.max;
      const blink = rem < 0.25 && Math.floor(now / 120) % 2 === 0;
      ctx.strokeStyle = "#ffd23f"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(p.x, p.y, cell * 0.68, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * rem); ctx.stroke();
      if (!blink) {
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(now * 0.002); ctx.scale(1 + 0.12 * Math.sin(now / 110), 1 + 0.12 * Math.sin(now / 110));
        const gr = ctx.createRadialGradient(0, 0, 1, 0, 0, cell * 0.9);
        gr.addColorStop(0, "rgba(255,210,63,.5)"); gr.addColorStop(1, "rgba(255,210,63,0)");
        ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(0, 0, cell * 0.9, 0, 7); ctx.fill();
        star(ctx, cell * 0.56, cell * 0.24, "#ffd23f", "#fff3b0");
        ctx.restore();
      }
    }
    if (g.pu) {
      const p = cellPx(g.pu.x, g.pu.y), d = PU[g.pu.type], rem = g.pu.ttl / g.pu.max;
      const blink = rem < 0.25 && Math.floor(now / 120) % 2 === 0;
      const bob = Math.sin(now / 200) * cell * 0.08;
      ctx.strokeStyle = d.col; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(p.x, p.y, cell * 0.72, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * rem); ctx.stroke();
      if (!blink) {
        const gr = ctx.createRadialGradient(p.x, p.y + bob, 1, p.x, p.y + bob, cell * 0.55);
        gr.addColorStop(0, "rgba(255,255,255,.9)"); gr.addColorStop(0.35, d.col); gr.addColorStop(1, "rgba(0,0,0,.2)");
        ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(p.x, p.y + bob, cell * 0.6, 0, 7); ctx.fill();
        ctx.font = `1000 ${Math.round(cell * 0.72)}px system-ui, "Noto Color Emoji", sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillStyle = "#0a0a10"; ctx.fillText(d.ico, p.x, p.y + bob + 1);
      }
    }
  }

  function star(c, ro, ri, fill, stroke) {
    c.beginPath();
    for (let i = 0; i < 10; i++) { const r = i % 2 ? ri : ro, a = (i * Math.PI) / 5 - Math.PI / 2; i ? c.lineTo(Math.cos(a) * r, Math.sin(a) * r) : c.moveTo(Math.cos(a) * r, Math.sin(a) * r); }
    c.closePath(); c.fillStyle = fill; c.fill(); c.strokeStyle = stroke; c.lineWidth = 1.2; c.stroke();
  }

  function drawSnake(g, pts, t, now, ox, oy, popped) {
    const skin = skinById(save.skin);
    const n = pts.length;
    const X = (p) => bx + (p.x + ox + 0.5) * cell, Y = (p) => by + (p.y + oy + 0.5) * cell;
    const base = cell * 0.8;
    const ghost = g.act.ghost > 0;
    const widthAt = (i) => {
      let w = base * (1 - 0.42 * Math.pow(i / Math.max(6, n), 1.4));
      for (const l of g.lumps) { const kk = l.k + t; w *= 1 + 0.5 * Math.exp(-((i - kk) * (i - kk)) / 1.4); }
      return w;
    };
    ctx.globalAlpha = ghost ? 0.45 + 0.15 * Math.sin(now / 90) : 1;
    // свечение одним проходом
    ctx.lineCap = "round"; ctx.lineJoin = "round";
    ctx.strokeStyle = skin.glow; ctx.globalAlpha *= 0.22; ctx.lineWidth = base * 1.9;
    ctx.beginPath();
    for (let i = n - 1; i >= popped; i--) { const p = pts[i]; i === n - 1 ? ctx.moveTo(X(p), Y(p)) : ctx.lineTo(X(p), Y(p)); }
    ctx.stroke();
    ctx.globalAlpha = ghost ? 0.5 : 1;
    // тело: хвост → голова
    for (let i = n - 1; i >= Math.max(1, popped + 1); i--) {
      const a = pts[i], b = pts[i - 1];
      ctx.strokeStyle = skin.col(i, n, now);
      ctx.lineWidth = widthAt(i);
      ctx.beginPath(); ctx.moveTo(X(a), Y(a)); ctx.lineTo(X(b), Y(b)); ctx.stroke();
    }
    // блик вдоль спины
    ctx.strokeStyle = "rgba(255,255,255,.22)"; ctx.lineWidth = Math.max(1.5, base * 0.18);
    ctx.beginPath();
    for (let i = n - 1; i >= Math.max(0, popped); i--) { const p = pts[i]; const yy = Y(p) - base * 0.17; i === n - 1 ? ctx.moveTo(X(p), yy) : ctx.lineTo(X(p), yy); }
    ctx.stroke();
    if (popped > 0) { ctx.globalAlpha = 1; return; }
    // голова
    const h = pts[0];
    const hx = X(h), hy = Y(h);
    const a1 = Math.atan2(g.pdirStep ? g.pdirStep.y : g.dir.y, g.pdirStep ? g.pdirStep.x : g.dir.x), a2 = Math.atan2(g.pdir.y, g.pdir.x);
    let da = a2 - a1; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
    const ang = a1 + da * Math.min(1, t * 2.2);
    const hr = cell * 0.5;
    // пасть открывается, если яблоко прямо по курсу
    let mouth = 0;
    if (g.food && !g.dead) {
      const H0 = g.snake[0];
      for (let k = 1; k <= 2; k++) {
        let fx2 = H0.x + g.dir.x * k, fy2 = H0.y + g.dir.y * k;
        if (g.map.wrap) { fx2 = (fx2 + C) % C; fy2 = (fy2 + R) % R; }
        if (g.food.x === fx2 && g.food.y === fy2) { mouth = k === 1 ? 0.75 : 0.4; break; }
      }
    }
    ctx.save();
    ctx.translate(hx, hy); ctx.rotate(ang);
    if (!g.dead && !mouth && Math.sin(now * 0.011) > 0.5) { // язык
      ctx.strokeStyle = "#ff2e63"; ctx.lineWidth = Math.max(1.5, cell * 0.08);
      ctx.beginPath(); ctx.moveTo(hr * 0.8, 0); ctx.lineTo(hr * 1.45, 0); ctx.lineTo(hr * 1.65, -hr * 0.22); ctx.moveTo(hr * 1.45, 0); ctx.lineTo(hr * 1.65, hr * 0.22); ctx.stroke();
    }
    const hc = skin.col(0, n, now);
    ctx.fillStyle = hc;
    ctx.beginPath();
    if (mouth) { ctx.moveTo(0, 0); ctx.arc(0, 0, hr, mouth * 0.9, Math.PI * 2 - mouth * 0.9); ctx.closePath(); }
    else ctx.ellipse(0, 0, hr * 1.08, hr * 0.95, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,.25)"; ctx.beginPath(); ctx.ellipse(-hr * 0.15, -hr * 0.45, hr * 0.45, hr * 0.18, 0, 0, 7); ctx.fill();
    // глаза следят за яблоком, иногда моргают
    const ex = hr * 0.18, ey = hr * 0.48, er = Math.max(2.2, cell * 0.17);
    const blink = (now % 3400) < 110 || g.dead;
    let lx = 1, ly = 0;
    if (g.food) {
      const f = cellPx(g.food.x, g.food.y);
      const vx = f.x - hx, vy = f.y - hy, ca = Math.cos(-ang), sa = Math.sin(-ang);
      const rx = vx * ca - vy * sa, ry = vx * sa + vy * ca, L = Math.hypot(rx, ry) || 1;
      lx = rx / L; ly = ry / L;
    }
    for (const s of [-1, 1]) {
      if (blink) { ctx.strokeStyle = "#0a0a10"; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(ex - er, s * ey); ctx.lineTo(ex + er, s * ey); ctx.stroke(); continue; }
      ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(ex, s * ey, er, 0, 7); ctx.fill();
      ctx.fillStyle = "#0a0a10"; ctx.beginPath(); ctx.arc(ex + lx * er * 0.42, s * ey + ly * er * 0.42, er * 0.55, 0, 7); ctx.fill();
    }
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  function deathAnim(g, now) {
    const d = g.dying;
    const n = g.snake.length;
    const per = isRM() ? 0 : Math.max(12, Math.min(40, 700 / n));
    const want = per ? Math.min(n, Math.floor((now - d.t0 - 260) / per)) : n;
    const f = fx();
    while (d.popped < want) {
      const s = g.snake[d.popped];
      if (f && (d.popped % 2 === 0 || n < 12)) { const p = cellPx(s.x, s.y); f.burst(p.x, p.y, { canvas: cv, count: d.popped === 0 ? 18 : 6, speed: 160, size: 3.5, colors: [skinById(save.skin).col(d.popped, n, now), "#ffffff"], shape: "spark" }); }
      if (d.popped % 3 === 0) tone(300 - Math.min(200, d.popped * 4), "square", 0.03, 0.05);
      d.popped++;
    }
    if (d.popped >= n && !g.over) {
      g.over = true;
      setTimeout(() => { if (G === g) showResult(g, 0); }, isRM() ? 0 : 320);
    }
    if (!g.over || d.popped < n) requestDraw();
  }

  // ── демо на фоне меню ─────────────────────────────────────
  function demoSteer(g) {
    const h = g.snake[0], opts = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([x, y]) => !(x === -g.dir.x && y === -g.dir.y));
    let bestD = null, bestS = -1e9;
    for (const [dx, dy] of opts) {
      const nx = (h.x + dx + C) % C, ny = (h.y + dy + R) % R;
      if (onSnake(g, nx, ny, true)) continue;
      let s = 0;
      if (g.food) s -= wd(nx, g.food.x, C) + wd(ny, g.food.y, R);
      s += space(g, nx, ny) >= g.snake.length ? 0 : -1000;
      s += Math.random() * 0.4;
      if (s > bestS) { bestS = s; bestD = { x: dx, y: dy }; }
    }
    if (bestD) g.dir = bestD;
  }
  function space(g, sx, sy) {
    const seen = new Uint8Array(C * R);
    for (let i = 0; i < g.snake.length - 1; i++) seen[g.snake[i].y * C + g.snake[i].x] = 1;
    const st = [sy * C + sx]; seen[st[0]] = 1; let c = 0;
    while (st.length && c < 120) {
      const k = st.pop(), x = k % C, y = (k / C) | 0; c++;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nk = ((y + dy + R) % R) * C + ((x + dx + C) % C); if (!seen[nk]) { seen[nk] = 1; st.push(nk); } }
    }
    return c;
  }

  // ── HUD ───────────────────────────────────────────────────
  let hudDirty = true;
  function renderHud() {
    hudDirty = false;
    const g = G; if (!g) return;
    $("score").textContent = g.score;
    const mult = g.combo > 0 && g.ticks - g.lastEat <= COMBO_WIN ? multOf(g.combo) : 1;
    $("mult").textContent = mult > 1 ? "x" + mult : "";
    $("mult").classList.toggle("on", mult > 1);
    const left = g.combo > 0 ? Math.max(0, 1 - (g.ticks - g.lastEat) / COMBO_WIN) : 0;
    $("cbarFill").style.transform = `scaleX(${left})`;
    if (g.mode === "campaign") {
      $("sideL").textContent = UI.goal;
      $("best").textContent = Math.min(g.apples, g.map.goal) + "/" + g.map.goal;
      $("sub").textContent = fmt(UI.lvl_short, { n: g.lvl + 1 }) + " · " + "★".repeat(g.goldGot) + "☆".repeat(Math.max(0, 3 - g.goldGot));
    } else if (g.mode === "daily") {
      $("sideL").textContent = UI.best;
      $("best").textContent = Math.max(save.daily[todayKey()] || 0, g.score);
      $("sub").textContent = UI.mode_daily;
    } else {
      $("sideL").textContent = UI.best;
      $("best").textContent = Math.max(best, g.score);
      $("sub").textContent = UI.mode_classic + " · " + UI["diff_" + save.diff];
    }
    const chips = [];
    for (const k of ["magnet", "ghost", "slow", "x2"]) if (g.act[k] > 0) chips.push(`<span class="pu" style="--c:${PU[k].col}"><b>${PU[k].ico}</b><i style="transform:scaleX(${g.act[k] / PU[k].dur})"></i></span>`);
    $("pus").innerHTML = chips.join("");
  }

  // ── экраны ────────────────────────────────────────────────
  const playing = () => document.body.classList.contains("playing");
  function show(id) {
    document.querySelectorAll(".screen").forEach((s) => s.classList.toggle("on", s.id === id));
    document.body.classList.toggle("playing", !id);
    closeModal();
    layout();
    if (id === "home" && !demo) demo = newGame("demo");
    requestDraw();
  }

  function renderHome() {
    const campStars = Object.values(save.camp).reduce((a, b) => a + b, 0);
    const dBest = save.daily[todayKey()] || 0;
    $("mClassicV").textContent = fmt(UI.best_n, { n: best });
    $("mCampV").textContent = fmt(UI.stars_n, { a: campStars, b: MAPS.LEVELS * 3 });
    $("mDailyV").textContent = dBest ? fmt(UI.best_n, { n: dBest }) : UI.daily_new;
    document.querySelectorAll("#diff button").forEach((b) => b.classList.toggle("on", b.dataset.d === save.diff));
    $("bDpad").textContent = save.dpad ? UI.dpad_on : UI.dpad_off;
    const nxt = SKINS.find((s) => s.need > save.apples);
    $("homeCount").textContent = nxt ? fmt(UI.skin_next, { n: nxt.need - save.apples, name: UI["skin_" + nxt.id] }) : fmt(UI.apples_total, { n: save.apples });
  }

  function renderLevels() {
    const grid = $("lvGrid"); grid.innerHTML = "";
    const firstOpen = (() => { for (let i = 0; i < MAPS.LEVELS; i++) if (!save.camp[i]) return i; return MAPS.LEVELS - 1; })();
    for (let i = 0; i < MAPS.LEVELS; i++) {
      const st = save.camp[i] || 0;
      const locked = !DEBUG && i > 0 && !save.camp[i - 1];
      const b = document.createElement("button");
      b.type = "button"; b.className = "tile" + (locked ? " locked" : "") + (i === firstOpen ? " cur" : "");
      b.setAttribute("aria-label", fmt(UI.lvl_short, { n: i + 1 }) + (locked ? " · " + UI.locked : st ? " · " + "★".repeat(st) : ""));
      const c = document.createElement("canvas"); c.width = C * 4; c.height = R * 4;
      const m = MAPS.level(i), x2 = c.getContext("2d");
      const hue = [150, 190, 280, 330, 40, 100][Math.floor(i / 5) % 6];
      x2.fillStyle = "#0b0d18"; x2.fillRect(0, 0, c.width, c.height);
      x2.fillStyle = `hsl(${hue},90%,60%)`;
      for (let y = 0; y < R; y++) for (let x = 0; x < C; x++) if (m.w[y * C + x]) x2.fillRect(x * 4, y * 4, 4, 4);
      if (m.wrap) { x2.strokeStyle = `hsla(${hue},90%,60%,.5)`; x2.setLineDash([3, 3]); x2.strokeRect(0.5, 0.5, c.width - 1, c.height - 1); }
      b.appendChild(c);
      b.insertAdjacentHTML("beforeend", `<span class="num">${i + 1}</span><span class="st">${locked ? "🔒" : "★".repeat(st) + "☆".repeat(3 - st)}</span>`);
      b.onclick = () => { if (locked) { toastMsg(UI.locked, 1400); return; } startMode("campaign", i); };
      grid.appendChild(b);
    }
  }

  function renderSkins() {
    const grid = $("skGrid"); grid.innerHTML = "";
    for (const s of SKINS) {
      const open = skinOpen(s);
      const b = document.createElement("button");
      b.type = "button"; b.className = "scard" + (save.skin === s.id ? " cur" : "") + (open ? "" : " locked");
      const c = document.createElement("canvas"); c.width = 240; c.height = 120;
      const x = c.getContext("2d"); x.lineCap = "round"; x.lineJoin = "round";
      const pts = []; for (let i = 0; i < 16; i++) pts.push([200 - i * 11, 60 + Math.sin(i * 0.55) * 26]);
      x.strokeStyle = s.glow; x.globalAlpha = 0.22; x.lineWidth = 34; x.beginPath(); pts.forEach((p, i) => (i ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1]))); x.stroke();
      x.globalAlpha = open ? 1 : 0.35;
      for (let i = pts.length - 1; i >= 1; i--) { x.strokeStyle = s.col(i, pts.length, 0); x.lineWidth = 20 * (1 - 0.4 * i / 16); x.beginPath(); x.moveTo(pts[i][0], pts[i][1]); x.lineTo(pts[i - 1][0], pts[i - 1][1]); x.stroke(); }
      x.fillStyle = s.col(0, 16, 0); x.beginPath(); x.arc(pts[0][0], pts[0][1], 12, 0, 7); x.fill();
      x.fillStyle = "#fff"; x.beginPath(); x.arc(pts[0][0] + 3, pts[0][1] - 5, 3.4, 0, 7); x.arc(pts[0][0] + 3, pts[0][1] + 5, 3.4, 0, 7); x.fill();
      x.fillStyle = "#000"; x.beginPath(); x.arc(pts[0][0] + 4.5, pts[0][1] - 5, 1.8, 0, 7); x.arc(pts[0][0] + 4.5, pts[0][1] + 5, 1.8, 0, 7); x.fill();
      b.appendChild(c);
      b.insertAdjacentHTML("beforeend", `<b>${esc(UI["skin_" + s.id])}</b><small>${open ? (save.skin === s.id ? "✓ " + esc(UI.skin_on) : esc(UI.skin_pick)) : "🔒 " + s.need + " 🍎"}</small>`);
      b.setAttribute("aria-label", UI["skin_" + s.id] + (open ? "" : " · " + s.need + " 🍎"));
      b.onclick = () => {
        if (!open) { toastMsg(fmt(UI.skin_need, { n: s.need - save.apples }), 1500); return; }
        save.skin = s.id; persist(); renderSkins(); tone(660, "triangle", 0.08, 0.12);
      };
      grid.appendChild(b);
    }
    $("skCount").textContent = fmt(UI.apples_total, { n: save.apples });
  }

  function startMode(mode, lvl) {
    G = newGame(mode, lvl);
    G.t0 = performance.now();
    window.dead = false;
    show(null);
    hudDirty = true; renderHud();
    $("tap").textContent = finePtr ? UI.start_keys : UI.start_swipe;
    $("tap").classList.add("on");
    syncCompat();
  }

  // ── итоги ─────────────────────────────────────────────────
  let modalOn = false;
  function openModal(html, cls) {
    const m = $("modal"); $("mCard").innerHTML = html; m.className = "on" + (cls ? " " + cls : ""); modalOn = true; document.body.classList.add("modal");
    const first = $("mCard").querySelector("button"); if (first) setTimeout(() => { try { first.focus({ preventScroll: true }); } catch (_) {} }, 50);
  }
  function closeModal() { $("modal").className = ""; modalOn = false; document.body.classList.remove("modal"); }

  function showResult(g, stars) {
    let html = "";
    const stats = `<div class="chips"><span>${esc(UI.len_lbl)}: <b>${g.snake.length}</b></span><span>🍎 <b>${g.apples}</b></span><span>${esc(UI.max_combo)}: <b>x${multOf(g.maxCombo)}</b></span></div>`;
    const nxt = SKINS.find((s) => s.need > save.apples);
    const skinLine = nxt ? `<p class="skn">${esc(fmt(UI.skin_next, { n: nxt.need - save.apples, name: UI["skin_" + nxt.id] }))}</p>` : "";
    if (g.mode === "campaign" && g.won) {
      const last = g.lvl >= MAPS.LEVELS - 1;
      html = `<h3>${esc(UI.win)}</h3><div class="pname">${esc(fmt(UI.lvl_long, { n: g.lvl + 1 }))}</div>
        <div class="stars">${[0, 1, 2].map((k) => `<span class="${k < stars ? "on" : ""}" style="animation-delay:${0.15 + k * 0.18}s">⭐</span>`).join("")}</div>
        <p>${esc(stars < 3 ? UI.gold_hint : UI.gold_all)}</p>
        <div class="btns">${last ? "" : `<button class="cta" id="mNext" type="button">${esc(UI.next)}</button>`}
          <div class="pair"><button class="sub" id="mRetry" type="button">${esc(UI.retry)}</button><button class="sub" id="mLevels" type="button">${esc(UI.levels)}</button></div>
          <button class="sub share" id="mShare" type="button">🔗 ${esc(UI.share)}</button></div>`;
    } else if (g.mode === "campaign") {
      html = `<h3>${esc(g.dying && g.dying.why === "wall" ? UI.crash_wall : UI.crash_self)}</h3><div class="pname">${esc(fmt(UI.lvl_long, { n: g.lvl + 1 }))}</div>
        <p>${esc(fmt(UI.goal_left, { n: Math.max(0, g.map.goal - g.apples) }))}</p>
        <div class="btns"><button class="cta" id="mRetry" type="button">${esc(UI.retry)}</button>
          <div class="pair"><button class="sub" id="mLevels" type="button">${esc(UI.levels)}</button><button class="sub" id="mMenu" type="button">${esc(UI.menu)}</button></div></div>`;
    } else {
      const isDaily = g.mode === "daily";
      const prevBest = isDaily ? save.daily[todayKey()] || 0 : best;
      const rec = g.score > prevBest && g.score > 0;
      if (rec) {
        if (isDaily) { save.daily = { [todayKey()]: g.score }; }
        else { best = g.score; try { localStorage.setItem("jg_best_snake", String(best)); localStorage.setItem("snake_best", String(best)); } catch (_) {} }
        persist();
        if (window.ArcadeFX && !isRM()) ArcadeFX.confetti();
      }
      html = `<h3>${esc(rec ? UI.new_record : (g.dying && g.dying.why === "wall" ? UI.crash_wall : UI.crash_self))}</h3>
        <div class="pname">${esc(isDaily ? UI.mode_daily + " · " + todayKey() : UI.mode_classic + " · " + UI["diff_" + save.diff])}</div>
        <div class="big"><b>${g.score}</b><small>${esc(UI.best)}: ${Math.max(prevBest, g.score)}</small></div>${stats}${skinLine}
        <div class="btns"><button class="cta" id="mRetry" type="button">${esc(UI.again)}</button>
          <div class="pair"><button class="sub" id="mMenu" type="button">${esc(UI.menu)}</button><button class="sub share" id="mShare" type="button">🔗 ${esc(UI.share)}</button></div></div>`;
      syncCompat();
    }
    openModal(html, g.won ? "win" : "");
    const on = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
    on("mNext", () => startMode("campaign", g.lvl + 1));
    on("mRetry", () => startMode(g.mode, g.lvl));
    on("mLevels", () => { renderLevels(); show("levels"); });
    on("mMenu", () => toMenu());
    on("mShare", () => {
      let text;
      if (g.mode === "campaign") text = fmt(UI.share_camp, { n: g.lvl + 1, stars: "⭐".repeat(stars) });
      else if (g.mode === "daily") text = fmt(UI.share_daily, { d: todayKey(), s: g.score, len: g.snake.length });
      else text = fmt(UI.share_classic, { s: g.score, len: g.snake.length, c: multOf(g.maxCombo) });
      const url = location.origin + "/games/snake";
      if (window.LobbyUI && LobbyUI.shareResult) LobbyUI.shareResult({ title: document.title, text, url });
      else if (navigator.share) navigator.share({ title: document.title, text, url }).catch(() => {});
    });
  }

  function toMenu() { G = null; persist(); renderHome(); show("home"); }
  window.addEventListener("pagehide", persist);

  function pause(on) {
    if (!G || G.over || G.dead) return;
    if (on && !G.paused) {
      G.paused = true;
      openModal(`<h3>${esc(UI.paused)}</h3><div class="btns"><button class="cta" id="pGo" type="button">${esc(UI.resume)}</button>
        <div class="pair"><button class="sub" id="pRe" type="button">${esc(UI.retry)}</button><button class="sub" id="pMenu" type="button">${esc(UI.menu)}</button></div></div>`);
      $("pGo").onclick = () => pause(false);
      $("pRe").onclick = () => startMode(G.mode, G.lvl);
      $("pMenu").onclick = () => toMenu();
    } else if (!on && G.paused) {
      G.paused = false; G.lastTick = 0; closeModal(); requestDraw();
    }
  }

  let toastT = 0;
  function toastMsg(s, ms) {
    const el = $("toast"); el.textContent = s; el.classList.add("on");
    clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove("on"), ms || 1500);
  }

  // ── управление ────────────────────────────────────────────
  function turn(dx, dy) {
    const g = G;
    if (!g || !playing() || g.dead || g.won || g.paused) return;
    if (g.waiting) {
      if (dx === -g.dir.x && dy === -g.dir.y) return; // назад нельзя даже на старте
      g.waiting = false; g.lastTick = 0; $("tap").classList.remove("on");
      if (!(dx === g.dir.x && dy === g.dir.y)) g.dq.push({ x: dx, y: dy });
      requestDraw();
      return;
    }
    const ref = g.dq.length ? g.dq[g.dq.length - 1] : g.dir;
    if ((dx === -ref.x && dy === -ref.y) || (dx === ref.x && dy === ref.y)) return;
    if (g.dq.length < 3) g.dq.push({ x: dx, y: dy });
  }

  let sx = null, sy = null;
  const blockSel = "button, a, select, input, .screen, #modal, #hud, #arcadeGameOverModal";
  document.addEventListener("pointerdown", (e) => {
    if (!playing() || e.target.closest(blockSel)) return;
    sx = e.clientX; sy = e.clientY;
  }, { passive: true });
  document.addEventListener("pointermove", (e) => {
    if (sx == null) return;
    const dx = e.clientX - sx, dy = e.clientY - sy;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 22) return;
    if (Math.abs(dx) > Math.abs(dy)) turn(dx > 0 ? 1 : -1, 0); else turn(0, dy > 0 ? 1 : -1);
    sx = e.clientX; sy = e.clientY; // можно вести палец дальше и поворачивать снова
  }, { passive: true });
  const endPtr = () => { sx = sy = null; };
  document.addEventListener("pointerup", endPtr, { passive: true });
  document.addEventListener("pointercancel", endPtr, { passive: true });

  window.addEventListener("keydown", (e) => {
    const k = e.key;
    const m = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1], a: [-1, 0], d: [1, 0], w: [0, -1], s: [0, 1], A: [-1, 0], D: [1, 0], W: [0, -1], S: [0, 1] }[k];
    if (playing() && G) {
      if (m) { e.preventDefault(); if (G.paused) return; turn(m[0], m[1]); return; }
      if (k === " " || k === "p" || k === "P" || k === "Escape") { e.preventDefault(); if (G.over || G.dead) return; pause(!G.paused); return; }
      if ((k === "Enter" || k === "r" || k === "R") && G.over && modalOn) { const r = $("mNext") || $("mRetry"); if (r) { e.preventDefault(); r.click(); } }
    }
  });

  document.querySelectorAll("#dpad button").forEach((b) => {
    b.addEventListener("pointerdown", (e) => { e.preventDefault(); const [dx, dy] = b.dataset.d.split(",").map(Number); turn(dx, dy); buzz(5); });
  });

  // ── кнопки меню ───────────────────────────────────────────
  $("mClassic").onclick = () => startMode("classic", 0);
  $("mCamp").onclick = () => { renderLevels(); show("levels"); };
  $("mDaily").onclick = () => startMode("daily", 0);
  $("bSkins").onclick = () => { renderSkins(); show("skins"); };
  $("bDpad").onclick = () => { save.dpad = !save.dpad; save.dpadSet = 1; persist(); renderHome(); };
  document.querySelectorAll("#diff button").forEach((b) => { b.onclick = () => { save.diff = b.dataset.d; persist(); renderHome(); }; });
  $("bLvBack").onclick = () => toMenu();
  $("bSkBack").onclick = () => toMenu();
  $("bPause").onclick = () => pause(true);
  $("bHow").onclick = () => {
    const li = (ico, txt, col) => `<li><i${col ? ` style="color:${col}"` : ""}>${ico}</i><span>${esc(txt)}</span></li>`;
    openModal(`<h3>${esc(UI.how_title)}</h3><ul>${li("👆", UI.how_1)}${li("🔥", UI.how_2)}${li("⭐", UI.how_gold, "#ffd23f")}${PU_KEYS.map((k) => li(PU[k].ico, UI["pu_" + k], PU[k].col)).join("")}</ul>
      <div class="btns"><button class="cta" id="hOk" type="button">${esc(UI.ok)}</button></div>`);
    $("hOk").onclick = closeModal;
  };
  $("modal").addEventListener("click", (e) => {
    if (e.target !== $("modal")) return;
    if (G && G.paused) pause(false); else if (!playing()) closeModal();
  });
  document.addEventListener("visibilitychange", () => { if (document.hidden) pause(true); else requestDraw(); });
  window.addEventListener("resize", layout);

  // ── совместимость со старыми тестами и общими механизмами ─
  function syncCompat() {
    window.score = G ? G.score : 0;
    window.best = best;
    window.dead = !!(G && G.dead);
  }
  window.LANG = LANG;
  window.t = (k) => (UI[k] !== undefined ? UI[k] : k);
  window.startGame = () => startMode("classic", 0);
  window.restart = () => startMode(G ? G.mode : "classic", G ? G.lvl : 0);
  window.gameOver = () => {
    if (!G) startMode("classic", 0);
    if (!G.dead && !G.won) { G.waiting = false; die(G, "self"); requestDraw(); }
  };
  window.runStartBest = best;
  syncCompat();

  if (DEBUG) {
    window.__snake = {
      G: () => G,
      step: (n) => { for (let i = 0; i < (n || 1); i++) if (G) { G.waiting = false; step(G); } requestDraw(); return G && { head: G.snake[0], len: G.snake.length, score: G.score, dead: G.dead, won: G.won }; },
      turn: (dx, dy) => turn(dx, dy),
      food: (x, y) => { if (G) G.food = { x, y, born: 0 }; },
      start: (mode, lvl) => startMode(mode || "classic", lvl || 0),
      win: () => { if (G) { G.apples = G.map.goal - 1; const h = G.snake[0]; G.food = { x: (h.x + G.dir.x + C) % C, y: (h.y + G.dir.y + R) % R, born: 0 }; G.waiting = false; step(G); } },
      kill: () => window.gameOver(),
      pu: (type) => { if (G) { if (type === "cut") onPU(G, G.snake[0].x, G.snake[0].y, (G.pu = { type })); else G.act[type] = PU[type].dur; hudDirty = true; } },
      layout: () => ({ cell, bx, by, W, H }),
    };
  }

  renderHome();
  show("home");
  pullServer();
})();
