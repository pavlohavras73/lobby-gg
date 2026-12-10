/* 2048 2.0 — чистый движок (без DOM): поля любой формы, камни, джокер, бомба, открытие картинки, цели уровней.
 * Работает и в браузере (window.M2048), и в node (module.exports) — tools/g2048_calibrate.js подбирает лимиты ходов ботом.
 * Плитка: { id, v (степень двойки: 1 = 2, 2 = 4 …), k: "n" число | "j" джокер | "b" бомба | "s" камень, hp (у камня) }.
 */
(function (root) {
  "use strict";
  const DIRS = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };
  const DIR_KEYS = ["left", "right", "up", "down"];

  function rngOf(seed) {
    let s = (seed >>> 0) || 1;
    return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  }

  // spec: { m: ["....", "#..S"], goal, target, joker, bomb, moves, reveal }
  function newBoard(spec, rnd) {
    const rows = spec.m, h = rows.length, w = rows[0].length;
    const b = { w, h, mask: new Uint8Array(w * h), t: new Array(w * h).fill(null), cover: new Uint8Array(w * h),
      score: 0, moves: 0, nextId: 1, spec, rnd: rnd || Math.random, maxV: 0, merges: 0 };
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const ch = rows[y][x], i = y * w + x;
      if (ch === "#") continue;
      b.mask[i] = 1;
      if (spec.goal === "reveal") b.cover[i] = 1;
      if (ch === "S" || ch === "s") b.t[i] = { id: b.nextId++, k: "s", hp: ch === "S" ? 2 : 1, v: 0 };
      else if (ch === "J") b.t[i] = { id: b.nextId++, k: "j", v: 0 };
      else if (ch === "B") b.t[i] = { id: b.nextId++, k: "b", v: 0 };
      else if (ch >= "1" && ch <= "9") b.t[i] = { id: b.nextId++, k: "n", v: +ch };
    }
    spawn(b); spawn(b);
    b.stones0 = countStones(b);
    b.cover0 = coverLeft(b);
    return b;
  }

  function clone(b) {
    return Object.assign({}, b, { mask: b.mask, t: b.t.map((x) => (x ? Object.assign({}, x) : null)), cover: b.cover.slice() });
  }

  const countStones = (b) => b.t.reduce((a, x) => a + (x && x.k === "s" ? 1 : 0), 0);
  const coverLeft = (b) => { let c = 0; for (let i = 0; i < b.cover.length; i++) if (b.cover[i] && b.mask[i]) c++; return c; };
  const empties = (b) => { const e = []; for (let i = 0; i < b.t.length; i++) if (b.mask[i] && !b.t[i]) e.push(i); return e; };

  function spawn(b) {
    const e = empties(b);
    if (!e.length) return null;
    const i = e[Math.floor(b.rnd() * e.length)];
    const r = b.rnd(), sp = b.spec;
    let tile;
    if (sp.joker && r < sp.joker) tile = { id: b.nextId++, k: "j", v: 0 };
    else if (sp.bomb && r < (sp.joker || 0) + sp.bomb) tile = { id: b.nextId++, k: "b", v: 0 };
    else tile = { id: b.nextId++, k: "n", v: b.rnd() < 0.1 ? 2 : 1 };
    b.t[i] = tile;
    return { i, tile };
  }

  function mergeable(a, c) {
    if (a.k === "s" || c.k === "s") return false;
    if (a.k === "n" && c.k === "n") return a.v === c.v;
    if (a.k === "j" && c.k === "j") return false;
    if (a.k === "b" || c.k === "b") return true; // бомба взрывается о любую плитку
    return true; // джокер + число
  }

  function linesOf(b, dir) {
    const { w, h } = b, out = [];
    if (dir === "left" || dir === "right") for (let y = 0; y < h; y++) { const l = []; for (let x = 0; x < w; x++) l.push(y * w + x); if (dir === "right") l.reverse(); out.push(l); }
    else for (let x = 0; x < w; x++) { const l = []; for (let y = 0; y < h; y++) l.push(y * w + x); if (dir === "down") l.reverse(); out.push(l); }
    return out;
  }

  // Ход. dry=true — только узнать, сдвинется ли что-то (поле не меняется).
  function move(b, dir, dry) {
    const res = { moved: false, slides: [], merges: [], blasts: [], removed: [], cracked: [], broke: [], uncovered: [], spawned: null, gained: 0 };
    const pos = new Map();
    b.t.forEach((x, i) => { if (x) pos.set(x.id, i); });
    const nt = new Array(b.t.length).fill(null);
    b.t.forEach((x, i) => { if (x && x.k === "s") nt[i] = x; });
    for (const line of linesOf(b, dir)) {
      let seg = [];
      const flush = () => {
        if (!seg.length) return;
        const tiles = seg.map((i) => b.t[i]).filter(Boolean);
        const out = [];
        for (const tl of tiles) {
          const last = out[out.length - 1];
          if (last && !last.done && mergeable(last.srcs[0], tl)) { last.done = true; last.srcs.push(tl); }
          else out.push({ done: false, srcs: [tl] });
        }
        out.forEach((o, k) => {
          const cell = seg[k];
          for (const s of o.srcs) { const from = pos.get(s.id); res.slides.push({ id: s.id, from, to: cell, tile: s }); if (from !== cell) res.moved = true; }
          if (o.srcs.length === 1) { nt[cell] = o.srcs[0]; return; }
          res.moved = true;
          const [a, c] = o.srcs;
          if (a.k === "b" || c.k === "b") { res.blasts.push(cell); return; }
          const v = (a.k === "j" ? c.v : a.v) + 1;
          const tile = { id: b.nextId + res.merges.length, k: "n", v };
          nt[cell] = tile;
          res.merges.push({ cell, v, tile, from: [a.id, c.id] });
          res.gained += Math.pow(2, v);
        });
        seg = [];
      };
      for (const i of line) {
        if (!b.mask[i] || (b.t[i] && b.t[i].k === "s")) { flush(); continue; }
        seg.push(i);
      }
      flush();
    }
    if (dry || !res.moved) return res;
    b.nextId += res.merges.length;
    const { w, h } = b;
    const near = (cell, r, diag) => {
      const x0 = cell % w, y0 = (cell / w) | 0, o = [];
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        if (!dx && !dy) continue; if (!diag && dx && dy) continue;
        const x = x0 + dx, y = y0 + dy;
        if (x >= 0 && y >= 0 && x < w && y < h && b.mask[y * w + x]) o.push(y * w + x);
      }
      return o;
    };
    // взрывы: убирают всё вокруг 3×3, камни ломаются сразу
    for (const c of res.blasts) {
      res.gained += 16;
      for (const i of [c].concat(near(c, 1, true))) {
        const x = nt[i];
        if (!x) continue;
        if (x.k === "s") res.broke.push({ i, id: x.id }); else res.removed.push({ i, id: x.id, tile: x });
        nt[i] = null;
      }
      if (b.cover[c]) { b.cover[c] = 0; res.uncovered.push(c); }
      for (const i of near(c, 1, true)) if (b.cover[i]) { b.cover[i] = 0; res.uncovered.push(i); }
    }
    // слияние трескает соседние камни и открывает свою клетку картинки
    for (const m of res.merges) {
      if (b.cover[m.cell]) { b.cover[m.cell] = 0; res.uncovered.push(m.cell); }
      for (const i of near(m.cell, 1, false)) {
        const x = nt[i];
        if (x && x.k === "s") {
          x.hp--;
          if (x.hp <= 0) { nt[i] = null; res.broke.push({ i, id: x.id }); } else res.cracked.push({ i, id: x.id });
        }
      }
      if (m.v > b.maxV) b.maxV = m.v;
    }
    b.t = nt;
    b.score += res.gained;
    b.moves++;
    b.merges += res.merges.length;
    res.spawned = spawn(b);
    return res;
  }

  function canMove(b) { for (const d of DIR_KEYS) if (move(b, d, true).moved) return true; return false; }
  function maxTile(b) { let m = 0; for (const x of b.t) if (x && x.k === "n" && x.v > m) m = x.v; return m; }

  // прогресс цели: { done, cur, target, frac }
  function goal(b) {
    const s = b.spec;
    if (s.goal === "tile") { const cur = maxTile(b); return { done: cur >= s.target, cur: Math.pow(2, cur), target: Math.pow(2, s.target), frac: Math.min(1, cur / s.target) }; }
    if (s.goal === "stones") { const left = countStones(b); return { done: left === 0, cur: b.stones0 - left, target: b.stones0, frac: b.stones0 ? 1 - left / b.stones0 : 1 }; }
    if (s.goal === "reveal") {
      const need = Math.ceil(b.cover0 * (s.target || 1)), got = b.cover0 - coverLeft(b);
      return { done: got >= need, cur: got, target: need, frac: Math.min(1, got / need) };
    }
    if (s.goal === "score") return { done: b.score >= s.target, cur: b.score, target: s.target, frac: Math.min(1, b.score / s.target) };
    return { done: false, cur: b.score, target: 0, frac: 0 };
  }

  // Простой бот для подбора лимитов: 1 ход вперёд + оценка поля (пустые, угол, цель), немного случайности.
  function botMove(b, noise) {
    let best = null, bestS = -1e9;
    for (const d of DIR_KEYS) {
      const c = clone(b); c.rnd = () => 0.5;
      const r = move(c, d, true);
      if (!r.moved) continue;
      const c2 = clone(b); c2.rnd = Math.random;
      const rr = move(c2, d);
      let s = empties(c2).length * 10 + rr.gained * 0.3 + rr.merges.length * 6;
      const g = goal(c2), g0 = goal(b);
      s += (g.frac - g0.frac) * 400 + rr.broke.length * 40 + rr.cracked.length * 15 + rr.uncovered.length * 25;
      // держим крупное в углу
      const mt = maxTile(c2);
      const ci = c2.t.findIndex((x) => x && x.k === "n" && x.v === mt);
      if (ci >= 0) { const x = ci % c2.w, y = (ci / c2.w) | 0; if ((x === 0 || x === c2.w - 1) && (y === 0 || y === c2.h - 1)) s += 25; }
      if (d === "up") s -= 8;
      s += Math.random() * (noise || 0);
      if (s > bestS) { bestS = s; best = d; }
    }
    return best;
  }

  const api = { DIRS, DIR_KEYS, rngOf, newBoard, clone, move, canMove, maxTile, goal, empties, countStones, coverLeft, botMove };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.M2048 = api;
})(typeof window !== "undefined" ? window : globalThis);
