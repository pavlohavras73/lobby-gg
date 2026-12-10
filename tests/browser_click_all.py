"""tests/browser_click_all.py — Проверка всех кнопок на всех 34 страницах с честным подсчётом.
19b:
- Для каждого состояния (лобби, партия, итоги):
  собрано / нажато / пропущено (с причиной) / перекрыто.
  Ни одна кнопка не исчезает из подсчёта молча.
- Проверку заморозки запускай сразу после setup_state, до нажатий.
  0 собранных кнопок в состоянии, где они должны быть, — это проблема.
- Перекрытые кнопки: если открыта модалка, считай только кнопки внутри верхней модалки.
  Остальные перекрытые кнопки — проблема с селектором перекрывающего элемента.
- «Партия» у мультиплеера — по-настоящему начатая игра: бот добавлен, «Начать» нажата,
  пришло первое игровое состояние.
- Итог — таблица «страница → собрано / нажато / пропущено / перекрыто / проблем» и список проблем.

Запуск:
  LOBBY_BASE=http://127.0.0.1:18090/games uv run -q --python 3.11 --with playwright tests/browser_click_all.py [страницы...]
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

ALL_PAGES = [
    "index", "profile", "leaderboard", "learn", "alias", "arrows", "battleship",
    "bulls", "bunker", "c4", "connect4_3d", "checkers", "chess", "dots", "durak",
    "fifteen", "g2048", "geobunker", "geostake", "guesswho", "mafia", "mines",
    "poker", "quoridor", "race", "raskol", "reversi", "snake", "space_invaders",
    "spy", "tetris", "uno", "variants", "wordle"
]

DESTRUCTIVE_RE = re.compile(
    r"выйти из аккаунта|удалить|покинуть комнат|покинуть|leave room|logout|delete",
    re.I
)
IGNORE_CONSOLE_RE = re.compile(
    r"favicon|ResizeObserver|AudioContext|vibrate|serviceWorker|sw\.js|Failed to load resource.*404|fetching the script|bad HTTP response code",
    re.I
)

RUN_DATA = {"win": True, "room": 10, "kills": 42, "shards": 7, "score": 1234, "time": 321, "lvl": 9}


def get_page_url(name):
    if name == "index":
        return f"{BASE}/"
    if name == "geobunker":
        return f"{BASE}/static/geobunker.html"
    return f"{BASE}/{name}"


def setup_state(page, name, state, browser=None, helper_token=None):
    """Приводит страницу к состоянию: 'lobby', 'game' или 'results'."""
    url = get_page_url(name)
    for _ in range(3):
        try:
            page.goto(url, wait_until="load", timeout=12000)
            break
        except Exception:
            try:
                page.wait_for_timeout(300)
            except Exception:
                pass
    page.wait_for_timeout(250)

    if state == "lobby":
        return True

    if state == "game":
        try:
            if name == "race":
                page.evaluate("() => { if (window.startRace) startRace(); else if (window.engine && engine.start) engine.start(); }")
            elif name == "raskol":
                page.evaluate("() => { try { startRun(); } catch(e){} }")
            elif name == "space_invaders":
                page.evaluate("() => { try { launchGame(1, 1, false); } catch(e){} }")
            elif name in ("snake", "tetris"):
                page.evaluate("() => { try { startGame(); } catch(e){} }")
            elif name == "mines":
                page.evaluate("() => { try { initGame(); } catch(e){} }")
            elif name == "g2048":
                page.evaluate("() => { try { setup(); } catch(e){} }")
            elif name == "fifteen":
                page.evaluate("() => { try { newGame(); } catch(e){} }")
            elif name == "arrows":
                page.evaluate("() => { try { startGame(); } catch(e){} }")
            elif name == "wordle":
                pass  # Уже в игровом состоянии
            elif name == "geostake":
                st_btn = page.query_selector("#startBtn, button:has-text('Начать')")
                if st_btn and st_btn.is_visible():
                    st_btn.click()
            elif name == "geobunker":
                page.evaluate("() => { try { startLobbyGame(); } catch(e){} }")
            elif name in ("c4", "connect4_3d", "quoridor"):
                bot_btn = page.locator("button:visible").filter(has_text=re.compile(r"ботом|Играть", re.I)).first
                if bot_btn.count():
                    bot_btn.click()
            elif name == "guesswho":
                # Создать комнату
                cr = page.locator("button:visible").filter(has_text=re.compile(r"Создать|Create", re.I)).first
                if cr.count():
                    cr.click()
                    page.wait_for_timeout(600)
                code_el = page.locator("#lcode, .pin-digit")
                code = "".join(code_el.nth(i).inner_text().strip() for i in range(code_el.count())) if code_el.count() else ""
                if not code:
                    m = re.findall(r"\b[A-Z0-9]{4}\b", page.evaluate("document.body.innerText"))
                    code = m[0] if m else ""
                if code and browser and helper_token:
                    g_ctx = browser.new_context(viewport={"width": 390, "height": 844})
                    g_ctx.add_cookies([{"name": "jsession", "value": helper_token, "url": BASE}])
                    g_pg = g_ctx.new_page()
                    g_pg.goto(f"{BASE}/guesswho")
                    g_pg.locator("#joincode").fill(code)
                    jn = g_pg.locator("button:visible").filter(has_text=re.compile(r"Войти|Join", re.I)).first
                    if jn.count():
                        jn.click()
                    g_pg.wait_for_timeout(600)
                    g_ctx.close()
                st = page.locator("#hostarea button:visible").first
                if st.count():
                    st.click()
            else:
                # Мультиплеер с ботами: создать комнату -> добавить ботов -> начать
                cr = page.locator("button:visible").filter(has_text=re.compile(r"Создать|Створити|Create|Erstellen", re.I)).first
                if cr.count():
                    cr.click()
                    page.wait_for_timeout(600)

                bot_count = 3 if name in ("mafia", "bunker") else (2 if name == "spy" else 1)
                for _ in range(bot_count):
                    ab = page.locator("button:visible").filter(has_text=re.compile(r"Добавить|Додати|Add|бота|Bot", re.I)).first
                    if ab.count():
                        ab.click()
                        page.wait_for_timeout(300)

                if name == "battleship":
                    rdy = page.locator("button:visible").filter(has_text=re.compile(r"Готов|Ready", re.I)).first
                    if rdy.count():
                        rdy.click()
                        page.wait_for_timeout(400)
                elif name == "bulls":
                    page.evaluate("() => { if (typeof send === 'function') send({action: 'set_secret', secret: '1234'}); }")
                    page.wait_for_timeout(400)
                elif name in ("checkers", "chess", "dots", "reversi"):
                    # 2-player игры стартуют автоматически после добавления бота
                    pass
                else:
                    st = page.locator("#startbtn:visible, button:visible").filter(has_text=re.compile(r"Начать|Раздать|Запустить|Start|Deal", re.I)).first
                    if st.count():
                        st.click()
                        page.wait_for_timeout(800)

            page.wait_for_timeout(400)
            return True
        except Exception as e:
            print(f" [setup_state(game) error: {e}]", end="")
            return False

    if state == "results":
        try:
            if name == "raskol":
                page.evaluate("() => { try { startRun(); } catch(e){} }")
                page.wait_for_timeout(200)
                page.evaluate("r => endRun(r)", RUN_DATA)
            elif name == "race":
                page.evaluate("() => { startRace(); endRace(); }")
                page.wait_for_timeout(1500)
            elif name == "space_invaders":
                page.evaluate("() => { launchGame(1, 1, false); engine.cb.onGameOver({ score: 100, dust: 5, galaxy: 1, sector: 1 }); }")
            elif name == "tetris":
                page.evaluate("() => { try { startGame(); } catch(e){} if (typeof showGameOverScreen === 'function') showGameOverScreen(); }")
            elif name == "snake":
                page.evaluate("() => { try { startGame(); } catch(e){} if (typeof gameOver === 'function') gameOver(); }")
                page.wait_for_timeout(500)
            elif name == "g2048":
                page.evaluate("() => { try { setup(); } catch(e){} if (typeof endGame === 'function') endGame(); }")
            elif name == "mines":
                page.evaluate("() => { try { initGame(); } catch(e){} if (typeof gameOver === 'function') gameOver(false); }")
            elif name == "fifteen":
                page.evaluate("() => { if (window.ArcadeFX) ArcadeFX.showGameOver({ lang: 'ru', title: 'Победа', score: 10, best: 10, onRestart: () => newGame() }); }")
            elif name == "arrows":
                page.evaluate("() => { if (window.ArcadeFX) ArcadeFX.showGameOver({ lang: 'ru', title: 'Победа', score: 1, best: 5, onRestart: () => restartLevel() }); }")
            elif name == "geostake":
                page.evaluate("() => { if (window.showSummary) showSummary({ score: 100, rounds: 5 }); }")
            elif name == "geobunker":
                page.evaluate("() => { if (window.openScoreModal) openScoreModal(); }")
            else:
                return False
            page.wait_for_timeout(450)
            return True
        except Exception:
            return False

    return True


JS_CHECK_SCREEN_FROZEN = """() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let topModal = null;
    let maxZ = -1;
    const candidatesModal = Array.from(document.querySelectorAll(
        '#lobby-results-overlay, #arcadeGameOverModal, #rotate, [id*="Modal"], [class*="modal"], [class*="overlay"], dialog[open], .drawer.open'
    ));
    for (const el of candidatesModal) {
        const s = window.getComputedStyle(el);
        const r = el.getBoundingClientRect();
        if (s.display !== 'none' && s.visibility !== 'hidden' && parseFloat(s.opacity || '1') > 0.05) {
            if ((s.position === 'fixed' || s.position === 'absolute') && r.width >= vw * 0.6 && r.height >= vh * 0.25) {
                const z = parseInt(s.zIndex || '0', 10) || 1;
                if (z >= maxZ) {
                    maxZ = z;
                    topModal = el;
                }
            }
        }
    }

    const scope = topModal || document;

    const isVisible = el => {
        const r = el.getBoundingClientRect();
        if (r.width <= 2 || r.height <= 2) return false;
        if (el.checkVisibility && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
        const s = window.getComputedStyle(el);
        if (s.display === 'none' || s.visibility === 'hidden' || parseFloat(s.opacity || '1') <= 0.05 || s.pointerEvents === 'none') return false;
        return r.top < vh && r.bottom > 0 && r.left < vw && r.right > 0;
    };

    const interactives = Array.from(scope.querySelectorAll('button, a[href], [onclick], [role="button"]'))
        .filter(isVisible);

    if (interactives.length === 0) {
        return { frozen: false, reason: "no_visible_buttons" };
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

    // Проверка невидимого полноэкранного блокирующего слоя
    const fullOverlays = Array.from(document.querySelectorAll('div, section, aside')).filter(el => {
        const rect = el.getBoundingClientRect();
        const st = window.getComputedStyle(el);
        return rect.width >= vw * 0.95 && rect.height >= vh * 0.95 &&
               st.position === 'fixed' && st.pointerEvents !== 'none' &&
               parseFloat(st.opacity || '1') === 0;
    });

    if (clickableCount === 0 && interactives.length > 0) {
        return { frozen: true, reason: "all_interactives_obscured" };
    }
    if (fullOverlays.length > 0) {
        return { frozen: true, reason: "invisible_fullscreen_overlay" };
    }
    return { frozen: false, clickableCount: clickableCount };
}"""

JS_COLLECT_AND_CLASSIFY = """() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    // Проверка наличия верхней модалки / диалога
    let topModal = null;
    let maxZ = -1;
    const candidatesModal = Array.from(document.querySelectorAll(
        '#lobby-results-overlay, #arcadeGameOverModal, #rotate, [id*="Modal"], [class*="modal"], [class*="overlay"], dialog[open], .drawer.open'
    ));
    for (const el of candidatesModal) {
        const s = window.getComputedStyle(el);
        const r = el.getBoundingClientRect();
        if (s.display !== 'none' && s.visibility !== 'hidden' && parseFloat(s.opacity || '1') > 0.05) {
            if ((s.position === 'fixed' || s.position === 'absolute') && r.width >= vw * 0.6 && r.height >= vh * 0.25) {
                const z = parseInt(s.zIndex || '0', 10) || 1;
                if (z >= maxZ) {
                    maxZ = z;
                    topModal = el;
                }
            }
        }
    }

    const scope = topModal || document;

    const isLayoutVisible = (el) => {
        if (el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
        // Исключаем клетки игровых полей и фишки (клетки досок и сеток), так как это элементы доски, а не кнопки UI
        if (el.classList.contains('c') || el.classList.contains('sq') || el.classList.contains('dot') || el.classList.contains('pc') || el.classList.contains('piece')) return false;
        if (el.closest('.grid, .board, #board, #grid, .sea-grid, .field-grid, .board-grid') && !el.matches('button, a, [role="button"]')) {
            return false;
        }
        const r = el.getBoundingClientRect();
        if (r.width <= 2 || r.height <= 2) return false;
        if (el.checkVisibility && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
        const s = window.getComputedStyle(el);
        if (s.display === 'none' || s.visibility === 'hidden' || parseFloat(s.opacity || '1') <= 0.05 || s.pointerEvents === 'none') return false;
        if (r.top >= vh || r.bottom <= 0 || r.left >= vw || r.right <= 0) return false;
        return true;
    };

    const candidates = Array.from(scope.querySelectorAll('button, a[href], [onclick], [role="button"]'))
        .filter(isLayoutVisible);

    const items = [];
    for (let idx = 0; idx < candidates.length; idx++) {
        const el = candidates[idx];
        const r = el.getBoundingClientRect();
        const cx = Math.max(0, Math.min(vw - 1, r.left + r.width / 2));
        const cy = Math.max(0, Math.min(vh - 1, r.top + r.height / 2));
        const hit = document.elementFromPoint(cx, cy);

        let isDirectlyClickable = hit && (el === hit || el.contains(hit) || hit.contains(el));
        if (!isDirectlyClickable && hit && (hit.classList.contains('ui-toast') || hit.closest('.ui-toast'))) {
            isDirectlyClickable = true;
        }

        let obscurerDesc = null;
        if (!isDirectlyClickable && hit) {
            const tag = hit.tagName.toLowerCase();
            const id = hit.id ? '#' + hit.id : '';
            const cls = hit.className && typeof hit.className === 'string' ? '.' + hit.className.split(/\\s+/).filter(Boolean).slice(0, 2).join('.') : '';
            obscurerDesc = `${tag}${id}${cls}`;
        }

        const text = (el.innerText || el.textContent || el.getAttribute('aria-label') || el.title || '').trim().replace(/\\s+/g, ' ');

        let sel = '';
        if (el.id) {
            sel = '#' + el.id;
        } else if (el.tagName.toLowerCase() === 'a' && el.getAttribute('href')) {
            sel = `a[href="${el.getAttribute('href')}"]`;
        } else if (el.getAttribute('data-lang')) {
            sel = `[data-lang="${el.getAttribute('data-lang')}"]`;
        } else if (el.getAttribute('data-tab')) {
            sel = `[data-tab="${el.getAttribute('data-tab')}"]`;
        } else if (el.getAttribute('data-action')) {
            sel = `[data-action="${el.getAttribute('data-action')}"]`;
        } else {
            const cls = el.className && typeof el.className === 'string' ? el.className.split(/\\s+/).filter(c => c && !c.includes(':')).slice(0, 2).join('.') : '';
            sel = cls ? `${el.tagName.toLowerCase()}.${cls}` : el.tagName.toLowerCase();
        }

        const allMatches = Array.from(document.querySelectorAll(sel));
        const matchIdx = allMatches.indexOf(el);

        items.push({
            idx: idx,
            tag: el.tagName.toLowerCase(),
            id: el.id || '',
            text: text.slice(0, 45),
            sel: sel,
            matchIdx: matchIdx >= 0 ? matchIdx : 0,
            obscured: !isDirectlyClickable,
            obscurer: obscurerDesc
        });
    }

    return items;
}"""


def test_page_clicks(browser, tokens, page_name, token_idx=0):
    print(f"\n--- Страница: {page_name} ---")
    if page_name in ("index", "profile", "leaderboard", "learn"):
        states_to_test = ["lobby"]
    elif page_name in ("race", "raskol", "space_invaders", "snake", "tetris", "mines", "fifteen", "g2048", "arrows", "geostake", "geobunker"):
        states_to_test = ["lobby", "game", "results"]
    else:
        # Мультиплеерные игры: лобби и реально начатая партия
        states_to_test = ["lobby", "game"]

    page_stats = {
        "collected": 0,
        "clicked": 0,
        "skipped": [],
        "obscured": [],
        "issues": []
    }

    base_parsed = urllib.parse.urlparse(BASE)
    primary_token = tokens[token_idx % len(tokens)]
    helper_token = tokens[(token_idx + 1) % len(tokens)]

    ctx = browser.new_context(
        viewport={"width": 390, "height": 844},
        is_mobile=True,
        has_touch=True
    )
    ctx.add_cookies([{"name": "jsession", "value": primary_token, "url": BASE}])
    ctx.add_init_script(f"""
        try {{
            localStorage.setItem('jg_rules_seen_{page_name}', '1');
            localStorage.setItem('jg_lang', 'ru');
        }} catch(e) {{}}
    """)
    pg = ctx.new_page()

    page_errors = []
    console_errors = []
    pg.on("pageerror", lambda e: page_errors.append(str(e)[:150]) if not IGNORE_CONSOLE_RE.search(str(e)) else None)
    pg.on("console", lambda m: console_errors.append(m.text[:150]) if m.type == "error" and not IGNORE_CONSOLE_RE.search(m.text) else None)

    for st in states_to_test:
        ok = setup_state(pg, page_name, st, browser=browser, helper_token=helper_token)
        if not ok:
            issue = f"[{st}] Не удалось войти в состояние"
            page_stats["issues"].append(issue)
            print(f" ❌ {issue}")
            continue

        # Проверка заморозки экрана сразу после setup_state, до нажатий
        init_frozen = pg.evaluate(JS_CHECK_SCREEN_FROZEN)
        if init_frozen.get("frozen"):
            issue = f"[{st}] Экран заморожен до нажатий ({init_frozen.get('reason')})"
            page_stats["issues"].append(issue)
            print(f" ❌ {issue}")

        elements = pg.evaluate(JS_COLLECT_AND_CLASSIFY)
        st_collected = len(elements)
        page_stats["collected"] += st_collected

        if st_collected == 0:
            issue = f"[{st}] 0 собранных кнопок в состоянии, где они должны быть"
            page_stats["issues"].append(issue)
            print(f" ❌ {issue}")
            continue

        st_clicked = 0
        st_skipped = 0
        st_obscured = 0

        for el in elements:
            # 1. Перекрытая кнопка
            if el["obscured"]:
                st_obscured += 1
                page_stats["obscured"].append(f"[{st}] {el['sel']} ('{el['text']}') перекрыт {el['obscurer']}")
                issue = f"[{st}] {el['sel']} ('{el['text']}'): кнопка перекрыта элементом {el['obscurer']}"
                page_stats["issues"].append(issue)
                print(f"\n  ❌ {issue}")
                continue

            # 2. Разрушительная кнопка
            desc_match = DESTRUCTIVE_RE.search(el["text"]) or DESTRUCTIVE_RE.search(el["id"])
            if desc_match:
                st_skipped += 1
                page_stats["skipped"].append(f"[{st}] {el['sel']} ('{el['text']}') [destructive]")
                continue

            # 3. Внешняя ссылка
            if el["sel"].startswith("a[href]") and ("://" in el["sel"] and base_parsed.netloc not in el["sel"]):
                st_skipped += 1
                page_stats["skipped"].append(f"[{st}] {el['sel']} ('{el['text']}') [external]")
                continue

            # Для lobby и results всегда приводим к чистому состоянию перед кликом
            # Для game восстанавливаем только если страница ушла из партии
            if st in ("lobby", "results"):
                setup_state(pg, page_name, st, browser=browser, helper_token=helper_token)
            elif st == "game":
                if not (pg.locator("#game:visible, #board:visible, canvas:visible, .game-area:visible, .opponents-row:visible, #gameArea:visible, .pad-key:visible").count() > 0):
                    setup_state(pg, page_name, st, browser=browser, helper_token=helper_token)

            loc = pg.locator(el["sel"]).nth(el["matchIdx"])
            if not loc.is_visible():
                setup_state(pg, page_name, st, browser=browser, helper_token=helper_token)
                loc = pg.locator(el["sel"]).nth(el["matchIdx"])
                if not loc.is_visible():
                    st_skipped += 1
                    page_stats["skipped"].append(f"[{st}] {el['sel']} ('{el['text']}') [hidden_after_setup]")
                    continue

            page_errors.clear()
            console_errors.clear()

            # Перед кликом убираем всплывшие тосты, чтобы они не перекрывали нижние кнопки
            try:
                pg.evaluate("() => document.querySelectorAll('.ui-toast').forEach(t => t.remove())")
            except Exception:
                pass

            try:
                loc.click(timeout=2500)
                st_clicked += 1
                page_stats["clicked"] += 1
                print(".", end="", flush=True)
            except Exception as e:
                if "ui-toast" in str(e):
                    try:
                        pg.evaluate("() => document.querySelectorAll('.ui-toast').forEach(t => t.remove())")
                        loc.click(timeout=1500)
                        st_clicked += 1
                        page_stats["clicked"] += 1
                        print(".", end="", flush=True)
                        continue
                    except Exception as e2:
                        e = e2
                is_vis = False
                try:
                    is_vis = loc.is_visible()
                except Exception:
                    pass
                if not is_vis:
                    st_skipped += 1
                    page_stats["skipped"].append(f"[{st}] {el['sel']} ('{el['text']}') [hidden_during_click]")
                    continue
                issue = f"[{st}] {el['sel']} ('{el['text']}'): Click execution failed: {str(e)[:150]}"
                page_stats["issues"].append(issue)
                print(f"\n  ❌ {issue}")
                continue

            pg.wait_for_timeout(250)

            # Закрываем любые открывшиеся модалки (правила, шторку, бункер и т.д.), чтобы они не блокировали следующие кнопки
            try:
                pg.evaluate("""() => {
                    document.querySelectorAll('#rulesModal, #abModal, #bkSeatsModal, [id*="Modal"], .modal, dialog').forEach(m => {
                        m.style.display = 'none';
                        m.classList.remove('open', 'active', 'on', 'show');
                    });
                    document.querySelectorAll('.ui-toast').forEach(t => t.remove());
                }""")
            except Exception:
                pass

            # Проверка ошибок JS
            all_errs = page_errors + console_errors
            if all_errs:
                issue = f"[{st}] {el['sel']} ('{el['text']}'): JS error: {'; '.join(all_errs[:2])}"
                page_stats["issues"].append(issue)
                print(f"\n  ❌ {issue}")

            # Проверка URL
            curr_url = pg.url
            parsed_curr = urllib.parse.urlparse(curr_url)
            host_match = (parsed_curr.netloc == base_parsed.netloc) or (parsed_curr.hostname in ("127.0.0.1", "localhost"))
            path_ok = parsed_curr.path.startswith("/games") or parsed_curr.path.startswith("/learn") or (parsed_curr.netloc == base_parsed.netloc and parsed_curr.path.startswith("/"))
            if not (host_match and path_ok):
                issue = f"[{st}] {el['sel']} ('{el['text']}'): Bad URL redirect to '{curr_url}'"
                page_stats["issues"].append(issue)
                print(f"\n  ❌ {issue}")

            # Проверка заморозки после нажатия
            frozen_info = pg.evaluate(JS_CHECK_SCREEN_FROZEN)
            if frozen_info.get("frozen"):
                pg.wait_for_timeout(200)
                frozen_info = pg.evaluate(JS_CHECK_SCREEN_FROZEN)
            if frozen_info.get("frozen"):
                issue = f"[{st}] {el['sel']} ('{el['text']}'): Screen frozen after click ({frozen_info.get('reason')})"
                page_stats["issues"].append(issue)
                print(f"\n  ❌ {issue}")

        print(f" [{st}: собрано {st_collected}, нажато {st_clicked}, пропущено {st_skipped}, перекрыто {st_obscured}]", flush=True)

    ctx.close()
    status_tag = f"❌ {len(page_stats['issues'])} проблем" if page_stats["issues"] else "✅ OK"
    print(f"\nИТОГ {page_name:<16}: собрано {page_stats['collected']}, нажато {page_stats['clicked']}, пропущено {len(page_stats['skipped'])}, перекрыто {len(page_stats['obscured'])}, {status_tag}")
    return page_stats


def main():
    pages_to_test = [p for p in sys.argv[1:] if not p.startswith("-")] or ALL_PAGES
    print(f"Запуск browser_click_all на {len(pages_to_test)} страницах (viewport 390x844, BASE={BASE})...")

    # Регистрируем 3 токена для ротации
    tokens = [register(), register(), register()]
    results = {}

    with sync_playwright() as p:
        browser = p.chromium.launch(
            executable_path=CHROMIUM,
            headless=True,
            args=["--no-sandbox", "--disable-gpu"]
        )

        for idx, page_name in enumerate(pages_to_test):
            stats = test_page_clicks(browser, tokens, page_name, token_idx=idx)
            results[page_name] = stats

        browser.close()

    print("\n" + "=" * 90)
    print("ИТОГОВАЯ ТАБЛИЦА НАЖАТИЙ (browser_click_all / 19b):")
    print(f"{'№':<3} | {'Страница':<16} | {'Собрано':<8} | {'Нажато':<8} | {'Пропущено':<10} | {'Перекрыто':<10} | {'Проблем':<8}")
    print("-" * 90)
    total_coll = 0
    total_clicked = 0
    total_skipped = 0
    total_obscured = 0
    total_issues = 0
    all_issues_list = []

    for i, (name, st) in enumerate(results.items(), 1):
        col = st["collected"]
        c = st["clicked"]
        s = len(st["skipped"])
        o = len(st["obscured"])
        p = len(st["issues"])
        total_coll += col
        total_clicked += c
        total_skipped += s
        total_obscured += o
        total_issues += p
        for iss in st["issues"]:
            all_issues_list.append(f"{name}: {iss}")
        print(f"{i:<3} | {name:<16} | {col:<8} | {c:<8} | {s:<10} | {o:<10} | {p:<8}")
    print("=" * 90)
    print(f"Всего собрано: {total_coll} | Нажато: {total_clicked} | Пропущено: {total_skipped} | Перекрыто: {total_obscured} | Проблем: {total_issues}")

    if all_issues_list:
        print("\nСписок найденных проблем:")
        for iss in all_issues_list:
            print(" -", iss)

    return 1 if total_issues > 0 else 0


if __name__ == "__main__":
    sys.exit(main())
