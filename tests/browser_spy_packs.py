"""Шпион: свой набор карточек — создать, увидеть фишку, поправить, сыграть только им (390 и 1280), 0 ошибок консоли."""
import os, secrets, sys
sys.path.insert(0, os.path.dirname(__file__))
from browser_reconnect import CHROMIUM
from playwright.sync_api import sync_playwright

B = os.environ.get("LOBBY_BASE", "http://127.0.0.1:18090/games")
SHOTS = os.path.join(os.path.dirname(__file__), "..", "qa_shots", "spy_packs")
CARDS = "Госпром\nЗеркальная струя\nСумская, Барабашово"


def run(pw, w, h):
    br = pw.chromium.launch(executable_path=CHROMIUM) if CHROMIUM else pw.chromium.launch()
    pg = br.new_page(viewport={"width": w, "height": h}, is_mobile=w < 600, has_touch=w < 600, locale="ru-RU")
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
    u = "qasp" + secrets.token_hex(3)
    pg.goto(B + "/login"); pg.click("#tabReg"); pg.fill("#ru", u); pg.fill("#rp", "secret123"); pg.click("#regForm button")
    pg.wait_for_url("**/games")
    pg.goto(B + "/spy"); pg.evaluate("localStorage.setItem('jg_lang','ru')"); pg.reload()
    pg.fill("#name", "Хост"); pg.evaluate("create()")
    pg.wait_for_selector("#mineOpen", state="visible")
    pg.click("#mineOpen")
    pg.fill("#mineName", "Мой Харьков"); pg.fill("#mineCards", CARDS)
    assert "4" in pg.text_content("#mineCount") and "минимум" in pg.text_content("#mineCount")
    pg.click("#mineForm button[onclick='mineSave()']")
    assert "минимум 5" in pg.text_content("#craftstatus"), pg.text_content("#craftstatus")
    pg.fill("#mineCards", CARDS + ", ХТЗ")
    pg.click("#mineForm button[onclick='mineSave()']")
    chip = pg.wait_for_selector("#minechips .chip.on")
    assert "Мой Харьков" in chip.text_content() and "5" in chip.text_content()
    os.makedirs(SHOTS, exist_ok=True); pg.screenshot(path=os.path.join(SHOTS, f"lobby_{w}.png"), full_page=True)
    # правка: открыть ✎, дописать карточку
    pg.click("#minechips [data-act='mineedit']")
    assert "Госпром" in pg.input_value("#mineCards")
    pg.fill("#mineCards", pg.input_value("#mineCards") + "\nСалтовка")
    pg.click("#mineForm button[onclick='mineSave()']")
    pg.wait_for_function("document.querySelector('#minechips .chip') && document.querySelector('#minechips .chip').textContent.includes('6')")
    # играем только своим набором: выключаем «Классику»
    pg.click("#presets .chip.on")
    pg.wait_for_function("!document.querySelector('#presets .chip.on')")
    for _ in range(2):
        pg.click("#botbtn")
    pg.wait_for_function("document.querySelectorAll('#players .pl, #players > *').length >= 3")
    pg.click("#startbtn")
    pg.wait_for_function("document.getElementById('rsub') && document.getElementById('rsub').textContent.length>0", timeout=8000)
    sub = pg.text_content("#rsub"); title = pg.evaluate("(document.querySelector('#game h2, #game .role-title, #spyRoleFace')||{}).textContent||''")
    assert "Мой Харьков" in sub, sub
    pg.screenshot(path=os.path.join(SHOTS, f"role_{w}.png"))
    sw = pg.evaluate("document.documentElement.scrollWidth"); assert sw <= w + 1, f"horizontal scroll {sw}>{w}"
    assert not errs, errs
    print(f"  ✅ {w}x{h}: набор сохранён, поправлен (6 карточек), раунд по своему набору: «{sub[:60]}»")
    br.close()


with sync_playwright() as pw:
    run(pw, 390, 844)
    run(pw, 1280, 800)
print("ИТОГ browser_spy_packs: OK")
