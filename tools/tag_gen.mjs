// tools/tag_gen.mjs — генератор уровней «Тэга» под заданные правила. Выдаёт лучшие кандидаты; человек выбирает и вставляет в static/tag/levels.js.
// node tools/tag_gen.mjs <spec> [seed] [tries]
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const ctx = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(here, "../static/tag/levels.js"), "utf8"), ctx);
const R = ctx.window.TAG_RULES;
const D4 = [[0, -1], [0, 1], [-1, 0], [1, 0]];

let seed = Number(process.argv[3] || 1);
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));

const SPECS = {
  corners:  { W: 9, H: 9, dens: [0.22, 0.34], moves: [6, 9], cans: 1 },
  spikes:   { W: 9, H: 10, dens: [0.18, 0.28], moves: [6, 10], cans: 1, spikes: [3, 6], deadly: 3 },
  paint:    { W: 9, H: 9, dens: [0.15, 0.25], moves: [4, 7], cans: 1, open: 26 },
  cans:     { W: 10, H: 10, dens: [0.22, 0.32], moves: [6, 10], cans: 3, detour: 5, spikes: [1, 2] },
  bucket:   { W: 9, H: 9, dens: [0.2, 0.3], moves: [5, 9], cans: 1, colors: ["r"] },
  two:      { W: 10, H: 11, dens: [0.2, 0.32], moves: [6, 14], cans: 1, colors: ["r", "b"], essential: 1 },
  flood:    { W: 9, H: 18, dens: [0.22, 0.32], moves: [10, 16], cans: 2, chase: true, spikes: [0, 2] },
  saws:     { W: 10, H: 12, dens: [0.18, 0.28], moves: [7, 12], cans: 1, saws: 2 },
  final:    { W: 10, H: 17, dens: [0.22, 0.32], moves: [10, 20], cans: 2, chase: true, colors: ["r"], spikes: [2, 4], deadly: 2 },
};

function blank(W, H) {
  const g = [];
  for (let y = 0; y < H; y++) { const r = []; for (let x = 0; x < W; x++) r.push(x === 0 || y === 0 || x === W - 1 || y === H - 1 ? "#" : "."); g.push(r); }
  return g;
}
const get = (g) => (x, y) => (g[y] && g[y][x]) ?? "#";

function explore(g, sx, sy, color0) {
  // BFS по (x,y,color): кратчайший путь до выхода, все пролетаемые клетки, смертельные варианты, тупики
  const key = (x, y, c) => x + "," + y + "," + c;
  const start = { x: sx, y: sy, c: color0, d: 0 };
  const seen = new Map([[key(sx, sy, color0), start]]);
  const q = [start];
  const flown = new Set([sx + "," + sy]);
  const edges = new Map();
  let exitDepth = Infinity, deadly = 0;
  const G = get(g);
  for (let i = 0; i < q.length; i++) {
    const s = q[i];
    const out = [];
    for (const [dx, dy] of D4) {
      const r = R.dash(G, s.x, s.y, s.c, dx, dy);
      if (!r.moved) continue;
      for (const [x, y] of r.cells) flown.add(x + "," + y);
      if (r.dead) { deadly++; continue; }
      if (r.exit) { exitDepth = Math.min(exitDepth, s.d + 1); out.push("EXIT"); continue; }
      const k = key(r.x, r.y, r.color);
      out.push(k);
      if (!seen.has(k)) { const n = { x: r.x, y: r.y, c: r.color, d: s.d + 1 }; seen.set(k, n); q.push(n); }
    }
    edges.set(key(s.x, s.y, s.c), out);
  }
  // из каких состояний выход ещё достижим (обратный обход)
  const canExit = new Set();
  let changed = true;
  while (changed) {
    changed = false;
    for (const [k, out] of edges) if (!canExit.has(k) && out.some((o) => o === "EXIT" || canExit.has(o))) { canExit.add(k); changed = true; }
  }
  return { exitDepth, flown, states: seen.size, deadly, trapped: seen.size - canExit.size };
}

function pathTo(g, sx, sy, color0) {
  const G = get(g), seen = new Map([[sx + "," + sy + "," + color0, null]]);
  let q = [{ x: sx, y: sy, c: color0 }];
  while (q.length) {
    const nq = [];
    for (const s of q) for (const [dx, dy] of D4) {
      const r = R.dash(G, s.x, s.y, s.c, dx, dy);
      if (!r.moved || r.dead) continue;
      const step = { from: s, x: r.x, y: r.y, c: r.color, dx, dy, cells: r.cells };
      if (r.exit) { const out = []; let t = step; while (t && t.cells) { out.unshift(t); t = t.from; } return out; }
      const k = r.x + "," + r.y + "," + r.color;
      if (seen.has(k)) continue;
      seen.set(k, step); nq.push(step);
    }
    q = nq;
  }
  return null;
}

function minPathWithCans(g, sx, sy, color0, cans) {
  const idx = new Map(cans.map(([x, y], i) => [x + "," + y, i]));
  const all = (1 << cans.length) - 1;
  const G = get(g);
  const seen = new Set([sx + "," + sy + "," + color0 + ",0"]);
  let q = [{ x: sx, y: sy, c: color0, m: 0 }], d = 0;
  while (q.length && d < 60) {
    d++;
    const nq = [];
    for (const s of q) for (const [dx, dy] of D4) {
      const r = R.dash(G, s.x, s.y, s.c, dx, dy);
      if (!r.moved || r.dead) continue;
      let m = s.m;
      for (const [x, y] of r.cells) { const i = idx.get(x + "," + y); if (i !== undefined) m |= 1 << i; }
      if (r.exit) { if (m === all) return d; continue; }
      const k = r.x + "," + r.y + "," + r.color + "," + m;
      if (!seen.has(k)) { seen.add(k); nq.push({ x: r.x, y: r.y, c: r.color, m }); }
    }
    q = nq;
  }
  return Infinity;
}

function candidate(sp) {
  const { W, H } = sp;
  const g = blank(W, H);
  const dens = sp.dens[0] + rnd() * (sp.dens[1] - sp.dens[0]);
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) if (rnd() < dens) g[y][x] = "#";
  // старт и выход
  let sx, sy, ex, ey;
  if (sp.chase) { sx = ri(1, W - 2); sy = H - 2; ex = ri(1, W - 2); ey = 1; }
  else { sx = ri(1, W - 2); sy = ri(Math.floor(H / 2), H - 2); ex = ri(1, W - 2); ey = ri(1, Math.floor(H / 2) - 1); }
  g[sy][sx] = "S"; g[ey][ex] = "E";
  const free = () => { for (let t = 0; t < 200; t++) { const x = ri(1, W - 2), y = ri(1, H - 2); if (g[y][x] === ".") return [x, y]; } return null; };
  // ведра и ворота
  const corridor = () => { for (let t = 0; t < 300; t++) { const x = ri(1, W - 2), y = ri(1, H - 2); if (g[y][x] !== ".") continue;
      const wl = g[y][x - 1] === "#", wr = g[y][x + 1] === "#", wu = g[y - 1][x] === "#", wd = g[y + 1][x] === "#";
      if ((wl && wr && !wu && !wd) || (wu && wd && !wl && !wr)) return [x, y]; } return null; };
  for (const c of sp.colors || []) {
    const b = free(), gt = corridor();
    if (!b || !gt) return null;
    g[b[1]][b[0]] = c; g[gt[1]][gt[0]] = c.toUpperCase();
  }
  const ns = sp.spikes ? ri(sp.spikes[0], sp.spikes[1]) : 0;
  for (let i = 0; i < ns; i++) { const p = free(); if (p) g[p[1]][p[0]] = "x"; }

  const color0 = "y";
  const ex1 = explore(g, sx, sy, color0);
  if (!isFinite(ex1.exitDepth)) return null;
  if (ex1.exitDepth < sp.moves[0] || ex1.exitDepth > sp.moves[1]) return null;
  if (ex1.trapped > 0) return null; // нельзя застрять без выхода
  if (sp.deadly && ex1.deadly < sp.deadly) return null;
  // ворота обязательны: если сделать их глухими — пути нет
  if (sp.colors) {
    let essential = 0;
    for (const c of sp.colors) {
      const g2 = g.map((r) => r.map((ch) => (ch === c.toUpperCase() ? "#" : ch)));
      if (!isFinite(explore(g2, sx, sy, color0).exitDepth)) essential++;
    }
    if (essential < (sp.essential || sp.colors.length)) return null;
  }
  // недолётные клетки пола → стены (покраска «всё» честная)
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) if ((g[y][x] === "." || g[y][x] === "x") && !ex1.flown.has(x + "," + y)) g[y][x] = "#";
  if (sp.open) { let f = 0; for (const r of g) for (const ch of r) if (ch === ".") f++; if (f < sp.open) return null; }
  // банки: на пролетаемых клетках, желательно с крюком
  const cans = [];
  const cells = [...ex1.flown].map((s) => s.split(",").map(Number)).filter(([x, y]) => g[y][x] === ".");
  for (let i = 0; i < (sp.cans || 0); i++) {
    if (!cells.length) return null;
    const [x, y] = cells.splice(ri(0, cells.length - 1), 1)[0];
    g[y][x] = "c"; cans.push([x, y]);
  }
  if (sp.saws) {
    // маршрут до выхода (без банок) и полосы, которые он пересекает только поперёк
    const route = pathTo(g, sx, sy, color0);
    if (!route) return null;
    const along = new Set(), cross = new Map(), stops = new Set([sx + "," + sy]);
    for (const st of route) {
      stops.add(st.x + "," + st.y);
      for (const [x, y] of st.cells) { if (st.dy === 0) along.add(y); else cross.set(y + "," + x, [x, y]); }
    }
    const lanes = [];
    for (const [k, [x, y]] of cross) {
      if (along.has(y)) continue;
      // полоса: непрерывный пол в ряду y вокруг x длиной ≥ 4, без остановок маршрута
      let a = x, b2 = x;
      while (R.isFloor(g[y][a - 1]) && g[y][a - 1] !== "c") a--;
      while (R.isFloor(g[y][b2 + 1]) && g[y][b2 + 1] !== "c") b2++;
      if (b2 - a < 3) continue;
      let stopIn = false; for (let xx = a; xx <= b2; xx++) if (stops.has(xx + "," + y)) stopIn = true;
      if (stopIn || lanes.some((l) => l.y === y)) continue;
      lanes.push({ y, a, b: b2, x });
    }
    if (lanes.length < sp.saws) return null;
    for (const l of lanes.slice(0, sp.saws)) { const sx2 = l.x === l.a ? l.b : l.a; if (g[l.y][sx2] !== ".") return null; g[l.y][sx2] = "o"; }
  }
  const withCans = cans.length ? minPathWithCans(g, sx, sy, color0, cans) : ex1.exitDepth;
  if (!isFinite(withCans)) return null;
  if (sp.detour && withCans - ex1.exitDepth < sp.detour) return null;
  const score = ex1.exitDepth * 3 + ex1.states * 0.4 + (withCans - ex1.exitDepth) * 2 + ex1.deadly * 0.6;
  return { map: g.map((r) => r.join("")), score, min: ex1.exitDepth, cansMin: withCans, states: ex1.states, deadly: ex1.deadly };
}

const name = process.argv[2];
const sp = SPECS[name];
if (!sp) { console.log("specs:", Object.keys(SPECS).join(" ")); process.exit(1); }
const tries = Number(process.argv[4] || 60000);
const best = [];
for (let t = 0; t < tries; t++) {
  const c = candidate(sp);
  if (!c) continue;
  if (best.some((o) => o.map.join() === c.map.join())) continue;
  best.push(c);
  best.sort((a, b) => b.score - a.score);
  if (best.length > 3) best.length = 3;
}
for (const c of best) {
  console.log(`// score=${c.score.toFixed(1)} min=${c.min} cans=${c.cansMin} states=${c.states} deadly=${c.deadly}`);
  console.log(c.map.map((r) => `        "${r}",`).join("\n"));
}
if (!best.length) console.log("нет кандидатов — ослабь правила");
