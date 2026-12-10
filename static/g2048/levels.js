/* 2048 2.0 — 40 уровней кампании.
 * m: поле ('.' клетка, '#' дырка, 'S' камень на 2 удара, 's' камень на 1, 'J' джокер, 'B' бомба, '1'..'9' готовая плитка 2^n)
 * goal: tile (target = степень двойки) | stones | reveal (target = доля клеток) | score
 * moves / par: лимит ходов и пороги звёзд [⭐⭐⭐, ⭐⭐] — подобраны ботом (tools/g2048_calibrate.js)
 * pic: картинка уровня (static/g2048/pics/<pic>.jpg, public domain — см. CREDITS.md)
 */
(function (root) {
  "use strict";
  const F4 = ["....", "....", "....", "...."];
  const F5 = [".....", ".....", ".....", ".....", "....."];
  const F6 = ["......", "......", "......", "......", "......", "......"];
  const PICS = ["wave", "mona", "bluemarble", "scream", "redfuji", "starry", "saturn", "vangogh"];
  const L = [
    /* 1 */ { m: F4, goal: "tile", target: 6 },
    /* 2 */ { m: F4, goal: "tile", target: 7 },
    /* 3 */ { m: ["....", ".s..", "..s.", "...."], goal: "stones" },
    /* 4 */ { m: F4, goal: "reveal", target: 1 },
    /* 5 */ { m: F4, goal: "score", target: 1200 },
    /* 6 */ { m: ["#...#", ".....", ".....", ".....", "#...#"], goal: "tile", target: 7 },
    /* 7 */ { m: ["S..S", "....", "....", "S..S"], goal: "stones", bomb: 0.04 },
    /* 8 */ { m: F4, goal: "reveal", target: 1, joker: 0.05 },
    /* 9 */ { m: [".....", ".....", "..#..", ".....", "....."], goal: "tile", target: 7, joker: 0.04 },
    /* 10 */ { m: F5, goal: "score", target: 2500 },
    /* 11 */ { m: F4, goal: "tile", target: 8 },
    /* 12 */ { m: ["#...#", ".S.S.", ".....", ".s.s.", "#...#"], goal: "stones", bomb: 0.05 },
    /* 13 */ { m: F5, goal: "reveal", target: 0.9 },
    /* 14 */ { m: ["......", "......", "..##..", "..##..", "......", "......"], goal: "tile", target: 8 },
    /* 15 */ { m: F4, goal: "score", target: 2500, joker: 0.05 },
    /* 16 */ { m: ["#....#", ".S..S.", "......", "......", ".S..S.", "#....#"], goal: "stones", bomb: 0.05 },
    /* 17 */ { m: [".....", ".....", "..#..", ".....", "....."], goal: "reveal", target: 0.9, bomb: 0.03 },
    /* 18 */ { m: F5, goal: "tile", target: 8 },
    /* 19 */ { m: ["S..S", ".SS.", "....", "...."], goal: "stones", joker: 0.05, bomb: 0.06 },
    /* 20 */ { m: F6, goal: "reveal", target: 0.85 },
    /* 21 */ { m: ["##..##", "#....#", "......", "......", "#....#", "##..##"], goal: "tile", target: 8, joker: 0.03 },
    /* 22 */ { m: F5, goal: "score", target: 3000, bomb: 0.03 },
    /* 23 */ { m: [".....", ".S.S.", "..S..", ".S.S.", "....."], goal: "stones", bomb: 0.05, joker: 0.03 },
    /* 24 */ { m: ["#...#", ".....", ".....", ".....", "#...#"], goal: "reveal", target: 0.95, joker: 0.04 },
    /* 25 */ { m: F4, goal: "tile", target: 9, joker: 0.04 },
    /* 26 */ { m: ["......", ".S..S.", "..ss..", "..ss..", ".S..S.", "......"], goal: "stones", bomb: 0.05 },
    /* 27 */ { m: F6, goal: "score", target: 5000, joker: 0.03 },
    /* 28 */ { m: ["......", "......", "..##..", "..##..", "......", "......"], goal: "reveal", target: 0.9, bomb: 0.03 },
    /* 29 */ { m: [".....", ".....", ".....", ".....", ".....", "....."], goal: "tile", target: 9 },
    /* 30 */ { m: ["S....S", "......", "..SS..", "..SS..", "......", "S....S"], goal: "stones", joker: 0.03, bomb: 0.05 },
    /* 31 */ { m: F5, goal: "tile", target: 9, joker: 0.05 },
    /* 32 */ { m: F6, goal: "reveal", target: 0.9, joker: 0.03, bomb: 0.04 },
    /* 33 */ { m: ["#..#", "....", "....", "....", "....", "#..#"], goal: "score", target: 4000 },
    /* 34 */ { m: ["S.S.S", ".....", "S.S.S", ".....", "S.S.S"], goal: "stones", bomb: 0.06, joker: 0.03 },
    /* 35 */ { m: F6, goal: "tile", target: 9, joker: 0.04 },
    /* 36 */ { m: ["##....##", "#......#", "........", "........", "........", "#......#", "##....##"].map((r) => r.slice(1, 7)), goal: "reveal", target: 0.9, joker: 0.04, bomb: 0.05 },
    /* 37 */ { m: F5, goal: "score", target: 6000, joker: 0.04 },
    /* 38 */ { m: [".S..S.", "S.SS.S", "......", "......", "S.SS.S", ".S..S."], goal: "stones", bomb: 0.06, joker: 0.03 },
    /* 39 */ { m: F4, goal: "tile", target: 9, joker: 0.06 },
    /* 40 */ { m: F5, goal: "tile", target: 10, joker: 0.06 },
  ];
  // лимиты ходов и пороги звёзд (tools/g2048_calibrate.js)
  const CAL = [[90,42,48],[140,73,85],[30,8,14],[95,42,57],[170,114,120],[135,80,90],[50,19,28],[120,46,69],[150,77,99],[280,201,210],[235,138,157],[45,16,22],[165,75,93],[435,181,230],[255,179,188],[50,19,27],[120,47,68],[290,153,183],[55,17,27],[260,114,157],[275,143,181],[490,316,366],[75,25,39],[110,57,69],[325,193,227],[120,38,69],[455,327,337],[205,88,124],[540,277,357],[280,104,173],[390,225,279],[315,128,172],[425,295,319],[115,40,54],[480,247,312],[525,157,292],[525,372,396],[105,34,45],[345,161,226],[665,325,446]];
  L.forEach((lv, i) => {
    lv.pic = PICS[i % PICS.length];
    const c = CAL[i];
    if (c) { lv.moves = c[0]; lv.par = [c[1], c[2]]; }
  });
  const api = { LEVELS: L, PICS };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.G2048_LEVELS = api;
})(typeof window !== "undefined" ? window : globalThis);
