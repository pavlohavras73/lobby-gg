"""tests/browser_arrows.py — «Стрелки 2.0»: бот проходит уровни 1, 10, 40, 60 без потери сердец; удар отнимает сердце;
после последней линии раскрывается картинка и показывается окно победы со звёздами; 0 ошибок в консоли; нет горизонтального скролла.
Уровень 1 — настоящими кликами по экрану (проверка попадания), остальные — через __arrows.tapSnake (быстро).
Запуск: source tests/serve_like_prod.sh PORT; LOBBY_BASE=http://127.0.0.1:PORT/games uv run --with playwright python tests/browser_arrows.py
"""
import os, sys, time
from playwright.sync_api import sync_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from browser_reconnect import CHROMIUM

BASE = os.environ.get("LOBBY_BASE", "http://127.0.0.1:18090/games").rstrip("/")
SHOTS = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "qa_shots", "arrows"); os.makedirs(SHOTS, exist_ok=True)
bad = []
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROMIUM, headless=True) if CHROMIUM else p.chromium.launch(headless=True)
    for vw, vh, mob in ((390, 844, True), (1280, 800, False)):
        ctx = b.new_context(viewport={"width": vw, "height": vh}, is_mobile=mob, has_touch=mob)
        ctx.add_init_script("try{localStorage.setItem('jg_lang','ru')}catch(e){}")
        pg = ctx.new_page()
        errs = []
        pg.on("pageerror", lambda e: errs.append("JS: " + str(e)[:160]))
        pg.on("console", lambda m: m.type == "error" and errs.append("console: " + m.text[:160]))
        pg.goto(f"{BASE}/arrows?debug=1", wait_until="load")
        pg.wait_for_function("document.getElementById('bPlay').textContent.length > 0", timeout=8000)
        if vw == 390: pg.screenshot(path=f"{SHOTS}/home_{vw}.png")
        for lvl in (1, 10, 40, 60):
            pg.evaluate(f"__arrows.open({lvl})")
            pg.wait_for_timeout(700)
            if vw == 390: pg.screenshot(path=f"{SHOTS}/lv{lvl}_start_{vw}.png")
            total = pg.evaluate("__arrows.G.total")
            # удар: тапнуть заблокированную линию (если есть) → минус сердце, потом играть дальше с 4 сердцами
            if lvl == 10:
                blk = pg.evaluate("__arrows.blocked()")
                if blk:
                    pg.evaluate(f"__arrows.tapSnake({blk[0]})")
                    pg.wait_for_timeout(450)
                    if pg.evaluate("__arrows.G.hearts") != 4: bad.append(f"{vw} lv{lvl}: удар не снял сердце")
            t0 = time.time(); steps = 0
            while time.time() - t0 < 90:
                free = pg.evaluate("__arrows.free()")
                if not free: break
                if lvl == 1:
                    x, y = pg.evaluate(f"__arrows.screenOf({free[0]})")
                    pg.mouse.click(x, y)
                    pg.wait_for_timeout(60)
                else:
                    pg.evaluate(f"__arrows.free().forEach(id => __arrows.tapSnake(id))")
                    pg.wait_for_timeout(30)
                steps += 1
                if lvl in (10, 40) and steps == 3 and vw == 390: pg.screenshot(path=f"{SHOTS}/lv{lvl}_mid_{vw}.png")
            try:
                pg.wait_for_selector("#modal.on", timeout=8000)
            except Exception:
                bad.append(f"{vw} lv{lvl}: нет окна победы")
            st = pg.evaluate("({left: __arrows.G.left, hearts: __arrows.G.hearts, done: __arrows.G.done, stars: document.querySelectorAll('#mCard .stars span.on').length})")
            if vw == 390 and lvl in (10, 60): pg.wait_for_timeout(700); pg.screenshot(path=f"{SHOTS}/lv{lvl}_win_{vw}.png")
            exp_h = 4 if lvl == 10 else 5
            ok = st["left"] == 0 and st["done"] and st["hearts"] == exp_h and st["stars"] == (3 if exp_h == 5 else 2)
            if not ok: bad.append(f"{vw} lv{lvl}: {st}")
            print(f"{vw}px lv{lvl:2} линий={total} {'OK' if ok else 'FAIL'} {st}")
        pg.evaluate("document.getElementById('bAlbum') && 0")
        pg.goto(f"{BASE}/arrows", wait_until="load")
        pg.wait_for_timeout(500)
        sw = pg.evaluate("document.documentElement.scrollWidth")
        if sw > vw: bad.append(f"{vw}px горизонтальный скролл {sw}")
        bad += [f"{vw}px {e}" for e in errs]
        ctx.close()
    b.close()
print("\n".join(bad))
print(f"ИТОГ browser_arrows: {'OK' if not bad else str(len(bad)) + ' проблем'}")
sys.exit(1 if bad else 0)
