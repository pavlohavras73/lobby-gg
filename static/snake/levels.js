/* Змейка 2.0 — карты кампании и забега дня.
 * Поле 17×23 клетки. Старт: голова (8,19), тело вниз, курс вверх; коридор x=8, y=15..21 всегда свободен.
 * Каждая карта чистится: тупики (клетки с <2 свободными соседями) заливаются стеной, отрезанные от старта карманы — тоже.
 * Всё детерминировано: уровень N и день D всегда дают одну и ту же карту.
 */
(function (w) {
  "use strict";
  const C = 17, R = 23;
  const START = { x: 8, y: 19 };

  function rngOf(seed) {
    let s = (seed >>> 0) || 1;
    return () => {
      s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0;
      return s / 4294967296;
    };
  }

  function blank(wrap) { return { wrap, w: new Uint8Array(C * R) }; }
  const inB = (x, y) => x >= 0 && y >= 0 && x < C && y < R;
  function set(m, x, y) { if (inB(x, y)) m.w[y * C + x] = 1; }
  function rect(m, x, y, ww, hh) { for (let j = 0; j < hh; j++) for (let i = 0; i < ww; i++) set(m, x + i, y + j); }
  function hl(m, x1, x2, y) { for (let x = x1; x <= x2; x++) set(m, x, y); }
  function vl(m, x, y1, y2) { for (let y = y1; y <= y2; y++) set(m, x, y); }
  function border(m) { hl(m, 0, C - 1, 0); hl(m, 0, C - 1, R - 1); vl(m, 0, 0, R - 1); vl(m, C - 1, 0, R - 1); }
  // зеркалим рисование: mode 4 — четыре четверти, 2 — лево/право, 'p' — центральная симметрия
  function mir(m, mode, fn) {
    const proxy = { wrap: m.wrap, w: m.w };
    const put = (x, y) => {
      set(m, x, y);
      if (mode === 4 || mode === 2) set(m, C - 1 - x, y);
      if (mode === 4) { set(m, x, R - 1 - y); set(m, C - 1 - x, R - 1 - y); }
      if (mode === "p") set(m, C - 1 - x, R - 1 - y);
    };
    fn({
      set: put,
      rect: (x, y, ww, hh) => { for (let j = 0; j < hh; j++) for (let i = 0; i < ww; i++) put(x + i, y + j); },
      hl: (x1, x2, y) => { for (let x = x1; x <= x2; x++) put(x, y); },
      vl: (x, y1, y2) => { for (let y = y1; y <= y2; y++) put(x, y); },
    }, proxy);
  }

  const isWall = (m, x, y) => {
    if (m.wrap) { x = (x + C) % C; y = (y + R) % R; }
    else if (!inB(x, y)) return true;
    return m.w[y * C + x] === 1;
  };
  const protectedCell = (x, y) => x === START.x && y >= 15 && y <= 21;

  function finalize(m) {
    for (let y = 15; y <= 21; y++) m.w[y * C + START.x] = 0;
    // тупики → стена (повторяем, пока что-то меняется)
    for (let pass = 0; pass < 60; pass++) {
      let changed = false;
      for (let y = 0; y < R; y++) for (let x = 0; x < C; x++) {
        if (m.w[y * C + x] || protectedCell(x, y)) continue;
        let free = 0;
        if (!isWall(m, x + 1, y)) free++;
        if (!isWall(m, x - 1, y)) free++;
        if (!isWall(m, x, y + 1)) free++;
        if (!isWall(m, x, y - 1)) free++;
        if (free < 2) { m.w[y * C + x] = 1; changed = true; }
      }
      if (!changed) break;
    }
    // всё, что не связано со стартом, — стена
    const seen = new Uint8Array(C * R);
    const st = [START.y * C + START.x];
    seen[st[0]] = 1;
    while (st.length) {
      const k = st.pop(), x = k % C, y = (k / C) | 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        let nx = x + dx, ny = y + dy;
        if (m.wrap) { nx = (nx + C) % C; ny = (ny + R) % R; } else if (!inB(nx, ny)) continue;
        const nk = ny * C + nx;
        if (!seen[nk] && !m.w[nk]) { seen[nk] = 1; st.push(nk); }
      }
    }
    let free = 0;
    for (let k = 0; k < C * R; k++) { if (!seen[k]) m.w[k] = 1; else free++; }
    m.free = free;
    return m;
  }

  // ── 15 ручных карт ──────────────────────────────────────────
  const HAND = [
    () => blank(true),                                                     // 1 открытое поле, стены насквозь
    () => { const m = blank(false); border(m); return m; },                // 2 рамка
    () => { const m = blank(true); mir(m, 4, (d) => d.rect(3, 4, 2, 2)); return m; }, // 3 четыре колонны
    () => { const m = blank(false); border(m); hl(m, 4, 12, 7); hl(m, 4, 12, 15); return m; }, // 4 две полки
    () => { const m = blank(true); vl(m, 4, 4, 18); vl(m, 12, 4, 18); return m; },             // 5 две стены
    () => { const m = blank(false); border(m); hl(m, 3, 13, 10); vl(m, 8, 4, 13); return m; }, // 6 крест
    () => { const m = blank(true); mir(m, 4, (d) => { d.hl(2, 6, 3); d.vl(2, 3, 7); }); return m; }, // 7 уголки
    () => { const m = blank(false); border(m); for (const x of [4, 8, 12]) for (const y of [4, 8, 12, 16]) set(m, x, y); return m; }, // 8 сетка столбиков
    () => { const m = blank(true); vl(m, 4, 5, 17); vl(m, 12, 5, 17); hl(m, 4, 12, 11); return m; }, // 9 буква H
    () => { const m = blank(false); border(m); hl(m, 1, 15, 11); for (const x of [3, 8, 13]) m.w[11 * C + x] = 0; vl(m, 8, 1, 9); m.w[5 * C + 8] = 0; return m; }, // 10 комнаты
    () => { const m = blank(true); mir(m, 4, (d) => { for (let k = 0; k < 3; k++) d.rect(2 + 2 * k, 3 + 2 * k, 2, 1); }); return m; }, // 11 лесенки
    () => { const m = blank(false); border(m); hl(m, 3, 13, 5); hl(m, 3, 13, 17); vl(m, 3, 5, 17); vl(m, 13, 5, 17);
      m.w[5 * C + 8] = 0; m.w[11 * C + 3] = 0; m.w[11 * C + 13] = 0; return m; },  // 12 кольцо с проходами
    () => { const m = blank(true); hl(m, 0, 11, 4); hl(m, 5, 16, 8); hl(m, 0, 11, 12); return m; }, // 13 зигзаг
    () => { const m = blank(false); border(m); for (const x of [3, 13]) vl(m, x, 1, 12); for (const x of [6, 10]) vl(m, x, 5, 14); return m; }, // 14 гребёнка
    () => { const m = blank(true); mir(m, 4, (d) => { d.set(2, 2); d.set(5, 3); d.set(3, 6); d.set(6, 7); d.set(2, 9); }); return m; }, // 15 россыпь
  ];

  // ── процедурные карты (уровни 16–30 и забег дня) ─────────────
  function procedural(seed, wrap, density) {
    for (let attempt = 0; attempt < 40; attempt++) {
      const rnd = rngOf(seed * 977 + attempt * 131 + 7);
      const m = blank(wrap);
      if (!wrap) border(m);
      const mode = [4, 2, "p"][Math.floor(rnd() * 3)];
      const n = 3 + Math.floor(density * 7 + rnd() * 3);
      mir(m, mode, (d) => {
        for (let i = 0; i < n; i++) {
          const x = 1 + Math.floor(rnd() * 7), y = 1 + Math.floor(rnd() * 10);
          const kind = rnd();
          if (kind < 0.35) d.hl(x, Math.min(7, x + 1 + Math.floor(rnd() * 4)), y);
          else if (kind < 0.7) d.vl(x, y, Math.min(10, y + 1 + Math.floor(rnd() * 4)));
          else if (kind < 0.85) d.rect(x, y, 2, 2);
          else { d.hl(x, Math.min(7, x + 2), y); d.vl(x, y, Math.min(10, y + 2)); }
        }
      });
      finalize(m);
      const ratio = m.free / (C * R);
      if (ratio >= (wrap ? 0.72 : 0.62) && ratio <= 0.93) return m;
    }
    const m = blank(wrap); if (!wrap) border(m); return finalize(m);
  }

  const LEVELS = 30;
  function level(i) { // i = 0..29
    const m = i < HAND.length ? finalize(HAND[i]()) : procedural(5000 + i * 37, i % 2 === 1, Math.min(1, (i - 14) / 14));
    m.goal = Math.min(26, 8 + Math.floor(i * 0.62));
    m.tick = Math.max(88, 150 - i * 2);
    return m;
  }
  function daily(dayNum) { return procedural(90000 + dayNum, true, 0.45); }

  w.SnakeMaps = { C, R, START, LEVELS, level, daily, rngOf, isWall };
})(window);
