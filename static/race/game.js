/* Гонки 2.0 — псевдо-3D трасса (повороты, холмы), свободный руль, дрифт, нитро за обгоны впритирку, соперники и трафик,
 * карьера 24 заезда в 6 городах (гонка, на время, обгоны, дрифт), бесконечная трасса с чекпоинтами, заезд дня с призраком,
 * гараж: 6 машин, прокачка, покраска. Графика: race/art.js, трассы и данные: race/tracks.js, тексты: window.RACE_UI.
 * Отладка: ?debug=1 → window.__race { G(), P(), start(mode, i), finish(ok), set(obj), tick(sec) } — ничего не сохраняется.
 */
(function () {
  "use strict";
  const A = window.RaceArt, TR = window.RaceTracks;
  const UIALL = window.RACE_UI;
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
  const SAVE_KEY = "race2_v1";
  let save = { coins: 0, car: "street", paint: {}, owned: { street: 1 }, up: {}, camp: {}, daily: {}, ghost: null };
  try { save = Object.assign(save, JSON.parse(localStorage.getItem(SAVE_KEY) || "{}")); } catch (_) {}
  for (const k of ["paint", "owned", "up", "camp", "daily"]) if (!save[k] || typeof save[k] !== "object") save[k] = {};
  save.owned.street = 1;
  let bestDist = +(localStorage.getItem("jg_best_race") || localStorage.getItem("jg_race_best") || 0) || 0;
  const persist = () => { if (DEBUG) return; try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (_) {} };
  const isAuth = () => { try { return !!localStorage.getItem("jg_auth_user"); } catch (_) { return false; } };
  async function pullServer() {
    if (DEBUG || !isAuth()) return;
    try {
      const r = await fetch("/games/progress?game=race", { credentials: "include" });
      if (r.status === 401) { try { localStorage.removeItem("jg_auth_user"); } catch (_) {} return; }
      if (!r.ok) return;
      const d = await r.json(); let ch = false;
      for (const [k, v] of Object.entries((d && d.levels) || {})) { const i = Number(k) - 1; if (i >= 0 && i < TR.EVENTS.length && (save.camp[i] || 0) < v) { save.camp[i] = v; ch = true; } }
      if (ch) { persist(); if ($("home").classList.contains("on")) renderHome(); }
    } catch (e) { console.warn("[race] progress sync failed", e); }
  }
  function pushServer(i, stars) {
    if (DEBUG || !isAuth()) return;
    fetch("/games/progress", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ game: "race", level: i + 1, stars }) }).catch(() => {});
  }
  const tone = (f, type, d, v, f2) => { try { if (window.sfx && sfx.playTone) sfx.playTone(f, type, d, v, f2); } catch (_) {} };
  const buzz = (p) => { try { if (window.ArcadeFX && ArcadeFX.vibrate) ArcadeFX.vibrate(p); } catch (_) {} };
  const fx = () => (window.ArcadeFX && !isRM() ? ArcadeFX : null);

  // ── машина игрока ─────────────────────────────────────────
  const carDef = (id) => TR.CARS.find((c) => c.id === id) || TR.CARS[0];
  const upOf = (id) => Object.assign({ spd: 0, acc: 0, hnd: 0, nit: 0 }, save.up[id] || {});
  const paintOf = (id) => save.paint[id] || TR.PAINTS[TR.CARS.findIndex((c) => c.id === id) % TR.PAINTS.length];
  function stats(id) { const d = carDef(id), u = upOf(id); const k = (n) => 1 + 0.035 * n; return { spd: d.spd * k(u.spd), acc: d.acc * k(u.acc), hnd: d.hnd * k(u.hnd), nit: d.nit * k(u.nit), offroad: d.offroad || 0.25, heavy: !!d.heavy }; }

  // ── константы проекции ────────────────────────────────────
  const SEG = TR.SEG, ROAD = 2000, CAM_H = 1000, DEPTH = 1 / Math.tan((100 / 2) * Math.PI / 180), PZ = CAM_H * DEPTH;
  const BASE_MAX = SEG * 60, KMH = 290, CENTRIFUGAL = 0.3;
  const CAR_WORLD = 760, PLAYER_HALF = 0.2;
  const CFG = { noSprites: false, noFog: false, rs: 0, smooth: true };
  const cv = $("cv"), ctx = cv.getContext("2d", { alpha: false });
  let W = 0, H = 0, RS = 1, sx = 1, sy = 1, cx = 0, cy = 0, DRAW = 170;

  function layout() {
    const dpr = window.devicePixelRatio || 1;
    W = window.innerWidth; H = window.innerHeight;
    RS = CFG.rs || Math.min(dpr, W * H > 900000 ? 1 : 1.5);
    cv.width = Math.round(W * RS); cv.height = Math.round(H * RS);
    const portrait = H > W * 1.1;
    sx = (W / 2) * (portrait ? 0.62 : 1);
    cy = portrait ? H * 0.42 : H * 0.47;
    sy = H * (portrait ? 0.87 : 0.9) - cy; // машина игрока стоит чуть выше низа экрана, под ней ещё видна дорога
    cx = W / 2;
    DRAW = CFG.draw || (portrait ? 150 : 190);
    skyCache = null;
    if (G) requestDraw();
  }

  // ── кэши спрайтов ─────────────────────────────────────────
  const propCache = new Map();
  function propImg(kind, v, theme) {
    const vv = kind === "billboard" ? v % 8 : kind === "graffiti" ? v % 10 : v % 6;
    const key = theme + "|" + kind + "|" + vv;
    let p = propCache.get(key);
    if (!p) { p = A.prop(kind, vv, theme, () => requestDraw()); propCache.set(key, p); }
    return p;
  }
  const carCache = new Map();
  function carImg(spec, steer, nitro) {
    const key = spec.body + spec.color + (spec.accent || "") + steer + (nitro ? 1 : 0);
    let c = carCache.get(key);
    if (!c) { c = A.car(spec, steer, nitro); carCache.set(key, c); }
    return c;
  }
  let skyCache = null;
  function skyImg(theme) {
    if (!skyCache || skyCache.theme !== theme || skyCache.W !== W) skyCache = { theme, W, c: A.sky(theme, W, Math.round(cy)) };
    return skyCache.c;
  }

  // ── партия ────────────────────────────────────────────────
  let G = null;
  function todayNum() { const d = new Date(); return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000); }
  function todayKey() { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }

  function newGame(mode, idx) {
    let ev, track;
    if (mode === "career") {
      ev = TR.EVENTS[idx];
      track = TR.build({ seed: ev.seed, theme: ev.city, len: ev.len, curvy: ev.curvy, hilly: ev.hilly, coins: ev.type !== "drift", checkpoints: ev.checkpoints });
    } else if (mode === "daily") {
      const dn = todayNum();
      ev = { type: "daily", laps: 2, city: TR.CITIES[dn % TR.CITIES.length], seed: 70000 + dn };
      track = TR.build({ seed: ev.seed, theme: ev.city, len: 1100, curvy: 0.75, hilly: 0.6, coins: false });
    } else {
      mode = "endless";
      ev = { type: "endless", laps: 9999, city: TR.CITIES[Math.floor(Math.random() * TR.CITIES.length)], seed: Math.floor(Math.random() * 1e6), traffic: 14 };
      track = TR.build({ seed: ev.seed, theme: ev.city, len: 1600, curvy: 0.55, hilly: 0.5, coins: true, checkpoints: 3 });
    }
    const st = stats(save.car);
    const g = {
      mode, idx: idx | 0, ev, track, st, cars: [],
      P: { x: 0, z: 0, speed: 0, steer: 0, lap: 0, nitro: 0, boost: 0, drift: false, driftT: 0, driftPts: 0, driftMul: 1, bump: 0, coins: 0, near: 0, nearChain: 0, nearT: 0, maxKmh: 0 },
      t: 0, timer: 0, phase: "count", countT: 3.2, over: false, paused: false, result: null,
      overtakes: 0, driftTotal: 0, cpsDone: 0, totalDist: 0, ghostRec: [], ghost: null, skyOff: 0, shake: 0, crashes: 0,
    };
    // соперники и трафик
    if (ev.type === "race") {
      TR.RIVALS.slice(0, ev.rivals).forEach((rv, k) => {
        g.cars.push({ kind: "rival", name: rv.name, spec: rv, x: k % 2 ? 0.45 : -0.45, tx: k % 2 ? 0.45 : -0.45, z: PZ + SEG * (6 + k * 5), speed: 0, lap: 0, skill: ev.skill * (0.96 + 0.03 * (4 - k) / 4), done: false });
      });
    }
    const nTraffic = ev.traffic || (mode === "endless" ? 14 : 0);
    for (let k = 0; k < nTraffic; k++) addTraffic(g, SEG * 40 + Math.random() * (track.len - SEG * 80));
    // таймеры
    const par = track.len * (ev.laps > 50 ? 1 : ev.laps) / (BASE_MAX * 0.8);
    g.par = par;
    if (ev.type === "time") { g.timer = par * 0.45; g.cpAdd = par * 0.2; }
    if (ev.type === "overtake") g.timer = ev.timeLimit;
    if (mode === "endless") { g.timer = 35; g.cpAdd = 13; }
    if (mode === "daily" && save.ghost && save.ghost.day === todayKey() && Array.isArray(save.ghost.s)) g.ghost = save.ghost;
    return g;
  }
  function addTraffic(g, z) {
    const sp = TR.TRAFFIC[Math.floor(Math.random() * TR.TRAFFIC.length)];
    const lane = [-0.66, 0, 0.66][Math.floor(Math.random() * 3)];
    g.cars.push({ kind: "traffic", spec: sp, x: lane, tx: lane, z, speed: BASE_MAX * (0.3 + Math.random() * 0.25), passed: false, rel: 1 });
  }

  const segAt = (g, z) => g.track.segs[Math.floor(z / SEG) % g.track.N];
  const wrap = (z, L) => ((z % L) + L) % L;

  // ── обновление ────────────────────────────────────────────
  const inp = { left: false, right: false, brake: false, ax: 0 };
  function update(dt) {
    const g = G, P = g.P, T = A.THEMES[g.track.theme], L = g.track.len, st = g.st;
    if (g.phase === "count") {
      const before = Math.ceil(g.countT);
      g.countT -= dt;
      const now = Math.ceil(g.countT);
      if (now !== before && now > 0) { tone(440, "square", 0.12, 0.1); showBig(String(now)); }
      if (g.countT <= 0) { g.phase = "go"; tone(880, "square", 0.25, 0.12); showBig(UI.go); }
      return;
    }
    if (g.phase !== "go") { // финиш: машина катится, ничего не считаем
      P.speed = Math.max(0, P.speed - BASE_MAX * 0.4 * dt);
      P.z = wrap(P.z + P.speed * dt, L);
      return;
    }
    g.t += dt;
    const seg = segAt(g, P.z + PZ);
    const maxS = BASE_MAX * st.spd * (P.boost > 0 ? 1.32 : 1);
    const pct = P.speed / BASE_MAX;
    const grip = T.grip;
    // руль: клавиши или касание (ax — аналог от −1 до 1)
    const want = inp.ax || ((inp.right ? 1 : 0) - (inp.left ? 1 : 0));
    P.steer += (want - P.steer) * Math.min(1, dt * 9);
    const dx = dt * 2 * pct * st.hnd * grip;
    // дрифт: тормоз + руль на скорости
    if (!P.drift && inp.brake && Math.abs(P.steer) > 0.3 && pct > 0.45) { P.drift = true; P.driftT = 0; P.driftPts = 0; P.driftMul = 1; P.driftDir = Math.sign(P.steer); tone(300, "sawtooth", 0.15, 0.05, 200); }
    if (P.drift && (!inp.brake || pct < 0.3 || Math.abs(P.steer) < 0.12)) endDrift(g, true);
    P.x += P.steer * dx * (P.drift ? 1.25 : 1);
    P.x -= dx * pct * seg.curve * CENTRIFUGAL * (P.drift ? 0.35 : 1) / grip;
    if (P.drift) {
      P.driftT += dt;
      P.speed -= BASE_MAX * 0.06 * dt;
      const k = (0.6 + Math.abs(seg.curve) / 3) * pct * 60 * dt * P.driftMul;
      P.driftPts += k;
      if (P.driftT > 1.5 * P.driftMul && P.driftMul < 5) P.driftMul++;
      P.nitro = Math.min(100, P.nitro + dt * 11 * st.nit);
    } else if (inp.brake) P.speed -= BASE_MAX * 1.1 * dt;
    else P.speed += (BASE_MAX / 4.5) * st.acc * (P.boost > 0 ? 2 : 1) * dt * (pct < 0.15 ? 1.6 : 1);
    if (P.boost > 0) { P.boost -= dt; if (P.boost <= 0) P.boost = 0; }
    // съезд с дороги
    if (Math.abs(P.x) > 1.05) {
      const lim = maxS * st.offroad;
      if (P.speed > lim) P.speed -= BASE_MAX * 1.4 * dt;
      if (P.drift) endDrift(g, false);
      g.shake = Math.max(g.shake, 2);
      for (const sp of seg.sprites) {
        if (sp.kind === "gate" || sp.kind === "checkpoint") continue;
        const half = Math.min(0.5, propImg(sp.kind, sp.v, g.track.theme).w / ROAD / 2);
        if (Math.abs(P.x - sp.off) < PLAYER_HALF + half * 0.5) { crash(g, 0.25); P.x += (P.x > sp.off ? 1 : -1) * 0.15; break; }
      }
    }
    P.x = Math.max(-2.4, Math.min(2.4, P.x));
    P.speed = Math.max(0, Math.min(P.speed, maxS));
    // машины
    const oldZ = P.z;
    P.z = wrap(P.z + P.speed * dt, L);
    const lapped = P.z < oldZ;
    g.totalDist += P.speed * dt;
    const pz = P.z + PZ, opz = oldZ + PZ;
    for (const c of g.cars) {
      const prevRel = relZ(c.z, opz, L); // до хода игрока и машины
      if (c.kind === "rival") updateRival(g, c, dt);
      else { c.z = wrap(c.z + c.speed * dt, L); if (Math.random() < dt * 0.05) c.tx = [-0.66, 0, 0.66][Math.floor(Math.random() * 3)]; c.x += (c.tx - c.x) * Math.min(1, dt * 1.5); }
      const rel = relZ(c.z, pz, L);
      // столкновение
      if (Math.abs(rel) < SEG * 0.9 && Math.abs(c.x - P.x) < PLAYER_HALF * 2 * 0.9) {
        if (P.speed > c.speed && rel > -SEG * 0.3) {
          crash(g, st.heavy ? 0.85 : 0.55, c);
          P.speed = Math.min(P.speed, c.speed * (st.heavy ? 0.95 : 0.7));
          P.x += (P.x >= c.x ? 1 : -1) * 0.12;
          if (c.kind === "rival") c.speed *= st.heavy ? 0.8 : 0.95;
        }
      }
      // обгон и «впритирку»
      if (prevRel > 0 && rel <= 0 && rel > -SEG * 4) {
        const gap = Math.abs(c.x - P.x);
        if (c.kind === "traffic") g.overtakes++;
        if (gap < 0.55 && gap >= PLAYER_HALF * 1.6) nearMiss(g, c);
      }
    }
    // монеты
    for (const s of [segAt(g, pz), segAt(g, pz + SEG)]) for (const co of s.coins) if (!co.got && Math.abs(co.off - P.x) < 0.28) {
      co.got = true; P.coins++; tone(988, "square", 0.05, 0.06, 1320);
      const f = fx(); if (f) f.floatText(W / 2, H * 0.72, "+1 $", { canvas: cv, color: "#ffd23f", size: 16 });
    }
    // чекпоинты
    for (const ci of g.track.cps) {
      const cz = ci * SEG;
      if (oldZ + PZ < cz && pz >= cz && !lapped) { g.timer += g.cpAdd || 0; g.cpsDone++; if (g.cpAdd) { showBig("+" + Math.round(g.cpAdd) + "s"); tone(660, "triangle", 0.2, 0.14, 990); } if (g.mode === "endless") g.cpAdd = Math.max(6, g.cpAdd - 0.5); }
    }
    if (lapped) onLap(g);
    // таймер
    if (g.timer > 0 || g.ev.type === "time" || g.ev.type === "overtake" || g.mode === "endless") {
      if (g.ev.type === "time" || g.ev.type === "overtake" || g.mode === "endless") {
        g.timer -= dt;
        if (g.timer <= 0) { g.timer = 0; timeUp(g); }
      }
    }
    if (P.nearT > 0) { P.nearT -= dt; if (P.nearT <= 0) P.nearChain = 0; }
    g.skyOff += seg.curve * pct * dt * 0.012;
    P.maxKmh = Math.max(P.maxKmh, Math.round(pct * KMH));
    // призрак
    if (g.mode === "daily" && (g.ghostRec.length === 0 || g.t - g.ghostRec[g.ghostRec.length - 1][0] >= 0.1)) g.ghostRec.push([Math.round(g.t * 100) / 100, Math.round(g.totalDist), Math.round(P.x * 100) / 100]);
    if (g.shake > 0) g.shake = Math.max(0, g.shake - dt * 12);
    hudDirty = true;
  }
  const relZ = (cz, pz, L) => { let d = cz - pz; if (d > L / 2) d -= L; if (d < -L / 2) d += L; return d; };

  function updateRival(g, c, dt) {
    const L = g.track.len, seg = segAt(g, c.z);
    const myTotal = g.P.lap * L + g.P.z + PZ, its = c.lap * L + c.z;
    const rubber = its > myTotal + SEG * 60 ? 0.94 : its < myTotal - SEG * 60 ? 1.05 : 1;
    const target = BASE_MAX * c.skill * rubber * (1 - Math.abs(seg.curve) * 0.012);
    c.speed += (target - c.speed) * Math.min(1, dt * 0.8);
    const oz = c.z;
    c.z = wrap(c.z + c.speed * dt, L);
    if (c.z < oz) { c.lap++; if (c.lap >= g.ev.laps && !c.done) { c.done = true; c.finishT = g.t; } }
    // объезжаем того, кто впереди
    for (const o of g.cars) {
      if (o === c) continue;
      const d = relZ(o.z, c.z, L);
      if (d > 0 && d < SEG * 8 && Math.abs(o.x - c.x) < 0.4) { c.tx = c.x > 0 ? c.x - 0.7 : c.x + 0.7; break; }
    }
    const dp = relZ(g.P.z + PZ, c.z, L);
    if (dp > 0 && dp < SEG * 6 && Math.abs(g.P.x - c.x) < 0.4) c.tx = g.P.x > 0 ? -0.6 : 0.6;
    c.tx = Math.max(-0.8, Math.min(0.8, c.tx));
    c.x += (c.tx - c.x) * Math.min(1, dt * 1.2);
  }

  function nearMiss(g, c) {
    const P = g.P;
    P.nearChain++; P.nearT = 2.5; P.near++;
    P.nitro = Math.min(100, P.nitro + 14 * g.st.nit);
    toastMsg(P.nearChain > 1 ? fmt(UI.near_x, { n: P.nearChain }) : UI.near, 900);
    tone(700 + Math.min(8, P.nearChain) * 60, "triangle", 0.08, 0.1);
    buzz(8);
    const f = fx(); if (f) f.burst(W / 2 + (c.x > g.P.x ? 50 : -50), H * 0.8, { canvas: cv, count: 10, speed: 160, size: 3, colors: ["#3de2ff", "#ffffff"], shape: "spark" });
  }

  function endDrift(g, bank) {
    const P = g.P; if (!P.drift) return;
    P.drift = false;
    const pts = Math.round(P.driftPts);
    if (bank && pts >= 10) { g.driftTotal += pts; toastMsg(fmt(UI.drift_pts, { n: pts, m: P.driftMul }), 1000); tone(520 + P.driftMul * 80, "triangle", 0.12, 0.1); }
    else if (pts >= 10) toastMsg(UI.drift_lost, 900);
    P.driftPts = 0;
  }

  function crash(g, keep, c) {
    const P = g.P;
    if (P.drift) endDrift(g, false);
    if (P.bump > 0) return;
    P.bump = 0.45; P.speed *= keep; g.crashes++; (g.crashLog = g.crashLog || []).push([Math.round(g.t * 10) / 10, c ? c.kind : "prop", Math.round(P.x * 100) / 100]);
    g.shake = 9; P.nearChain = 0;
    tone(110, "sawtooth", 0.2, 0.14, 50); buzz([25, 15, 25]);
    const f = fx(); if (f) { f.burst(W / 2, H * 0.82, { canvas: cv, count: 18, speed: 220, size: 4, colors: ["#ffd23f", "#ff2e63", "#fff"], shape: "spark" }); }
  }

  function nitroGo() {
    const g = G; if (!g || g.phase !== "go" || g.paused) return;
    const P = g.P;
    if (P.nitro < 25 || P.boost > 0) { if (P.nitro < 25) toastMsg(UI.nitro_low, 900); return; }
    P.boost = (P.nitro / 100) * 3.2 * g.st.nit; P.nitro = 0;
    tone(200, "sawtooth", 0.5, 0.1, 900); buzz(20);
    const f = fx(); if (f) f.flash("#3de2ff", 0.15, 160);
  }

  function onLap(g) {
    const P = g.P;
    P.lap++;
    if (g.mode === "endless") { // новый город на каждом круге
      const next = TR.CITIES[(TR.CITIES.indexOf(g.track.theme) + 1) % TR.CITIES.length];
      g.track = TR.build({ seed: Math.floor(Math.random() * 1e6), theme: next, len: 1600, curvy: 0.6, hilly: 0.55, coins: true, checkpoints: 3 });
      for (const c of g.cars) c.z = wrap(c.z, g.track.len);
      for (let k = 0; k < 4; k++) addTraffic(g, SEG * 60 + Math.random() * g.track.len * 0.8);
      toastMsg("🌆 " + UI["city_" + next], 1600);
      return;
    }
    if (g.ev.laps > 50) return; // «Обгоны»: круги не считаем, игра идёт по таймеру
    if (P.lap >= g.ev.laps) return finishRun(g, true);
    showBig(fmt(UI.lap_n, { a: P.lap + 1, b: g.ev.laps }));
    tone(660, "triangle", 0.2, 0.12);
  }

  function timeUp(g) {
    if (g.ev.type === "overtake") return finishRun(g, g.overtakes >= g.ev.target);
    finishRun(g, false, "time");
  }

  function finishRun(g, ok, why) {
    if (g.phase === "done") return;
    endDrift(g, true);
    g.phase = "done"; g.over = true;
    const P = g.P;
    let stars = 0, place = 0;
    const ev = g.ev;
    if (ev.type === "race") {
      place = 1 + g.cars.filter((c) => c.kind === "rival" && c.done).length;
      stars = ok ? (place === 1 ? 3 : place === 2 ? 2 : place === 3 ? 1 : 0) : 0;
    } else if (ev.type === "time") stars = ok ? 1 + (g.timer >= g.par * 0.07 ? 1 : 0) + (g.timer >= g.par * 0.15 ? 1 : 0) : 0;
    else if (ev.type === "overtake") stars = g.overtakes >= ev.target * 1.7 ? 3 : g.overtakes >= ev.target * 1.35 ? 2 : g.overtakes >= ev.target ? 1 : 0;
    else if (ev.type === "drift") stars = !ok ? 0 : g.driftTotal >= ev.target * 1.6 ? 3 : g.driftTotal >= ev.target * 1.3 ? 2 : g.driftTotal >= ev.target ? 1 : 0;
    const res = { ok: ok && (g.mode !== "career" || stars > 0), why, stars, place, coins: P.coins, time: g.t };
    // награды
    let earn = P.coins * 5;
    if (g.mode === "career") {
      earn += stars * 60 + (stars ? 40 : 0);
      const prev = save.camp[g.idx] || 0;
      if (stars > prev) { save.camp[g.idx] = stars; pushServer(g.idx, stars); }
    } else if (g.mode === "endless") {
      res.dist = Math.round(g.totalDist * (KMH / 3.6) / BASE_MAX);
      earn += Math.round(res.dist / 40);
      res.rec = res.dist > bestDist;
      if (res.rec) { bestDist = res.dist; if (!DEBUG) try { localStorage.setItem("jg_best_race", String(bestDist)); localStorage.setItem("jg_race_best", String(bestDist)); } catch (_) {} }
    } else if (g.mode === "daily") {
      const prev = save.daily[todayKey()];
      res.rec = ok && (!prev || g.t < prev);
      if (res.rec) { save.daily = { [todayKey()]: Math.round(g.t * 100) / 100 }; save.ghost = { day: todayKey(), s: g.ghostRec }; }
      earn += ok ? 80 : 0;
    }
    res.earn = earn;
    save.coins += earn;
    persist();
    g.result = res;
    if (res.ok || res.rec) { tone(523, "triangle", 0.12, 0.15); setTimeout(() => tone(659, "triangle", 0.12, 0.15), 110); setTimeout(() => tone(988, "triangle", 0.25, 0.17), 220); buzz([20, 30, 20]); }
    else { tone(196, "sawtooth", 0.35, 0.12, 70); buzz([30, 20, 40]); }
    showBig(res.ok ? (ev.type === "race" ? fmt(UI.place_n, { n: place }) : UI.finish) : why === "time" ? UI.time_up : UI.finish);
    setTimeout(() => { if (G === g) showResult(g); }, isRM() ? 50 : 1300);
  }

  // ── рисование ─────────────────────────────────────────────
  let raf = 0, last = 0;
  function requestDraw() { if (!raf) raf = requestAnimationFrame(frame); }
  function frame(now) {
    raf = 0;
    const dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016); last = now;
    if (G && playing() && !G.paused) { update(dt); if (G.P.bump > 0) G.P.bump -= dt; }
    if (G && playing()) render(now);
    if ((hudDirty || (G && G.phase === "go")) && G && playing()) renderHud();
    if (G && playing() && !G.paused && !(G.over && G.P.speed <= 0)) requestDraw(); else last = 0;
  }

  function project(p, camX, camY, camZ) {
    const z = p.z - camZ; const sc = DEPTH / z;
    p.X = cx + sc * (p.wx - camX) * sx; p.Y = cy - sc * (p.wy - camY) * sy; p.W = sc * ROAD * sx; p.sc = sc; p.cz = z;
  }
  function poly(x1, y1, x2, y2, x3, y3, x4, y4, col) { ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.lineTo(x3, y3); ctx.lineTo(x4, y4); ctx.closePath(); ctx.fill(); }

  const P1 = [], P2 = [];
  const fogCache = new Map();
  const rgbOf = (c) => { if (c[0] === "#") { const n = parseInt(c.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; } const m = c.match(/[\d.]+/g).map(Number); return [m[0], m[1], m[2]]; };
  function fogCol(c, f, q) {
    if (q <= 0) return c;
    const key = c + f + q; let v = fogCache.get(key);
    if (!v) { const a = rgbOf(c), b = rgbOf(f); v = `rgb(${Math.round(a[0] + (b[0] - a[0]) * q)},${Math.round(a[1] + (b[1] - a[1]) * q)},${Math.round(a[2] + (b[2] - a[2]) * q)})`; fogCache.set(key, v); }
    return v;
  }
  function render(now) {
    const g = G, P = g.P, tr = g.track, T = A.THEMES[tr.theme], L = tr.len, N = tr.N;
    ctx.setTransform(RS, 0, 0, RS, 0, 0);
    ctx.imageSmoothingEnabled = CFG.smooth;
    let shx = 0, shy = 0;
    if (g.shake > 0 && !isRM()) { shx = (Math.random() - 0.5) * g.shake; shy = (Math.random() - 0.5) * g.shake; }
    ctx.translate(shx, shy);
    // небо
    const sk = skyImg(tr.theme);
    const off = ((g.skyOff * W) % W + W) % W;
    ctx.drawImage(sk, off, 0, W, sk.height, 0, 0, W, cy + 2);
    // дорога
    const base = Math.floor(P.z / SEG), basePct = (P.z % SEG) / SEG;
    const pseg = tr.segs[Math.floor((P.z + PZ) / SEG) % N], ppct = ((P.z + PZ) % SEG) / SEG;
    const playerY = pseg.y1 + (pseg.y2 - pseg.y1) * ppct;
    let maxy = H, x = 0, dx = -(tr.segs[base % N].curve * basePct);
    const camY = playerY + CAM_H;
    const vis = [];
    let pend = null, firstY = -1;
    for (let n = 0; n < DRAW; n++) {
      const s = tr.segs[(base + n) % N];
      const p1 = P1[n] || (P1[n] = {}), p2 = P2[n] || (P2[n] = {});
      p1.wx = 0; p1.wy = s.y1; p1.z = (base + n) * SEG; p2.wx = 0; p2.wy = s.y2; p2.z = (base + n + 1) * SEG;
      project(p1, P.x * ROAD - x, camY, P.z);
      project(p2, P.x * ROAD - x - dx, camY, P.z);
      x += dx; dx += s.curve;
      s._clip = maxy; s._p1 = p1;
      vis.push(s);
      if (p1.cz <= DEPTH || p2.Y >= p1.Y || p2.Y >= maxy) { s._skip = true; continue; }
      s._skip = false;
      // сегменты тоньше пикселя склеиваем с соседями — меньше заливок
      const b1 = pend || p1;
      if (b1.Y - p2.Y < 1.2 && n > 6 && n < DRAW - 1) { if (!pend) pend = { X: p1.X, Y: p1.Y, W: p1.W }; continue; }
      pend = null;
      const alt = Math.floor(s.i / 3) % 2;
      const y1 = b1.Y, y2 = p2.Y;
      if (firstY < 0) firstY = y1;
      // туман подмешан в цвета (без отдельного полупрозрачного слоя)
      const fog = CFG.noFog ? 0 : 1 - Math.exp(-Math.pow(n / DRAW, 2) * 4.5);
      const fq = Math.round(fog * 24) / 24;
      ctx.fillStyle = fogCol(T.grass[alt], T.fog, fq); ctx.fillRect(0, y2, W, y1 - y2 + 1);
      const r1 = b1.W / 6, r2 = p2.W / 6;
      const rc = fogCol(T.rumble[alt], T.fog, fq);
      poly(b1.X - b1.W - r1, y1, b1.X - b1.W, y1, p2.X - p2.W, y2, p2.X - p2.W - r2, y2, rc);
      poly(b1.X + b1.W + r1, y1, b1.X + b1.W, y1, p2.X + p2.W, y2, p2.X + p2.W + r2, y2, rc);
      poly(b1.X - b1.W, y1, b1.X + b1.W, y1, p2.X + p2.W, y2, p2.X - p2.W, y2, s.i < 3 ? (alt ? "#f5f4fb" : "#0a0a10") : fogCol(T.road[alt], T.fog, fq));
      if (y1 - y2 >= 2) {
        const e1 = b1.W / 40, e2 = p2.W / 40, lc = fogCol(T.lane, T.fog, fq);
        poly(b1.X - b1.W, y1, b1.X - b1.W + e1, y1, p2.X - p2.W + e2, y2, p2.X - p2.W, y2, lc);
        poly(b1.X + b1.W - e1, y1, b1.X + b1.W, y1, p2.X + p2.W, y2, p2.X + p2.W - e2, y2, lc);
        if (alt && s.i >= 3) {
          const l1 = b1.W / 32, l2 = p2.W / 32, mc = fogCol("#c8c6d4", T.fog, fq);
          for (const k of [-1 / 3, 1 / 3]) { const a = b1.X + b1.W * 2 * k, bb = p2.X + p2.W * 2 * k; poly(a - l1, y1, a + l1, y1, bb + l2, y2, bb - l2, y2, mc); }
        }
      }
      maxy = p1.Y;
    }
    if (firstY >= 0 && firstY < H) { ctx.fillStyle = T.grass[0]; ctx.fillRect(0, firstY, W, H - firstY + 1); }
    // машины по сегментам
    for (const s of vis) s.cars.length = 0;
    const sIdx = new Map(vis.map((s, k) => [s.i, s]));
    for (const c of g.cars) { const s = sIdx.get(Math.floor(c.z / SEG) % N); if (s) s.cars.push(c); }
    let ghostSeg = null, ghostX = 0;
    if (g.ghost && g.phase !== "count") {
      const smp = g.ghost.s; let k = Math.min(smp.length - 1, Math.round(g.t * 10));
      while (k > 0 && smp[k][0] > g.t) k--;
      if (smp[k]) { const gz = wrap(smp[k][1], L) + PZ; const s = sIdx.get(Math.floor(gz / SEG) % N); if (s) { ghostSeg = s; ghostX = smp[k][2]; s._gz = gz; } }
    }
    // спрайты и машины: от дальних к ближним
    for (let n = vis.length - 1; n > 0; n--) {
      if (CFG.noSprites) break;
      const s = vis[n], p = s._p1; if (s._skip && !s.sprites.length && !s.cars.length) continue;
      const sc = p.sc; if (!(sc > 0)) continue;
      for (const sp of s.sprites) {
        const pi = propImg(sp.kind, sp.v, tr.theme);
        const X = p.X + sc * sp.off * ROAD * sx;
        drawSprite(pi.c, pi.w, sc, X, p.Y, sp.off < 0 && sp.kind !== "gate" && sp.kind !== "checkpoint" ? -1 : sp.off > 0 && sp.kind !== "gate" ? 0 : -0.5, s._clip);
      }
      for (const co of s.coins) {
        if (co.got) continue;
        const pi = propImg("coin", 0, tr.theme);
        drawSprite(pi.c, pi.w, sc, p.X + sc * co.off * ROAD * sx, p.Y - sc * 160 * sy * 0.5 + Math.sin(now / 200 + s.i) * sc * 40 * sy, -0.5, s._clip);
      }
      for (const c of s.cars) {
        const pct = (c.z % SEG) / SEG;
        const y = p.Y + (s._p2y !== undefined ? 0 : 0);
        const img = carImg(c.spec, Math.abs(c.tx - c.x) > 0.08 ? Math.sign(c.tx - c.x) : 0, false);
        drawSprite(img, CAR_WORLD, sc, p.X + sc * c.x * ROAD * sx, y - pct * 0, -0.5, s._clip);
        if (c.kind === "rival" && sc * sx > 0.06) { ctx.font = `900 ${Math.max(9, Math.min(14, sc * sx * 2600))}px system-ui`; ctx.textAlign = "center"; ctx.fillStyle = c.spec.accent; ctx.fillText(c.name, p.X + sc * c.x * ROAD * sx, y - sc * CAR_WORLD * sx * 0.75); }
      }
      if (s === ghostSeg) { ctx.globalAlpha = 0.4; drawSprite(carImg({ body: carDef(save.car).body, color: "#3de2ff", accent: "#fff" }, 0, false), CAR_WORLD, sc, p.X + sc * ghostX * ROAD * sx, p.Y, -0.5, s._clip); ctx.globalAlpha = 1; }
    }
    // игрок
    const steerPose = P.steer > 0.3 ? 1 : P.steer < -0.3 ? -1 : 0;
    const spec = { body: carDef(save.car).body, color: paintOf(save.car), accent: P.boost > 0 ? "#3de2ff" : "#ff2e63" };
    const img = carImg(spec, steerPose, P.boost > 0);
    const pw = Math.min(W * 0.46, H * 0.4, CAR_WORLD / CAM_H * sx * 1.75), ph = pw * img.height / img.width;
    const bounce = (P.speed > 0 ? Math.sin(now / 45) * 1.2 * (P.speed / BASE_MAX) : 0) + (Math.abs(P.x) > 1.05 ? Math.sin(now / 25) * 2 : 0);
    const px = W / 2 - pw / 2, py = cy + sy - ph + pw * 0.06 + bounce;
    if (P.drift) { ctx.save(); ctx.translate(W / 2, py + ph); ctx.rotate(P.driftDir * 0.18); ctx.drawImage(img, -pw / 2, -ph, pw, ph); ctx.restore(); driftSmoke(px, py + ph, pw); }
    else ctx.drawImage(img, px, py, pw, ph);
    // линии скорости при нитро
    if (P.boost > 0 && !isRM()) {
      ctx.strokeStyle = "rgba(61,226,255,.5)"; ctx.lineWidth = 2;
      for (let k = 0; k < 14; k++) { const a = Math.random() * Math.PI * 2, r0 = W * 0.35 + Math.random() * W * 0.2; ctx.beginPath(); ctx.moveTo(W / 2 + Math.cos(a) * r0, cy + Math.sin(a) * r0 * 0.7); ctx.lineTo(W / 2 + Math.cos(a) * (r0 + 60), cy + Math.sin(a) * (r0 + 60) * 0.7); ctx.stroke(); }
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }
  function drawSprite(img, worldW, sc, X, Y, ox, clipY) {
    const dw = worldW * sc * sx, dh = dw * img.height / img.width;
    if (dw < 1 || dw > W * 6) return;
    const x = X + dw * ox, y = Y - dh;
    const clipH = clipY ? Math.max(0, y + dh - clipY) : 0;
    if (clipH >= dh) return;
    ctx.drawImage(img, 0, 0, img.width, img.height - img.height * clipH / dh, x, y, dw, dh - clipH);
  }
  function driftSmoke(x, y, w) {
    if (isRM()) return;
    ctx.fillStyle = "rgba(220,220,235,.16)";
    for (let k = 0; k < 6; k++) { ctx.beginPath(); ctx.arc(x + (k % 2 ? w * 0.85 : w * 0.15) + (Math.random() - 0.5) * 20, y - 6 - Math.random() * 20, 8 + Math.random() * 14, 0, 7); ctx.fill(); }
  }

  // ── HUD ───────────────────────────────────────────────────
  let hudDirty = true;
  const fmtT = (t) => { t = Math.max(0, t); const m = Math.floor(t / 60), s = t - m * 60; return m + ":" + (s < 10 ? "0" : "") + s.toFixed(1); };
  let hudAt = 0;
  const setT = (id, v) => { const el = $(id); if (el._v !== v) { el._v = v; el.textContent = v; } };
  const setC = (id, cls, on) => { const el = $(id), k = "_c" + cls; if (el[k] !== on) { el[k] = on; el.classList.toggle(cls, on); } };
  function renderHud() {
    const nowT = performance.now();
    if (nowT - hudAt < 90 && G && !G.over) return; // HUD 10 раз в секунду хватает
    hudAt = nowT;
    hudDirty = false;
    const g = G, P = g.P, ev = g.ev;
    setT("kmh", String(Math.round(P.speed / BASE_MAX * KMH)));
    const nf = $("nitroFill"), nv = `scaleY(${P.boost > 0 ? 1 : Math.round(P.nitro / 5) / 20})`;
    if (nf._v !== nv) { nf._v = nv; nf.style.transform = nv; }
    setC("bNitro", "ready", P.nitro >= 25 || P.boost > 0);
    setC("bNitro", "on", P.boost > 0);
    let a = "", b = "";
    if (ev.type === "race") {
      const myT = P.lap * g.track.len + P.z + PZ;
      const place = 1 + g.cars.filter((c) => c.kind === "rival" && (c.done || c.lap * g.track.len + c.z > myT)).length;
      a = fmt(UI.place_short, { n: place, m: g.cars.length + 1 }); b = fmt(UI.lap_n, { a: Math.min(P.lap + 1, ev.laps), b: ev.laps });
    } else if (ev.type === "time") { a = "⏱ " + fmtT(g.timer); b = fmt(UI.cp_n, { a: g.cpsDone, b: g.track.cps.length }); }
    else if (ev.type === "overtake") { a = "⏱ " + fmtT(g.timer); b = fmt(UI.ovt_n, { a: g.overtakes, b: ev.target }); }
    else if (ev.type === "drift") { a = "🌀 " + (g.driftTotal + Math.round(P.driftPts)); b = fmt(UI.goal_n, { n: ev.target }); }
    else if (g.mode === "endless") { a = "⏱ " + fmtT(g.timer); b = Math.round(g.totalDist * (KMH / 3.6) / BASE_MAX) + " " + UI.m; }
    else if (g.mode === "daily") { a = "⏱ " + fmtT(g.t); b = fmt(UI.lap_n, { a: Math.min(P.lap + 1, ev.laps), b: ev.laps }) + (g.ghost ? " · 👻 " + fmtT(save.daily[todayKey()] || 0) : ""); }
    setT("hA", a); setT("hB", String(b));
    setC("hA", "warn", (ev.type === "time" || ev.type === "overtake" || g.mode === "endless") && g.timer < 8);
    setC("drift", "on", P.drift);
    if (P.drift) setT("drift", "🌀 " + Math.round(P.driftPts) + (P.driftMul > 1 ? " ×" + P.driftMul : ""));
    setT("coinsH", "$ " + P.coins);
  }

  let bigT = 0;
  function showBig(s) { const el = $("big"); el.textContent = s; el.classList.remove("on"); void el.offsetWidth; el.classList.add("on"); clearTimeout(bigT); bigT = setTimeout(() => el.classList.remove("on"), 900); }
  let toastT = 0;
  function toastMsg(s, ms) { const el = $("toast"); el.textContent = s; el.classList.add("on"); clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove("on"), ms || 1500); }

  // ── экраны ────────────────────────────────────────────────
  const playing = () => document.body.classList.contains("playing");
  function show(id) {
    document.querySelectorAll(".screen").forEach((s) => s.classList.toggle("on", s.id === id));
    document.body.classList.toggle("playing", !id);
    closeModal();
    layout();
    if (id === "home" || id === "garage") drawPreview(id);
  }

  function totalStars() { return Object.values(save.camp).reduce((a, b) => a + b, 0); }
  function renderHome() {
    $("mCareerV").textContent = "⭐ " + totalStars() + "/" + TR.EVENTS.length * 3;
    $("mEndlessV").textContent = bestDist ? fmt(UI.best_m, { n: bestDist }) : UI.new_mode;
    const db = save.daily[todayKey()];
    $("mDailyV").textContent = db ? "⏱ " + fmtT(db) : UI.new_mode;
    $("coinsHome").textContent = "$ " + save.coins;
    $("keysTip").style.display = finePtr ? "" : "none";
  }
  function drawPreview(where) {
    const c = $(where === "garage" ? "gPrev" : "homeCar"); if (!c) return;
    const id = where === "garage" ? gSel : save.car;
    const d = Math.min(window.devicePixelRatio || 1, 2), w = c.clientWidth || 300, h = c.clientHeight || 150;
    c.width = w * d; c.height = h * d;
    const x = c.getContext("2d"); x.scale(d, d);
    const gr = x.createRadialGradient(w / 2, h * 0.9, 10, w / 2, h * 0.9, w * 0.6); gr.addColorStop(0, A.hexA(paintOf(id), 0.35)); gr.addColorStop(1, "rgba(0,0,0,0)");
    x.fillStyle = gr; x.fillRect(0, 0, w, h);
    const img = A.car({ body: carDef(id).body, color: paintOf(id), accent: "#3de2ff" }, 0, false);
    const cw = Math.min(w * 0.8, h * 1.5), ch = cw * img.height / img.width;
    x.drawImage(img, (w - cw) / 2, h - ch - 4, cw, ch);
  }

  const TYPE_ICO = { race: "🏁", time: "⏱", overtake: "💨", drift: "🌀" };
  function renderCareer() {
    const box = $("crList"); box.innerHTML = "";
    TR.CITIES.forEach((city, ci) => {
      const row = document.createElement("div"); row.className = "city"; row.style.setProperty("--c", A.THEMES[city].lane);
      row.innerHTML = `<div class="cname">${esc(UI["city_" + city])}</div><div class="evs"></div>`;
      const evs = row.querySelector(".evs");
      for (let k = 0; k < 4; k++) {
        const i = ci * 4 + k, ev = TR.EVENTS[i], st = save.camp[i] || 0;
        const locked = !DEBUG && i > 0 && !save.camp[i - 1];
        const b = document.createElement("button"); b.type = "button"; b.className = "ev" + (locked ? " locked" : "");
        b.innerHTML = `<span class="ico">${TYPE_ICO[ev.type]}</span><b>${esc(UI["t_" + ev.type])}</b><span class="st">${locked ? "🔒" : "★".repeat(st) + "☆".repeat(3 - st)}</span>`;
        b.setAttribute("aria-label", UI["city_" + city] + " · " + UI["t_" + ev.type] + (locked ? " · " + UI.locked : ""));
        b.onclick = () => { if (locked) { toastMsg(UI.locked, 1400); return; } briefing(i); };
        evs.appendChild(b);
      }
      box.appendChild(row);
    });
  }
  function briefing(i) {
    const ev = TR.EVENTS[i];
    const goal = ev.type === "race" ? fmt(UI.br_race, { n: ev.rivals + 1, l: ev.laps }) : ev.type === "time" ? UI.br_time : ev.type === "overtake" ? fmt(UI.br_ovt, { n: ev.target, t: ev.timeLimit }) : fmt(UI.br_drift, { n: ev.target });
    openModal(`<h3>${esc(TYPE_ICO[ev.type] + " " + UI["t_" + ev.type])}</h3><div class="pname">${esc(UI["city_" + ev.city])} · ${i + 1}/${TR.EVENTS.length}</div>
      <p>${esc(goal)}</p><p class="tip">${esc(UI["tip_" + ev.type])}</p>
      <div class="btns"><button class="cta" id="bGo" type="button">${esc(UI.start)}</button><button class="sub" id="bBack" type="button">${esc(UI.back_menu)}</button></div>`);
    $("bGo").onclick = () => startMode("career", i);
    $("bBack").onclick = closeModal;
  }

  // гараж
  let gSel = save.car;
  const UPK = ["spd", "acc", "hnd", "nit"];
  const upCost = (id, k) => { const tier = 1 + TR.CARS.findIndex((c) => c.id === id) * 0.5; return Math.round((upOf(id)[k] + 1) * 120 * tier); };
  function renderGarage() {
    const d = carDef(gSel), st = stats(gSel), owned = !!save.owned[gSel];
    $("gName").textContent = UI["car_" + gSel];
    $("gCoins").textContent = "$ " + save.coins;
    const max = { spd: 1.4, acc: 1.4, hnd: 1.45, nit: 1.6 };
    $("gStats").innerHTML = UPK.map((k) => {
      const lvl = upOf(gSel)[k], cost = upCost(gSel, k);
      const btn = !owned ? "" : lvl >= 5 ? `<span class="mx">MAX</span>` : `<button type="button" class="upb" data-k="${k}" ${save.coins < cost ? "disabled" : ""}>+ $${cost}</button>`;
      return `<div class="srow"><span class="sl">${esc(UI["s_" + k])}</span><span class="bar"><i style="width:${Math.min(100, (st[k] / max[k]) * 100)}%"></i></span><span class="lv">${"▮".repeat(lvl)}${"▯".repeat(5 - lvl)}</span>${btn}</div>`;
    }).join("");
    $("gStats").querySelectorAll(".upb").forEach((b) => b.onclick = () => {
      const k = b.dataset.k, cost = upCost(gSel, k);
      if (save.coins < cost) return;
      save.coins -= cost; save.up[gSel] = Object.assign(upOf(gSel), { [k]: upOf(gSel)[k] + 1 });
      persist(); tone(660, "triangle", 0.1, 0.12, 990); renderGarage();
    });
    $("gPaints").innerHTML = TR.PAINTS.map((p) => `<button type="button" class="sw${paintOf(gSel) === p ? " on" : ""}" style="--p:${p}" data-p="${p}" aria-label="${p}"></button>`).join("");
    $("gPaints").querySelectorAll(".sw").forEach((b) => b.onclick = () => { if (!owned) return; save.paint[gSel] = b.dataset.p; persist(); renderGarage(); });
    $("gPaints").classList.toggle("dis", !owned);
    const act = $("gAct");
    if (owned) { act.textContent = save.car === gSel ? "✓ " + UI.selected : UI.select; act.disabled = save.car === gSel; act.onclick = () => { save.car = gSel; persist(); renderGarage(); }; }
    else { act.textContent = fmt(UI.buy, { n: d.cost }); act.disabled = save.coins < d.cost; act.onclick = () => { if (save.coins < d.cost) return; save.coins -= d.cost; save.owned[gSel] = 1; save.car = gSel; persist(); tone(523, "triangle", 0.2, 0.15, 1046); if (window.ArcadeFX && !isRM()) ArcadeFX.confetti(); renderGarage(); }; }
    $("gIdx").textContent = (TR.CARS.findIndex((c) => c.id === gSel) + 1) + "/" + TR.CARS.length;
    drawPreview("garage");
  }
  function gStep(k) { const i = TR.CARS.findIndex((c) => c.id === gSel); gSel = TR.CARS[(i + k + TR.CARS.length) % TR.CARS.length].id; renderGarage(); }

  function startMode(mode, i) {
    G = newGame(mode, i);
    window.engine = { running: true };
    show(null);
    hudDirty = true;
    $("hMode").textContent = mode === "career" ? UI["city_" + G.ev.city] + " · " + UI["t_" + G.ev.type] : mode === "daily" ? UI.m_daily : UI.m_endless;
    showBig("3"); tone(440, "square", 0.12, 0.1);
    last = 0; requestDraw();
  }

  // ── итоги ─────────────────────────────────────────────────
  let modalOn = false;
  function openModal(html, cls) {
    const m = $("modal"); $("mCard").innerHTML = html; m.className = "on" + (cls ? " " + cls : ""); modalOn = true; document.body.classList.add("modal");
    const first = $("mCard").querySelector("button"); if (first) setTimeout(() => { try { first.focus({ preventScroll: true }); } catch (_) {} }, 50);
  }
  function closeModal() { $("modal").className = ""; modalOn = false; document.body.classList.remove("modal"); }

  function showResult(g) {
    const r = g.result, ev = g.ev;
    window.engine = { running: false };
    let title, sub = "", main = "";
    if (g.mode === "career") {
      title = r.ok ? (ev.type === "race" ? fmt(UI.place_n, { n: r.place }) : UI.win) : r.why === "time" ? UI.time_up : ev.type === "race" ? fmt(UI.place_n, { n: r.place }) : UI.fail;
      sub = UI["city_" + ev.city] + " · " + UI["t_" + ev.type];
      const val = ev.type === "race" ? fmtT(r.time) : ev.type === "time" ? "⏱ " + fmtT(g.timer) : ev.type === "overtake" ? "💨 " + g.overtakes + "/" + ev.target : "🌀 " + g.driftTotal;
      main = `<div class="stars">${[0, 1, 2].map((k) => `<span class="${k < r.stars ? "on" : ""}" style="animation-delay:${0.15 + k * 0.18}s">⭐</span>`).join("")}</div><div class="big"><b>${esc(val)}</b></div>`;
    } else if (g.mode === "endless") {
      title = r.rec ? UI.new_record : UI.time_up; sub = UI.m_endless;
      main = `<div class="big"><b>${r.dist} ${esc(UI.m)}</b><small>${esc(UI.best)}: ${bestDist} ${esc(UI.m)}</small></div>`;
    } else {
      title = r.rec ? UI.new_record : UI.finish; sub = UI.m_daily + " · " + todayKey();
      main = `<div class="big"><b>${fmtT(r.time)}</b><small>${esc(UI.best)}: ${fmtT(save.daily[todayKey()] || r.time)}</small></div>`;
    }
    const chips = `<div class="chips"><span>${esc(UI.max_kmh)}: <b>${g.P.maxKmh}</b></span><span>${esc(UI.near_n)}: <b>${g.P.near}</b></span><span>$ <b>+${r.earn}</b></span></div>`;
    const next = g.mode === "career" && r.stars > 0 && g.idx < TR.EVENTS.length - 1;
    openModal(`<h3>${esc(title)}</h3>${r.rec ? `<div class="badge" id="recBadge">🔥 ${esc(UI.new_record)}</div>` : ""}<div class="pname">${esc(sub)}</div>${main}${chips}
      <div class="btns">${next ? `<button class="cta" id="mNext" type="button">${esc(UI.next)}</button>` : `<button class="cta" id="mRetry" type="button">${esc(UI.again)}</button>`}
        <div class="pair">${next ? `<button class="sub" id="mRetry" type="button">${esc(UI.retry)}</button>` : `<button class="sub" id="mGarage" type="button">🔧 ${esc(UI.garage)}</button>`}<button class="sub" id="mMenu" type="button">${esc(UI.menu)}</button></div>
        <button class="sub share" id="mShare" type="button">🔗 ${esc(UI.share)}</button></div>`, r.ok || r.rec ? "win" : "");
    const on = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
    on("mNext", () => briefing(g.idx + 1));
    on("mRetry", () => startMode(g.mode, g.idx));
    on("mGarage", () => { gSel = save.car; show("garage"); renderGarage(); });
    on("mMenu", () => toMenu());
    on("mShare", () => {
      let text;
      if (g.mode === "career") text = fmt(UI.share_career, { c: UI["city_" + ev.city], t: UI["t_" + ev.type], s: "⭐".repeat(r.stars) || "—" });
      else if (g.mode === "endless") text = fmt(UI.share_endless, { n: r.dist, k: g.P.maxKmh });
      else text = fmt(UI.share_daily, { d: todayKey(), t: fmtT(r.time) });
      const url = location.origin + "/games/race";
      if (window.LobbyUI && LobbyUI.shareResult) LobbyUI.shareResult({ title: document.title, text, url });
      else if (navigator.share) navigator.share({ title: document.title, text, url }).catch(() => {});
    });
  }
  function toMenu() { G = null; window.engine = { running: false }; persist(); renderHome(); show("home"); }

  function pause(on) {
    if (!G || G.over) return;
    if (on && !G.paused) {
      G.paused = true;
      openModal(`<h3>${esc(UI.paused)}</h3><div class="btns"><button class="cta" id="pGo" type="button">${esc(UI.resume)}</button>
        <div class="pair"><button class="sub" id="pRe" type="button">${esc(UI.retry)}</button><button class="sub" id="pMenu" type="button">${esc(UI.menu)}</button></div></div>`);
      $("pGo").onclick = () => pause(false); $("pRe").onclick = () => startMode(G.mode, G.idx); $("pMenu").onclick = () => toMenu();
    } else if (!on && G.paused) { G.paused = false; closeModal(); last = 0; requestDraw(); }
  }

  // ── управление ────────────────────────────────────────────
  const touches = new Map();
  const steerFromTouches = () => {
    let l = false, r = false;
    for (const t of touches.values()) { if (t.x < W / 2) l = true; else r = true; }
    inp.left = l && !r ? true : keys.left; inp.right = r && !l ? true : keys.right;
  };
  const keys = { left: false, right: false };
  const blockSel = "button, a, .screen, #modal, #hud";
  document.addEventListener("pointerdown", (e) => {
    if (!playing() || e.target.closest(blockSel)) return;
    touches.set(e.pointerId, { x: e.clientX }); steerFromTouches();
  });
  document.addEventListener("pointermove", (e) => { if (touches.has(e.pointerId)) { touches.get(e.pointerId).x = e.clientX; steerFromTouches(); } });
  const up = (e) => { if (touches.delete(e.pointerId)) steerFromTouches(); };
  document.addEventListener("pointerup", up); document.addEventListener("pointercancel", up);
  const hold = (id, on, off) => {
    const b = $(id);
    b.addEventListener("pointerdown", (e) => { e.preventDefault(); on(); });
    for (const ev of ["pointerup", "pointercancel", "pointerleave"]) b.addEventListener(ev, off);
  };
  hold("bDrift", () => { inp.brake = true; }, () => { inp.brake = false; });
  $("bNitro").addEventListener("pointerdown", (e) => { e.preventDefault(); nitroGo(); });
  window.addEventListener("keydown", (e) => {
    if (!playing() || !G) return;
    const k = e.key;
    if (k === "ArrowLeft" || k === "a" || k === "A") { keys.left = true; steerFromTouches(); e.preventDefault(); }
    else if (k === "ArrowRight" || k === "d" || k === "D") { keys.right = true; steerFromTouches(); e.preventDefault(); }
    else if (k === "ArrowDown" || k === "s" || k === "S" || k === "Shift") { inp.brake = true; e.preventDefault(); }
    else if (k === " " || k === "ArrowUp" || k === "w" || k === "W") { e.preventDefault(); if (!e.repeat) nitroGo(); }
    else if (k === "Escape" || k === "p" || k === "P") { e.preventDefault(); pause(!G.paused); }
    else if ((k === "Enter" || k === "r" || k === "R") && G.over && modalOn) { const b = $("mNext") || $("mRetry"); if (b) { e.preventDefault(); b.click(); } }
  });
  window.addEventListener("keyup", (e) => {
    const k = e.key;
    if (k === "ArrowLeft" || k === "a" || k === "A") keys.left = false;
    else if (k === "ArrowRight" || k === "d" || k === "D") keys.right = false;
    else if (k === "ArrowDown" || k === "s" || k === "S" || k === "Shift") inp.brake = false;
    steerFromTouches();
  });

  $("mCareer").onclick = () => { renderCareer(); show("career"); };
  $("mEndless").onclick = () => startMode("endless", 0);
  $("mDaily").onclick = () => startMode("daily", 0);
  $("bGarage").onclick = () => { gSel = save.car; show("garage"); renderGarage(); };
  $("bCrBack").onclick = () => toMenu();
  $("bGBack").onclick = () => toMenu();
  $("gPrevB").onclick = () => gStep(-1);
  $("gNextB").onclick = () => gStep(1);
  $("bPause").onclick = () => pause(true);
  $("modal").addEventListener("click", (e) => { if (e.target !== $("modal")) return; if (G && G.paused) pause(false); else if (!playing()) closeModal(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden) pause(true); });
  window.addEventListener("resize", () => { layout(); if ($("home").classList.contains("on")) drawPreview("home"); });
  window.addEventListener("pagehide", persist);

  // совместимость: browser_click_all зовёт startRace() и endRace()
  window.engine = { running: false };
  window.startRace = () => startMode("endless", 0);
  window.endRace = () => { if (!G) startMode("endless", 0); G.phase = "go"; finishRun(G, false, "time"); };

  if (DEBUG) {
    window.__race = {
      G: () => G, P: () => G && G.P,
      start: (mode, i) => startMode(mode || "endless", i || 0),
      finish: (ok) => finishRun(G, ok !== false),
      set: (o) => Object.assign(G.P, o),
      // прогнать симуляцию на sec секунд с шагом 1/60 (без отрисовки)
      tick: (sec) => { for (let k = 0; k < Math.round(sec * 60); k++) update(1 / 60); hudDirty = true; requestDraw(); return { z: G.P.z, lap: G.P.lap, speed: Math.round(G.P.speed), phase: G.phase, x: G.P.x }; },
      input: (o) => Object.assign(inp, o),
      nitro: () => nitroGo(),
      give: (n) => { save.coins = n; },
      cfg: CFG, relayout: () => layout(), renderNow: (t) => render(t),
      track: () => G && { N: G.track.N, len: G.track.len, theme: G.track.theme, cps: G.track.cps },
    };
  }

  renderHome();
  show("home");
  pullServer();
})();
