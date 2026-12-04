// tools/tag_solve.mjs — проверка уровней «Тэга»: проходимость, минимум ходов, банки, покраска.
// Запуск: node tools/tag_solve.mjs            (все уровни)
//         node tools/tag_solve.mjs 3          (один уровень, с маршрутом)
// Пилы и подъём растворителя здесь не моделируются: они проверяются таймингом в игре и браузерным тестом.
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const ctx = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(here, "../static/tag/levels.js"), "utf8"), ctx);
const LEVELS = ctx.window.TAG_LEVELS;
const ENGINE = ctx.window.TAG_RULES;

const DIRS = { U: [0, -1], D: [0, 1], L: [-1, 0], R: [1, 0] };

function parse(lv) {
  const g = lv.map.map((r) => r.split(""));
  const H = g.length, W = Math.max(...lv.map.map((r) => r.length));
  let start = null;
  const cans = [], floor = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const c = (g[y][x] ?? "#");
    if (c === "S") start = [x, y];
    if (c === "c") cans.push([x, y]);
    if (ENGINE.isFloor(c)) floor.push([x, y]);
  }
  const sawRows = new Set();
  for (let y = 0; y < H; y++) if ((lv.map[y] || "").includes("o")) sawRows.add(y);
  return { g, W, H, start, cans, floor, sawRows };
}

// один рывок — те же правила, что в игре (TAG_RULES.dash)
function dash(P, x, y, color, d) {
  return ENGINE.dash((cx, cy) => (P.g[cy] && P.g[cy][cx]) ?? "#", x, y, color, DIRS[d][0], DIRS[d][1]);
}

function solve(lv, verbose) {
  const P = parse(lv);
  const canIdx = new Map(P.cans.map(([x, y], i) => [x + "," + y, i]));
  const allCans = (1 << P.cans.length) - 1;
  const key = (x, y, c, m) => `${x},${y},${c},${m}`;
  const s0 = { x: P.start[0], y: P.start[1], c: lv.color || "y", m: 0, path: "" };
  const seen = new Set([key(s0.x, s0.y, s0.c, 0)]);
  let q = [s0], firstExit = null, cansExit = null;
  const paintable = new Set([P.start[0] + "," + P.start[1]]);
  let steps = 0;
  while (q.length && steps < 400000) {
    const nq = [];
    for (const s of q) {
      for (const d of "UDLR") {
        steps++;
        const r = dash(P, s.x, s.y, s.c, d);
        if (r.moved === 0) continue;
        if (r.dead) continue;
        // полосы пил: вдоль не ездим и не останавливаемся в них (пересекать поперёк — можно, с таймингом)
        if (P.sawRows.size && (r.cells.some(([, cy]) => P.sawRows.has(cy) && "LR".includes(d)) || P.sawRows.has(r.y))) continue;
        let m = s.m;
        for (const [cx, cy] of r.cells) {
          paintable.add(cx + "," + cy);
          const ci = canIdx.get(cx + "," + cy);
          if (ci !== undefined) m |= 1 << ci;
        }
        const p = s.path + d;
        if (r.exit) {
          if (!firstExit) firstExit = p;
          if (m === allCans && !cansExit) cansExit = p;
          continue;
        }
        const k = key(r.x, r.y, r.color, m);
        if (seen.has(k)) continue;
        seen.add(k);
        nq.push({ x: r.x, y: r.y, c: r.color, m, path: p });
      }
    }
    q = nq;
  }
  return { P, firstExit, cansExit, paintable: paintable.size, floor: P.floor.length };
}

if (process.argv[2] === "--json") {
  // маршруты для браузерного бота: со всеми банками, если возможно
  const out = LEVELS.map((lv) => { const r = solve(lv); return { id: lv.id, path: r.cansExit || r.firstExit, allCans: !!r.cansExit }; });
  console.log(JSON.stringify(out));
  process.exit(0);
}
const only = process.argv[2] ? [Number(process.argv[2]) - 1] : LEVELS.map((_, i) => i);
let bad = 0;
for (const i of only) {
  const lv = LEVELS[i];
  const r = solve(lv);
  const ok = !!r.firstExit && (r.P.cans.length === 0 || !!r.cansExit);
  if (!ok) bad++;
  const unreach = r.floor - r.paintable;
  console.log(
    `${String(i + 1).padStart(2)} ${(lv.id || "").padEnd(12)} ${ok ? "OK " : "BAD"} ` +
    `ходов min=${r.firstExit ? r.firstExit.length : "—"} (${r.firstExit || "нет пути"}) ` +
    `банки=${r.P.cans.length} ${r.cansExit ? "все за " + r.cansExit.length : r.P.cans.length ? "НЕ собрать" : ""} ` +
    `пол=${r.floor} недостижимо=${unreach}`
  );
}
console.log(bad ? `ИТОГ: ${bad} уровней с проблемами` : `ИТОГ: все ${only.length} уровней проходимы`);
process.exit(bad ? 1 : 0);
