"""tests/browser_arrows.py — «Стрелки 2.0»:
- обучение на 1-м уровне: рука есть при первом запуске, пропадает после первого успешного тапа, при повторном запуске её нет;
  при prefers-reduced-motion рука стоит без анимации; первый удар показывает тост «Линия упёрлась…»;
- в покое 0 перерисовок canvas за 2 с;
- клавиши 0 / + / - / H / стрелки / Esc работают на ПК;
- бот проходит уровни 1, 10, 40, 60, 77 (картина), 168; удар снимает сердце; в окне победы есть кнопка «Поделиться» и клик по ней копирует текст без ошибок;
- 0 ошибок в консоли; нет горизонтального скролла.
Запуск: source tests/serve_like_prod.sh PORT; LOBBY_BASE=http://127.0.0.1:PORT/games uv run --with playwright python tests/browser_arrows.py
"""
import os, sys, time
from playwright.sync_api import sync_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from browser_reconnect import CHROMIUM

BASE = os.environ.get("LOBBY_BASE", "http://127.0.0.1:18090/games").rstrip("/")
SHOTS = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "qa_shots", "arrows"); os.makedirs(SHOTS, exist_ok=True)
bad = []

IDLE_JS = """() => new Promise(resolve => {
  const c = document.getElementById('cv').getContext('2d');
  let draws = 0;
  const orig = c.setTransform.bind(c);
  c.setTransform = function(...a) { draws++; return orig(...a); };
  setTimeout(() => { c.setTransform = orig; resolve(draws); }, 2000);
})"""

with sync_playwright() as p:
    launch_kw = {"headless": True, "args": ["--no-sandbox"]}
    if CHROMIUM:
        launch_kw["executable_path"] = CHROMIUM
    b = p.chromium.launch(**launch_kw)

    # 1. Проверка сохранения флага обучения (первый запуск -> тап -> повторный запуск) и prefers-reduced-motion
    tctx = b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    tctx.add_init_script("try{localStorage.setItem('jg_lang','ru')}catch(e){}")
    tpg = tctx.new_page()
    terrs = []
    tpg.on("pageerror", lambda e: terrs.append("JS: " + str(e)[:160]))
    tpg.on("console", lambda m: m.type == "error" and terrs.append("console: " + m.text[:160]))
    tpg.goto(f"{BASE}/arrows", wait_until="load")
    tpg.wait_for_function("document.getElementById('bPlay').textContent.length > 0", timeout=8000)
    tpg.click("#bPlay")
    tpg.wait_for_timeout(400)
    if not tpg.locator("#tut.on").is_visible():
        bad.append("tut: нет руки при первом запуске уровня 1")
    cap_txt = tpg.locator("#tutCaption").inner_text()
    if "Тапни линию" not in cap_txt:
        bad.append(f"tut: неверная подпись '{cap_txt}'")
    hx, hy = tpg.evaluate("() => { const r = document.querySelector('#tut .tut-ring').getBoundingClientRect(); return [r.left + r.width/2, r.top + r.height/2]; }")
    tpg.mouse.click(hx, hy)
    tpg.wait_for_timeout(120)
    if tpg.locator("#tut.on").is_visible():
        bad.append("tut: рука не пропала после первого тапа")
    # Повторный запуск (перезагрузка страницы + старт уровня 1)
    tpg.goto(f"{BASE}/arrows", wait_until="load")
    tpg.wait_for_function("document.getElementById('bPlay').textContent.length > 0", timeout=8000)
    tpg.click("#bPlay")
    tpg.wait_for_timeout(350)
    if tpg.locator("#tut.on").is_visible():
        bad.append("tut: рука появилась при повторном запуске уровня 1")
    bad += [f"tut {e}" for e in terrs]
    tctx.close()

    rmctx = b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, reduced_motion="reduce")
    rmctx.add_init_script("try{localStorage.setItem('jg_lang','ru')}catch(e){}")
    rmpg = rmctx.new_page()
    rmpg.goto(f"{BASE}/arrows", wait_until="load")
    rmpg.wait_for_function("document.getElementById('bPlay').textContent.length > 0", timeout=8000)
    rmpg.click("#bPlay")
    rmpg.wait_for_timeout(250)
    anim_name = rmpg.evaluate("() => getComputedStyle(document.querySelector('#tut .tut-hand')).animationName")
    if not rmpg.locator("#tut.on").is_visible() or anim_name != "none":
        bad.append(f"tut reduced-motion: visible={rmpg.locator('#tut.on').is_visible()} anim={anim_name}")
    # без анимаций (iPhone «Уменьшение движения») нет частиц шлейфа — победа всё равно должна наступить
    rmpg.goto(f"{BASE}/arrows?debug=1", wait_until="load")
    rmpg.wait_for_function("window.__arrows && document.getElementById('bPlay').textContent.length > 0", timeout=8000)
    rmpg.evaluate("__arrows.open(4)")
    rmpg.wait_for_timeout(300)
    for _ in range(400):
        ids = rmpg.evaluate("__arrows.free()")
        if not ids:
            break
        rmpg.evaluate(f"__arrows.tapSnake({ids[0]})")
        rmpg.wait_for_timeout(60)
    rmpg.wait_for_timeout(2500)
    rms = rmpg.evaluate("({left: __arrows.G.left, done: __arrows.G.done, modal: document.getElementById('modal').classList.contains('on')})")
    if not (rms["left"] == 0 and rms["done"] and rms["modal"]):
        bad.append(f"reduced-motion: уровень пройден, но победы нет {rms}")
    else:
        print("reduced-motion lv4 win: OK")
    rmctx.close()
    print("tut first-launch / disappear / reload / reduced-motion: OK" if not bad else f"tut FAIL: {bad}")

    # 2. Основной прогон 390×844 и 1280×800: покой 0 перерисовок, клавиши, уровни 1/10/40/60, удар, Поделиться
    for vw, vh, mob in ((390, 844, True), (1280, 800, False)):
        ctx = b.new_context(
            viewport={"width": vw, "height": vh},
            is_mobile=mob,
            has_touch=mob,
            permissions=["clipboard-read", "clipboard-write"],
        )
        ctx.add_init_script("try{localStorage.setItem('jg_lang','ru')}catch(e){}")
        pg = ctx.new_page()
        errs = []
        pg.on("pageerror", lambda e: errs.append("JS: " + str(e)[:160]))
        pg.on("console", lambda m: m.type == "error" and errs.append("console: " + m.text[:160]))
        pg.goto(f"{BASE}/arrows?debug=1", wait_until="load")
        pg.wait_for_function("document.getElementById('bPlay').textContent.length > 0", timeout=8000)
        if vw == 390: pg.screenshot(path=f"{SHOTS}/home_{vw}.png")

        # Проверка 0 перерисовок canvas за 2 с в покое
        pg.evaluate("__arrows.open(10)")
        pg.wait_for_timeout(1100)  # ждём завершения стартового вырастания линий
        idle_draws = pg.evaluate(IDLE_JS)
        if idle_draws != 0:
            bad.append(f"{vw}px в покое {idle_draws} перерисовок за 2 с (ожидалось 0)")
        print(f"{vw}px idle 2s draws={idle_draws} {'OK' if idle_draws == 0 else 'FAIL'}")

        # Проверка клавиш +, -, стрелки/WASD, 0, H на ПК (и общей работы обработчика)
        if not mob:
            s_fit = pg.evaluate("__arrows.G.cam.fit")
            pg.keyboard.press("+")
            pg.keyboard.press("+")
            s_plus = pg.evaluate("__arrows.G.cam.s")
            if not (s_plus > s_fit * 1.3):
                bad.append(f"{vw}px клавиша + не увеличила зум ({s_fit} -> {s_plus})")
            pg.keyboard.press("-")
            s_minus = pg.evaluate("__arrows.G.cam.s")
            if not (s_minus < s_plus):
                bad.append(f"{vw}px клавиша - не уменьшила зум ({s_plus} -> {s_minus})")
            x_before = pg.evaluate("__arrows.G.cam.x")
            pg.keyboard.press("ArrowRight")
            x_after = pg.evaluate("__arrows.G.cam.x")
            if x_after == x_before:
                bad.append(f"{vw}px ArrowRight не сдвинула камеру")
            pg.keyboard.press("0")
            s_zero = pg.evaluate("__arrows.G.cam.s")
            if abs(s_zero - s_fit) > 0.01:
                bad.append(f"{vw}px клавиша 0 не вписала поле ({s_zero} != {s_fit})")
            hints_before = pg.evaluate("__arrows.G.hints")
            pg.keyboard.press("h")
            st_h = pg.evaluate("({hints: __arrows.G.hints, hasHint: __arrows.G.hint !== null})")
            if st_h["hints"] != hints_before - 1 or not st_h["hasHint"]:
                bad.append(f"{vw}px клавиша H не включила подсказку: {st_h}")
            print(f"{vw}px клавиши + / - / ArrowRight / 0 / H: OK")

        for lvl in (1, 10, 40, 60, 77, 168):
            pg.evaluate(f"__arrows.open({lvl})")
            pg.wait_for_timeout(700)
            if vw == 390: pg.screenshot(path=f"{SHOTS}/lv{lvl}_start_{vw}.png")
            total = pg.evaluate("__arrows.G.total")
            # удар: тапнуть заблокированную линию (если есть) → минус сердце + одноразовый тост
            if lvl == 10:
                blk = pg.evaluate("__arrows.blocked()")
                if blk:
                    pg.evaluate(f"__arrows.tapSnake({blk[0]})")
                    pg.wait_for_timeout(450)
                    if pg.evaluate("__arrows.G.hearts") != 4: bad.append(f"{vw} lv{lvl}: удар не снял сердце")
                    if "Линия упёрлась" not in pg.locator("#toast").inner_text():
                        bad.append(f"{vw} lv{lvl}: нет тоста про упёршуюся линию")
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

            # Проверка кнопки «Поделиться» в окне победы и закрытия по Esc
            if lvl == 1:
                share_btn = pg.locator("#mShare:visible")
                if share_btn.count() != 1:
                    bad.append(f"{vw} lv1: нет видимой кнопки Поделиться (#mShare)")
                else:
                    share_btn.click()
                    pg.wait_for_timeout(250)
                    clip = pg.evaluate("() => navigator.clipboard.readText()")
                    if "Звезда" not in clip or "1" not in clip or "⭐⭐⭐" not in clip:
                        bad.append(f"{vw} lv1: неверный текст Поделиться: {clip!r}")
                if not mob:
                    pg.keyboard.press("Escape")
                    pg.wait_for_timeout(150)
                    if pg.locator("#modal.on").is_visible():
                        bad.append(f"{vw} lv1: Esc не закрыл окно победы")

            print(f"{vw}px lv{lvl:2} линий={total} {'OK' if ok else 'FAIL'} {st}")
        pg.evaluate("document.getElementById('bAlbum') && 0")
        pg.goto(f"{BASE}/arrows", wait_until="load")
        pg.wait_for_timeout(500)
        sw = pg.evaluate("document.documentElement.scrollWidth")
        if sw > vw: bad.append(f"{vw}px горизонтальный скролл {sw}")
        bad += [f"{vw}px {e}" for e in errs]
        ctx.close()

    # ── «Своя картинка»: фото → уровень в браузере, сохраняется локально, никуда не отправляется ──
    ctx = b.new_context(viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True)
    ctx.add_init_script("localStorage.setItem('jg_lang','ru')")
    pg = ctx.new_page()
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    sent = []
    pg.on("request", lambda r: sent.append(r.url) if r.method != "GET" or (r.post_data or "").startswith("data:image") else None)
    pg.goto(f"{BASE}/arrows?debug=1", wait_until="load")
    pg.wait_for_timeout(600)
    pg.click("#bCustom")
    pg.set_input_files("#cuFile", os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "static", "g2048", "pics", "scream.jpg"))
    pg.wait_for_timeout(800)
    info = {}
    for sz in ("s", "m", "l", "xl"):
        pg.click(f"#cuSize button[data-v='{sz}']")
        info[sz] = pg.inner_text("#cuInfo")
    longs = [max(int(x) for x in info[k].split(" ")[0].split("×")) for k in ("s", "m", "l", "xl")]
    if longs != [40, 64, 90, 120]:
        bad.append(f"custom: размеры S/M/L/XL по длинной стороне {longs}")
    # логотип на белом: внутренняя белая звезда не должна исчезнуть вместе с фоном
    logo = pg.evaluate("""async () => { const c = document.createElement('canvas'); c.width = 400; c.height = 400; const g = c.getContext('2d');
        g.fillStyle = '#fff'; g.fillRect(0, 0, 400, 400); g.fillStyle = '#1d3f91'; g.beginPath(); g.arc(200, 200, 160, 0, 7); g.fill();
        g.fillStyle = '#fff'; g.fillRect(150, 150, 100, 100); await __arrows.loadImg(c.toDataURL()); const lv = __arrows.custom().lv;
        return { corner: lv.z[0][0], center: lv.z[Math.floor(lv.h / 2)][Math.floor(lv.w / 2)], colors: lv.pal.length }; }""")
    if logo["corner"] != "." or logo["center"] == ".":
        bad.append(f"custom: фон убран неверно (угол {logo['corner']!r}, центр {logo['center']!r})")
    pg.click("#cuSize button[data-v='s']")
    pg.click("#cuGo")
    pg.wait_for_timeout(900)
    if not pg.evaluate("() => !!(__arrows.G && __arrows.G.custom)"):
        bad.append("custom: уровень из картинки не открылся")
    else:
        for _ in range(300):
            free = pg.evaluate("() => __arrows.free()")
            if not free and pg.evaluate("() => __arrows.G.left") == 0:
                break
            pg.evaluate(f"() => {{ for (const id of {free[:40]}) __arrows.tapSnake(id); }}")
            pg.wait_for_timeout(40)
        try:
            pg.wait_for_selector("#modal.on #mMine", timeout=9000)
        except Exception:
            bad.append("custom: после решения нет окна победы")
        if pg.locator("#modal.on #mMine").count():
            pg.click("#mMine")
            pg.wait_for_timeout(300)
            n = pg.locator("#cuList .ccard").count()
            stars = pg.evaluate("() => JSON.parse(localStorage.getItem('arrows_custom_v1'))[0].stars")
            if n != 1 or stars != 3:
                bad.append(f"custom: в «Мои картинки» {n} шт., звёзды {stars}")
            main_stars = pg.evaluate("() => JSON.parse(localStorage.getItem('arrows2_v1') || '{}').stars")
            if main_stars:
                bad.append(f"custom: своя картинка записала звёзды в основные уровни {main_stars}")
            pg.once("dialog", lambda d: d.accept())
            pg.click("#cuList .cdel")
            pg.wait_for_timeout(200)
            if pg.locator("#cuList .ccard").count() != 0:
                bad.append("custom: удаление не сработало")
    if sent:
        bad.append(f"custom: были запросы наружу {sent[:3]}")
    bad += [f"custom {e}" for e in errs]
    print(f"custom: размеры {longs}, логотип {logo}, запросов наружу {len(sent)}")
    ctx.close()
    b.close()
print("\n".join(bad))
print(f"ИТОГ browser_arrows: {'OK' if not bad else str(len(bad)) + ' проблем'}")
sys.exit(1 if bad else 0)
