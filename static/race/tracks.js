/* Гонки 2.0 — трассы (сегменты с поворотами и холмами), заезды карьеры, машины гаража.
 * Трасса строится детерминированно из сида: один и тот же заезд — одна и та же дорога.
 */
(function (w) {
  "use strict";
  const SEG = 200;
  const rngOf = (seed) => { let s = (seed >>> 0) || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; };
  const easeIn = (a, b, p) => a + (b - a) * Math.pow(p, 2);
  const easeInOut = (a, b, p) => a + (b - a) * (-Math.cos(p * Math.PI) / 2 + 0.5);

  // opts: { seed, theme, len (сегментов), curvy 0..1, hilly 0..1, coins, checkpoints (кол-во), drift }
  function build(opts) {
    const r = rngOf(opts.seed);
    const segs = [];
    const lastY = () => (segs.length ? segs[segs.length - 1].y2 : 0);
    const add = (curve, y) => { const i = segs.length; segs.push({ i, curve, y1: lastY(), y2: y, sprites: [], cars: [], coins: [], cp: false }); };
    const road = (enter, hold, leave, curve, hill) => {
      const y0 = lastY(), y1 = y0 + hill * SEG, n = enter + hold + leave;
      for (let k = 0; k < enter; k++) add(easeIn(0, curve, k / enter), easeInOut(y0, y1, k / n));
      for (let k = 0; k < hold; k++) add(curve, easeInOut(y0, y1, (enter + k) / n));
      for (let k = 0; k < leave; k++) add(easeInOut(curve, 0, k / leave), easeInOut(y0, y1, (enter + hold + k) / n));
    };
    road(10, 60, 10, 0, 0); // старт — прямая
    const curvy = opts.curvy == null ? 0.6 : opts.curvy, hilly = opts.hilly == null ? 0.4 : opts.hilly;
    while (segs.length < opts.len - 120) {
      const kind = r();
      const L = 20 + Math.floor(r() * 40);
      const c = (r() < 0.5 ? -1 : 1) * (2 + r() * 4.5) * curvy * (r() < curvy ? 1 : 0.3);
      const h = (r() - 0.5) * 80 * hilly;
      if (kind < 0.15) road(10, L, 10, 0, h); // прямая
      else if (kind < 0.3 && curvy > 0.4) { road(15, 20, 15, c, 0); road(15, 20, 15, -c, h); } // S-изгиб
      else road(15 + Math.floor(r() * 15), L, 15 + Math.floor(r() * 15), c, h);
    }
    road(20, 40, 40, 0, -lastY() / SEG); // вернуться на высоту 0 (круговая трасса)
    const N = segs.length;
    // объекты вдоль дороги
    const A = w.RaceArt, T = A.THEMES[opts.theme] || A.THEMES.neon;
    const P = T.props;
    for (let i = 0; i < N; i++) {
      const s = segs[i];
      if (i === 2) s.sprites.push({ kind: "gate", v: 0, off: 0 });
      if (i < 12) continue;
      if (Math.abs(s.curve) >= 3.5 && i % 9 === 0) s.sprites.push({ kind: "chevron", v: s.curve > 0 ? 0 : 1, off: s.curve > 0 ? -1.3 : 1.3 });
      if (i % 70 === 35) s.sprites.push({ kind: "billboard", v: Math.floor(i / 70), off: (Math.floor(i / 70) % 2 ? 1 : -1) * 1.75 });
      if (i % 5 === 0 && r() < 0.85) {
        const kind = P[Math.floor(r() * P.length)];
        if (kind === "chevron" || kind === "billboard") continue;
        const side = r() < 0.5 ? -1 : 1;
        const far = kind === "building" || kind === "mesa" ? 2.6 + r() * 2.5 : kind === "graffiti" ? 1.9 + r() * 0.6 : 1.35 + r() * 1.4;
        s.sprites.push({ kind, v: Math.floor(r() * 1000), off: side * far });
      }
    }
    // монеты рядами по полосам
    if (opts.coins) for (let i = 120; i < N - 40; i += 90 + Math.floor(r() * 60)) {
      const lane = [-0.66, 0, 0.66][Math.floor(r() * 3)];
      for (let k = 0; k < 5; k++) segs[i + k * 3].coins.push({ off: lane, got: false });
    }
    // чекпоинты
    const cps = [];
    if (opts.checkpoints) for (let k = 1; k <= opts.checkpoints; k++) { const i = Math.floor((N * k) / (opts.checkpoints + 1)); segs[i].cp = true; segs[i].sprites.push({ kind: "checkpoint", v: 0, off: 0 }); cps.push(i); }
    return { segs, N, len: N * SEG, theme: opts.theme, cps };
  }

  // ── заезды карьеры: 6 городов × 4 ──────────────────────────
  const CITIES = ["neon", "sunset", "sakura", "concrete", "desert", "snow"];
  const TYPES = ["race", "time", "overtake", "drift"];
  const EVENTS = [];
  CITIES.forEach((city, ci) => {
    const order = [TYPES[ci % 4], TYPES[(ci + 1) % 4], TYPES[(ci + 2) % 4], TYPES[(ci + 3) % 4]];
    order.forEach((type, k) => {
      const d = (ci * 4 + k) / 23; // сложность 0..1
      const e = { city, type, d, seed: 4000 + ci * 97 + k * 13 };
      if (type === "race") Object.assign(e, { len: 900 + Math.round(d * 300), laps: 2, rivals: 5, skill: 0.83 + d * 0.13, curvy: 0.5 + d * 0.4, hilly: 0.3 + d * 0.5 });
      if (type === "time") Object.assign(e, { len: 1900 + Math.round(d * 500), laps: 1, checkpoints: 3, traffic: 6 + Math.round(d * 10), curvy: 0.5 + d * 0.4, hilly: 0.4 + d * 0.4 });
      if (type === "overtake") Object.assign(e, { len: 1600, laps: 99, traffic: 22 + Math.round(d * 16), timeLimit: 60, target: 14 + Math.round(d * 14), curvy: 0.35 + d * 0.3, hilly: 0.3 });
      if (type === "drift") Object.assign(e, { len: 1300 + Math.round(d * 300), laps: 1, curvy: 1, hilly: 0.2 + d * 0.3, target: 750 + Math.round(d * 500) });
      EVENTS.push(e);
    });
  });

  // ── машины ─────────────────────────────────────────────────
  // spd/acc/hnd/nit — множители; up: уровни прокачки 0..5 (+3.5% за уровень)
  const CARS = [
    { id: "street", body: "coupe", cost: 0, spd: 1.0, acc: 1.0, hnd: 1.0, nit: 1.0 },
    { id: "drifter", body: "coupe", cost: 600, spd: 0.99, acc: 1.06, hnd: 1.16, nit: 1.05 },
    { id: "muscle", body: "muscle", cost: 1200, spd: 1.06, acc: 1.12, hnd: 0.92, nit: 1.05 },
    { id: "rally", body: "rally", cost: 2000, spd: 1.03, acc: 1.05, hnd: 1.2, nit: 1.0, offroad: 0.55 },
    { id: "cyber", body: "box", cost: 3200, spd: 1.05, acc: 1.0, hnd: 0.96, nit: 1.35, heavy: true },
    { id: "hyper", body: "hyper", cost: 5000, spd: 1.15, acc: 1.14, hnd: 1.06, nit: 1.1 },
  ];
  const PAINTS = ["#ff2e63", "#3de2ff", "#c6ff3d", "#ffd23f", "#b26bff", "#ff7a1a", "#f5f4fb", "#1d1d29"];
  const TRAFFIC = [
    { body: "sedan", color: "#4a6cff" }, { body: "sedan", color: "#e0e0e8" }, { body: "taxi", color: "#ffc21a" }, { body: "van", color: "#7a8396" },
    { body: "box", color: "#c94b3b" }, { body: "truck", color: "#2f7d5a" }, { body: "sedan", color: "#8c2b52" }, { body: "police", color: "#e9e9f2" },
  ];
  const RIVALS = [
    { name: "VIPER", body: "hyper", color: "#c6ff3d", accent: "#ff2e63" }, { name: "KOBRA", body: "muscle", color: "#ff7a1a", accent: "#ffd23f" },
    { name: "GHOST", body: "coupe", color: "#f5f4fb", accent: "#3de2ff" }, { name: "RAVEN", body: "coupe", color: "#1d1d29", accent: "#b26bff" },
    { name: "BLAZE", body: "rally", color: "#ff2e63", accent: "#ffd23f" },
  ];

  w.RaceTracks = { SEG, build, CITIES, TYPES, EVENTS, CARS, PAINTS, TRAFFIC, RIVALS, rngOf };
})(window);
