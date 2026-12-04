/* Стрелки — генератор уровня. Работает в окне, в Web Worker и в node (tools/tests).
 * Поле: zones[y][x] = индекс цвета палитры, -1 = пусто. Змейка растёт только внутри своей зоны цвета,
 * поэтому линии складываются в картинку. Решаемость — по построению (обратная сборка по порядку снятия),
 * плюс финальная проверка solvable().
 */
(function (root) {
  "use strict";
  const DIRS = [
    { name: "up", dx: 0, dy: -1 }, { name: "down", dx: 0, dy: 1 },
    { name: "left", dx: -1, dy: 0 }, { name: "right", dx: 1, dy: 0 },
  ];
  const DIR = Object.fromEntries(DIRS.map((d) => [d.name, d]));

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* Решаемость по правилу игры: линию можно снять, если от головы до края поля нет чужих клеток. */
  function solvable(snakes, cols, rows) {
    const owner = new Int32Array(cols * rows).fill(-1);
    snakes.forEach((s, i) => s.tiles.forEach((t) => { owner[t.y * cols + t.x] = i; }));
    const alive = new Set(snakes.map((_, i) => i));
    const free = (i) => {
      const s = snakes[i], d = DIR[s.dir];
      let x = s.tiles[0].x + d.dx, y = s.tiles[0].y + d.dy;
      while (x >= 0 && x < cols && y >= 0 && y < rows) {
        const o = owner[y * cols + x];
        if (o !== -1 && o !== i) return false;
        x += d.dx; y += d.dy;
      }
      return true;
    };
    let progress = true;
    while (alive.size && progress) {
      progress = false;
      for (const i of [...alive]) {
        if (free(i)) {
          alive.delete(i);
          for (const t of snakes[i].tiles) owner[t.y * cols + t.x] = -1;
          progress = true;
        }
      }
    }
    return alive.size === 0;
  }

  function generate(zones, opts) {
    const rows = zones.length, cols = zones[0].length;
    const rng = mulberry32(opts.seed >>> 0 || 1);
    const minLen = opts.minLen || 3, maxLen = opts.maxLen || 12;
    const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    const zoneAt = (x, y) => (x >= 0 && x < cols && y >= 0 && y < rows ? zones[y][x] : -1);
    const present = new Uint8Array(cols * rows);
    let left = 0;
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) if (zones[y][x] >= 0) { present[y * cols + x] = 1; left++; }
    const has = (x, y) => x >= 0 && x < cols && y >= 0 && y < rows && present[y * cols + x] === 1;
    // счётчики занятых клеток по строкам/столбцам ускоряют проверку «путь до края чист»
    const clear = (hx, hy, dx, dy) => {
      let x = hx + dx, y = hy + dy;
      while (x >= 0 && x < cols && y >= 0 && y < rows) { if (present[y * cols + x]) return false; x += dx; y += dy; }
      return true;
    };
    const snakes = [];
    let guard = cols * rows * 3;
    while (left > 0 && guard-- > 0) {
      // кандидаты на «снимаемую следующей» линию: клетки с чистым путём к краю. Ищем с краёв внутрь — быстрее.
      const cands = [];
      for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
        if (!present[y * cols + x]) continue;
        for (const d of DIRS) if (clear(x, y, d.dx, d.dy)) { cands.push([x, y, d]); }
      }
      if (!cands.length) break;
      shuffle(cands);
      // предпочитаем голову, за которой есть клетка своей зоны — тогда линия длинная и ровная
      let pick = cands.find(([x, y, d]) => has(x - d.dx, y - d.dy) && zoneAt(x - d.dx, y - d.dy) === zoneAt(x, y)) || cands[0];
      const [hx, hy, d] = pick;
      const z = zoneAt(hx, hy);
      const tiles = [{ x: hx, y: hy }];
      present[hy * cols + hx] = 0; left--;
      const target = minLen + Math.floor(rng() * (maxLen - minLen + 1));
      let cx = hx - d.dx, cy = hy - d.dy, pdx = -d.dx, pdy = -d.dy;
      if (has(cx, cy) && zoneAt(cx, cy) === z && target > 1) {
        tiles.push({ x: cx, y: cy }); present[cy * cols + cx] = 0; left--;
        while (tiles.length < target) {
          let ord = [{ dx: pdx, dy: pdy }];
          if (pdx !== 0) ord.push({ dx: 0, dy: 1 }, { dx: 0, dy: -1 }); else ord.push({ dx: 1, dy: 0 }, { dx: -1, dy: 0 });
          if (rng() < 0.45) ord = [ord[0]].concat(shuffle(ord.slice(1))); else ord = shuffle(ord);
          let moved = false;
          for (const o of ord) {
            const nx = cx + o.dx, ny = cy + o.dy;
            if (has(nx, ny) && zoneAt(nx, ny) === z) { tiles.push({ x: nx, y: ny }); present[ny * cols + nx] = 0; left--; cx = nx; cy = ny; pdx = o.dx; pdy = o.dy; moved = true; break; }
          }
          if (!moved) break;
        }
      }
      snakes.push({ dir: d.name, tiles, zone: z });
    }
    // одиночки: прицепить к хвосту соседней линии той же зоны (хвост снимается вместе с линией — безопасно)
    const tailAt = new Map();
    snakes.forEach((s) => { if (s.tiles.length >= 2) { const t = s.tiles[s.tiles.length - 1]; tailAt.set(t.x + "," + t.y, s); } });
    for (let pass = 0; pass < 4; pass++) {
      for (const s of snakes) {
        if (s.dead || s.tiles.length !== 1) continue;
        const D = s.tiles[0];
        for (const d of DIRS) {
          const host = tailAt.get(D.x + d.dx + "," + (D.y + d.dy));
          if (host && host !== s && !host.dead && host.zone === s.zone) {
            tailAt.delete(D.x + d.dx + "," + (D.y + d.dy));
            host.tiles.push({ x: D.x, y: D.y }); tailAt.set(D.x + "," + D.y, host);
            s.dead = true; break;
          }
        }
      }
    }
    const out = snakes.filter((s) => !s.dead).map((s) => ({ dir: s.dir, tiles: s.tiles, zone: s.zone }));
    return { cols, rows, snakes: out, ok: left === 0 && solvable(out, cols, rows) };
  }

  const api = { DIRS, DIR, mulberry32, solvable, generate };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.ArrowsGen = api;
  // Web Worker: {zones, opts} → уровень
  if (typeof WorkerGlobalScope !== "undefined" && root instanceof WorkerGlobalScope) {
    root.onmessage = (e) => { const { id, zones, opts } = e.data; root.postMessage({ id, level: generate(zones, opts) }); };
  }
})(typeof self !== "undefined" ? self : globalThis);
