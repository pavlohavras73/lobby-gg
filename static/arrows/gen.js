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

  /* Обратная сборка: каждая новая линия получает голову с чистым лучом до края среди ещё не снятых клеток,
   * значит в игре линии снимаются в порядке создания. Тело — извилистая длинная змейка внутри своей зоны цвета:
   * идёт прямо 1–4 клетки, потом поворачивает, и в первую очередь забирает клетки, которые иначе останутся одиночками.
   * Короткие обрывки (< minKeep) цепляются к хвосту более ранней линии (это безопасно для решаемости) или убираются с поля.
   */
  function generate(zones, opts) {
    const rows = zones.length, cols = zones[0].length;
    const rng = mulberry32(opts.seed >>> 0 || 1);
    const minLen = opts.minLen || 3, maxLen = opts.maxLen || 12, minKeep = opts.minKeep || 3;
    const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    const zoneAt = (x, y) => (x >= 0 && x < cols && y >= 0 && y < rows ? zones[y][x] : -1);
    const present = new Uint8Array(cols * rows);
    let left = 0;
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) if (zones[y][x] >= 0) { present[y * cols + x] = 1; left++; }
    const has = (x, y) => x >= 0 && x < cols && y >= 0 && y < rows && present[y * cols + x] === 1;
    const same = (x, y, z) => has(x, y) && zones[y][x] === z;
    const freeDeg = (x, y, z) => (same(x + 1, y, z) ? 1 : 0) + (same(x - 1, y, z) ? 1 : 0) + (same(x, y + 1, z) ? 1 : 0) + (same(x, y - 1, z) ? 1 : 0);
    const take = (x, y) => { present[y * cols + x] = 0; left--; };
    // кандидаты на голову: крайняя оставшаяся клетка столбца/строки смотрит наружу — это ровно «луч до края чист»
    const candidates = () => {
      const out = [];
      for (let x = 0; x < cols; x++) {
        for (let y = 0; y < rows; y++) if (present[y * cols + x]) { out.push([x, y, DIR.up]); break; }
        for (let y = rows - 1; y >= 0; y--) if (present[y * cols + x]) { out.push([x, y, DIR.down]); break; }
      }
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) if (present[y * cols + x]) { out.push([x, y, DIR.left]); break; }
        for (let x = cols - 1; x >= 0; x--) if (present[y * cols + x]) { out.push([x, y, DIR.right]); break; }
      }
      return out;
    };
    const snakes = [];
    let guard = cols * rows * 2;
    while (left > 0 && guard-- > 0) {
      const cands = shuffle(candidates());
      if (!cands.length) break;
      const target = minLen + Math.floor(rng() * (maxLen - minLen + 1));
      // пробный рост из нескольких голов — берём самую длинную змейку (клетки помечаем и возвращаем назад)
      const grow = (hx, hy, d) => {
        const z = zoneAt(hx, hy), tiles = [{ x: hx, y: hy }];
        present[hy * cols + hx] = 0;
        let cx = hx - d.dx, cy = hy - d.dy, pdx = -d.dx, pdy = -d.dy;
        if (same(cx, cy, z)) {
          tiles.push({ x: cx, y: cy }); present[cy * cols + cx] = 0;
          let run = 2, runTarget = 1 + Math.floor(rng() * 4);
          while (tiles.length < target) {
            let bestO = null, bestS = 1e9;
            for (const o of [{ dx: pdx, dy: pdy }, { dx: pdy, dy: pdx }, { dx: -pdy, dy: -pdx }]) {
              const nx = cx + o.dx, ny = cy + o.dy;
              if (!same(nx, ny, z)) continue;
              const straight = o.dx === pdx && o.dy === pdy;
              const deg = freeDeg(nx, ny, z); // 0 = тупик, 1 = коридор: такие забираем первыми, иначе останутся обрывки
              let sc = rng() * 1.2;
              if (deg <= 1) sc -= 2.5;
              if (straight) sc += run < runTarget ? -1.2 : 1.4; // прямо, пока не набрали отрезок, потом поворот
              if (sc < bestS) { bestS = sc; bestO = o; }
            }
            if (!bestO) break;
            cx += bestO.dx; cy += bestO.dy;
            if (bestO.dx === pdx && bestO.dy === pdy) run++; else { run = 1; runTarget = 1 + Math.floor(rng() * 4); }
            pdx = bestO.dx; pdy = bestO.dy;
            tiles.push({ x: cx, y: cy }); present[cy * cols + cx] = 0;
          }
        }
        for (const t of tiles) present[t.y * cols + t.x] = 1;
        return { tiles, z, d };
      };
      let best = null;
      for (let i = 0, tried = 0; i < cands.length && tried < 8; i++) {
        const [x, y, d] = cands[i];
        if (!same(x - d.dx, y - d.dy, zoneAt(x, y)) && (best || i < cands.length - 1)) continue;
        tried++;
        const g = grow(x, y, d);
        if (!best || g.tiles.length > best.tiles.length) best = g;
        if (best.tiles.length >= target) break;
      }
      if (!best) { const [x, y, d] = cands[0]; best = grow(x, y, d); }
      const { tiles, z, d } = best;
      for (const t of tiles) take(t.x, t.y);
      snakes.push({ dir: d.name, tiles, zone: z });
    }
    // короткие обрывки: клетку можно прицепить к хвосту линии, созданной РАНЬШЕ (она снимается раньше — путь никому не перекрывает)
    const idx = new Map(snakes.map((s, i) => [s, i]));
    const tailOwner = new Map();
    const key = (t) => t.x + "," + t.y;
    snakes.forEach((s) => { if (s.tiles.length >= minKeep) tailOwner.set(key(s.tiles[s.tiles.length - 1]), s); });
    for (let pass = 0; pass < 6; pass++) {
      let changed = false;
      for (const s of snakes) {
        if (s.dead || s.tiles.length >= minKeep) continue;
        // обрывок цепляем с хвоста к голове: хвост должен касаться хвоста хозяина
        const end = s.tiles[s.tiles.length - 1];
        let host = null;
        for (const dd of DIRS) {
          const h = tailOwner.get((end.x + dd.dx) + "," + (end.y + dd.dy));
          if (h && h !== s && !h.dead && idx.get(h) < idx.get(s) && (!host || (h.zone === s.zone && host.zone !== s.zone))) host = h;
        }
        if (!host) continue;
        tailOwner.delete(key(host.tiles[host.tiles.length - 1]));
        for (let k = s.tiles.length - 1; k >= 0; k--) host.tiles.push(s.tiles[k]);
        tailOwner.set(key(host.tiles[host.tiles.length - 1]), host);
        s.dead = true; changed = true;
      }
      if (!changed) break;
    }
    let dropped = 0;
    for (const s of snakes) if (!s.dead && s.tiles.length < minKeep) { s.dead = true; dropped += s.tiles.length; }
    const out = snakes.filter((s) => !s.dead).map((s) => ({ dir: s.dir, tiles: s.tiles, zone: s.zone }));
    return { cols, rows, snakes: out, dropped, ok: left === 0 && out.length > 0 && solvable(out, cols, rows) };
  }

  const api = { DIRS, DIR, mulberry32, solvable, generate };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.ArrowsGen = api;
  // Web Worker: {zones, opts} → уровень
  if (typeof WorkerGlobalScope !== "undefined" && root instanceof WorkerGlobalScope) {
    root.onmessage = (e) => { const { id, zones, opts } = e.data; root.postMessage({ id, level: generate(zones, opts) }); };
  }
})(typeof self !== "undefined" ? self : globalThis);
