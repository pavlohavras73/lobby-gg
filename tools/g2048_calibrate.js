// Подбор лимитов ходов для кампании 2048 2.0: бот играет каждый уровень N раз.
// node tools/g2048_calibrate.js [N] → печатает таблицу и строку CAL для static/g2048/levels.js
const E = require("../static/g2048/engine.js");
const { LEVELS } = require("../static/g2048/levels.js");
const N = +process.argv[2] || 80;
const pct = (a, p) => a[Math.min(a.length - 1, Math.floor(a.length * p))];
const cal = [];
LEVELS.forEach((spec, i) => {
  const done = [];
  let fail = 0;
  for (let k = 0; k < N; k++) {
    const b = E.newBoard(Object.assign({}, spec, { moves: 0 }), Math.random);
    let ok = false;
    while (b.moves < 3000) {
      if (E.goal(b).done) { ok = true; break; }
      const d = E.botMove(b, 6);
      if (!d) break;
      E.move(b, d);
    }
    if (ok) done.push(b.moves); else fail++;
  }
  done.sort((a, b) => a - b);
  const p40 = pct(done, 0.4) || 0, p75 = pct(done, 0.75) || 0, p90 = pct(done, 0.9) || 0;
  const limit = Math.ceil((p90 * 1.25 + 8) / 5) * 5;
  cal.push([limit, p40, p75]);
  console.log(`${String(i + 1).padStart(2)} ${spec.goal.padEnd(6)} ok ${String(done.length).padStart(3)}/${N}  min ${done[0]} p40 ${p40} p75 ${p75} p90 ${p90} → limit ${limit}`);
});
console.log("CAL = " + JSON.stringify(cal));
