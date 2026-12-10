/* Гонки 2.0 — вся графика рисуется кодом (никаких чужих ассетов): машины сзади, придорожные объекты, небо городов.
 * window.RaceArt: car(spec, steer), prop(kind, variant), sky(theme, w, h), THEMES.
 * Билборды показывают картины из общественного достояния (static/g2048/pics, см. CREDITS.md там).
 */
(function (w) {
  "use strict";
  const mk = (cw, ch) => { const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(cw)); c.height = Math.max(1, Math.round(ch)); return c; };
  function rr(c, x, y, ww, hh, r) { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + ww, y, x + ww, y + hh, r); c.arcTo(x + ww, y + hh, x, y + hh, r); c.arcTo(x, y + hh, x, y, r); c.arcTo(x, y, x + ww, y, r); c.closePath(); }
  function shade(hex, k) {
    const n = parseInt(hex.slice(1), 16); const r = n >> 16, g = (n >> 8) & 255, b = n & 255;
    const f = (x) => Math.max(0, Math.min(255, Math.round(k >= 0 ? x + (255 - x) * k : x * (1 + k))));
    return `rgb(${f(r)},${f(g)},${f(b)})`;
  }
  function rngOf(seed) { let s = (seed >>> 0) || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }

  // ── темы городов ──────────────────────────────────────────
  const THEMES = {
    neon: { sky: ["#05020f", "#1b0636", "#4a0d5c"], sun: ["#ffd23f", "#ff2e63"], grass: ["#10061d", "#160a28"], rumble: ["#ff2e63", "#f5f4fb"], road: ["#15141d", "#191822"],
      lane: "#3de2ff", fog: "#1b0636", props: ["building", "lamp", "palm", "billboard", "building", "lamp"], far: "skyline", grip: 1 },
    sunset: { sky: ["#2a0b45", "#c2306b", "#ff9a3c"], sun: ["#fff1a6", "#ff5e3a"], grass: ["#3a1530", "#43193a"], rumble: ["#ffd23f", "#2a0b45"], road: ["#221a2a", "#271e30"],
      lane: "#ffd23f", fog: "#c2306b", props: ["palm", "palm", "billboard", "lamp", "palm"], far: "sea", grip: 1 },
    sakura: { sky: ["#0d1030", "#47306b", "#e48fb4"], sun: ["#fff", "#ff9ec7"], grass: ["#1d1530", "#241a3a"], rumble: ["#ff9ec7", "#f5f4fb"], road: ["#1a1a26", "#1e1e2c"],
      lane: "#ff9ec7", fog: "#47306b", props: ["sakura", "lamp", "sakura", "billboard", "sakura"], far: "fuji", grip: 1 },
    concrete: { sky: ["#0c0f14", "#26303d", "#4d5a68"], sun: null, grass: ["#1b1e24", "#20242b"], rumble: ["#c6ff3d", "#1b1e24"], road: ["#202227", "#24262c"],
      lane: "#c6ff3d", fog: "#26303d", props: ["graffiti", "graffiti", "lamp", "building", "billboard"], far: "factory", grip: 1 },
    desert: { sky: ["#020414", "#0b1640", "#284a7a"], sun: null, moon: true, grass: ["#2a1a14", "#311f17"], rumble: ["#ff7a1a", "#f5f4fb"], road: ["#1d1a1c", "#211e20"],
      lane: "#ff7a1a", fog: "#0b1640", props: ["cactus", "mesa", "cactus", "chevron", "billboard"], far: "mesas", grip: 1 },
    snow: { sky: ["#0a1428", "#2c4f7c", "#a9c9e8"], sun: null, grass: ["#c9d8ea", "#b7c9df"], rumble: ["#3de2ff", "#f5f4fb"], road: ["#2a2f3a", "#2e3440"],
      lane: "#ffffff", fog: "#a9c9e8", props: ["pine", "pine", "pine", "chevron", "lamp"], far: "peaks", grip: 0.82 },
  };

  // ── машины (вид сзади) ────────────────────────────────────
  // spec: { body: coupe|muscle|hyper|truck|rally|sedan|van|box|taxi|police, color, accent }
  const CAR_W = 240, CAR_H = 150;
  function car(spec, steer, nitro) {
    const c = mk(CAR_W, CAR_H), x = c.getContext("2d");
    const b = spec.body, col = spec.color || "#ff2e63", acc = spec.accent || "#3de2ff";
    const tall = b === "truck" || b === "van" || b === "box" ? 1.35 : b === "hyper" ? 0.82 : 1;
    const wide = b === "truck" || b === "box" ? 1.04 : b === "hyper" ? 1.02 : 0.96;
    const W = CAR_W * 0.84 * wide, X0 = (CAR_W - W) / 2, base = CAR_H - 14;
    const sk = (steer || 0) * 10;
    // тень
    const sh = x.createRadialGradient(CAR_W / 2, base + 4, 10, CAR_W / 2, base + 4, W * 0.6);
    sh.addColorStop(0, "rgba(0,0,0,.6)"); sh.addColorStop(1, "rgba(0,0,0,0)"); x.fillStyle = sh; x.fillRect(0, base - 20, CAR_W, 34);
    // колёса
    x.fillStyle = "#0b0b0f";
    rr(x, X0 + 6, base - 26, 34, 30, 7); x.fill(); rr(x, X0 + W - 40, base - 26, 34, 30, 7); x.fill();
    const bodyH = 44 * tall, cabH = (b === "box" ? 46 : b === "truck" ? 34 : 30) * tall;
    const by = base - 20 - bodyH;
    // корпус
    let g = x.createLinearGradient(0, by, 0, by + bodyH);
    g.addColorStop(0, shade(col, 0.25)); g.addColorStop(0.5, col); g.addColorStop(1, shade(col, -0.45));
    x.fillStyle = g; rr(x, X0, by, W, bodyH, b === "hyper" ? 18 : 12); x.fill();
    // кабина
    const cw = b === "box" ? W * 0.96 : b === "truck" ? W * 0.7 : W * 0.74, cx0 = (CAR_W - cw) / 2 + sk;
    const top = by - cabH + 6;
    x.beginPath();
    if (b === "box") { rr(x, cx0, top - 6, cw, cabH + 10, 6); }
    else { x.moveTo(cx0 - 6, by + 6); x.lineTo(cx0 + cw * 0.12, top); x.lineTo(cx0 + cw * 0.88, top); x.lineTo(cx0 + cw + 6, by + 6); x.closePath(); }
    g = x.createLinearGradient(0, top, 0, by); g.addColorStop(0, shade(col, -0.1)); g.addColorStop(1, shade(col, -0.35)); x.fillStyle = g; x.fill();
    // заднее стекло
    if (b !== "box") {
      x.beginPath(); const gp = 7;
      x.moveTo(cx0 + gp, by + 2); x.lineTo(cx0 + cw * 0.12 + gp * 0.6, top + gp); x.lineTo(cx0 + cw * 0.88 - gp * 0.6, top + gp); x.lineTo(cx0 + cw - gp, by + 2); x.closePath();
      g = x.createLinearGradient(0, top, 0, by); g.addColorStop(0, "#1b2a44"); g.addColorStop(1, "#06080e"); x.fillStyle = g; x.fill();
      x.strokeStyle = "rgba(255,255,255,.18)"; x.lineWidth = 3; x.beginPath(); x.moveTo(cx0 + cw * 0.3, top + gp + 3); x.lineTo(cx0 + cw * 0.2, by - 2); x.stroke();
    } else { x.fillStyle = "rgba(0,0,0,.25)"; x.fillRect(CAR_W / 2 - 1, top - 2, 2, cabH + 2); }
    // спойлер
    if (b === "coupe" || b === "hyper" || b === "rally" || b === "muscle") {
      x.fillStyle = shade(col, -0.55); x.fillRect(X0 + W * 0.22, by - 4, 6, 10); x.fillRect(X0 + W * 0.78 - 6, by - 4, 6, 10);
      x.fillStyle = b === "rally" ? acc : shade(col, -0.3); rr(x, X0 + 4, by - 12, W - 8, 9, 3); x.fill();
    }
    if (b === "muscle") { x.fillStyle = acc; x.fillRect(CAR_W / 2 - 14 + sk * 0.3, by + 2, 9, bodyH - 6); x.fillRect(CAR_W / 2 + 5 + sk * 0.3, by + 2, 9, bodyH - 6); }
    if (b === "rally") { x.fillStyle = "rgba(255,255,255,.85)"; x.font = "900 16px system-ui"; x.textAlign = "center"; x.fillText("77", CAR_W / 2, by + bodyH - 10); }
    if (b === "taxi") { x.fillStyle = "#0a0a10"; for (let k = 0; k < 8; k++) x.fillRect(X0 + 10 + k * (W - 20) / 8, by + bodyH * 0.55, (W - 20) / 16, 6); x.fillStyle = "#fff"; rr(x, CAR_W / 2 - 16, top - 10, 32, 10, 3); x.fill(); }
    if (b === "police") { x.fillStyle = "#ff2e63"; rr(x, CAR_W / 2 - 30, top - 9, 28, 9, 3); x.fill(); x.fillStyle = "#3de2ff"; rr(x, CAR_W / 2 + 2, top - 9, 28, 9, 3); x.fill(); }
    // фонари
    x.shadowColor = "#ff1a3c"; x.shadowBlur = 16; x.fillStyle = "#ff2a48";
    if (b === "hyper" || b === "coupe") { rr(x, X0 + 8, by + 8, W - 16, 7, 3); x.fill(); }
    else { rr(x, X0 + 6, by + 8, W * 0.24, 11, 4); x.fill(); rr(x, X0 + W * 0.76 - 6, by + 8, W * 0.24, 11, 4); x.fill(); }
    x.shadowBlur = 0;
    // неоновая подсветка снизу (акцент)
    x.shadowColor = acc; x.shadowBlur = 14; x.fillStyle = acc; rr(x, X0 + 10, by + bodyH - 5, W - 20, 4, 2); x.fill(); x.shadowBlur = 0;
    // номер
    x.fillStyle = "#e9e9f2"; rr(x, CAR_W / 2 - 22, by + bodyH * 0.42, 44, 15, 3); x.fill();
    x.fillStyle = "#111"; x.font = "900 11px system-ui"; x.textAlign = "center"; x.textBaseline = "middle"; x.fillText("LBY", CAR_W / 2, by + bodyH * 0.42 + 8);
    // выхлоп и пламя нитро
    x.fillStyle = "#222"; rr(x, X0 + W * 0.3, base - 24, 14, 8, 3); x.fill(); rr(x, X0 + W * 0.7 - 14, base - 24, 14, 8, 3); x.fill();
    if (nitro) for (const ex of [X0 + W * 0.3 + 7, X0 + W * 0.7 - 7]) {
      const fg = x.createRadialGradient(ex, base - 12, 2, ex, base - 6, 22); fg.addColorStop(0, "#fff"); fg.addColorStop(0.35, "#3de2ff"); fg.addColorStop(1, "rgba(61,226,255,0)");
      x.fillStyle = fg; x.beginPath(); x.ellipse(ex, base - 8, 11, 20, 0, 0, 7); x.fill();
    }
    return c;
  }

  // ── придорожные объекты ───────────────────────────────────
  // каждый: { c: canvas, w: ширина в мире (дорога ±2000), anchor: 0.5 }
  const picImgs = {};
  const PICS = ["wave", "mona", "bluemarble", "scream", "redfuji", "starry", "saturn", "vangogh"];
  function loadPic(n, cb) {
    if (picImgs[n]) { if (picImgs[n].complete) cb(); else picImgs[n].addEventListener("load", cb); return; }
    const im = new Image(); im.onload = cb; im.src = "/games/static/g2048/pics/" + n + ".jpg"; picImgs[n] = im;
  }

  function prop(kind, v, theme, onReady) {
    const r = rngOf(v * 7919 + kind.length * 31 + 1);
    const T = THEMES[theme] || THEMES.neon;
    let c, x, ww;
    switch (kind) {
      case "palm": {
        c = mk(220, 420); x = c.getContext("2d"); ww = 1100;
        x.strokeStyle = "#0d0612"; x.lineWidth = 16; x.lineCap = "round";
        const lean = (r() - 0.5) * 60;
        x.beginPath(); x.moveTo(110, 420); x.quadraticCurveTo(110 + lean * 0.2, 250, 110 + lean, 90); x.stroke();
        x.strokeStyle = T.rumble[0]; x.globalAlpha = 0.35; x.lineWidth = 3; x.stroke(); x.globalAlpha = 1;
        x.fillStyle = "#0d0612";
        for (let k = 0; k < 8; k++) {
          const a = -Math.PI / 2 + (k - 3.5) * 0.42 + (r() - 0.5) * 0.2, L = 80 + r() * 30;
          x.beginPath(); x.moveTo(110 + lean, 90);
          x.quadraticCurveTo(110 + lean + Math.cos(a) * L * 0.6, 90 + Math.sin(a) * L * 0.6 - 25, 110 + lean + Math.cos(a) * L, 90 + Math.sin(a) * L * 0.4 + 30);
          x.quadraticCurveTo(110 + lean + Math.cos(a) * L * 0.5, 90 + Math.sin(a) * L * 0.4 - 5, 110 + lean, 98); x.fill();
        }
        break;
      }
      case "lamp": {
        c = mk(160, 420); x = c.getContext("2d"); ww = 700;
        x.fillStyle = "#1c1b26"; x.fillRect(74, 60, 10, 360); x.fillRect(20, 56, 64, 8);
        const lc = T.lane;
        x.shadowColor = lc; x.shadowBlur = 30; x.fillStyle = lc; rr(x, 12, 62, 40, 10, 4); x.fill(); x.shadowBlur = 0;
        const g = x.createLinearGradient(0, 70, 0, 420); g.addColorStop(0, hexA(lc, 0.28)); g.addColorStop(1, hexA(lc, 0));
        x.fillStyle = g; x.beginPath(); x.moveTo(16, 70); x.lineTo(48, 70); x.lineTo(110, 420); x.lineTo(-40, 420); x.fill();
        break;
      }
      case "building": {
        const hh = 520 + r() * 420; c = mk(260, hh); x = c.getContext("2d"); ww = 2600;
        const g = x.createLinearGradient(0, 0, 260, 0); g.addColorStop(0, "#0d0b16"); g.addColorStop(1, "#191628"); x.fillStyle = g; x.fillRect(0, 30, 260, hh - 30);
        const wc = [T.lane, T.rumble[0], "#ffd23f", "#f5f4fb"];
        for (let y = 50; y < hh - 20; y += 22) for (let xx = 14; xx < 250; xx += 20) if (r() < 0.42) { x.fillStyle = hexA(wc[Math.floor(r() * wc.length)], 0.35 + r() * 0.5); x.fillRect(xx, y, 11, 12); }
        x.shadowColor = T.rumble[0]; x.shadowBlur = 18; x.fillStyle = T.rumble[0]; x.fillRect(0, 30, 260, 5); x.shadowBlur = 0;
        if (r() < 0.6) { x.fillStyle = "#0a0a10"; x.fillRect(60, 0, 140, 34); x.shadowColor = T.lane; x.shadowBlur = 16; x.fillStyle = T.lane; x.font = "1000 24px system-ui"; x.textAlign = "center"; x.fillText(["LOBBY", "NEON", "24/7", "GG", "YO!"][Math.floor(r() * 5)], 130, 26); x.shadowBlur = 0; }
        break;
      }
      case "billboard": {
        c = mk(360, 300); x = c.getContext("2d"); ww = 1800;
        x.fillStyle = "#16151f"; x.fillRect(60, 170, 14, 130); x.fillRect(286, 170, 14, 130);
        x.fillStyle = "#0a0a10"; rr(x, 0, 0, 360, 186, 8); x.fill();
        x.shadowColor = T.rumble[0]; x.shadowBlur = 22; x.strokeStyle = T.rumble[0]; x.lineWidth = 5; rr(x, 4, 4, 352, 178, 6); x.stroke(); x.shadowBlur = 0;
        const pn = PICS[v % PICS.length];
        const paint = () => {
          const im = picImgs[pn]; if (!im || !im.naturalWidth) return;
          const s = Math.max(336 / im.width, 162 / im.height);
          x.save(); rr(x, 12, 12, 336, 162, 4); x.clip(); x.drawImage(im, 180 - im.width * s / 2, 93 - im.height * s / 2, im.width * s, im.height * s); x.restore();
          if (onReady) onReady();
        };
        x.fillStyle = "#1b0636"; rr(x, 12, 12, 336, 162, 4); x.fill();
        x.fillStyle = T.lane; x.font = "1000 46px system-ui"; x.textAlign = "center"; x.textBaseline = "middle"; x.fillText("LOBBY.GG", 180, 93);
        loadPic(pn, paint);
        break;
      }
      case "chevron": {
        c = mk(200, 260); x = c.getContext("2d"); ww = 800;
        x.fillStyle = "#16151f"; x.fillRect(94, 120, 12, 140);
        x.fillStyle = "#0a0a10"; rr(x, 0, 0, 200, 124, 10); x.fill();
        x.shadowColor = "#ffd23f"; x.shadowBlur = 14; x.fillStyle = "#ffd23f";
        const dir = v % 2 ? 1 : -1;
        for (let k = 0; k < 3; k++) { const cx = 50 + k * 50; x.beginPath(); x.moveTo(cx - 16 * dir, 22); x.lineTo(cx + 14 * dir, 62); x.lineTo(cx - 16 * dir, 102); x.lineTo(cx - 2 * dir, 102); x.lineTo(cx + 28 * dir, 62); x.lineTo(cx - 2 * dir, 22); x.fill(); }
        x.shadowBlur = 0;
        break;
      }
      case "cactus": {
        c = mk(160, 300); x = c.getContext("2d"); ww = 650;
        x.fillStyle = "#0e2a1c"; x.strokeStyle = "#1f5a3a"; x.lineWidth = 3;
        rr(x, 62, 30, 36, 270, 18); x.fill(); x.stroke();
        rr(x, 18, 120, 28, 90, 14); x.fill(); x.stroke(); x.fillRect(30, 190, 40, 20);
        rr(x, 114, 80, 28, 100, 14); x.fill(); x.stroke(); x.fillRect(90, 160, 36, 20);
        break;
      }
      case "mesa": {
        c = mk(500, 260); x = c.getContext("2d"); ww = 5200;
        const g = x.createLinearGradient(0, 0, 0, 260); g.addColorStop(0, "#5a2a1e"); g.addColorStop(1, "#1e0f0c"); x.fillStyle = g;
        x.beginPath(); x.moveTo(0, 260); x.lineTo(40, 70); x.lineTo(150, 50); x.lineTo(180, 20); x.lineTo(380, 26); x.lineTo(420, 90); x.lineTo(500, 260); x.fill();
        x.strokeStyle = "rgba(255,122,26,.35)"; x.lineWidth = 3; x.beginPath(); x.moveTo(40, 70); x.lineTo(150, 50); x.lineTo(180, 20); x.lineTo(380, 26); x.stroke();
        break;
      }
      case "pine": {
        c = mk(200, 380); x = c.getContext("2d"); ww = 1000;
        x.fillStyle = "#3a2618"; x.fillRect(92, 300, 16, 80);
        for (let k = 0; k < 4; k++) {
          const y0 = 40 + k * 70, hw = 40 + k * 22;
          x.fillStyle = "#123326"; x.beginPath(); x.moveTo(100, y0 - 30); x.lineTo(100 + hw, y0 + 70); x.lineTo(100 - hw, y0 + 70); x.fill();
          x.fillStyle = "#e8f2ff"; x.beginPath(); x.moveTo(100, y0 - 30); x.lineTo(100 + hw * 0.55, y0 + 22); x.lineTo(100, y0 + 10); x.lineTo(100 - hw * 0.55, y0 + 22); x.fill();
        }
        break;
      }
      case "sakura": {
        c = mk(300, 340); x = c.getContext("2d"); ww = 1500;
        x.strokeStyle = "#2a1620"; x.lineWidth = 16; x.lineCap = "round";
        x.beginPath(); x.moveTo(150, 340); x.quadraticCurveTo(140, 220, 150, 150); x.moveTo(146, 210); x.lineTo(80, 140); x.moveTo(150, 190); x.lineTo(225, 120); x.stroke();
        for (let k = 0; k < 28; k++) { const a = r() * 7, d = r() * 110; x.fillStyle = ["#ff9ec7", "#ffc4dd", "#ff7ab0", "#fff"][k % 4]; x.globalAlpha = 0.8;
          x.beginPath(); x.arc(150 + Math.cos(a) * d, 120 + Math.sin(a) * d * 0.6, 24 + r() * 20, 0, 7); x.fill(); }
        x.globalAlpha = 1;
        break;
      }
      case "graffiti": {
        c = mk(520, 240); x = c.getContext("2d"); ww = 2600;
        const g = x.createLinearGradient(0, 0, 0, 240); g.addColorStop(0, "#3a3d45"); g.addColorStop(1, "#24262c"); x.fillStyle = g; x.fillRect(0, 20, 520, 220);
        x.fillStyle = "rgba(0,0,0,.25)"; for (let xx = 0; xx < 520; xx += 65) x.fillRect(xx, 20, 3, 220);
        const cols = ["#ff2e63", "#3de2ff", "#c6ff3d", "#ffd23f", "#b26bff", "#ff7a1a"];
        const words = ["LOBBY", "YO!", "2048", "GG", "NEON", "WAVE", "ZMEY", "ARROWS", "RUSH", "KING"];
        const word = words[v % words.length];
        x.save(); x.translate(260, 135); x.rotate((r() - 0.5) * 0.25);
        x.font = `1000 ${96 - word.length * 5}px system-ui`; x.textAlign = "center"; x.textBaseline = "middle"; x.lineJoin = "round";
        const c1 = cols[Math.floor(r() * cols.length)], c2 = cols[Math.floor(r() * cols.length)];
        x.lineWidth = 18; x.strokeStyle = "#0a0a10"; x.strokeText(word, 6, 6);
        x.lineWidth = 12; x.strokeStyle = c2; x.strokeText(word, 0, 0);
        const fg = x.createLinearGradient(0, -40, 0, 40); fg.addColorStop(0, "#fff"); fg.addColorStop(0.45, c1); fg.addColorStop(1, shade(c1, -0.4)); x.fillStyle = fg; x.fillText(word, 0, 0);
        x.restore();
        for (let k = 0; k < 6; k++) { x.fillStyle = cols[k % cols.length]; const dx = 60 + r() * 400; x.fillRect(dx, 180 + r() * 10, 4, 20 + r() * 40); }
        x.fillStyle = "#1c1e23"; x.fillRect(0, 14, 520, 10);
        break;
      }
      case "gate": {
        c = mk(1000, 420); x = c.getContext("2d"); ww = 5400;
        x.fillStyle = "#121119"; x.fillRect(30, 60, 50, 360); x.fillRect(920, 60, 50, 360);
        for (let k = 0; k < 40; k++) { x.fillStyle = k % 2 ? "#f5f4fb" : "#0a0a10"; x.fillRect(30 + k * 23.5, 40, 23.5, 20); x.fillStyle = k % 2 ? "#0a0a10" : "#f5f4fb"; x.fillRect(30 + k * 23.5, 60, 23.5, 20); }
        x.shadowColor = "#ff2e63"; x.shadowBlur = 26; x.strokeStyle = "#ff2e63"; x.lineWidth = 7; x.strokeRect(30, 40, 940, 40);
        x.shadowColor = "#3de2ff"; x.strokeStyle = "#3de2ff"; x.lineWidth = 6; x.beginPath(); x.moveTo(55, 420); x.lineTo(55, 80); x.moveTo(945, 420); x.lineTo(945, 80); x.stroke(); x.shadowBlur = 0;
        break;
      }
      case "checkpoint": {
        c = mk(1000, 420); x = c.getContext("2d"); ww = 5400;
        x.shadowColor = "#c6ff3d"; x.shadowBlur = 24; x.strokeStyle = "#c6ff3d"; x.lineWidth = 9;
        x.beginPath(); x.moveTo(50, 420); x.lineTo(50, 60); x.lineTo(950, 60); x.lineTo(950, 420); x.stroke(); x.shadowBlur = 0;
        x.fillStyle = "rgba(198,255,61,.12)"; x.fillRect(50, 60, 900, 40);
        x.fillStyle = "#c6ff3d"; x.font = "1000 34px system-ui"; x.textAlign = "center"; x.textBaseline = "middle"; x.fillText("+ ⏱", 500, 82);
        break;
      }
      case "coin": {
        c = mk(120, 120); x = c.getContext("2d"); ww = 260;
        x.shadowColor = "#ffd23f"; x.shadowBlur = 22;
        const g = x.createRadialGradient(48, 46, 6, 60, 60, 46); g.addColorStop(0, "#fff6c4"); g.addColorStop(0.5, "#ffd23f"); g.addColorStop(1, "#c98800");
        x.fillStyle = g; x.beginPath(); x.arc(60, 60, 44, 0, 7); x.fill(); x.shadowBlur = 0;
        x.fillStyle = "#a86b00"; x.font = "1000 48px system-ui"; x.textAlign = "center"; x.textBaseline = "middle"; x.fillText("$", 60, 63);
        break;
      }
      default: { c = mk(10, 10); ww = 10; }
    }
    return { c, w: ww };
  }
  function hexA(hex, a) { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; }

  // ── небо (2 слоя: дальний и ближний, шире экрана для параллакса) ──
  function sky(theme, W, H) {
    const T = THEMES[theme] || THEMES.neon, r = rngOf(theme.length * 977 + 5);
    const far = mk(W * 2, H), fx = far.getContext("2d");
    const hz = H; // горизонт — нижний край слоя
    let g = fx.createLinearGradient(0, 0, 0, hz); g.addColorStop(0, T.sky[0]); g.addColorStop(0.6, T.sky[1]); g.addColorStop(1, T.sky[2]);
    fx.fillStyle = g; fx.fillRect(0, 0, W * 2, hz);
    if (theme !== "sunset" && theme !== "concrete") for (let k = 0; k < 140; k++) { fx.fillStyle = `rgba(255,255,255,${0.2 + r() * 0.7})`; fx.fillRect(r() * W * 2, r() * hz * 0.6, r() < 0.1 ? 2 : 1, r() < 0.1 ? 2 : 1); }
    const sx = W, sr = Math.min(W, H) * 0.32;
    if (T.sun) {
      const sg = fx.createLinearGradient(0, hz - sr * 1.9, 0, hz); sg.addColorStop(0, T.sun[0]); sg.addColorStop(1, T.sun[1]);
      fx.save(); fx.shadowColor = T.sun[1]; fx.shadowBlur = 60; fx.fillStyle = sg; fx.beginPath(); fx.arc(sx, hz - sr * 0.55, sr, 0, 7); fx.fill(); fx.restore();
      fx.fillStyle = T.sky[2]; for (let k = 0; k < 7; k++) { const yy = hz - sr * 0.55 + k * sr * 0.12 - sr * 0.1; fx.fillRect(sx - sr, yy, sr * 2, 2 + k * 1.6); }
    }
    if (T.moon) { fx.save(); fx.shadowColor = "#cfe3ff"; fx.shadowBlur = 40; fx.fillStyle = "#eaf2ff"; fx.beginPath(); fx.arc(W * 1.35, H * 0.3, sr * 0.35, 0, 7); fx.fill(); fx.restore();
      fx.fillStyle = T.sky[0]; fx.beginPath(); fx.arc(W * 1.35 + sr * 0.14, H * 0.3 - sr * 0.06, sr * 0.3, 0, 7); fx.fill(); }
    // дальний силуэт
    fx.fillStyle = shade(T.sky[0], 0.06);
    if (T.far === "fuji") {
      fx.fillStyle = "#1b1838"; fx.beginPath(); fx.moveTo(W * 0.4, hz); fx.lineTo(W * 0.92, hz - H * 0.45); fx.lineTo(W * 1.08, hz - H * 0.45); fx.lineTo(W * 1.6, hz); fx.fill();
      fx.fillStyle = "#f2f4ff"; fx.beginPath(); fx.moveTo(W * 0.92, hz - H * 0.45); fx.lineTo(W * 1.08, hz - H * 0.45); fx.lineTo(W * 1.17, hz - H * 0.3); fx.lineTo(W * 1.08, hz - H * 0.34); fx.lineTo(W, hz - H * 0.29); fx.lineTo(W * 0.92, hz - H * 0.34); fx.lineTo(W * 0.83, hz - H * 0.3); fx.fill();
    } else if (T.far === "peaks" || T.far === "mesas") {
      for (let k = 0; k < 9; k++) { const px = k * W * 0.25 + r() * W * 0.1, ph = H * (0.25 + r() * 0.3);
        fx.fillStyle = T.far === "peaks" ? "#3d5a80" : "#2a1630"; fx.beginPath();
        if (T.far === "peaks") { fx.moveTo(px - W * 0.2, hz); fx.lineTo(px, hz - ph); fx.lineTo(px + W * 0.2, hz); fx.fill();
          fx.fillStyle = "#eef5ff"; fx.beginPath(); fx.moveTo(px, hz - ph); fx.lineTo(px + W * 0.06, hz - ph * 0.72); fx.lineTo(px - W * 0.06, hz - ph * 0.72); fx.fill(); }
        else { fx.moveTo(px - W * 0.12, hz); fx.lineTo(px - W * 0.08, hz - ph * 0.6); fx.lineTo(px + W * 0.08, hz - ph * 0.6); fx.lineTo(px + W * 0.12, hz); fx.fill(); } }
    } else if (T.far === "sea") {
      fx.fillStyle = "#3a0f4f"; fx.fillRect(0, hz - H * 0.08, W * 2, H * 0.08);
      fx.fillStyle = "rgba(255,210,63,.35)"; for (let k = 0; k < 30; k++) fx.fillRect(sx - sr + r() * sr * 2, hz - H * 0.07 + r() * H * 0.06, 20 + r() * 40, 2);
    } else { // skyline / factory
      for (let xx = 0; xx < W * 2; ) {
        const bw = 20 + r() * 60, bh = H * (0.12 + r() * (T.far === "factory" ? 0.25 : 0.45));
        fx.fillStyle = T.far === "factory" ? "#141820" : "#120a22"; fx.fillRect(xx, hz - bh, bw, bh);
        if (T.far === "factory" && r() < 0.25) { fx.fillRect(xx + bw * 0.4, hz - bh - H * 0.18, 8, H * 0.18); }
        for (let y = hz - bh + 6; y < hz - 4; y += 9) for (let wx = xx + 4; wx < xx + bw - 4; wx += 8) if (r() < 0.25) { fx.fillStyle = hexA([T.lane, T.rumble[0], "#ffd23f"][Math.floor(r() * 3)], 0.5); fx.fillRect(wx, y, 3, 4); }
        xx += bw + r() * 6;
      }
      if (T.far === "factory") { fx.fillStyle = "#141820"; fx.fillRect(W * 1.3, hz - H * 0.62, 7, H * 0.62); fx.beginPath(); fx.arc(W * 1.3 + 3.5, hz - H * 0.48, 14, 0, 7); fx.fill(); fx.fillStyle = "#ff2e63"; fx.fillRect(W * 1.3 + 2, hz - H * 0.66, 3, 8); }
    }
    return far;
  }

  w.RaceArt = { THEMES, car, prop, sky, CAR_W, CAR_H, rngOf, hexA, PICS };
})(window);
