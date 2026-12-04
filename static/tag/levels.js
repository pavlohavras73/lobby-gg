/* Тэг — уровни и правила рывка (общие для игры и tools/tag_solve.mjs).
 * Клетки:
 *   #  стена            .  пол (красится)      S  старт        E  выход (тэг-метка)
 *   c  баллончик        x  шипы (смерть)       o  пила (едет по ряду, смерть)
 *   r g b  ведро краски — меняет цвет кляксы при пролёте
 *   R G B  ворота — стена, если цвет кляксы не совпадает; свои пропускают
 * chase: { delay, speed } — снизу поднимается растворитель (рядов в секунду) после delay секунд от первого хода.
 */
(function (w) {
  const SOLID = new Set(["#"]);
  const FLOOR = new Set([".", "S", "E", "c", "r", "g", "b", "o"]);
  const GATE = { R: "r", G: "g", B: "b" };

  const RULES = {
    isFloor: (c) => FLOOR.has(c),
    isSolid(c, color) {
      if (c === undefined || c === null || SOLID.has(c)) return true;
      if (GATE[c]) return GATE[c] !== color;
      return false;
    },
    /* Рывок из (x,y) в сторону (dx,dy) до стены. get(x,y) → символ клетки.
     * Возвращает конечную клетку, цвет, пройденные клетки и чем кончилось. */
    dash(get, x, y, color, dx, dy) {
      const cells = [];
      let dead = false, exit = false;
      for (let i = 0; i < 200; i++) {
        const nx = x + dx, ny = y + dy;
        const c = get(nx, ny);
        if (RULES.isSolid(c, color)) break;
        x = nx; y = ny;
        cells.push([x, y]);
        if (c === "x") { dead = true; break; }
        if (c === "r" || c === "g" || c === "b") color = c;
        if (c === "E") { exit = true; break; }
      }
      return { x, y, color, cells, moved: cells.length, dead, exit };
    },
  };

  const LEVELS = [
    {
      id: "first-tag", district: 0,
      name: { ru: "Первый тэг", uk: "Перший тег", en: "First tag", de: "Erstes Tag" },
      tip: { ru: "Свайп — летишь до стены", uk: "Свайп — летиш до стіни", en: "Swipe — you fly until a wall", de: "Wischen — du fliegst bis zur Wand" },
      map: [
        "#########",
        "#......E#",
        "#.#######",
        "#...c...#",
        "#######.#",
        "#S......#",
        "#########",
      ],
    },
    {
      id: "corners", district: 0,
      name: { ru: "Углы", uk: "Кути", en: "Corners", de: "Ecken" },
      tip: { ru: "Останавливаешься только у стены", uk: "Зупиняєшся лише біля стіни", en: "You only stop at walls", de: "Du stoppst nur an Wänden" },
      map: [
        "#########",
        "#######c#",
        "##E.....#",
        "###.###.#",
        "###.###.#",
        "##..###.#",
        "#....S#.#",
        "#..#....#",
        "#########",
      ],
    },
    {
      id: "spikes", district: 0,
      name: { ru: "Шипы", uk: "Шипи", en: "Spikes", de: "Stacheln" },
      tip: { ru: "Красное — больно", uk: "Червоне — боляче", en: "Red hurts", de: "Rot tut weh" },
      map: [
        "#########",
        "#x#.....#",
        "#....##.#",
        "#x..###c#",
        "##.####E#",
        "#..######",
        "#....S###",
        "##x##.###",
        "#####.###",
        "#########",
      ],
    },
    {
      id: "paint-room", district: 0,
      name: { ru: "Покрась всё", uk: "Пофарбуй усе", en: "Paint it all", de: "Alles anmalen" },
      tip: { ru: "★ за полную покраску", uk: "★ за повне фарбування", en: "★ for painting everything", de: "★ fürs komplette Anmalen" },
      map: [
        "#########",
        "#c.#....#",
        "#....#E##",
        "##.#.#..#",
        "#....#..#",
        "#..#.#..#",
        "#...S...#",
        "#..#..#.#",
        "#########",
      ],
    },
    {
      id: "cans", district: 0,
      name: { ru: "Склад баллонов", uk: "Склад балонів", en: "Can stash", de: "Dosenlager" },
      tip: { ru: "Собери все баллончики", uk: "Збери всі балончики", en: "Grab every can", de: "Sammle alle Dosen" },
      map: [
        "##########",
        "###....###",
        "##.c##.###",
        "##...#..E#",
        "##.#.c#.##",
        "##.#..#.##",
        "#.###.#.c#",
        "#..S#.#x.#",
        "#........#",
        "##########",
      ],
    },
    {
      id: "bucket", district: 1,
      name: { ru: "Ведро", uk: "Відро", en: "Bucket", de: "Eimer" },
      tip: { ru: "Ворота пускают только свой цвет", uk: "Ворота пускають лише свій колір", en: "Gates let only their colour through", de: "Tore lassen nur ihre Farbe durch" },
      map: [
        "#########",
        "#.###.E##",
        "#...cR###",
        "#..#.####",
        "#..#.####",
        "#r......#",
        "#....#..#",
        "##....S##",
        "#########",
      ],
    },
    {
      id: "two-colours", district: 1,
      name: { ru: "Два цвета", uk: "Два кольори", en: "Two colours", de: "Zwei Farben" },
      tip: { ru: "Ведро меняет цвет прямо в полёте", uk: "Відро змінює колір прямо в польоті", en: "A bucket recolours you mid-flight", de: "Ein Eimer färbt dich im Flug um" },
      map: [
        "##########",
        "#r.....###",
        "#......E##",
        "#...c.####",
        "##.....###",
        "######B###",
        "######b###",
        "#####.S###",
        "#R####.###",
        "#......###",
        "##########",
      ],
    },
    {
      id: "flood", district: 1, chase: { delay: 1.6, speed: 0.9 },
      name: { ru: "Потоп", uk: "Потоп", en: "Flood", de: "Flut" },
      tip: { ru: "Растворитель поднимается — вверх!", uk: "Розчинник піднімається — вгору!", en: "Solvent is rising — climb!", de: "Lösungsmittel steigt — klettern!" },
      map: [
        "#########",
        "#####E..#",
        "#######.#",
        "#######.#",
        "#.......#",
        "#.#######",
        "#.#######",
        "#.##..###",
        "#....c###",
        "#..#..#x#",
        "##....#.#",
        "#.......#",
        "#.....###",
        "##..#...#",
        "###.....#",
        "##...##.#",
        "#S.#c.###",
        "#########",
      ],
    },
    {
      id: "saws", district: 1,
      name: { ru: "Пилорама", uk: "Пилорама", en: "Sawmill", de: "Sägewerk" },
      tip: { ru: "Лови момент", uk: "Лови момент", en: "Time it", de: "Timing!" },
      map: [
        "##########",
        "#....#...#",
        "#..#....##",
        "##.##...E#",
        "##.##..###",
        "#o.......#",
        "#o.......#",
        "##...c.#.#",
        "#..###.#.#",
        "#...S..#.#",
        "#..#.....#",
        "##########",
      ],
    },
    {
      id: "final", district: 1, chase: { delay: 2.2, speed: 0.8 },
      name: { ru: "Финальный тэг", uk: "Фінальний тег", en: "Final tag", de: "Letztes Tag" },
      tip: { ru: "Всё сразу", uk: "Усе одразу", en: "Everything at once", de: "Alles auf einmal" },
      map: [
        "##########",
        "##E.######",
        "###....###",
        "###.#c...#",
        "###...##.#",
        "###.####R#",
        "#........#",
        "#.#####.##",
        "#...###..#",
        "###.r....#",
        "###..##.x#",
        "#....##.##",
        "#..#.##x##",
        "#..#.#####",
        "#c......##",
        "#S.#....##",
        "##########",
      ],
    },
  ];

  w.TAG_RULES = RULES;
  w.TAG_LEVELS = LEVELS;
  w.TAG_DISTRICTS = [
    { accent: "#b6ff3b", glow: "rgba(182,255,59,.55)", name: { ru: "Подземка", uk: "Підземка", en: "Underground", de: "U-Bahn" } },
    { accent: "#ff3bd4", glow: "rgba(255,59,212,.55)", name: { ru: "Крыши", uk: "Дахи", en: "Rooftops", de: "Dächer" } },
  ];
  w.TAG_COLORS = { y: "#ffe23b", r: "#ff3b5c", g: "#3bff8a", b: "#3bb8ff" };
})(typeof window !== "undefined" ? window : globalThis);
