/* Стрелки — «Своя картинка»: фото из галереи → уровень прямо в браузере. Картинка никуда не отправляется.
 * Порт tools/arrows_bake.py bake_photo(): уменьшение → k-means цвета → сглаживание (мода 3×3) → мелкие островки в соседа →
 * фон (цвет, занявший больше половины рамки) убирается → цвета зон по рангу яркости.
 * window.ArrowsCustom: bake(img, { n, k, bg }), list(), add(lv), remove(id), update(id, patch), thumb(img)
 */
(function (w) {
  "use strict";
  const KEY = "arrows_custom_v1", MAX = 12;

  function rngOf(seed) { let s = (seed >>> 0) || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }

  // пиксели картинки, уменьшенной до n клеток по длинной стороне (в два шага — мягче усреднение)
  function pixels(img, n) {
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const s = n / Math.max(iw, ih);
    const W = Math.max(8, Math.round(iw * s)), H = Math.max(8, Math.round(ih * s));
    let src = img, sw = iw, sh = ih;
    if (Math.max(iw, ih) > n * 4) {
      const mid = document.createElement("canvas"); mid.width = W * 4; mid.height = H * 4;
      const m = mid.getContext("2d"); m.imageSmoothingQuality = "high"; m.drawImage(img, 0, 0, mid.width, mid.height);
      src = mid; sw = mid.width; sh = mid.height;
    }
    const c = document.createElement("canvas"); c.width = W; c.height = H;
    const g = c.getContext("2d", { willReadFrequently: true }); g.imageSmoothingQuality = "high";
    g.drawImage(src, 0, 0, sw, sh, 0, 0, W, H);
    return { W, H, d: g.getImageData(0, 0, W, H).data };
  }

  // k-means в RGB (с весом яркости), детерминированный старт k-means++
  function kmeans(px, N, k) {
    const r = rngOf(12345), cen = [];
    const at = (i) => [px[i * 4], px[i * 4 + 1], px[i * 4 + 2]];
    const dist = (a, b) => { const dr = a[0] - b[0], dg = a[1] - b[1], db = a[2] - b[2]; return dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11; };
    cen.push(at(Math.floor(r() * N)));
    const dmin = new Float64Array(N).fill(Infinity);
    while (cen.length < k) {
      let sum = 0;
      for (let i = 0; i < N; i++) { const d = dist(at(i), cen[cen.length - 1]); if (d < dmin[i]) dmin[i] = d; sum += dmin[i]; }
      let t = r() * sum, pick = 0;
      for (let i = 0; i < N; i++) { t -= dmin[i]; if (t <= 0) { pick = i; break; } }
      cen.push(at(pick));
    }
    const lab = new Uint8Array(N);
    for (let it = 0; it < 12; it++) {
      const acc = cen.map(() => [0, 0, 0, 0]);
      let moved = 0;
      for (let i = 0; i < N; i++) {
        const p = at(i); let best = 0, bd = Infinity;
        for (let c = 0; c < k; c++) { const d = dist(p, cen[c]); if (d < bd) { bd = d; best = c; } }
        if (lab[i] !== best) moved++;
        lab[i] = best; const a = acc[best]; a[0] += p[0]; a[1] += p[1]; a[2] += p[2]; a[3]++;
      }
      acc.forEach((a, c) => { if (a[3]) cen[c] = [a[0] / a[3], a[1] / a[3], a[2] / a[3]]; });
      if (it > 2 && moved < N * 0.002) break;
    }
    return { lab, cen };
  }

  function hsv(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let h = 0;
    if (d) { if (mx === r) h = ((g - b) / d) % 6; else if (mx === g) h = (b - r) / d + 2; else h = (r - g) / d + 4; h /= 6; if (h < 0) h += 1; }
    return [h, mx ? d / mx : 0, mx];
  }
  function hex(h, s, v) {
    const i = Math.floor(h * 6), f = h * 6 - i, p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s);
    const [r, g, b] = [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][((i % 6) + 6) % 6];
    return "#" + [r, g, b].map((x) => Math.round(x * 255).toString(16).padStart(2, "0")).join("");
  }

  // opts: n — клеток по длинной стороне, k — цветов, bg — убирать фон
  function bake(img, opts) {
    const n = opts.n || 64, k = Math.max(2, Math.min(8, opts.k || 6));
    const { W, H, d } = pixels(img, n);
    const N = W * H;
    const { lab, cen } = kmeans(d, N, k);
    let z = Array.from({ length: H }, (_, y) => Array.from({ length: W }, (_, x) => lab[y * W + x]));
    // сглаживание: если 5+ из 3×3 одного цвета — берём его
    for (let pass = 0; pass < 2; pass++) {
      const nz = z.map((r) => r.slice());
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const cnt = new Uint8Array(8);
        for (let yy = Math.max(0, y - 1); yy <= Math.min(H - 1, y + 1); yy++) for (let xx = Math.max(0, x - 1); xx <= Math.min(W - 1, x + 1); xx++) cnt[z[yy][xx]]++;
        let bv = 0, bc = 0; for (let c = 0; c < 8; c++) if (cnt[c] > bc) { bc = cnt[c]; bv = c; }
        if (bc >= 5) nz[y][x] = bv;
      }
      z = nz;
    }
    // мелкие островки — в самую частую соседнюю зону
    const minIsland = n < 50 ? 5 : n < 80 ? 9 : 12;
    for (let pass = 0; pass < 3; pass++) {
      const seen = new Uint8Array(N);
      for (let y0 = 0; y0 < H; y0++) for (let x0 = 0; x0 < W; x0++) {
        if (seen[y0 * W + x0]) continue;
        const v = z[y0][x0], comp = [], nb = new Uint16Array(8), q = [[x0, y0]];
        seen[y0 * W + x0] = 1;
        while (q.length) {
          const [x, y] = q.pop(); comp.push([x, y]);
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
            if (z[ny][nx] === v) { if (!seen[ny * W + nx]) { seen[ny * W + nx] = 1; q.push([nx, ny]); } }
            else nb[z[ny][nx]]++;
          }
        }
        if (comp.length < minIsland) {
          let t = -1, tc = 0; for (let c = 0; c < 8; c++) if (nb[c] > tc) { tc = nb[c]; t = c; }
          if (t >= 0) for (const [x, y] of comp) z[y][x] = t;
        }
      }
    }
    // фон: цвет, занявший больше половины рамки
    let bg = -1;
    if (opts.bg !== false) {
      const cnt = new Uint16Array(8); let tot = 0;
      for (let x = 0; x < W; x++) { cnt[z[0][x]]++; cnt[z[H - 1][x]]++; tot += 2; }
      for (let y = 0; y < H; y++) { cnt[z[y][0]]++; cnt[z[y][W - 1]]++; tot += 2; }
      let bv = 0; for (let c = 1; c < 8; c++) if (cnt[c] > cnt[bv]) bv = c;
      if (cnt[bv] > tot * 0.5) bg = bv;
    }
    // убираем только ту часть фонового цвета, что связана с краем (белая звезда внутри логотипа остаётся)
    const BG = -1;
    if (bg >= 0) {
      const q = [];
      for (let x = 0; x < W; x++) q.push([x, 0], [x, H - 1]);
      for (let y = 0; y < H; y++) q.push([0, y], [W - 1, y]);
      while (q.length) {
        const [x, y] = q.pop();
        if (x < 0 || y < 0 || x >= W || y >= H || z[y][x] !== bg) continue;
        z[y][x] = BG;
        q.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
      }
    }
    bg = BG;
    const used = [...new Set(z.flat())].filter((v) => v !== bg);
    // цвета: яркость по рангу (тёмное темнее, светлое светлее, но всё читается на тёмном фоне), насыщенность выше
    const lum = (v) => 0.299 * cen[v][0] + 0.587 * cen[v][1] + 0.114 * cen[v][2];
    const order = used.slice().sort((a, b) => lum(a) - lum(b));
    const col = {};
    order.forEach((v, rank) => {
      let [h, s] = hsv(cen[v][0], cen[v][1], cen[v][2]);
      const f = rank / Math.max(1, order.length - 1), vv = 0.55 + 0.45 * f;
      let ss;
      if (s < 0.15) { h = 0.62; ss = 0.1 + 0.25 * (1 - f); } else ss = Math.min(1, s * 1.5 + 0.25);
      col[v] = hex(h, ss, vv);
    });
    const idx = {}; used.forEach((v, i) => { idx[v] = i; });
    const rows = z.map((r) => r.map((v) => (v === bg ? "." : String(idx[v]))).join(""));
    const cells = rows.reduce((a, r) => a + r.length - r.split(".").length + 1, 0);
    return { w: W, h: H, pal: used.map((v) => col[v]), z: rows, cells, e: "📷", custom: 1 };
  }

  function thumb(img, size) {
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height, s = (size || 200) / Math.max(iw, ih);
    const c = document.createElement("canvas"); c.width = Math.round(iw * s); c.height = Math.round(ih * s);
    const g = c.getContext("2d"); g.imageSmoothingQuality = "high"; g.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.78);
  }

  function list() { try { const a = JSON.parse(localStorage.getItem(KEY) || "[]"); return Array.isArray(a) ? a : []; } catch (_) { return []; } }
  function store(a) {
    for (;;) {
      try { localStorage.setItem(KEY, JSON.stringify(a)); return true; }
      catch (_) { if (a.length <= 1) return false; a.pop(); } // не влезло — выкидываем самую старую
    }
  }
  function add(lv) { const a = list(); lv.id = Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36); a.unshift(lv); while (a.length > MAX) a.pop(); store(a); return lv; }
  function remove(id) { store(list().filter((x) => x.id !== id)); }
  function update(id, patch) { const a = list(); const x = a.find((v) => v.id === id); if (x) { Object.assign(x, patch); store(a); } }

  w.ArrowsCustom = { bake, thumb, list, add, remove, update, MAX };
})(window);
