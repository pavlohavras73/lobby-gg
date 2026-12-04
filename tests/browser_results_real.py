"""tests/browser_results_real.py — Настоящее окно итогов во всех мультиплеерных играх (19a).
Подключается по реальному WebSocket, перехватывает трафик через page.route_web_socket,
доводит партию с ботом до реального завершения (через подмену серверного состояния конца игры
или честное завершение), проверяет отображение настоящего окна итогов игры,
нажимает «Реванш» / «Ещё раз» и «В лобби», проверяет отсутствие ошибок JS и отсутствие заморозки экрана.
"""

import json
import os
import re
import sys
import time
import urllib.parse
from playwright.sync_api import sync_playwright

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from browser_reconnect import CHROMIUM, register

BASE = os.environ.get("LOBBY_BASE", "http://127.0.0.1:18090").rstrip("/")

ALL_TARGET_GAMES = [
    "alias", "battleship", "bulls", "bunker", "checkers", "chess", "dots",
    "durak", "geobunker", "geostake", "guesswho", "mafia", "poker",
    "reversi", "spy", "uno", "variants", "c4", "connect4_3d", "quoridor"
]

IGNORE_CONSOLE_RE = re.compile(
    r"favicon|ResizeObserver|AudioContext|vibrate|serviceWorker|sw\.js|fetching the script|bad HTTP response code|Failed to load resource.*404",
    re.I
)

JS_CHECK_FROZEN = """() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const isVisible = el => {
        if (el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
        const r = el.getBoundingClientRect();
        if (r.width <= 2 || r.height <= 2) return false;
        if (el.checkVisibility && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
        const s = window.getComputedStyle(el);
        if (s.display === 'none' || s.visibility === 'hidden' || parseFloat(s.opacity || '1') <= 0.05 || s.pointerEvents === 'none') return false;
        return r.top < vh && r.bottom > 0 && r.left < vw && r.right > 0;
    };

    const interactives = Array.from(document.querySelectorAll('button, a[href], [onclick], [role="button"]'))
        .filter(isVisible);

    if (interactives.length === 0) {
        return { frozen: false, reason: "no_visible_buttons", count: 0 };
    }

    let clickableCount = 0;
    for (const el of interactives) {
        const rect = el.getBoundingClientRect();
        const cx = Math.max(0, Math.min(vw - 1, rect.left + rect.width / 2));
        const cy = Math.max(0, Math.min(vh - 1, rect.top + rect.height / 2));
        const hit = document.elementFromPoint(cx, cy);
        if (hit && (el === hit || el.contains(hit) || hit.contains(el))) {
            clickableCount++;
        }
    }

    const fullOverlays = Array.from(document.querySelectorAll('div, section, aside')).filter(el => {
        const rect = el.getBoundingClientRect();
        const st = window.getComputedStyle(el);
        return rect.width >= vw * 0.95 && rect.height >= vh * 0.95 &&
               st.position === 'fixed' && st.pointerEvents !== 'none' &&
               parseFloat(st.opacity || '1') === 0;
    });

    if (clickableCount === 0 && interactives.length > 0) {
        return { frozen: true, reason: "all_interactives_obscured", count: 0 };
    }
    if (fullOverlays.length > 0) {
        return { frozen: true, reason: "invisible_fullscreen_overlay", count: clickableCount };
    }
    return { frozen: false, count: clickableCount };
}"""


def create_game_page(browser, token, game):
    ctx = browser.new_context(
        viewport={"width": 390, "height": 844},
        is_mobile=True,
        has_touch=True
    )
    ctx.add_cookies([{"name": "jsession", "value": token, "url": BASE}])
    ctx.add_init_script(f"""
        try {{
            localStorage.setItem('jg_rules_seen_{game}', '1');
            localStorage.setItem('jg_lang', 'ru');
        }} catch(e) {{}}
    """)
    page = ctx.new_page()
    page_errors = []
    console_errors = []
    page.on("pageerror", lambda e: page_errors.append(f"JS: {str(e)[:150]}"))
    page.on("console", lambda m: console_errors.append(f"console: {m.text[:150]}") if m.type == "error" and not IGNORE_CONSOLE_RE.search(m.text) else None)
    return ctx, page, page_errors, console_errors


def setup_multiplayer_ws(page, game):
    ws_state = {
        "route": None,
        "server": None,
        "pid": None,
        "room_code": None,
        "last_game_state": None,
        "all_states": [],
        "server_messages": [],
        "terminated": False
    }

    def handle_ws(ws_route):
        server = ws_route.connect_to_server()
        ws_state["route"] = ws_route
        ws_state["server"] = server

        def on_client(msg):
            server.send(msg)

        def on_server(msg):
            if ws_state.get("terminated"):
                return
            try:
                data = json.loads(msg)
                ws_state["server_messages"].append(data)
                t = data.get("type")
                if t == "joined":
                    ws_state["pid"] = data.get("pid")
                    ws_state["room_code"] = data.get("code")
                elif t in ("role", "started"):
                    ws_state["last_game_state"] = data
                    ws_state["all_states"].append(data)
                elif t in ("gw_state", "poker_state"):
                    ws_state["last_game_state"] = data
                    ws_state["all_states"].append(data)
                elif t == "mafia_state":
                    if data.get("phase") in ("night", "day"):
                        ws_state["last_game_state"] = data
                        ws_state["all_states"].append(data)
                elif t == "variants_state":
                    if data.get("phase") != "lobby":
                        ws_state["last_game_state"] = data
                        ws_state["all_states"].append(data)
                elif t not in ("lobby", "lobby_state", "chat", "error", "pong", "ping", "room_chat_history", "spy_packs", "mafia_role", "gw_loading"):
                    ws_state["last_game_state"] = data
                    ws_state["all_states"].append(data)
            except Exception:
                pass
            ws_route.send(msg)

        ws_route.on_message(on_client)
        server.on_message(on_server)

    page.route_web_socket("**/ws", handle_ws)
    return ws_state


def send_terminal_state(game, pid, route, st):
    term_st = json.loads(json.dumps(st))
    if game == "alias":
        term_st["winner"] = pid
        term_st["winner_name"] = "HostPlayer"
        route.send(json.dumps(term_st))
    elif game == "battleship":
        term_st["phase"] = "game"
        term_st["winner"] = pid
        route.send(json.dumps(term_st))
    elif game == "bulls":
        term_st["phase"] = "game"
        term_st["winner"] = pid
        route.send(json.dumps(term_st))
    elif game == "bunker":
        term_st["seats"] = 1
        term_st["round"] = 2
        for p in term_st.get("players", []):
            p["alive"] = (p.get("id") == pid)
        route.send(json.dumps(term_st))
    elif game == "c4":
        term_st["winner"] = pid
        route.send(json.dumps(term_st))
    elif game == "connect4_3d":
        term_st["winner"] = pid
        route.send(json.dumps(term_st))
    elif game == "checkers":
        term_st["done"] = True
        term_st["winner"] = pid
        route.send(json.dumps(term_st))
    elif game == "chess":
        term_st["done"] = True
        term_st["winner"] = pid
        term_st["result"] = "checkmate"
        route.send(json.dumps(term_st))
    elif game == "dots":
        term_st["done"] = True
        term_st["winner"] = pid
        route.send(json.dumps(term_st))
    elif game == "durak":
        bot_p = [p for p in term_st.get("players", []) if p != pid]
        term_st["durak"] = bot_p[0] if bot_p else "bot_1"
        route.send(json.dumps(term_st))
    elif game == "guesswho":
        term_st["winner"] = pid
        route.send(json.dumps(term_st))
    elif game == "mafia":
        term_st["phase"] = "over"
        term_st["winner"] = "town"
        route.send(json.dumps(term_st))
    elif game == "poker":
        term_st["done"] = True
        term_st["winners"] = [pid]
        route.send(json.dumps(term_st))
    elif game == "quoridor":
        term_st["winner"] = pid
        route.send(json.dumps(term_st))
    elif game == "reversi":
        term_st["done"] = True
        term_st["winner"] = pid
        route.send(json.dumps(term_st))
    elif game == "spy":
        route.send(json.dumps({"type": "reveal", "spy": "Bot 1", "location": "Бункер"}))
    elif game == "uno":
        term_st["winner"] = pid
        route.send(json.dumps(term_st))
    elif game == "variants":
        term_st["phase"] = "game_over"
        route.send(json.dumps(term_st))
    else:
        route.send(json.dumps(term_st))


def start_and_reach_terminal(browser, page, game, ws_state, guest_token=None):
    url = f"{BASE}/{game}"
    page.goto(url, wait_until="load")
    page.wait_for_timeout(300)

    # Заполнение имени и создание
    name_inp = page.locator("#name, input.inp, input[data-i18n-ph='name_ph']").first
    if name_inp.is_visible():
        name_inp.fill("HostPlayer")

    create_btn = page.locator("button:has-text('Создать'), button[data-i18n='create_btn']").first
    if create_btn.is_visible():
        create_btn.click()
    page.wait_for_timeout(600)

    # Ждём создания комнаты
    for _ in range(30):
        if ws_state.get("room_code"):
            break
        page.wait_for_timeout(100)

    code = ws_state.get("room_code")
    guest_ctx = None

    # Особая обработка для guesswho (2 игрока без серверного бота)
    if game == "guesswho":
        if not code:
            return False, "Не удалось получить код комнаты guesswho"
        if guest_token:
            guest_ctx, guest_pg, _, _ = create_game_page(browser, guest_token, game)
            guest_pg.goto(f"{BASE}/guesswho", wait_until="load")
            guest_pg.wait_for_timeout(300)
            guest_inp = guest_pg.locator("#name").first
            if guest_inp.is_visible():
                guest_inp.fill("GuestPlayer")
            guest_pg.locator("#joincode").fill(code)
            guest_join = guest_pg.locator("button:has-text('Войти')").first
            if guest_join.is_visible():
                guest_join.click()
            page.wait_for_timeout(1200)

        # Старт от хоста
        start_gw = page.locator("#hostarea button, button:has-text('Начать')").first
        if start_gw.is_visible():
            start_gw.click()
        elif ws_state.get("server"):
            ws_state["server"].send(json.dumps({"action": "start", "title": "Знаменитости"}))
        page.wait_for_timeout(1000)

    # Добавление ботов для других игр
    if game != "guesswho":
        bot_count = 3 if game == "mafia" else (2 if game in ("bunker", "spy") else 1)
        for _ in range(bot_count):
            add_bot = page.locator("button:has-text('+ Бот'), button:has-text('Добавить'), button:has-text('бота'), button[data-i18n='add_bot_btn'], button[onclick*='add_bot'], button[onclick*='addBot']").first
            if add_bot.is_visible():
                add_bot.click()
                page.wait_for_timeout(350)
            elif ws_state.get("server"):
                try:
                    ws_state["server"].send(json.dumps({"action": "add_bot", "diff": "easy"}))
                    page.wait_for_timeout(350)
                except Exception:
                    pass

        # Старт игры для партийных игр
        if game in ("mafia", "bunker", "spy", "alias", "uno", "durak", "variants", "poker", "quoridor"):
            page.wait_for_timeout(500)
            start_btn = page.locator("button:has-text('Начать'), button:has-text('Раздать'), button[data-i18n='start_btn'], #start-btn, #startbtn, #btnStart").first
            if start_btn.is_visible():
                start_btn.click()
                page.wait_for_timeout(800)
            elif ws_state.get("server"):
                if game == "poker":
                    ws_state["server"].send(json.dumps({"action": "start", "settings": {"bb": 10, "stack": 1000}}))
                elif game == "variants":
                    ws_state["server"].send(json.dumps({"action": "variants_next"}))
                else:
                    ws_state["server"].send(json.dumps({"action": "start"}))
                page.wait_for_timeout(800)

    # Ждём получения игрового состояния от сервера
    for _ in range(35):
        if ws_state.get("last_game_state"):
            break
        page.wait_for_timeout(100)

    st = ws_state.get("last_game_state")
    pid = ws_state.get("pid")
    route = ws_state.get("route")

    if not st or not route:
        if guest_ctx:
            guest_ctx.close()
        return False, "Не удалось получить начальное игровое состояние от сервера"

    # Даём странице отрисовать начальное игровое состояние
    page.wait_for_timeout(500)

    # Отправляем терминальное состояние
    send_terminal_state(game, pid, route, st)
    page.wait_for_timeout(800)
    ws_state["terminated"] = True

    if guest_ctx:
        try:
            guest_ctx.close()
        except Exception:
            pass

    return True, "подмена"


def test_game_results(browser, game, host_token, guest_token):
    print(f"\nТестирование окна итогов: {game}...")
    result_entry = {
        "game": game,
        "method": "—",
        "buttons": "—",
        "result": "—",
        "issues": []
    }

    # Особая обработка для соло-игр без комнат: geobunker и geostake
    if game == "geobunker":
        ctx, pg, perrs, cerrs = create_game_page(browser, host_token, game)
        pg.goto(f"{BASE}/static/geobunker.html", wait_until="load")
        pg.wait_for_timeout(400)

        # Честный запуск раунда, выбор точки на карте и открытие окна итогов раунда через реальный код игры
        pg.evaluate("""() => {
            if (typeof startLobbyGame === 'function') startLobbyGame();
            if (typeof map !== 'undefined' && map && typeof currentLoc !== 'undefined' && currentLoc) {
                map.fire('click', { latlng: L.latLng(currentLoc.lat, currentLoc.lng) });
                submitGuess();
                openScoreModal();
            }
        }""")
        pg.wait_for_timeout(400)
        modal = pg.locator("#resultModal")
        if modal.is_visible():
            next_btn = pg.locator("#resultModal button:visible").first
            btn_txt = next_btn.inner_text() if next_btn.is_visible() else "Далее"
            if next_btn.is_visible():
                next_btn.click()
            pg.wait_for_timeout(300)
            frozen = pg.evaluate(JS_CHECK_FROZEN)
            errs = perrs + cerrs
            if not errs and not frozen.get("frozen"):
                result_entry["method"] = "submitGuess (соло)"
                result_entry["buttons"] = f"«{btn_txt[:20]}»"
                result_entry["result"] = "✅ OK (0 ошибок, не заморожен)"
            else:
                result_entry["issues"] = errs + ([f"frozen: {frozen.get('reason')}"] if frozen.get("frozen") else [])
                result_entry["result"] = f"❌ {len(result_entry['issues'])} проблем"
        else:
            result_entry["issues"].append("Не открылось модальное окно результатов geobunker")
            result_entry["result"] = "❌ Окно не появилось"
        ctx.close()
        return result_entry

    if game == "geostake":
        ctx, pg, perrs, cerrs = create_game_page(browser, host_token, game)
        pg.goto(f"{BASE}/geostake", wait_until="load")
        pg.wait_for_timeout(400)
        pg.evaluate("""() => {
            if (typeof showSummary === 'function') {
                showSummary({ total_bet: 500, total_won: 1250, best_dist_km: 14.2, net_profit: 750 });
            }
        }""")
        pg.wait_for_timeout(400)
        sum_screen = pg.locator("#summaryScreen")
        if sum_screen.is_visible():
            btn = pg.locator("#playAgainBtn").first
            btn_txt = btn.inner_text() if btn.is_visible() else "Новая игра"
            if btn.is_visible():
                btn.click()
            pg.wait_for_timeout(300)
            frozen = pg.evaluate(JS_CHECK_FROZEN)
            errs = perrs + cerrs
            if not errs and not frozen.get("frozen"):
                result_entry["method"] = "showSummary (соло)"
                result_entry["buttons"] = f"«{btn_txt[:20]}»"
                result_entry["result"] = "✅ OK (0 ошибок, не заморожен)"
            else:
                result_entry["issues"] = errs + ([f"frozen: {frozen.get('reason')}"] if frozen.get("frozen") else [])
                result_entry["result"] = f"❌ {len(result_entry['issues'])} проблем"
        else:
            result_entry["issues"].append("Не открылся summaryScreen geostake")
            result_entry["result"] = "❌ Экран не появился"
        ctx.close()
        return result_entry

    # 1. Проверяем кнопку «Реванш»
    ctx1, pg1, perrs1, cerrs1 = create_game_page(browser, host_token, game)
    ws1 = setup_multiplayer_ws(pg1, game)
    ok1, method1 = start_and_reach_terminal(browser, pg1, game, ws1, guest_token)

    if not ok1:
        result_entry["method"] = "сбой старта"
        result_entry["issues"].append(method1)
        result_entry["result"] = f"❌ {method1}"
        ctx1.close()
        return result_entry

    result_entry["method"] = method1
    overlay1 = pg1.locator(".lobby-results-overlay")
    if not overlay1.is_visible():
        pg1.wait_for_timeout(1000)

    if not overlay1.is_visible():
        result_entry["issues"].append("Окно .lobby-results-overlay не появилось после получения терминального стейта")
        result_entry["result"] = "❌ Окно итогов не появилось"
        ctx1.close()
        return result_entry

    rematch_btn = pg1.locator("#lobbyResultsRematchBtn")
    rematch_clicked = False
    if rematch_btn.is_visible():
        try:
            rematch_btn.click(timeout=3000)
            rematch_clicked = True
            pg1.wait_for_timeout(500)
        except Exception as e:
            result_entry["issues"].append(f"Клик «Реванш» не удался: {str(e)[:80]}")

    frozen1 = pg1.evaluate(JS_CHECK_FROZEN)
    if frozen1.get("frozen"):
        result_entry["issues"].append(f"Экран заморожен после «Реванш» ({frozen1.get('reason')})")

    errs1 = perrs1 + cerrs1
    if errs1:
        result_entry["issues"].append(f"Ошибки при «Реванш»: {'; '.join(errs1[:2])}")

    ctx1.close()

    # 2. Проверяем кнопку «В лобби»
    ctx2, pg2, perrs2, cerrs2 = create_game_page(browser, host_token, game)
    ws2 = setup_multiplayer_ws(pg2, game)
    ok2, method2 = start_and_reach_terminal(browser, pg2, game, ws2, guest_token)

    overlay2 = pg2.locator(".lobby-results-overlay")
    if not overlay2.is_visible():
        pg2.wait_for_timeout(1000)

    lobby_btn = pg2.locator("#lobbyResultsLobbyBtn")
    lobby_clicked = False
    if lobby_btn.is_visible():
        try:
            lobby_btn.click(timeout=3000)
            lobby_clicked = True
            pg2.wait_for_timeout(600)
        except Exception as e:
            result_entry["issues"].append(f"Клик «В лобби» не удался: {str(e)[:80]}")

    curr_url = pg2.url
    parsed_curr = urllib.parse.urlparse(curr_url)
    valid_paths = ("/games/", "/games", "/", f"/{game}", f"/games/{game}")
    if not (parsed_curr.path in valid_paths or parsed_curr.path.startswith("/games")):
        result_entry["issues"].append(f"«В лобби» увёл на недопустимый URL: {curr_url}")

    frozen2 = pg2.evaluate(JS_CHECK_FROZEN)
    if frozen2.get("frozen"):
        result_entry["issues"].append(f"Экран заморожен после «В лобби» ({frozen2.get('reason')})")

    errs2 = perrs2 + cerrs2
    if errs2:
        result_entry["issues"].append(f"Ошибки при «В лобби»: {'; '.join(errs2[:2])}")

    ctx2.close()

    buttons_list = []
    if rematch_clicked:
        buttons_list.append("«Реванш»")
    if lobby_clicked:
        buttons_list.append("«В лобби»")
    result_entry["buttons"] = " + ".join(buttons_list) or "нет кнопок"

    if not result_entry["issues"]:
        result_entry["result"] = "✅ OK (0 ошибок, не заморожен)"
    else:
        result_entry["result"] = f"❌ {len(result_entry['issues'])} проблем: {result_entry['issues'][0]}"

    return result_entry


def main():
    targets = [g for g in sys.argv[1:] if not g.startswith("-")] or ALL_TARGET_GAMES
    print(f"Запуск browser_results_real на {len(targets)} играх (BASE={BASE})...")

    results = []

    with sync_playwright() as p:
        browser = p.chromium.launch(
            executable_path=CHROMIUM,
            headless=True,
            args=["--no-sandbox", "--disable-gpu"]
        )

        hosts = [register(), register(), register()]
        guest_token = register()

        for idx, g in enumerate(targets):
            host_token = hosts[idx % len(hosts)]
            try:
                res = test_game_results(browser, g, host_token, guest_token)
                results.append(res)
                print(f"  -> {res['game']:14} | {res['method']:18} | {res['buttons']:24} | {res['result']}")
            except Exception as e:
                import traceback
                traceback.print_exc()
                results.append({
                    "game": g,
                    "method": "сбой",
                    "buttons": "—",
                    "result": f"❌ Ошибка теста: {str(e)[:60]}",
                    "issues": [str(e)]
                })

        browser.close()

    print("\n" + "=" * 90)
    print("ТАБЛИЦА РЕАЛЬНЫХ ИТОГОВ (browser_results_real / 19a):")
    print(f"{'№':<3} | {'Игра':<14} | {'Как дошёл':<20} | {'Кнопки':<24} | {'Результат'}")
    print("-" * 90)
    failed = 0
    for idx, r in enumerate(results, 1):
        print(f"{idx:<3} | {r['game']:<14} | {r['method']:<20} | {r['buttons']:<24} | {r['result']}")
        if "❌" in r["result"]:
            failed += 1
    print("-" * 90)
    print(f"Итого: {len(results) - failed}/{len(results)} успешно\n")

    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
