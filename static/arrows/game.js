/* Стрелки 2.0 — поле складывается в картинку из линий; тап по линии — она улетает по стрелке.
 * Уровни: static/arrows/levels.json (tools/arrows_bake.py), раскладка: ArrowsGen.generate (детерминирована по номеру).
 * Отладка: ?debug=1 → window.__arrows { G, free(), blocked(), tapSnake(id), screenOf(id), open(n) } — ничего не сохраняется.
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
  const isRM = () => !!(
    (window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches) ||
    document.documentElement.classList.contains("rm")
  );
  const finePtr = !!(window.matchMedia && matchMedia("(pointer: fine)").matches);
  const coarse = !!(window.matchMedia && matchMedia("(pointer: coarse)").matches);

  document.documentElement.lang = LANG;
  document.querySelectorAll("[data-i18n]").forEach((el) => { const v = UI[el.dataset.i18n]; if (v) el.textContent = v; });
  document.title = UI.logo.charAt(0) + UI.logo.slice(1).toLowerCase() + " — Lobby.gg";

  const $ = (id) => document.getElementById(id);
  const cv = $("cv"), ctx = cv.getContext("2d", { alpha: false });
  let W = 0, H = 0, dpr = 1;
  let DATA = null;

  // ── сохранение (локально + сервер для вошедших) ────────────
  const SAVE_KEY = "arrows2_v1";
  let save = { stars: {} };
  try { save = Object.assign(save, JSON.parse(localStorage.getItem(SAVE_KEY) || "{}")); } catch (_) {}
  if (!save.stars || typeof save.stars !== "object") save.stars = {};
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
  let combo = 0, comboUntil = 0;

  // ── уровень ───────────────────────────────────────────────
  const tierOf = (i) => (i < 15 ? "easy" : i < 40 ? "hard" : i < 100 ? "super" : "insane");
  const zonesOf = (lv) => lv.z.map((r) => [...r].map((c) => (c === "." ? -1 : +c)));
  function layoutFor(i) {
    const lv = DATA.levels[i];
    for (let k = 0; k < 6; k++) {
      const L = GEN.generate(zonesOf(lv), { seed: 1000 + i * 7919 + k * 31, minLen: 8, maxLen: Math.min(18 + i, 140), minKeep: 3 });
      if (L.ok) return L;
    }
    return GEN.generate(zonesOf(lv), { seed: 7, minLen: 4, maxLen: 12, minKeep: 2 });
  }

  let G = null; // текущая партия
  const MAX_HEARTS = 5;
  const CACHE_PAD = 1;

  function obstacleOf(g, s) {
    const d = GEN.DIR[s.dir], h = s.tiles[0];
    let x = h.x + d.dx, y = h.y + d.dy, k = 1;
    while (x >= 0 && x < g.cols && y >= 0 && y < g.rows) {
      const o = g.owner[y * g.cols + x];
      if (o !== -1 && o !== s.id) return { id: o, k };
      x += d.dx; y += d.dy; k++;
    }
    return null;
  }
  const obstacle = (s) => obstacleOf(G, s);

  function pickTutSnake(g) {
    const free = g.snakes.filter((s) => s.st === "idle" && !obstacleOf(g, s));
    if (!free.length) return null;
    const cx = g.cols / 2, cy = g.rows / 2;
    free.sort((a, b) => {
      const ta = a.tiles[0], tb = b.tiles[0];
      return Math.hypot(ta.x + 0.5 - cx, ta.y + 0.5 - cy) - Math.hypot(tb.x + 0.5 - cx, tb.y + 0.5 - cy);
    });
    return free[0];
  }

  function syncTut() {
    const el = $("tut");
    if (!el) return;
    if (!G || !G.tut || G.done || G.lost || G.tut.st !== "idle") {
      el.classList.remove("on");
      return;
    }
    const t = G.tut.tiles[0];
    const sx = G.cam.x + (t.x + 0.5) * G.cam.s;
    const sy = G.cam.y + (t.y + 0.5) * G.cam.s;
    $("tutPtr").style.transform = `translate3d(${sx.toFixed(1)}px,${sy.toFixed(1)}px,0)`;
    el.classList.add("on");
  }

  function openLevel(i) {
    if (!DATA) return;
    i = Math.max(0, Math.min(DATA.levels.length - 1, i));
    beginLevel(DATA.levels[i], layoutFor(i), i, null);
  }
  // custom: { id, img } — уровень из своей картинки (не входит в 168 уровней, звёзды хранятся у самой картинки)
  function beginLevel(lv, L, i, custom) {
    const rm = isRM();
    const snakes = L.snakes.map((s, id) => ({
      id, dir: s.dir, tiles: s.tiles, zone: s.zone,
      st: "idle", t: 0, ph: 0, sp: 0, bump: null, flash: 0, appear: 1, inCache: false
    }));
    const owner = new Int32Array(L.cols * L.rows).fill(-1);
    snakes.forEach((s) => s.tiles.forEach((t) => { owner[t.y * L.cols + t.x] = s.id; }));
    const cx = L.cols / 2, cy = L.rows / 2, maxd = Math.hypot(cx, cy) || 1;
    if (!rm) {
      snakes.forEach((s) => { const h = s.tiles[0]; s.appear = -(Math.hypot(h.x - cx, h.y - cy) / maxd) * 0.45; });
    }
    const staticCv = document.createElement("canvas");
    const staticCtx = staticCv.getContext("2d", { alpha: false });
    G = {
      i, lv, cols: L.cols, rows: L.rows, snakes, owner,
      left: snakes.length, total: snakes.length, hearts: MAX_HEARTS, hints: 3,
      hint: null, hintT: 0, particles: [], shake: 0, reveal: -1, done: false, lost: false,
      tut: null, staticCv, staticCtx, cachePpu: 0, cacheReady: false, custom,
      cam: { s: 1, x: 0, y: 0, vx: 0, vy: 0 }
    };
    fitCamera(true);
    if (rm) buildStaticCache();

    if (!custom && i === 0 && !save.tut1 && !save.stars[0]) {
      save.tut1 = 1;
      persist();
      G.tut = pickTutSnake(G);
      $("tutCaption").textContent = UI.tut_tap;
    }

    $("hLvl").textContent = custom ? "📷 " + UI.my_pic_short : "Lv. " + (i + 1);
    const tier = custom ? (L.cols * L.rows > 6000 ? "insane" : L.cols * L.rows > 3000 ? "super" : L.cols * L.rows > 1200 ? "hard" : "easy") : tierOf(i);
    $("hTier").textContent = UI[tier]; $("hTier").className = "tier " + tier;
    renderHearts(); $("hHints").textContent = G.hints; progress();
    hideModal(); setScreen(null);
    syncTut();

    if (finePtr && !save.tutKeys) {
      save.tutKeys = 1;
      persist();
      toast(UI.keys_tip, 4.2);
    } else if ((!custom && i === 0 && !G.tut) || G.cols > 26) {
      toast(UI.zoom_tip, 3.2);
    }
    requestDraw();
  }

  // ── камера ────────────────────────────────────────────────
  function viewRect() {
    const st = 64;
    const modalOpen = $("modal").classList.contains("on");
    const sb = G && G.done && modalOpen ? Math.min(355, H * 0.46) : 84;
    return { x: 8, y: st, w: W - 16, h: H - st - sb };
  }
  function fitScale() { const r = viewRect(); return Math.min(r.w / G.cols, r.h / G.rows); }
  function fitCamera(hard) {
    const r = viewRect();
    const rawS = fitScale() * 0.96;
    const s = Math.max(4, Math.round(rawS * dpr)) / dpr;
    const c = G.cam;
    c.s = s; c.x = r.x + (r.w - G.cols * s) / 2; c.y = r.y + (r.h - G.rows * s) / 2; c.vx = c.vy = 0;
    if (hard) c.fit = s;
    syncTut();
  }
  function zoomAt(px, py, k) {
    const c = G.cam, minS = fitScale() * 0.7, maxS = Math.max(fitScale() * 7, 64);
    const ns = Math.max(minS, Math.min(maxS, c.s * k));
    c.x = px - (px - c.x) * (ns / c.s); c.y = py - (py - c.y) * (ns / c.s); c.s = ns; clampCam();
    syncTut();
    scheduleCacheResCheck();
  }
  function clampCam() {
    const c = G.cam, r = viewRect(), bw = G.cols * c.s, bh = G.rows * c.s, m = 60;
    c.x = Math.min(r.x + r.w - m, Math.max(r.x + m - bw, c.x));
    c.y = Math.min(r.y + r.h - m, Math.max(r.y + m - bh, c.y));
  }
  const toWorld = (px, py) => [(px - G.cam.x) / G.cam.s, (py - G.cam.y) / G.cam.s];

  // ── offscreen-кэш неподвижного поля ──────────────────────
  const wantStatic = (s) => s.st === "idle" && s.appear >= 1 && !s.bump && s.flash <= 0 && s !== G.hint;
  let cacheResTimer = 0;
  function desiredCachePpu() {
    const maxPpu = Math.floor(2304 / (Math.max(G.cols, G.rows) + CACHE_PAD * 2));
    const cur = Math.round(G.cam.s * dpr);
    return Math.max(8, Math.min(maxPpu, cur));
  }
  function scheduleCacheResCheck() {
    clearTimeout(cacheResTimer);
    cacheResTimer = setTimeout(() => {
      if (!G || !G.cacheReady) return;
      const want = desiredCachePpu();
      if (Math.abs(want - G.cachePpu) >= Math.max(2, G.cachePpu * 0.25)) { buildStaticCache(); requestDraw(); }
    }, 160);
  }
  function buildStaticCache() {
    if (!G) return;
    const P = desiredCachePpu();
    G.cachePpu = P;
    const cw = (G.cols + CACHE_PAD * 2) * P;
    const ch = (G.rows + CACHE_PAD * 2) * P;
    G.staticCv.width = cw;
    G.staticCv.height = ch;
    const sctx = G.staticCtx;
    sctx.setTransform(1, 0, 0, 1, 0, 0);
    sctx.fillStyle = "#07070c";
    sctx.fillRect(0, 0, cw, ch);
    sctx.lineCap = "round";
    sctx.lineJoin = "round";

    // подложка: точки клеток картинки
    sctx.fillStyle = "rgba(255,255,255,.07)";
    const ds = Math.max(1, P * 0.08);
    const z = G.lv.z;
    for (let y = 0; y < G.rows; y++) {
      const row = z[y];
      const py = (y + CACHE_PAD + 0.5) * P - ds * 0.5;
      for (let x = 0; x < G.cols; x++) {
        if (row[x] !== ".") sctx.fillRect((x + CACHE_PAD + 0.5) * P - ds * 0.5, py, ds, ds);
      }
    }

    // неподвижные линии — пачками по цвету
    const X = (wx) => (wx + CACHE_PAD) * P;
    const Y = (wy) => (wy + CACHE_PAD) * P;
    const lw = Math.max(1.4, P * 0.3);
    const byZone = new Map();
    for (let i = 0; i < G.snakes.length; i++) {
      const s = G.snakes[i];
      if (wantStatic(s)) {
        s.inCache = true;
        let arr = byZone.get(s.zone);
        if (!arr) { arr = []; byZone.set(s.zone, arr); }
        arr.push(s);
      } else {
        s.inCache = false;
      }
    }
    for (const [zone, list] of byZone) {
      const col = G.lv.pal[zone];
      sctx.strokeStyle = col; sctx.fillStyle = col; sctx.lineWidth = lw;
      sctx.beginPath();
      for (let i = 0; i < list.length; i++) pathSnakeOn(sctx, list[i], X, Y, 0);
      sctx.stroke();
      sctx.beginPath();
      for (let i = 0; i < list.length; i++) headPathOn(sctx, list[i], X, Y, 0);
      sctx.fill();
    }
    G.cacheReady = true;
  }
  function drawOneStatic(s) {
    const sctx = G.staticCtx, P = G.cachePpu;
    const X = (wx) => (wx + CACHE_PAD) * P;
    const Y = (wy) => (wy + CACHE_PAD) * P;
    const col = G.lv.pal[s.zone];
    sctx.lineCap = "round"; sctx.lineJoin = "round";
    sctx.strokeStyle = col; sctx.fillStyle = col; sctx.lineWidth = Math.max(1.4, P * 0.3);
    sctx.beginPath(); pathSnakeOn(sctx, s, X, Y, 0); sctx.stroke();
    sctx.beginPath(); headPathOn(sctx, s, X, Y, 0); sctx.fill();
    s.inCache = true;
  }
  function eraseOneStatic(s) {
    const sctx = G.staticCtx, P = G.cachePpu;
    const ds = Math.max(1, P * 0.08), z = G.lv.z;
    for (let i = 0; i < s.tiles.length; i++) {
      const t = s.tiles[i];
      const px = (t.x + CACHE_PAD) * P, py = (t.y + CACHE_PAD) * P;
      sctx.fillStyle = "#07070c";
      sctx.fillRect(px, py, P, P);
      if (z[t.y][t.x] !== ".") {
        sctx.fillStyle = "rgba(255,255,255,.07)";
        sctx.fillRect(px + P * 0.5 - ds * 0.5, py + P * 0.5 - ds * 0.5, ds, ds);
      }
    }
    s.inCache = false;
  }

  // ── игра: тап, полёт, удар ────────────────────────────────
  function pickAt(px, py) {
    const [wx, wy] = toWorld(px, py);
    const cx = Math.floor(wx), cy = Math.floor(wy);
    if (cx >= 0 && cx < G.cols && cy >= 0 && cy < G.rows) { const o = G.owner[cy * G.cols + cx]; if (o !== -1) return G.snakes[o]; }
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
      if (G.cacheReady && s.inCache) eraseOneStatic(s);
      for (const t of s.tiles) G.owner[t.y * G.cols + t.x] = -1;
      G.left--;
      if (G.left === 0) {
        // страховка: если цикл кадров почему-то уснул (фоновая вкладка, особенности Safari), победа всё равно наступит
        const g = G;
        setTimeout(() => {
          if (G !== g || g.done || g.lost) return;
          g.snakes.forEach((t) => { if (t.st === "fly") t.st = "gone"; });
          startReveal(); requestDraw();
        }, 6000);
      }
      if (G.hint === s) G.hint = null;
      if (G.tut) { G.tut = null; syncTut(); }
      const now = performance.now();
      combo = now < comboUntil ? Math.min(combo + 1, 14) : 0;
      comboUntil = now + 700;
      tone(330 + combo * 45, "triangle", 0.08, 0.035, 760 + combo * 60);
      buzz(7);
      progress();
      requestDraw();
      return true;
    }
    // удар: линия доезжает до препятствия и отскакивает
    s.bump = { t: 0, k: Math.max(0.25, ob.k - 0.62) };
    const blocker = G.snakes[ob.id];
    blocker.flash = 1;
    if (G.cacheReady) {
      if (s.inCache) eraseOneStatic(s);
      if (blocker.inCache) eraseOneStatic(blocker);
    }
    G.hearts--;
    breakHeart(G.hearts);
    if (!isRM()) G.shake = 9;
    tone(150, "sawtooth", 0.14, 0.05, 70); buzz([30, 25, 40]);
    if (!save.tutBump) {
      save.tutBump = 1;
      persist();
      toast(UI.tut_bump, 3.2);
    }
    if (G.hearts <= 0) { G.lost = true; syncTut(); setTimeout(showLose, 650); }
    requestDraw();
    return false;
  }

  // ── обновление и цикл по требованию ───────────────────────
  function needsNextFrame() {
    if (!G) return false;
    const c = G.cam;
    if (!drag && (Math.abs(c.vx) > 1 || Math.abs(c.vy) > 1)) return true;
    if (G.shake > 0 || G.hint !== null || G.particles.length > 0) return true;
    if (G.left === 0 && !G.done && !G.lost) return true; // все линии сняты — нужен ещё кадр, чтобы начать победу (без частиц цикл иначе засыпал)
    if (G.reveal >= 0 && (!G.cardShown || G.reveal <= G.revealDur)) return true;
    for (let i = 0; i < G.snakes.length; i++) {
      const s = G.snakes[i];
      if (s.st === "gone") continue;
      if (s.appear < 1 || s.st === "fly" || s.bump || s.flash > 0) return true;
    }
    return false;
  }

  function update(dt) {
    if (!G) return;
    const rm = isRM();
    const c = G.cam;
    if (!drag && (Math.abs(c.vx) > 1 || Math.abs(c.vy) > 1)) {
      c.x += c.vx * dt; c.y += c.vy * dt;
      c.vx *= Math.pow(0.02, dt); c.vy *= Math.pow(0.02, dt);
      if (Math.abs(c.vx) <= 1) c.vx = 0;
      if (Math.abs(c.vy) <= 1) c.vy = 0;
      clampCam();
      syncTut();
    } else if (!drag) {
      c.vx = c.vy = 0;
    }
    G.shake = Math.max(0, G.shake - dt * 40);
    if (G.hintT > 0) { G.hintT -= dt; if (G.hintT <= 0) G.hint = null; }
    let flying = 0, anyGrowing = false;
    for (let i = 0; i < G.snakes.length; i++) {
      const s = G.snakes[i];
      if (s.st === "gone") continue;
      if (s.appear < 1) {
        s.appear = Math.min(1, s.appear + dt * 2.6);
        if (s.appear < 1) anyGrowing = true;
      }
      if (s.flash > 0) s.flash = Math.max(0, s.flash - dt * 2.5);
      if (s.bump) { s.bump.t += dt; if (s.bump.t > 0.34) s.bump = null; }
      if (s.st === "fly") {
        flying++;
        s.sp = Math.min(80, s.sp + 95 * dt); s.ph += s.sp * dt;
        if (!rm && Math.random() < 0.6) {
          const p = trackPos(s, s.ph + s.tiles.length - 1);
          G.particles.push({ x: p[0], y: p[1], vx: (Math.random() - 0.5) * 2, vy: (Math.random() - 0.5) * 2, life: 0.35, max: 0.35, col: color(s) });
        }
        if (s.ph > s.tiles.length + G.cols + G.rows + 2) { s.st = "gone"; flying--; }
      }
    }
    if (!G.cacheReady && !anyGrowing && G.reveal < 0) buildStaticCache();

    let wIdx = 0;
    for (let i = 0; i < G.particles.length; i++) {
      const p = G.particles[i];
      p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt;
      if (p.life > 0) G.particles[wIdx++] = p;
    }
    G.particles.length = wIdx;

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
  function fillMargins(rx, ry, rw, rh, cw, ch) {
    ctx.fillStyle = "#07070c";
    const x1 = Math.max(0, rx), y1 = Math.max(0, ry);
    const x2 = Math.min(cw, rx + rw), y2 = Math.min(ch, ry + rh);
    if (x2 <= x1 || y2 <= y1) { ctx.fillRect(0, 0, cw, ch); return; }
    if (y1 > 0) ctx.fillRect(0, 0, cw, y1);
    if (y2 < ch) ctx.fillRect(0, y2, cw, ch - y2);
    if (x1 > 0) ctx.fillRect(0, y1, x1, y2 - y1);
    if (x2 < cw) ctx.fillRect(x2, y1, cw - x2, y2 - y1);
  }

  function draw() {
    const cw = cv.width, ch = cv.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (!G) {
      ctx.fillStyle = "#07070c"; ctx.fillRect(0, 0, cw, ch);
      return;
    }
    const c = G.cam;
    const ox = c.x + (G.shake ? (Math.random() - 0.5) * G.shake : 0);
    const oy = c.y + (G.shake ? (Math.random() - 0.5) * G.shake : 0);
    const S = c.s;
    const X = (wx) => ox + wx * S, Y = (wy) => oy + wy * S;
    const lw = Math.max(1.4, S * 0.3);

    if (G.reveal >= 0) {
      ctx.fillStyle = "#07070c"; ctx.fillRect(0, 0, cw, ch);
      ctx.scale(dpr, dpr);
      ctx.lineCap = "round"; ctx.lineJoin = "round";
      ctx.fillStyle = "rgba(255,255,255,.07)";
      const ds = Math.max(1, S * 0.08), z = G.lv.z;
      for (let y = 0; y < G.rows; y++) {
        const row = z[y];
        for (let x = 0; x < G.cols; x++) if (row[x] !== ".") ctx.fillRect(X(x + 0.5) - ds / 2, Y(y + 0.5) - ds / 2, ds, ds);
      }
      drawReveal(X, Y, S);
    } else if (G.cacheReady) {
      for (let i = 0; i < G.snakes.length; i++) {
        const s = G.snakes[i];
        if (s.st === "gone") { if (s.inCache) eraseOneStatic(s); continue; }
        const ws = wantStatic(s);
        if (ws !== s.inCache) { if (ws) drawOneStatic(s); else eraseOneStatic(s); }
      }
      const P = G.cachePpu, sd = S * dpr;
      const swMax = G.staticCv.width, shMax = G.staticCv.height;
      if (Math.abs(sd - P) < 0.02) {
        const dx = Math.round((ox - CACHE_PAD * S) * dpr), dy = Math.round((oy - CACHE_PAD * S) * dpr);
        fillMargins(dx, dy, swMax, shMax, cw, ch);
        ctx.drawImage(G.staticCv, dx, dy);
      } else {
        ctx.imageSmoothingQuality = "low";
        const dx0 = (ox - CACHE_PAD * S) * dpr, dy0 = (oy - CACHE_PAD * S) * dpr;
        const scale = sd / P;
        const sx = Math.max(0, -dx0 / scale), sy = Math.max(0, -dy0 / scale);
        const sx2 = Math.min(swMax, (cw - dx0) / scale), sy2 = Math.min(shMax, (ch - dy0) / scale);
        const sw = sx2 - sx, sh = sy2 - sy;
        if (sw > 0 && sh > 0) {
          const rdx = dx0 + sx * scale, rdy = dy0 + sy * scale, rdw = sw * scale, rdh = sh * scale;
          fillMargins(Math.ceil(rdx), Math.ceil(rdy), Math.floor(rdw), Math.floor(rdh), cw, ch);
          ctx.drawImage(G.staticCv, sx, sy, sw, sh, rdx, rdy, rdw, rdh);
        } else {
          ctx.fillStyle = "#07070c"; ctx.fillRect(0, 0, cw, ch);
        }
      }
      ctx.scale(dpr, dpr);
      ctx.lineCap = "round"; ctx.lineJoin = "round";
    } else {
      ctx.fillStyle = "#07070c"; ctx.fillRect(0, 0, cw, ch);
      ctx.scale(dpr, dpr);
      ctx.lineCap = "round"; ctx.lineJoin = "round";
      ctx.fillStyle = "rgba(255,255,255,.07)";
      const ds = Math.max(1, S * 0.08), z = G.lv.z;
      for (let y = 0; y < G.rows; y++) {
        const row = z[y];
        for (let x = 0; x < G.cols; x++) if (row[x] !== ".") ctx.fillRect(X(x + 0.5) - ds / 2, Y(y + 0.5) - ds / 2, ds, ds);
      }
      const byZone = new Map();
      for (const s of G.snakes) {
        if (s.st === "idle" && !s.bump && s.flash <= 0 && s !== G.hint) {
          if (!byZone.has(s.zone)) byZone.set(s.zone, []);
          byZone.get(s.zone).push(s);
        }
      }
      for (const [zone, list] of byZone) {
        const col = G.lv.pal[zone];
        ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = lw;
        ctx.beginPath();
        for (const s of list) pathSnakeOn(ctx, s, X, Y, 0);
        ctx.stroke();
        ctx.beginPath();
        for (const s of list) headPathOn(ctx, s, X, Y, 0);
        ctx.fill();
      }
    }

    // особые (движущиеся / подсвеченные): подсказка, вспышка, удар, полёт
    for (let i = 0; i < G.snakes.length; i++) {
      const s = G.snakes[i];
      if (s.st === "gone") continue;
      if (G.cacheReady ? s.inCache : (s.st === "idle" && !s.bump && s.flash <= 0 && s !== G.hint)) continue;
      const col = color(s);
      let off = 0;
      if (s.bump) { const t = s.bump.t / 0.34; off = (t < 0.45 ? easeOut(t / 0.45) : 1 - easeIn((t - 0.45) / 0.55)) * s.bump.k; }
      if (s.st === "fly") off = s.ph;

      // Неоновый ореол без тяжёлого CPU shadowBlur
      if (s === G.hint || s.st === "fly") {
        ctx.globalAlpha = s === G.hint ? 0.28 + Math.sin(performance.now() / 120) * 0.1 : 0.24;
        ctx.strokeStyle = col;
        ctx.lineWidth = lw * (s === G.hint ? 2.6 : 2.15);
        ctx.beginPath(); pathSnakeOn(ctx, s, X, Y, off); ctx.stroke();
        ctx.globalAlpha = 1;
      }
      const coreCol = s.flash > 0 ? mix(col, "#ffffff", s.flash) : col;
      ctx.strokeStyle = coreCol; ctx.fillStyle = coreCol;
      ctx.lineWidth = lw * (s === G.hint ? 1.25 : 1);
      ctx.beginPath(); pathSnakeOn(ctx, s, X, Y, off); ctx.stroke();
      ctx.beginPath(); headPathOn(ctx, s, X, Y, off); ctx.fill();
    }

    // искры
    const pr = Math.max(1, S * 0.09);
    for (let i = 0; i < G.particles.length; i++) {
      const p = G.particles[i];
      ctx.globalAlpha = p.life / p.max;
      ctx.fillStyle = p.col;
      ctx.beginPath(); ctx.arc(X(p.x), Y(p.y), pr, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function pathSnakeOn(c2d, s, X, Y, off) {
    const n = s.tiles.length;
    const grow = s.appear < 1 ? Math.max(0, s.appear) : 1;
    if (grow <= 0) return;
    if (off === 0 && grow >= 1) {
      const t0 = s.tiles[n - 1];
      c2d.moveTo(X(t0.x + 0.5), Y(t0.y + 0.5));
      for (let k = n - 2; k >= 0; k--) { const t = s.tiles[k]; c2d.lineTo(X(t.x + 0.5), Y(t.y + 0.5)); }
      if (n === 1) { const d = GEN.DIR[s.dir]; c2d.lineTo(X(t0.x + 0.5 - d.dx * 0.18), Y(t0.y + 0.5 - d.dy * 0.18)); }
      return;
    }
    const start = off + (n - 1) * (1 - grow), end = off + n - 1;
    let first = true;
    const stepPoint = (k) => {
      const p = trackPos(s, k);
      if (first) { c2d.moveTo(X(p[0]), Y(p[1])); first = false; }
      else c2d.lineTo(X(p[0]), Y(p[1]));
    };
    stepPoint(start);
    for (let k = Math.ceil(start); k < end; k++) if (k > start) stepPoint(k);
    stepPoint(end);
    if (n === 1) { const p = trackPos(s, end), d = GEN.DIR[s.dir]; c2d.lineTo(X(p[0] - d.dx * 0.18), Y(p[1] - d.dy * 0.18)); }
  }

  function headPathOn(c2d, s, X, Y, off) {
    const grow = s.appear < 1 ? Math.max(0, s.appear) : 1;
    if (grow <= 0) return;
    const p = trackPos(s, off + s.tiles.length - 1), d = GEN.DIR[s.dir];
    const px = -d.dy, py = d.dx, L = 0.42, B = 0.05, Wd = 0.34 * grow;
    const tx = p[0] + d.dx * L, ty = p[1] + d.dy * L, bx = p[0] - d.dx * B, by = p[1] - d.dy * B;
    c2d.moveTo(X(tx), Y(ty)); c2d.lineTo(X(bx + px * Wd), Y(by + py * Wd)); c2d.lineTo(X(bx - px * Wd), Y(by - py * Wd)); c2d.closePath();
  }

  function drawReveal(X, Y, S) {
    const z = G.lv.z, pal = G.lv.pal, cx = G.cols / 2, cy = G.rows / 2, maxd = Math.hypot(cx, cy) || 1;
    const span = G.revealDur * 0.62, rm = isRM();
    for (let y = 0; y < G.rows; y++) for (let x = 0; x < G.cols; x++) {
      const ch = z[y][x]; if (ch === ".") continue;
      const delay = (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) / maxd) * span;
      const t = rm ? 1 : Math.min(1, Math.max(0, (G.reveal - delay) / 0.32));
      if (t <= 0) continue;
      const k = backOut(t) * 0.92;
      ctx.fillStyle = pal[+ch];
      const sz = S * k, px = X(x + 0.5) - sz / 2, py = Y(y + 0.5) - sz / 2;
      ctx.fillRect(px, py, sz, sz);
    }
    // своя картинка: после пикселей проявляется само фото
    const im = G.custom && G.custom.img;
    if (im && im.complete && im.naturalWidth) {
      const a = rm ? 1 : Math.min(1, Math.max(0, (G.reveal - G.revealDur * 0.6) / (G.revealDur * 0.35)));
      if (a > 0) { ctx.globalAlpha = a; ctx.drawImage(im, X(0), Y(0), X(G.cols) - X(0), Y(G.rows) - Y(0)); ctx.globalAlpha = 1; }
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
    const rm = isRM();
    G.done = true; G.tut = null; syncTut();
    G.reveal = 0; G.revealDur = rm ? 0.3 : G.custom && G.custom.img ? 2.6 : 1.5;
    fitCamera();
    try { if (window.sfx && sfx.win) sfx.win(); } catch (_) {}
    buzz([12, 30, 12, 30, 40]);
    const st = starsFor(G.hearts);
    if (G.custom) { if ((G.custom.stars || 0) < st) { G.custom.stars = st; window.ArrowsCustom.update(G.custom.id, { stars: st }); } }
    else if ((save.stars[G.i] || 0) < st) { save.stars[G.i] = st; persist(); pushServer(G.i, st); }
    G.starsWon = st;
    if (!rm) {
      for (let i = 0; i < 70; i++) {
        const a = Math.random() * 6.28, v = 4 + Math.random() * 12;
        G.particles.push({ x: G.cols / 2, y: G.rows / 2, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1.2, max: 1.2, col: G.lv.pal[i % G.lv.pal.length] });
      }
    }
    requestDraw();
  }
  function showWin() {
    if (G.custom) return showWinCustom();
    const last = G.i >= DATA.levels.length - 1;
    const st = G.starsWon;
    const picName = G.lv.n[LANG] || G.lv.n.ru;
    $("mCard").innerHTML = `<h3>${esc(UI.win)}</h3><div class="pname">${esc(G.lv.e)} ${esc(picName)}</div>
      <div class="stars">${[0, 1, 2].map((k) => `<span class="${k < st ? "on" : ""}" style="animation-delay:${0.12 + k * 0.16}s">⭐</span>`).join("")}</div>
      <div class="btns">${last ? "" : `<button class="cta" id="mNext" type="button">${esc(UI.next)}</button>`}
      <button class="sub share" id="mShare" type="button">🔗 ${esc(UI.share)}</button>
      <div class="pair"><button class="sub" id="mRetry" type="button">${esc(UI.retry)}</button>
      <button class="sub" id="mAlbum" type="button">${esc(UI.to_album)}</button></div></div>`;
    showModal(true);
    if (G) { fitCamera(); requestDraw(); }
    if (!last) $("mNext").onclick = () => openLevel(G.i + 1);
    $("mShare").onclick = () => {
      const text = fmt(UI.share_text, { e: G.lv.e, name: picName, lvl: G.i + 1, stars: "⭐".repeat(st) });
      const url = location.origin + "/games/arrows";
      if (window.LobbyUI && LobbyUI.shareResult) {
        LobbyUI.shareResult({ title: document.title, text, url });
      } else if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text + "\n" + url).catch(() => {});
      }
    };
    $("mRetry").onclick = () => openLevel(G.i);
    $("mAlbum").onclick = openAlbum;
    focusBtn(last ? $("mRetry") : $("mNext"));
  }
  function showLose() {
    $("mCard").innerHTML = `<h3>💔 ${esc(UI.lose)}</h3><p>${esc(UI.lose_sub)}</p>
      <div class="btns"><button class="cta" id="mRetry" type="button">${esc(UI.retry)}</button>
      <button class="sub" id="mLv" type="button">${esc(UI.to_levels)}</button></div>`;
    showModal();
    $("mRetry").onclick = () => (G.custom ? playCustom(G.custom.id) : openLevel(G.i));
    $("mLv").onclick = () => (G.custom ? openCustom() : openLevels());
    focusBtn($("mRetry"));
  }
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  function showModal(win) {
    $("toast").classList.remove("on");
    clearTimeout(toastTimer);
    $("modal").classList.toggle("win", !!win);
    $("modal").classList.add("on");
  }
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
  let toastTimer = 0;
  function toast(text, sec) {
    const t = $("toast");
    t.textContent = text;
    t.classList.add("on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("on"), (sec || 2) * 1000);
  }
  function useHint() {
    if (!G || G.done || G.lost) return;
    if (G.hints <= 0) { toast(UI.hint_none); return; }
    const free = G.snakes.filter((s) => s.st === "idle" && !obstacle(s));
    if (!free.length) return;
    free.sort((a, b) => b.tiles.length - a.tiles.length);
    G.hint = free[0]; G.hintT = 2.6; G.hints--; $("hHints").textContent = G.hints;
    const h = G.hint.tiles[0], c = G.cam, sx = c.x + (h.x + 0.5) * c.s, sy = c.y + (h.y + 0.5) * c.s, r = viewRect();
    if (sx < r.x || sx > r.x + r.w || sy < r.y || sy > r.y + r.h) { c.x += r.x + r.w / 2 - sx; c.y += r.y + r.h / 2 - sy; clampCam(); syncTut(); }
    tone(660, "sine", 0.1, 0.03, 990);
    requestDraw();
  }

  // ── экраны ────────────────────────────────────────────────
  function setScreen(id) {
    ["home", "levels", "album", "custom"].forEach((s) => $(s).classList.toggle("on", s === id));
    document.body.classList.toggle("playing", !id);
  }
  const firstOpen = () => { for (let i = 0; i < DATA.levels.length; i++) if (!save.stars[i]) return i; return 0; };
  const unlocked = (i) => i === 0 || DEBUG || !!save.stars[i - 1] || !!save.stars[i];
  // мини-картинка: одна клетка = один пиксель через ImageData, потом одно масштабирование (раньше fillRect на каждую клетку — 160 уровней по 10 тыс. клеток тормозили экран уровней)
  const picCache = new WeakMap();
  function picBitmap(lv, solved) {
    let byLv = picCache.get(lv);
    if (!byLv) { byLv = {}; picCache.set(lv, byLv); }
    const key = solved ? "on" : "off";
    let c = byLv[key];
    if (c) return c;
    c = document.createElement("canvas"); c.width = lv.w; c.height = lv.h;
    const g = c.getContext("2d"), img = g.createImageData(lv.w, lv.h), d = img.data;
    const rgb = (solved ? lv.pal : ["#262534"]).map((h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]);
    for (let y = 0; y < lv.h; y++) {
      const row = lv.z[y];
      for (let x = 0; x < lv.w; x++) {
        const ch = row.charCodeAt(x); if (ch === 46) continue; // "."
        const col = rgb[solved ? ch - 48 : 0], o = (y * lv.w + x) * 4;
        d[o] = col[0]; d[o + 1] = col[1]; d[o + 2] = col[2]; d[o + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    byLv[key] = c;
    return c;
  }
  function drawPic(canvas, lv, solved) {
    const g = canvas.getContext("2d"), cw = canvas.width, ch = canvas.height, s = Math.min(cw / lv.w, ch / lv.h) * 0.86;
    const ox = (cw - lv.w * s) / 2, oy = (ch - lv.h * s) / 2;
    g.clearRect(0, 0, cw, ch);
    g.imageSmoothingEnabled = false;
    g.drawImage(picBitmap(lv, solved), Math.round(ox), Math.round(oy), Math.round(lv.w * s), Math.round(lv.h * s));
    if (!solved) { g.fillStyle = "rgba(255,255,255,.55)"; g.font = `900 ${Math.round(cw * 0.3)}px system-ui`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("?", cw / 2, ch / 2); }
  }
  function renderHome() {
    const i = firstOpen();
    const doneAll = Object.keys(save.stars).length >= DATA.levels.length;
    $("bPlay").textContent = doneAll ? UI.again_all : fmt(UI.play, { n: i + 1 });
    drawPic($("nextPrev"), DATA.levels[i], !!save.stars[i]);
    $("homeCount").textContent = fmt(UI.collected, { a: Object.keys(save.stars).length, b: DATA.levels.length });
  }
  function openHome() { G = null; syncTut(); hideModal(); setScreen("home"); renderHome(); requestDraw(); }
  // плитки уровней рисуются, только когда попадают на экран (160 картинок сразу — заметная пауза на слабых телефонах)
  const lazyIO = "IntersectionObserver" in window ? new IntersectionObserver((ents) => {
    for (const e of ents) {
      if (!e.isIntersecting || !e.target._pic) continue;
      const [lv, solved] = e.target._pic; e.target._pic = null;
      drawPic(e.target, lv, solved); lazyIO.unobserve(e.target);
    }
  }, { rootMargin: "300px 0px" }) : null;
  function openLevels() {
    if (lazyIO) lazyIO.disconnect();
    hideModal();
    const grid = $("lvGrid"); grid.textContent = "";
    const cur = firstOpen();
    DATA.levels.forEach((lv, i) => {
      const b = document.createElement("button"); b.type = "button"; b.className = "tile";
      const open = unlocked(i), st = save.stars[i] || 0;
      if (!open) b.classList.add("locked"); if (i === cur) b.classList.add("cur");
      const c = document.createElement("canvas"); c.width = 120; c.height = 120;
      if (lazyIO) { c._pic = [lv, st > 0]; lazyIO.observe(c); } else drawPic(c, lv, st > 0);
      b.appendChild(c);
      b.insertAdjacentHTML("beforeend", `<span class="num">${i + 1}</span><span class="st">${st ? "★".repeat(st) : open ? "" : "🔒"}</span>`);
      b.setAttribute("aria-label", (i + 1) + (st ? " " + (lv.n[LANG] || lv.n.ru) : ""));
      b.onclick = () => (open ? openLevel(i) : toast(UI.locked));
      grid.appendChild(b);
    });
    G = null; syncTut(); setScreen("levels"); requestDraw();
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
    G = null; syncTut(); setScreen("album"); requestDraw();
  }

  // ── своя картинка ─────────────────────────────────────────
  const CU = window.ArrowsCustom;
  const SIZES = { s: 40, m: 64, l: 90, xl: 120 };
  const cust = { img: null, size: save.cSize || "m", k: save.cK || 6, bg: save.cBg !== 0, lv: null };
  function openCustom() {
    hideModal(); G = null; syncTut();
    renderCustomOpts(); renderCustomList();
    setScreen("custom"); requestDraw();
  }
  function renderCustomOpts() {
    document.querySelectorAll("#cuSize button").forEach((b) => b.classList.toggle("on", b.dataset.v === cust.size));
    document.querySelectorAll("#cuK button").forEach((b) => b.classList.toggle("on", +b.dataset.v === cust.k));
    $("cuBg").classList.toggle("on", cust.bg); $("cuBg").setAttribute("aria-pressed", String(cust.bg));
    $("cuEdit").hidden = !cust.img;
    $("cuPick").textContent = cust.img ? UI.cu_other : UI.cu_pick;
  }
  function bakePreview() {
    if (!cust.img) return;
    cust.lv = CU.bake(cust.img, { n: SIZES[cust.size], k: cust.k, bg: cust.bg });
    const c = $("cuPrev"); c.width = 360; c.height = 360;
    drawPic(c, cust.lv, true);
    $("cuInfo").textContent = fmt(UI.cu_info, { w: cust.lv.w, h: cust.lv.h, c: cust.lv.cells });
  }
  function loadFile(f) {
    if (!f || !/^image\//.test(f.type || "image/")) { toast(UI.cu_bad); return; }
    const url = URL.createObjectURL(f), im = new Image();
    im.onload = () => { cust.img = im; renderCustomOpts(); bakePreview(); };
    im.onerror = () => { URL.revokeObjectURL(url); toast(UI.cu_bad); };
    im.src = url;
  }
  function renderCustomList() {
    const box = $("cuList"); box.textContent = "";
    const all = CU.list();
    $("cuMineH").hidden = !all.length;
    for (const lv of all) {
      const d = document.createElement("div"); d.className = "ccard";
      const b = document.createElement("button"); b.type = "button"; b.className = "cplay";
      b.setAttribute("aria-label", UI.cu_play + " · " + lv.w + "×" + lv.h);
      const c = document.createElement("canvas"); c.width = 160; c.height = 160;
      if (lv.stars && lv.thumb) { const im = new Image(); im.onload = () => { const g = c.getContext("2d"), s = Math.min(160 / im.width, 160 / im.height); g.drawImage(im, (160 - im.width * s) / 2, (160 - im.height * s) / 2, im.width * s, im.height * s); }; im.src = lv.thumb; }
      else drawPic(c, lv, true);
      b.appendChild(c);
      b.insertAdjacentHTML("beforeend", `<span class="st">${lv.stars ? "★".repeat(lv.stars) : lv.w + "×" + lv.h}</span>`);
      b.onclick = () => playCustom(lv.id);
      const x = document.createElement("button"); x.type = "button"; x.className = "cdel"; x.textContent = "✕"; x.setAttribute("aria-label", UI.cu_del);
      x.onclick = () => { if (confirm(UI.cu_del_q)) { CU.remove(lv.id); renderCustomList(); } };
      d.append(b, x); box.appendChild(d);
    }
  }
  function playCustom(id) {
    const lv = CU.list().find((x) => x.id === id); if (!lv) { openCustom(); return; }
    toast(UI.cu_building, 1.2);
    setTimeout(() => {
      const zones = zonesOf(lv); let L = null;
      const seed = [...id].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7);
      const maxLen = Math.min(140, Math.round(18 + Math.max(lv.w, lv.h) * 0.7));
      for (let k = 0; k < 6 && !(L && L.ok); k++) L = GEN.generate(zones, { seed: seed + k * 31, minLen: 8, maxLen, minKeep: 3 });
      if (!L.ok) L = GEN.generate(zones, { seed: 7, minLen: 4, maxLen: 12, minKeep: 2 });
      const img = lv.thumb ? Object.assign(new Image(), { src: lv.thumb }) : null;
      lv.n = { ru: UI.my_pic, uk: UI.my_pic, en: UI.my_pic, de: UI.my_pic };
      beginLevel(lv, L, -1, { id, img, stars: lv.stars || 0 });
    }, 30);
  }
  function showWinCustom() {
    const st = G.starsWon;
    $("mCard").innerHTML = `<h3>${esc(UI.win)}</h3><div class="pname">📷 ${esc(UI.my_pic)}</div>
      <div class="stars">${[0, 1, 2].map((k) => `<span class="${k < st ? "on" : ""}" style="animation-delay:${0.12 + k * 0.16}s">⭐</span>`).join("")}</div>
      <p class="priv">${esc(UI.cu_private)}</p>
      <div class="btns"><button class="cta" id="mMine" type="button">${esc(UI.cu_mine)}</button>
      <div class="pair"><button class="sub" id="mRetry" type="button">${esc(UI.retry)}</button>
      <button class="sub share" id="mShare" type="button">🔗 ${esc(UI.share)}</button></div></div>`;
    showModal(true);
    if (G) { fitCamera(); requestDraw(); }
    $("mMine").onclick = openCustom;
    $("mRetry").onclick = () => playCustom(G.custom.id);
    $("mShare").onclick = () => { // делимся только результатом, без картинки
      const text = fmt(UI.cu_share, { stars: "⭐".repeat(st) }), url = location.origin + "/games/arrows";
      if (window.LobbyUI && LobbyUI.shareResult) LobbyUI.shareResult({ title: document.title, text, url });
    };
    focusBtn($("mMine"));
  }
  $("bCustom").onclick = openCustom;
  $("bCuBack").onclick = openHome;
  $("cuPick").onclick = () => $("cuFile").click();
  $("cuFile").onchange = (e) => { loadFile(e.target.files && e.target.files[0]); e.target.value = ""; };
  document.querySelectorAll("#cuSize button").forEach((b) => b.onclick = () => { cust.size = b.dataset.v; save.cSize = cust.size; persist(); renderCustomOpts(); bakePreview(); });
  document.querySelectorAll("#cuK button").forEach((b) => b.onclick = () => { cust.k = +b.dataset.v; save.cK = cust.k; persist(); renderCustomOpts(); bakePreview(); });
  $("cuBg").onclick = () => { cust.bg = !cust.bg; save.cBg = cust.bg ? 1 : 0; persist(); renderCustomOpts(); bakePreview(); };
  $("cuGo").onclick = () => {
    if (!cust.lv) return;
    if (cust.lv.cells < 40) { toast(UI.cu_small); return; }
    const lv = Object.assign({}, cust.lv, { thumb: CU.thumb(cust.img, 320), stars: 0 });
    const saved = CU.add(lv);
    playCustom(saved.id);
  };
  // перетаскивание файла на экран (ПК)
  $("custom").addEventListener("dragover", (e) => { e.preventDefault(); });
  $("custom").addEventListener("drop", (e) => { e.preventDefault(); loadFile(e.dataTransfer.files && e.dataTransfer.files[0]); });

  // ── ввод: тап, перетаскивание с инерцией, щипок, колесо ───
  const ptrs = new Map();
  let drag = null, pinch = null, lastEmptyTap = 0;
  cv.addEventListener("pointerdown", (e) => {
    if (!G) return;
    try { cv.setPointerCapture(e.pointerId); } catch (_) {}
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
      G.cam.x += mx - pinch.mx; G.cam.y += my - pinch.my; clampCam(); syncTut();
      pinch = { d, mx, my };
      requestDraw();
      return;
    }
    if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 9) drag.moved = true;
      if (drag.moved) {
        const now = performance.now(), dt = Math.max(1, now - drag.t) / 1000;
        G.cam.x += dx; G.cam.y += dy; clampCam(); syncTut();
        drag.vx = dx / dt; drag.vy = dy / dt; drag.t = now;
        requestDraw();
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
      else if (!isRM()) { G.cam.vx = drag.vx * 0.9; G.cam.vy = drag.vy * 0.9; requestDraw(); }
      drag = null;
    }
  }
  cv.addEventListener("pointerup", endPtr); cv.addEventListener("pointercancel", endPtr);
  cv.addEventListener("wheel", (e) => {
    if (!G) return;
    e.preventDefault();
    zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0016));
    requestDraw();
  }, { passive: false });
  function onTap(px, py) {
    if (G.done || G.lost) return;
    const s = pickAt(px, py);
    if (s) { tapSnake(s); return; }
    const now = performance.now();
    if (now - lastEmptyTap < 320) {
      if (G.cam.s > fitScale() * 1.3) fitCamera(); else zoomAt(px, py, 2.4);
      requestDraw();
      lastEmptyTap = 0;
    } else lastEmptyTap = now;
  }

  // ── клавиатура на ПК ──────────────────────────────────────
  window.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = e.target && e.target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;
    const rmModal = document.getElementById("rulesModal");
    const afxModal = document.getElementById("arcadeGameOverModal");
    if ((rmModal && rmModal.classList.contains("open")) || (afxModal && afxModal.classList.contains("open"))) return;

    const k = e.key.toLowerCase();
    const code = e.code || "";

    if (k === "escape") {
      if ($("modal").classList.contains("on")) {
        e.preventDefault();
        hideModal();
        if (G) { fitCamera(); requestDraw(); }
        return;
      }
      if ($("levels").classList.contains("on") || $("album").classList.contains("on")) {
        e.preventDefault();
        openHome();
        return;
      }
      if (G) {
        e.preventDefault();
        openLevels();
      }
      return;
    }

    if (!G || $("modal").classList.contains("on")) return;
    const pan = Math.max(48, Math.round(Math.min(W, H) * 0.12));

    if (e.key === "ArrowLeft" || k === "a" || code === "KeyA") {
      e.preventDefault(); G.cam.vx = G.cam.vy = 0; G.cam.x += pan; clampCam(); syncTut(); requestDraw();
    } else if (e.key === "ArrowRight" || k === "d" || code === "KeyD") {
      e.preventDefault(); G.cam.vx = G.cam.vy = 0; G.cam.x -= pan; clampCam(); syncTut(); requestDraw();
    } else if (e.key === "ArrowUp" || k === "w" || code === "KeyW") {
      e.preventDefault(); G.cam.vx = G.cam.vy = 0; G.cam.y += pan; clampCam(); syncTut(); requestDraw();
    } else if (e.key === "ArrowDown" || k === "s" || code === "KeyS") {
      e.preventDefault(); G.cam.vx = G.cam.vy = 0; G.cam.y -= pan; clampCam(); syncTut(); requestDraw();
    } else if (k === "+" || k === "=" || code === "NumpadAdd") {
      e.preventDefault(); zoomAt(W / 2, H / 2, 1.25); requestDraw();
    } else if (k === "-" || k === "_" || code === "NumpadSubtract") {
      e.preventDefault(); zoomAt(W / 2, H / 2, 0.8); requestDraw();
    } else if (k === "0" || code === "Numpad0" || k === "f") {
      e.preventDefault(); fitCamera(); requestDraw();
    } else if (k === "h" || code === "KeyH") {
      e.preventDefault(); useHint();
    } else if (k === "r" || code === "KeyR") {
      e.preventDefault(); openLevel(G.i);
    }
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
  $("bFit").onclick = () => { if (G) { fitCamera(); requestDraw(); } };

  // ── размер и цикл по требованию ───────────────────────────
  let rafId = 0, dirty = true, lastTs = 0;
  function requestDraw() {
    dirty = true;
    if (!rafId) {
      lastTs = performance.now();
      rafId = requestAnimationFrame(frame);
    }
  }
  function frame(now) {
    rafId = 0;
    const dt = Math.min(0.05, Math.max(0, (now - lastTs) / 1000));
    lastTs = now;
    const activeBefore = needsNextFrame();
    if (activeBefore) update(dt);
    const activeAfter = needsNextFrame();
    if (dirty || activeBefore || activeAfter) {
      dirty = false;
      draw();
    }
    if (activeAfter || dirty) {
      rafId = requestAnimationFrame(frame);
    }
  }

  function resize() {
    W = window.innerWidth; H = window.innerHeight;
    const maxDpr = Math.sqrt(1500000 / Math.max(1, W * H));
    dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1, maxDpr));
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    if (G) {
      fitCamera();
      if (G.cacheReady) buildStaticCache();
    }
    requestDraw();
  }
  window.addEventListener("resize", resize);
  resize();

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
    custom: () => cust,
    loadImg: (src) => new Promise((res) => { const im = new Image(); im.onload = () => { cust.img = im; renderCustomOpts(); bakePreview(); res(cust.lv && { w: cust.lv.w, h: cust.lv.h, cells: cust.lv.cells, colors: cust.lv.pal.length }); }; im.src = src; }),
  };
})();
