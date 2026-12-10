"""Гонки 2.0: меню и карьера, отсчёт и газ, руль (клавиши и палец), обгон и «впритирку», столкновение, нитро, дрифт,
чекпоинт, итоги и звёзды, рекорд бесконечной трассы без debug, гараж (покупка, прокачка, покраска), правила, reduced motion.
Запуск: LOBBY_BASE=http://127.0.0.1:PORT/games uv run --with playwright python tests/browser_race.py
"""
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from browser_reconnect import CHROMIUM  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

BASE = os.environ.get("LOBBY_BASE", "http://127.0.0.1:18090/games").rstrip("/")
fails = []
PZ = "(1000 / Math.tan(50 * Math.PI / 180))"


def check(cond, msg):
    print(("✅ " if cond else "❌ ") + msg)
    if not cond:
        fails.append(msg)


def main():
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=CHROMIUM) if CHROMIUM else p.chromium.launch()
        errs = []
        ctx = b.new_context(viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True)
        ctx.add_init_script("localStorage.setItem('jg_lang','ru'); localStorage.setItem('jg_rules_seen_race','1')")
        pg = ctx.new_page()
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
        pg.goto(BASE + "/race?debug=1", wait_until="load")
        pg.wait_for_selector("#home.on #mCareer")
        check(pg.locator(".mode").count() == 3, "главный экран: 3 режима")
        pg.click("#mCareer")
        check(pg.locator("#crList .ev").count() == 24 and pg.locator("#crList .city").count() == 6, "карьера: 6 городов × 4 заезда")
        pg.locator("#crList .ev").first.click()
        pg.wait_for_selector("#modal.on #bGo")
        pg.click("#bGo")
        time.sleep(0.3)
        st = pg.evaluate("() => { const g = __race.G(); return { phase: g.phase, rivals: g.cars.filter(c => c.kind === 'rival').length }; }")
        check(st["phase"] == "count" and st["rivals"] == 5, f"гонка: отсчёт и 5 соперников {st}")
        r = pg.evaluate("() => __race.tick(5)")
        check(r["phase"] == "go" and r["speed"] > 5000, f"после отсчёта газ сам: скорость {r['speed']}")

        # руль клавишами
        x0 = pg.evaluate("() => __race.P().x")
        pg.keyboard.down("ArrowLeft")
        time.sleep(0.6)
        pg.keyboard.up("ArrowLeft")
        x1 = pg.evaluate("() => __race.P().x")
        check(x1 < x0 - 0.05, f"← поворачивает влево ({x0:.2f} → {x1:.2f})")
        # руль пальцем: правая половина экрана
        cdp = ctx.new_cdp_session(pg)
        cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": 330, "y": 500}]})
        time.sleep(0.6)
        cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        x2 = pg.evaluate("() => __race.P().x")
        check(x2 > x1 + 0.05, f"палец справа поворачивает вправо ({x1:.2f} → {x2:.2f})")

        # нитро
        pg.evaluate("() => __race.set({ nitro: 100, boost: 0 })")
        pg.keyboard.press(" ")
        n = pg.evaluate("() => ({ boost: __race.P().boost, nitro: __race.P().nitro })")
        check(n["boost"] > 2 and n["nitro"] == 0, f"пробел включает нитро {n}")

        # обгон впритирку и обгон трафика: режим «Обгоны»
        pg.evaluate("() => __race.start('career', 2)")
        pg.evaluate("() => __race.tick(4)")
        res = pg.evaluate(f"""() => {{ const g = __race.G(), P = g.P; g.cars = g.cars.slice(0, 1); const c = g.cars[0];
            P.x = 0; P.speed = 11000; c.speed = 4000; c.x = 0.42; c.tx = 0.42; c.z = (P.z + {PZ} + 150) % g.track.len;
            const n0 = P.nitro; __race.tick(0.4); return {{ ovt: g.overtakes, near: P.near, dn: P.nitro - n0, crashes: g.crashes }}; }}""")
        check(res["ovt"] == 1 and res["near"] == 1 and res["dn"] > 5 and res["crashes"] == 0, f"обгон впритирку: обгон засчитан, нитро прибавилось {res}")
        res = pg.evaluate(f"""() => {{ const g = __race.G(), P = g.P; const c = g.cars[0];
            P.x = 0; P.speed = 11000; c.speed = 4000; c.x = 0; c.tx = 0; c.z = (P.z + {PZ} + 120) % g.track.len;
            __race.tick(0.2); return {{ crashes: g.crashes, speed: Math.round(P.speed) }}; }}""")
        check(res["crashes"] == 1 and res["speed"] < 6000, f"удар в машину: авария и потеря скорости {res}")

        # дрифт: режим «Дрифт»
        pg.evaluate("() => __race.start('career', 3)")
        pg.evaluate("() => __race.tick(4)")
        pg.evaluate("() => { __race.set({ speed: 11000, x: -0.9 }); __race.input({ ax: 0.6, brake: true }); }")
        d = pg.evaluate("() => { __race.tick(1.0); return { drift: __race.P().drift, pts: __race.P().driftPts }; }")
        check(d["drift"] and d["pts"] > 10, f"тормоз + руль на скорости = дрифт, очки копятся {d}")
        tot = pg.evaluate("() => { __race.input({ ax: 0, brake: false }); __race.tick(0.1); return __race.G().driftTotal; }")
        check(tot > 10, f"отпустил — очки дрифта засчитаны ({tot})")

        # чекпоинт в заезде на время добавляет секунды
        pg.evaluate("() => __race.start('career', 1)")
        pg.evaluate("() => __race.tick(4)")
        cp = pg.evaluate(f"""() => {{ const g = __race.G(), P = g.P; const cz = g.track.cps[0] * 200; P.z = cz - {PZ} - 100; P.speed = 10000;
            const t0 = g.timer; __race.tick(0.1); return {{ before: t0, after: g.timer, done: g.cpsDone }}; }}""")
        check(cp["done"] == 1 and cp["after"] > cp["before"] + 3, f"чекпоинт добавил время {cp}")

        # финиш гонки → звёзды и «Следующий заезд»
        pg.evaluate("() => __race.start('career', 0)")
        pg.evaluate("() => { __race.tick(4); __race.finish(true); }")
        pg.wait_for_selector("#modal.on #mNext", timeout=5000)
        check(pg.locator("#mCard .stars span").count() == 3, "финиш: окно со звёздами и «Следующий заезд»")
        pg.click("#mNext")
        pg.wait_for_selector("#modal.on #bGo")
        check("на время" in pg.inner_text("#mCard").lower(), "«Следующий заезд» открывает брифинг заезда 2")
        pg.click("#bBack")

        # гараж: покупка, прокачка, покраска
        pg.evaluate("() => __race.give(5000)")
        pg.click("#bGarage") if pg.locator("#bGarage").is_visible() else pg.evaluate("() => document.getElementById('bGarage').click()")
        pg.wait_for_selector("#garage.on")
        pg.click("#gNextB")
        check("1/6" not in pg.inner_text("#gIdx") and "купить" in pg.inner_text("#gAct").lower(), "листаем машины: следующая продаётся")
        pg.click("#gAct")
        check("выбрана" in pg.inner_text("#gAct").lower() and "4400" in pg.inner_text("#gCoins"), "куплена за $600 и выбрана")
        pg.locator("#gStats .upb").first.click()
        check("4220" in pg.inner_text("#gCoins") and "▮" in pg.inner_text("#gStats"), "прокачка скорости за $180 (машина 2-го уровня ×1.5)")
        pg.locator("#gPaints .sw").nth(2).click()
        check("on" in pg.locator("#gPaints .sw").nth(2).get_attribute("class"), "покраска выбрана")
        pg.click("#gBack") if pg.locator("#gBack").count() else pg.click("#bGBack")
        ctx.close()

        # reduced motion: итоги всё равно появляются
        ctx = b.new_context(viewport={"width": 390, "height": 844}, reduced_motion="reduce")
        pg = ctx.new_page()
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.goto(BASE + "/race?debug=1", wait_until="load")
        pg.evaluate("() => { __race.start('career', 0); __race.tick(4); __race.finish(true); }")
        pg.wait_for_selector("#modal.on #mNext", timeout=4000)
        check(True, "reduced motion: финиш → окно итогов")
        ctx.close()

        # без debug: рекорд бесконечной трассы + правила + замки карьеры
        ctx = b.new_context(viewport={"width": 1280, "height": 800})
        ctx.add_init_script("if (!sessionStorage.getItem('s')) { localStorage.setItem('jg_best_race', '1'); localStorage.setItem('race2_v1', JSON.stringify({ camp: { 0: 2 } })); sessionStorage.setItem('s', '1'); }")
        pg = ctx.new_page()
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.goto(BASE + "/race", wait_until="load")
        check(pg.evaluate("() => typeof window.__race") == "undefined", "без ?debug=1 нет __race")
        pg.click("#rulesBtn")
        time.sleep(0.4)
        check(pg.locator(".rules-slide").count() == 5, "правила: 5 слайдов")
        pg.keyboard.press("Escape")
        pg.evaluate("() => { const m = document.getElementById('rulesModal'); if (m) m.style.display = 'none'; }")
        pg.click("#mCareer")
        evs = pg.locator("#crList .ev")
        check("locked" not in evs.nth(1).get_attribute("class") and "locked" in evs.nth(2).get_attribute("class"), "карьера: открыт следующий после пройденного")
        pg.click("#bCrBack")
        pg.click("#mEndless")
        time.sleep(5.5)
        pg.evaluate("() => endRace()")
        pg.wait_for_selector("#modal.on #recBadge", timeout=5000)
        best = int(pg.evaluate("() => localStorage.getItem('jg_best_race')"))
        check(best > 1, f"рекорд бесконечной трассы записан в jg_best_race ({best} м)")
        pg.click("#mRetry")
        time.sleep(0.3)
        check(pg.evaluate("() => window.engine.running") and not pg.locator("#modal.on").count(), "«Ещё раз» запускает новый заезд")
        ctx.close()

        errs = [e for e in errs if "favicon" not in e]
        check(not errs, f"нет ошибок в консоли {errs[:3]}")
        b.close()
    print(f"\nИтого: {'OK' if not fails else 'FAIL ' + str(len(fails))}")
    sys.exit(1 if fails else 0)


if __name__ == "__main__":
    main()
