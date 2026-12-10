"""Змейка 2.0: главный экран, старт по первому свайпу, рост и комбо, смерть об стену, победа в кампании,
пауза, свайп пальцем, итоги при prefers-reduced-motion, скины. Без ошибок в консоли.
Запуск: LOBBY_BASE=http://127.0.0.1:PORT/games uv run --with playwright python tests/browser_snake.py
"""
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


def state(pg):
    return pg.evaluate("""() => { const g = __snake.G(); return g && {head: g.snake[0], len: g.snake.length, score: g.score, dead: g.dead,
        won: g.won, waiting: g.waiting, paused: g.paused, combo: g.combo, apples: g.apples, dir: g.dir}; }""")


def feed_ahead(pg):
    pg.evaluate("() => { const g = __snake.G(); const h = g.snake[0]; __snake.food((h.x + g.dir.x + 17) % 17, (h.y + g.dir.y + 23) % 23); }")


def main():
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=CHROMIUM) if CHROMIUM else p.chromium.launch()
        errs = []

        # ── 1. обычный режим (debug) ────────────────────────────
        ctx = b.new_context(viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True)
        ctx.add_init_script("localStorage.setItem('jg_lang','ru')")
        pg = ctx.new_page()
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
        pg.goto(BASE + "/snake?debug=1", wait_until="load")
        pg.wait_for_selector("#home.on #mClassic")
        check(pg.locator(".mode").count() == 3, "главный экран: 3 режима")

        pg.click("#mClassic")
        time.sleep(0.5)
        s = state(pg)
        check(s["waiting"] and pg.locator("#tap.on").is_visible(), "классика ждёт первого свайпа, подсказка видна")
        h0 = s["head"]
        time.sleep(0.4)
        check(state(pg)["head"] == h0, "до первого ввода змейка стоит")
        pg.keyboard.press("ArrowDown")
        check(state(pg)["waiting"], "назад (вниз) на старте не запускает игру")
        pg.keyboard.press("ArrowRight")
        time.sleep(0.6)
        s = state(pg)
        check(not s["waiting"] and s["head"] != h0, "после стрелки змейка поехала")

        for _ in range(5):
            feed_ahead(pg)
            pg.evaluate("() => __snake.step(1)")
        s = state(pg)
        check(s["len"] == 8 and s["apples"] == 5, f"5 яблок → длина 8 (len={s['len']}, apples={s['apples']})")
        check(s["combo"] == 5 and s["score"] >= 6, f"комбо растёт и даёт множитель (combo={s['combo']}, score={s['score']})")
        check(pg.locator("#mult.on").count() == 1, "плашка множителя x2 в HUD")

        pg.keyboard.press(" ")
        time.sleep(0.2)
        check(state(pg)["paused"] and pg.locator("#modal.on #pGo").is_visible(), "пробел ставит паузу")
        pg.click("#pGo")
        time.sleep(0.2)
        check(not state(pg)["paused"], "«Продолжить» снимает паузу")

        # свайп пальцем вверх (через pointer-события)
        d0 = state(pg)["dir"]
        cdp = ctx.new_cdp_session(pg)
        for typ, y in (("touchStart", 600), ("touchMove", 560), ("touchMove", 520), ("touchEnd", 520)):
            pts = [] if typ == "touchEnd" else [{"x": 200, "y": y}]
            cdp.send("Input.dispatchTouchEvent", {"type": typ, "touchPoints": pts})
        time.sleep(0.5)
        d1 = state(pg)["dir"]
        check(d1 == {"x": 0, "y": -1} and d0 != d1, f"свайп вверх поворачивает змейку ({d0} → {d1})")

        # бонусы
        pg.evaluate("() => { __snake.pu('magnet'); __snake.pu('ghost'); }")
        pg.evaluate("() => __snake.step(1)")
        time.sleep(0.1)
        check(pg.locator("#pus .pu").count() == 2, "активные бонусы показаны в HUD")
        ln = state(pg)["len"]
        pg.evaluate("() => __snake.pu('cut')")
        check(state(pg)["len"] == ln - ln // 3, "ножницы укорачивают хвост на треть")

        pg.evaluate("() => __snake.kill()")
        pg.wait_for_selector("#modal.on #mRetry", timeout=5000)
        check(pg.locator("#mShare").is_visible(), "итоги классики: есть «Поделиться»")
        pg.click("#mShare")
        time.sleep(0.3)
        pg.click("#mMenu")
        pg.wait_for_selector("#home.on")
        check(True, "из итогов — обратно в меню")

        # кампания: стена убивает
        pg.click("#mCamp")
        pg.wait_for_selector("#levels.on .tile")
        check(pg.locator("#lvGrid .tile").count() == 30, "30 уровней в кампании")
        pg.evaluate("() => __snake.start('campaign', 1)")
        pg.keyboard.press("ArrowUp")
        pg.evaluate("() => { __snake.G().food = null; __snake.step(25); }")
        s = state(pg)
        check(s["dead"], "уровень 2 (рамка): врезался в стену — смерть")
        pg.wait_for_selector("#modal.on #mRetry", timeout=5000)
        check("стену" in pg.inner_text("#mCard h3").lower(), "итог: «В стену!»")

        # кампания: победа
        pg.evaluate("() => __snake.start('campaign', 0)")
        pg.evaluate("() => __snake.win()")
        pg.wait_for_selector("#modal.on #mNext", timeout=5000)
        check(pg.locator("#mCard .stars span").count() == 3, "победа: окно со звёздами и «Дальше»")
        pg.click("#mNext")
        time.sleep(0.3)
        s = pg.evaluate("() => { const g = __snake.G(); return {mode: g.mode, lvl: g.lvl}; }")
        check(s == {"mode": "campaign", "lvl": 1}, f"«Дальше» открывает уровень 2 ({s})")
        ctx.close()

        # ── 2. prefers-reduced-motion: итоги всё равно появляются ─
        ctx = b.new_context(viewport={"width": 390, "height": 844}, reduced_motion="reduce")
        pg = ctx.new_page()
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.goto(BASE + "/snake?debug=1", wait_until="load")
        pg.evaluate("() => __snake.start('campaign', 1)")
        pg.keyboard.press("ArrowUp")
        time.sleep(4)  # реальное время: доедет до стены сама
        pg.wait_for_selector("#modal.on #mRetry", timeout=6000)
        check(True, "reduced motion: смерть → окно итогов")
        pg.evaluate("() => __snake.start('campaign', 0)")
        pg.evaluate("() => __snake.win()")
        pg.wait_for_selector("#modal.on #mNext", timeout=4000)
        check(True, "reduced motion: победа → окно со звёздами")
        ctx.close()

        # ── 3. без debug: скины закрыты по счётчику яблок, прогресс сохраняется ─
        ctx = b.new_context(viewport={"width": 390, "height": 844})
        ctx.add_init_script("if (!sessionStorage.getItem('seeded')) { localStorage.setItem('snake2_v1', JSON.stringify({apples: 60, camp: {0: 2}})); sessionStorage.setItem('seeded','1'); }")
        pg = ctx.new_page()
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.goto(BASE + "/snake", wait_until="load")
        check(pg.evaluate("() => typeof window.__snake") == "undefined", "без ?debug=1 нет __snake")
        check("2/90" in pg.inner_text("#mCampV"), "главный экран показывает звёзды кампании")
        pg.click("#bSkins")
        pg.wait_for_selector("#skins.on .scard")
        cards = pg.locator("#skGrid .scard")
        check(cards.count() == 8 and pg.locator("#skGrid .scard.locked").count() == 6, "8 скинов, 6 закрыто при 60 яблоках")
        cards.nth(1).click()
        check("cur" in cards.nth(1).get_attribute("class"), "открытый скин выбирается")
        cards.nth(2).click()
        time.sleep(0.2)
        check("cur" not in (cards.nth(2).get_attribute("class") or "") and pg.locator("#toast.on").is_visible(), "закрытый скин не выбирается, тост")
        pg.reload(wait_until="load")
        check(pg.evaluate("() => JSON.parse(localStorage.getItem('snake2_v1')).skin") == "acid", "выбор скина сохранён")
        pg.click("#mCamp")
        tiles = pg.locator("#lvGrid .tile")
        check("locked" not in tiles.nth(1).get_attribute("class") and "locked" in tiles.nth(2).get_attribute("class"), "открыт следующий после пройденного, дальше замки")
        ctx.close()

        errs = [e for e in errs if "favicon" not in e]
        check(not errs, f"нет ошибок в консоли {errs[:3]}")
        b.close()
    print(f"\nИтого: {'OK' if not fails else 'FAIL ' + str(len(fails))}")
    sys.exit(1 if fails else 0)


if __name__ == "__main__":
    main()
