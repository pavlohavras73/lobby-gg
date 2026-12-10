"""2048 2.0: правила движка (слияния, камни, джокер, бомба, картина), свайп, бустеры, лимит ходов, победа и звёзды,
забег дня, рекорд без debug, итоги при prefers-reduced-motion, нет ошибок в консоли.
Запуск: LOBBY_BASE=http://127.0.0.1:PORT/games uv run --with playwright python tests/browser_g2048.py
"""
import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from browser_reconnect import CHROMIUM  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

BASE = os.environ.get("LOBBY_BASE", "http://127.0.0.1:18090/games").rstrip("/")
fails = []


def check(cond, msg):
    print(("✅ " if cond else "❌ ") + msg)
    if not cond:
        fails.append(msg)


# Строка поля после хода: n = 2^n, s/S камень, J джокер, B бомба, . пусто. Новая плитка после хода убирается.
ENGINE = """(rows, dir) => {
  const E = window.M2048;
  const b = E.newBoard({ m: rows.map(r => r.replace(/[^#]/g, '.')), goal: rows.goal || 'none' }, () => 0.999);
  b.t = b.t.map(() => null);
  rows.forEach((r, y) => [...r].forEach((ch, x) => { const i = y * b.w + x; if (ch === 'S' || ch === 's') b.t[i] = { id: b.nextId++, k: 's', hp: ch === 'S' ? 2 : 1, v: 0 };
    else if (ch === 'J') b.t[i] = { id: b.nextId++, k: 'j', v: 0 }; else if (ch === 'B') b.t[i] = { id: b.nextId++, k: 'b', v: 0 };
    else if (/[1-9]/.test(ch)) b.t[i] = { id: b.nextId++, k: 'n', v: +ch }; }));
  const r = E.move(b, dir);
  if (r.spawned) b.t[r.spawned.i] = null;
  const out = []; for (let y = 0; y < b.h; y++) { let s = ''; for (let x = 0; x < b.w; x++) { const t = b.t[y * b.w + x];
    s += !b.mask[y * b.w + x] ? '#' : !t ? '.' : t.k === 's' ? (t.hp > 1 ? 'S' : 's') : t.k === 'j' ? 'J' : t.k === 'b' ? 'B' : String(t.v); } out.push(s); }
  return { rows: out, moved: r.moved, gained: r.gained, blasts: r.blasts.length, broke: r.broke.length, cracked: r.cracked.length };
}"""


def eng(pg, rows, d):
    return pg.evaluate(f"() => ({ENGINE})({json.dumps(rows)}, {json.dumps(d)})")


def main():
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=CHROMIUM) if CHROMIUM else p.chromium.launch()
        errs = []
        ctx = b.new_context(viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True)
        ctx.add_init_script("localStorage.setItem('jg_lang','ru')")
        pg = ctx.new_page()
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
        pg.goto(BASE + "/g2048?debug=1", wait_until="load")
        pg.wait_for_selector("#home.on #mCamp")

        # ── движок ──
        r = eng(pg, ["1111"], "left")
        check(r["rows"] == ["22.."], f"1111 ← даёт 22.. (без двойного слияния): {r['rows']}")
        r = eng(pg, ["2.21"], "right")
        check(r["rows"] == ["..31"] and r["gained"] == 8, f"4·_·4·2 → даёт _·_·8·2, +8 очков: {r['rows']} {r['gained']}")
        r = eng(pg, ["1s.1"], "left")
        check(r["rows"] == ["1s1."], f"камень делит ряд: 1s.1 ← → 1s1.: {r['rows']}")
        r = eng(pg, ["11S.", "...."], "right")
        check(r["rows"][0] == ".2s." and r["cracked"] == 1, f"слияние рядом трескает камень S→s: {r['rows']}")
        r = eng(pg, ["11s.", "...."], "right")
        check(r["rows"][0] == ".2.." and r["broke"] == 1, f"второе слияние ломает камень: {r['rows']}")
        r = eng(pg, ["J3.."], "left")
        check(r["rows"] == ["4..."], f"джокер + 8 = 16: {r['rows']}")
        r = eng(pg, ["B5..", "3s..", "...."], "left")
        check(r["blasts"] == 1 and r["broke"] == 1 and r["rows"][:2] == ["....", "...."], f"бомба сносит 3×3 вместе с камнем: {r['rows']}")
        r = eng(pg, ["12", "34"], "left")
        check(not r["moved"], "ход без сдвигов не считается")

        # ── кампания: старт, свайп, ходы ──
        pg.click("#mCamp")
        pg.wait_for_selector("#levels.on .tile")
        check(pg.locator("#lvGrid .tile").count() == 40, "40 уровней")
        pg.evaluate("() => __g2048.start('campaign', 3)")
        time.sleep(0.3)
        m0 = int(pg.inner_text("#best"))
        pg.evaluate("() => __g2048.set(['11..', '....', '....', '....'])")
        cdp = ctx.new_cdp_session(pg)
        for typ, x in (("touchStart", 260), ("touchMove", 220), ("touchMove", 150), ("touchEnd", 150)):
            cdp.send("Input.dispatchTouchEvent", {"type": typ, "touchPoints": [] if typ == "touchEnd" else [{"x": x, "y": 420}]})
        time.sleep(0.5)
        st = pg.evaluate("() => __g2048.state()")
        check(st["moves"] == 1 and st["score"] == 4, f"свайп влево = ход, 2+2 слились ({st['moves']} ход, {st['score']} очков)")
        check(int(pg.inner_text("#best")) == m0 - 1, "счётчик ходов уменьшился")
        uncovered = pg.evaluate("() => __g2048.B().cover[0]")
        check(uncovered == 0, "слияние открыло клетку картины")

        # бустеры
        pg.evaluate("() => { __g2048.boost('undo', 1); __g2048.boost('hammer', 1); __g2048.boost('swap', 1); }")
        pg.click("#bUndo")
        st = pg.evaluate("() => __g2048.state()")
        check(st["moves"] == 0 and st["boost"]["undo"] == 0, "отмена хода возвращает поле и тратит бустер")
        pg.evaluate("() => __g2048.set(['1...', '....', '....', '...3'])")
        pg.click("#bHammer")
        check(pg.locator("#toolTip.on").is_visible(), "молот: подсказка «тапни плитку»")
        c0 = pg.evaluate("() => __g2048.center(0)")
        pg.mouse.click(c0["x"], c0["y"])
        gone = pg.evaluate("() => !__g2048.B().t[0]")
        st = pg.evaluate("() => __g2048.state()")
        check(gone and st["boost"]["hammer"] == 0 and st["tool"] is None, "молот разбил плитку и потрачен")

        # проигрыш по ходам
        pg.evaluate("() => { const B = __g2048.B(); B.spec = Object.assign({}, B.spec, { moves: B.moves + 1 }); __g2048.set(['1...', '....', '....', '....']); }")
        pg.evaluate("() => __g2048.move('right')")
        pg.wait_for_selector("#modal.on #mRetry", timeout=4000)
        check("кончились" in pg.inner_text("#mCard h3").lower(), "лимит ходов исчерпан → «Ходы кончились»")

        # победа на уровне с картиной
        pg.evaluate("() => __g2048.start('campaign', 3)")
        pg.evaluate("() => __g2048.win()")
        pg.wait_for_selector("#modal.on #mNext", timeout=5000)
        check(pg.locator("#mCard .stars span.on").count() == 3, "победа за 0 ходов → ⭐⭐⭐")
        check("Мунк" in pg.inner_text("#mCard"), "в итогах — название картины уровня")
        pg.click("#mNext")
        time.sleep(0.3)
        check(pg.evaluate("() => __g2048.state().lvl") == 4, "«Дальше» → уровень 5")

        # забег дня: без бустеров, 100 ходов
        pg.evaluate("() => __g2048.start('daily')")
        time.sleep(0.3)
        check(not pg.locator("#tools").is_visible() and pg.inner_text("#best") == "100", "забег дня: 100 ходов, бустеров нет")
        ctx.close()

        # ── prefers-reduced-motion ──
        ctx = b.new_context(viewport={"width": 390, "height": 844}, reduced_motion="reduce")
        pg = ctx.new_page()
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.goto(BASE + "/g2048?debug=1", wait_until="load")
        pg.evaluate("() => __g2048.start('classic', 4)")
        pg.evaluate("() => __g2048.lose()")
        pg.wait_for_selector("#modal.on #mRetry", timeout=4000)
        check(True, "reduced motion: проигрыш → окно итогов")
        pg.evaluate("() => __g2048.start('campaign', 0)")
        pg.evaluate("() => __g2048.win()")
        pg.wait_for_selector("#modal.on #mNext", timeout=4000)
        check(True, "reduced motion: победа → окно со звёздами")
        ctx.close()

        # ── без debug: рекорд пишется в jg_best_2048 ──
        ctx = b.new_context(viewport={"width": 390, "height": 844})
        ctx.add_init_script("if (!sessionStorage.getItem('s')) { localStorage.setItem('jg_best_2048', '1'); sessionStorage.setItem('s', '1'); }")
        pg = ctx.new_page()
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.goto(BASE + "/g2048", wait_until="load")
        check(pg.evaluate("() => typeof window.__g2048") == "undefined", "без ?debug=1 нет __g2048")
        pg.click("#mClassic")
        for k in ["ArrowLeft", "ArrowDown", "ArrowRight", "ArrowDown"] * 6:
            pg.keyboard.press(k)
            time.sleep(0.02)
        sc = int(pg.inner_text("#score"))
        pg.evaluate("() => endGame()")
        pg.wait_for_selector("#recBadge", timeout=4000)
        check(pg.evaluate("() => localStorage.getItem('jg_best_2048')") == str(sc) and sc > 1, f"рекорд {sc} записан в jg_best_2048")
        pg.click("#mShare")
        time.sleep(0.3)
        pg.click("#mMenu")
        check(str(sc) in pg.inner_text("#mClassicV"), "рекорд виден на карточке классики")
        ctx.close()

        errs = [e for e in errs if "favicon" not in e]
        check(not errs, f"нет ошибок в консоли {errs[:3]}")
        b.close()
    print(f"\nИтого: {'OK' if not fails else 'FAIL ' + str(len(fails))}")
    sys.exit(1 if fails else 0)


if __name__ == "__main__":
    main()
