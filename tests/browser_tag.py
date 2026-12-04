"""tests/browser_tag.py — «Тэг»: бот проходит все уровни по маршрутам решателя (tools/tag_solve.mjs --json).
Между ходами — пауза «реакции» REACT секунд (как у живого игрока), поэтому уровни-погони проверяются на честный тайминг.
Проверки: каждый уровень пройден, банки собраны там, где решатель их собирает, 0 ошибок в консоли,
нет горизонтального скролла, экран итогов показывается. Скриншоты — в qa_shots/tag/.
Запуск: source tests/serve_like_prod.sh PORT; LOBBY_BASE=http://127.0.0.1:PORT/games uv run --with playwright python tests/browser_tag.py
"""
import json, os, subprocess, sys, time
from playwright.sync_api import sync_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from browser_reconnect import CHROMIUM

BASE = os.environ.get("LOBBY_BASE", "http://127.0.0.1:18090/games").rstrip("/")
REACT = float(os.environ.get("REACT", "0.45"))
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SHOTS = os.path.join(ROOT, "qa_shots", "tag"); os.makedirs(SHOTS, exist_ok=True)
DIRS = {"U": "up", "D": "down", "L": "left", "R": "right"}

routes = json.loads(subprocess.check_output(["node", os.path.join(ROOT, "tools", "tag_solve.mjs"), "--json"], text=True))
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
        pg.goto(f"{BASE}/static/tag.html?debug=1", wait_until="load")
        if vw == 390: pg.screenshot(path=f"{SHOTS}/title_{vw}.png")
        for i, r in enumerate(routes, 1):
            pg.evaluate(f"__tag.go({i})")
            pg.wait_for_timeout(250)
            if i in (1, 4, 8, 10) and vw == 390: pg.screenshot(path=f"{SHOTS}/lv{i}_start_{vw}.png")
            died = False
            for k, d in enumerate(r["path"] or ""):
                t1 = time.time()
                while not pg.evaluate(f"__tag.sawSafe('{DIRS[d]}')") and time.time() - t1 < 8:
                    pg.wait_for_timeout(20)
                pg.evaluate(f"__tag.dash('{DIRS[d]}')")
                t0 = time.time()
                while pg.evaluate("__tag.state.p.moving") and time.time() - t0 < 3:
                    pg.wait_for_timeout(16)
                if pg.evaluate("__tag.state.deaths") > 0:
                    died = True; break
                if pg.evaluate("__tag.state.won"): break
                pg.wait_for_timeout(int(REACT * 1000))
                if i in (4, 8) and k == 3 and vw == 390: pg.screenshot(path=f"{SHOTS}/lv{i}_mid_{vw}.png")
            st = pg.evaluate("({won: __tag.state.won, deaths: __tag.state.deaths, cansLeft: __tag.state.cans.size})")
            ok = st["won"] and not died and (not r["allCans"] or st["cansLeft"] == 0)
            if not ok: bad.append(f"{vw}px lv{i} {r['id']}: {st} died={died}")
            pg.wait_for_selector("#result.on", timeout=9000) if st["won"] else None
            if i == 4 and vw == 390: pg.screenshot(path=f"{SHOTS}/lv{i}_result_{vw}.png")
            print(f"{vw}px lv{i:2} {r['id']:12} {'OK' if ok else 'FAIL'} ходов={len(r['path'] or '')} {st}")
        sw = pg.evaluate("document.documentElement.scrollWidth")
        if sw > vw: bad.append(f"{vw}px horizontal scroll {sw}")
        bad += [f"{vw}px {e}" for e in errs]
        ctx.close()
    b.close()
print("\n".join(bad) if bad else "")
print(f"ИТОГ browser_tag: {'OK' if not bad else str(len(bad)) + ' проблем'}")
sys.exit(1 if bad else 0)
