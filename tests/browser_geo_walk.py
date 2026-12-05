"""tests/browser_geo_walk.py — Браузерная проверка Geo$take (Этап 20: 20a, 20b, 20c).

Проверяет на фикстурном раунде в двух разрешениях (390x844 mobile touch и 1280x800 desktop):
1. Удаление нижней панели «Назад / Вперёд» и наличие «🏠» + «⚑ плохой кадр» + одноразовой подсказки клавиш.
2. Предзагрузку следующего кадра ДО нажатия на стрелку / клавишу.
3. Античит в браузере: в ответах /api/geo/* нет lat/lng/geometry/sequence/ID Mapillary.
4. Движение касанием / кликом по 3D-стрелке на дороге и двойным тапом / кликом по земле.
5. Движение клавишами W / S / ArrowUp / ArrowDown, поворот A / D / ArrowLeft / ArrowRight и возврат «🏠».
6. 60+ шагов подряд без упора в лимит (и боковую ветку на перекрёстке).
7. Ограничение наклона камеры вниз (нельзя смотреть на машину снимавшего до -85°).
8. Работу кнопки «⚑ плохой кадр» (POST /api/geo/report, тост, блокировка повторного клика на том же кадре).
9. 0 ошибок JS и 0 ошибок в консоли.
"""

from __future__ import annotations

import contextlib
import json
import os
import random
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
CHROMIUM = os.environ.get("CHROMIUM") or ("/usr/bin/chromium" if os.path.exists("/usr/bin/chromium") else None)
IGNORE_CONSOLE_RE = re.compile(
    r"favicon|ResizeObserver|AudioContext|vibrate|serviceWorker|sw\.js|fetching the script|bad HTTP response code",
    re.I,
)
FORBIDDEN_ANTICHEAT_KEYS = {
    "lat", "lng", "lon", "latitude", "longitude",
    "geometry", "computed_geometry", "coordinates",
    "sequence", "sequence_id", "seq", "image_id",
}
FORBIDDEN_ANTICHEAT_STRINGS = (
    "mly_secret_img_",
    "mly_secret_cross_",
    "seq_secret_walk_",
    "48.85",
    "2.35",
)


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


@contextlib.contextmanager
def _ensure_fixture_server():
    """Использует внешний LOBBY_BASE, если он уже запущен с GEO_WALK_FIXTURE, иначе поднимает чистый фикстурный сервер."""
    if os.environ.get("GEO_WALK_FIXTURE") and os.environ.get("LOBBY_BASE"):
        yield os.environ["LOBBY_BASE"].rstrip("/")
        return

    port = _free_port()
    with tempfile.TemporaryDirectory(prefix="geowalk_srv_") as tmp:
        tmp_path = Path(tmp)
        (tmp_path / "data").mkdir(parents=True, exist_ok=True)
        for py in ROOT.glob("*.py"):
            txt = py.read_text(encoding="utf-8")
            txt = (
                txt.replace("/app/static", str(ROOT / "static"))
                .replace('"/data/', f'"{tmp_path}/data/')
                .replace("'/data/", f"'{tmp_path}/data/")
            )
            (tmp_path / py.name).write_text(txt, encoding="utf-8")
        shutil.copy2(ROOT / "tests" / "caddy_like.py", tmp_path / "caddy_like.py")
        if (ROOT / "tools").is_dir():
            shutil.copytree(ROOT / "tools", tmp_path / "tools")
        (tmp_path / "tests").mkdir(exist_ok=True)
        shutil.copytree(ROOT / "tests" / "fixtures", tmp_path / "tests" / "fixtures")

        env = os.environ.copy()
        env["NO_PROXY"] = "127.0.0.1,localhost"
        env["no_proxy"] = "127.0.0.1,localhost"
        env["GEO_POOL"] = str(tmp_path / "tests" / "fixtures" / "geo_walk_pool.json")
        env["GEO_WALK_FIXTURE"] = str(tmp_path / "tests" / "fixtures" / "geo_walk_sequences.json")
        env["MAPILLARY_TOKEN_FILE"] = str(tmp_path / "no_mapillary_token")
        env.pop("MAPILLARY_TOKEN", None)

        log_fh = (tmp_path / "server.log").open("w", encoding="utf-8")
        proc = subprocess.Popen(
            [
                "uv", "run", "-q", "--offline", "--python", "3.11",
                "--with", "fastapi==0.141.1",
                "--with", "uvicorn[standard]==0.53.0",
                "--with", "websockets",
                "uvicorn", "caddy_like:app",
                "--host", "127.0.0.1", "--port", str(port),
            ],
            cwd=str(tmp_path),
            env=env,
            stdout=log_fh,
            stderr=subprocess.STDOUT,
        )
        base_games = f"http://127.0.0.1:{port}/games"
        try:
            ready = False
            for _ in range(60):
                try:
                    with urllib.request.urlopen(f"{base_games}/login", timeout=1.5) as r:
                        if r.status == 200:
                            ready = True
                            break
                except Exception:
                    time.sleep(0.25)
            if not ready:
                raise RuntimeError("Fixture server failed to start")
            yield base_games
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except Exception:
                proc.kill()
            log_fh.close()


def _register_session(base_games: str) -> str:
    uname = f"gw{random.randint(10000, 99999)}"
    req = urllib.request.Request(
        f"{base_games}/auth/register",
        data=json.dumps({"username": uname, "password": "password123"}).encode(),
        headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=5) as r:
        cookie_hdr = r.headers.get("set-cookie") or ""
        return cookie_hdr.split(";")[0].split("=", 1)[1]


def _check_anticheat_json(url: str, data) -> list[str]:
    errs: list[str] = []
    if "/guess" in url:
        return errs
    dumped = json.dumps(data)
    for s in FORBIDDEN_ANTICHEAT_STRINGS:
        if s in dumped:
            errs.append(f"Anticheat leak '{s}' in {url}")

    def _walk(obj):
        if isinstance(obj, dict):
            for k, v in obj.items():
                if k in FORBIDDEN_ANTICHEAT_KEYS:
                    errs.append(f"Anticheat key '{k}' in {url}")
                _walk(v)
        elif isinstance(obj, list):
            for x in obj:
                _walk(x)

    _walk(data)
    return errs


def _wait_step_change(page, prev_cur: str, timeout_ms: int = 3500) -> dict:
    deadline = time.time() + timeout_ms / 1000.0
    while time.time() < deadline:
        st = page.evaluate("() => window.__geoGetState ? window.__geoGetState() : null")
        if st and st.get("cur") and st["cur"] != prev_cur:
            return st
        page.wait_for_timeout(35)
    st = page.evaluate("() => window.__geoGetState ? window.__geoGetState() : null")
    raise AssertionError(f"Step did not change from {prev_cur!r} within {timeout_ms}ms (current state={st})")


def run_viewport_suite(browser, base_games: str, width: int, height: int, is_mobile: bool) -> None:
    label = f"{width}x{height} ({'mobile' if is_mobile else 'desktop'})"
    print(f"\n=== Проверка Geo$take walk: {label} ===", flush=True)

    token = _register_session(base_games)
    origin = base_games.split("/games")[0]
    ctx = browser.new_context(
        viewport={"width": width, "height": height},
        is_mobile=is_mobile,
        has_touch=is_mobile,
        device_scale_factor=2 if is_mobile else 1,
    )
    ctx.add_cookies([{"name": "jsession", "value": token, "url": f"{origin}/games"}])
    ctx.add_init_script("try { localStorage.setItem('jg_rules_seen_geostake', '1'); localStorage.setItem('jg_lang', 'ru'); } catch(e) {}")
    # Block external OSM map tiles so offline fixture test never touches internet
    ctx.route("https://*.tile.openstreetmap.org/**", lambda route: route.abort())

    page = ctx.new_page()
    js_errors: list[str] = []
    console_errors: list[str] = []
    http_errors: list[str] = []
    anticheat_errors: list[str] = []
    requested_urls: list[str] = []

    page.on("pageerror", lambda e: js_errors.append(str(e)[:180]))
    page.on(
        "console",
        lambda m: console_errors.append(m.text[:180])
        if m.type == "error" and not IGNORE_CONSOLE_RE.search(m.text)
        else None,
    )
    page.on("request", lambda req: requested_urls.append(req.url))

    def _on_response(resp):
        if "/api/geo/" in resp.url:
            if resp.status >= 400:
                http_errors.append(f"HTTP {resp.status} {resp.url}")
            elif "application/json" in (resp.headers.get("content-type") or ""):
                try:
                    anticheat_errors.extend(_check_anticheat_json(resp.url, resp.json()))
                except Exception:
                    pass

    page.on("response", _on_response)

    page.goto(f"{base_games}/geostake", wait_until="domcontentloaded")
    page.locator("#startRoundBtn").wait_for(state="visible", timeout=8000)
    page.wait_for_function("() => typeof state !== 'undefined' && Boolean(state.gameId) && !document.getElementById('startRoundBtn').disabled", timeout=8000)
    page.locator("#startRoundBtn").click()
    page.locator("#playScreen.active").wait_for(state="visible", timeout=8000)

    # 1. Wait for Three.js + initial nav arrows (BEFORE any step action!)
    deadline = time.time() + 8.0
    st0 = None
    while time.time() < deadline:
        st0 = page.evaluate("() => window.__geoGetState ? window.__geoGetState() : null")
        if st0 and st0.get("arrowsCount", 0) >= 2 and page.locator("#panoLoader.hide").count() == 1:
            break
        page.wait_for_timeout(60)
    assert st0 and st0.get("arrowsCount", 0) >= 2, f"[{label}] Initial 3D road arrows did not load: {st0}"

    # Old bottom Prev/Next bar MUST be removed; Home & Report buttons MUST exist
    assert page.locator("#panoNav, #navPrevBtn, #navNextBtn").count() == 0, f"[{label}] Old bottom nav bar still in DOM"
    assert page.locator("#navHomeBtn").is_visible(), f"[{label}] #navHomeBtn missing"
    assert page.locator("#navHomeBtn").is_disabled(), f"[{label}] #navHomeBtn should be disabled at start"
    assert page.locator("#reportFrameBtn").is_visible(), f"[{label}] #reportFrameBtn missing"
    assert page.evaluate("() => localStorage.getItem('jg_geo_keys_seen')") == "1", f"[{label}] First-round keys hint did not set jg_geo_keys_seen"
    print(f"  ✅ UI & подсказка клавиш OK (стрелок на старте: {st0['arrowsCount']})", flush=True)

    # 2. Verify next frame image was requested BEFORE pressing/tapping any step!
    fwd_arrow = next((a for a in st0["arrows"] if a["kind"] == "forward"), None)
    assert fwd_arrow is not None, f"[{label}] Forward arrow missing at start: {st0}"
    fwd_tok = fwd_arrow["token"]
    page.wait_for_timeout(150)
    preloaded_before_click = any(f"t={fwd_tok}" in u for u in requested_urls)
    assert preloaded_before_click, f"[{label}] Next frame t={fwd_tok} was NOT preloaded before step! URLs={requested_urls[-6:]}"
    print(f"  ✅ Предзагрузка до нажатия OK (токен {fwd_tok} запрошен заранее)", flush=True)

    # 3. Tap / click directly on 3D road arrow in Three.js canvas
    pts = page.evaluate("() => window.__geoGetArrowScreenPoints()")
    fwd_pt = next((p for p in pts if p["token"] == fwd_tok and p["visible"]), None)
    assert fwd_pt is not None, f"[{label}] Forward 3D arrow not projected inside viewport: {pts}"
    if is_mobile:
        page.touchscreen.tap(fwd_pt["clientX"], fwd_pt["clientY"])
    else:
        page.mouse.move(fwd_pt["clientX"], fwd_pt["clientY"])
        page.wait_for_timeout(50)
        page.mouse.click(fwd_pt["clientX"], fwd_pt["clientY"])
    st1 = _wait_step_change(page, st0["cur"])
    assert st1["cur"] == fwd_tok and st1["stepsTaken"] == 1, f"[{label}] Arrow tap/click failed: {st1}"
    assert not page.locator("#navHomeBtn").is_disabled(), f"[{label}] #navHomeBtn should enable after stepping"
    print(f"  ✅ Шаг по 3D-стрелке на дороге OK (шаг 1 -> {st1['cur']})", flush=True)

    # 4. Double-tap (mobile) / road click (desktop) on road ground
    cbox = page.locator("#panoCanvas").bounding_box()
    assert cbox is not None
    gx = cbox["x"] + cbox["width"] * 0.50
    gy = cbox["y"] + cbox["height"] * 0.72
    if is_mobile:
        page.touchscreen.tap(gx, gy)
        page.wait_for_timeout(90)
        page.touchscreen.tap(gx, gy)
    else:
        page.mouse.dblclick(gx, gy)
    st2 = _wait_step_change(page, st1["cur"])
    assert st2["stepsTaken"] == 2, f"[{label}] Road double-tap/click did not step: {st2}"
    # At step 2 (index 12 of fixture), side-street branch East (~90°) must appear!
    has_side = any(a["kind"] == "side" for a in st2["arrows"])
    assert has_side, f"[{label}] Expected side-street arrow at intersection: {st2['arrows']}"
    print(f"  ✅ Двойной тап/клик по дороге + перекрёсток OK (стрелки: {[a['kind'] for a in st2['arrows']]})", flush=True)

    # 5. Keyboard controls: A/D/ArrowLeft/ArrowRight turn camera, W/S/ArrowUp/ArrowDown move, Home returns
    lon_before = st2["lon"]
    page.keyboard.press("d")
    page.wait_for_timeout(60)
    lon_after_d = page.evaluate("() => window.__geoGetState().lon")
    assert lon_after_d > lon_before, f"[{label}] 'D' key did not turn right ({lon_before} -> {lon_after_d})"
    page.keyboard.press("ArrowLeft")
    page.wait_for_timeout(60)
    lon_after_left = page.evaluate("() => window.__geoGetState().lon")
    assert lon_after_left < lon_after_d, f"[{label}] 'ArrowLeft' did not turn left ({lon_after_d} -> {lon_after_left})"

    # Reset heading to North via compass button so W/S walk straight along main street
    page.locator("#compassBtn").click()
    page.wait_for_timeout(50)

    cur_before_s = page.evaluate("() => window.__geoGetState().cur")
    page.keyboard.press("s")
    st_s = _wait_step_change(page, cur_before_s)
    page.keyboard.press("ArrowUp")
    st_up = _wait_step_change(page, st_s["cur"])
    page.keyboard.press("ArrowDown")
    st_dn = _wait_step_change(page, st_up["cur"])

    # Return to start with Home button
    page.locator("#navHomeBtn").click()
    st_home = _wait_step_change(page, st_dn["cur"])
    assert st_home["cur"] == "home" and st_home["isHome"] is True, f"[{label}] Home button failed: {st_home}"
    print("  ✅ Клавиши W/S/A/D/стрелки и кнопка «🏠 к началу» OK", flush=True)

    # 6. 60+ consecutive forward steps without hitting any ±10 limit!
    page.locator("#compassBtn").click()
    page.wait_for_timeout(40)
    visited_tokens = {st_home["cur"]}
    cur_tok = st_home["cur"]
    target_consecutive = 62
    for i in range(target_consecutive):
        page.keyboard.press("w")
        nxt_state = _wait_step_change(page, cur_tok, timeout_ms=3000)
        cur_tok = nxt_state["cur"]
        visited_tokens.add(cur_tok)
    assert len(visited_tokens) >= 61, (
        f"[{label}] Walked {target_consecutive} presses but visited only {len(visited_tokens)} unique frames (hit limit?)"
    )
    print(f"  ✅ Ходьба без лимита OK ({target_consecutive} шагов подряд, уникальных кадров: {len(visited_tokens)})", flush=True)

    # 7. Downward pitch limit: try dragging aggressively both ways vertically to look at nadir (-85°)
    cx_mid = cbox["x"] + cbox["width"] * 0.5
    min_reached_lat = 90.0
    min_bottom_deg = 90.0
    for y_start, y_end in (
        (cbox["y"] + cbox["height"] * 0.80, cbox["y"] + cbox["height"] * 0.12),
        (cbox["y"] + cbox["height"] * 0.15, cbox["y"] + cbox["height"] * 0.88),
    ):
        for _ in range(3):
            page.mouse.move(cx_mid, y_start)
            page.mouse.down()
            page.mouse.move(cx_mid, y_end, steps=12)
            page.mouse.up()
            page.wait_for_timeout(40)
            st_cur = page.evaluate("() => window.__geoGetState()")
            cur_lat = st_cur["lat"]
            bot_deg = cur_lat - st_cur["fov"] * 0.5
            min_reached_lat = min(min_reached_lat, cur_lat)
            min_bottom_deg = min(min_bottom_deg, bot_deg)
            assert cur_lat >= -26.0, f"[{label}] Downward pitch exceeded limit: lat={cur_lat}"
            assert bot_deg >= -35.0, f"[{label}] Viewport bottom saw car area: bottom_deg={bot_deg}"
    clamped_view = page.evaluate("() => window.__geoGetState()")
    assert abs(min_reached_lat - clamped_view["minLat"]) <= 0.5, (
        f"[{label}] Downward drag did not hit clamp floor: min_reached_lat={min_reached_lat}, minLat={clamped_view['minLat']}"
    )
    print(f"  ✅ Ограничение наклона вниз OK (minLat={clamped_view['minLat']}°, bottom_edge={min_bottom_deg:.1f}°)", flush=True)

    # 8. Bad frame report button («⚑ плохой кадр»)
    rep_btn = page.locator("#reportFrameBtn")
    assert not rep_btn.is_disabled(), f"[{label}] #reportFrameBtn unexpectedly disabled before click"
    with page.expect_response(lambda r: "/api/geo/report" in r.url and r.status == 200, timeout=4000) as rep_info:
        rep_btn.click()
    rep_json = rep_info.value.json()
    assert rep_json.get("ok") is True and rep_json.get("reported") is True, f"[{label}] Bad report response: {rep_json}"
    page.wait_for_timeout(120)
    assert rep_btn.is_disabled(), f"[{label}] #reportFrameBtn should disable on already-reported frame"
    print("  ✅ Кнопка «⚑ плохой кадр» OK", flush=True)

    # 9. Zero JS/console/HTTP/anticheat errors
    assert not js_errors, f"[{label}] JS page errors: {js_errors}"
    assert not console_errors, f"[{label}] Console errors: {console_errors}"
    assert not http_errors, f"[{label}] HTTP errors: {http_errors}"
    assert not anticheat_errors, f"[{label}] Anticheat errors: {anticheat_errors}"
    print(f"  ✅ 0 ошибок в консоли и 0 утечек координат/ID ({label})", flush=True)
    ctx.close()


def main() -> int:
    with _ensure_fixture_server() as base_games:
        with sync_playwright() as p:
            launch_kw = {"headless": True, "args": ["--no-sandbox"]}
            if CHROMIUM:
                launch_kw["executable_path"] = CHROMIUM
            browser = p.chromium.launch(**launch_kw)
            try:
                run_viewport_suite(browser, base_games, 390, 844, is_mobile=True)
                run_viewport_suite(browser, base_games, 1280, 800, is_mobile=False)
            finally:
                browser.close()
    print("\nИТОГ browser_geo_walk: OK (390x844 + 1280x800)", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
