"""Geo$take backend: curated 360-degree panorama pool, image proxy (no EXIF), wallet, betting, and Google Street View guard."""

from __future__ import annotations

import asyncio
import json
import logging
import math
import os
import random
import secrets
import struct
import threading
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import JSONResponse

from server import _auth_db, current_user

router = APIRouter()

START_COINS = 1000
DAILY_BONUS = 100
RESCUE_BONUS = 200
ROUND_TIMEOUT_SEC = 180
ROUNDS_PER_GAME = 5
MIN_BET = 10

# Distance (km) -> payout multiplier
MULTIPLIER_TIERS = [
    (1.0, 5.0),
    (25.0, 3.0),
    (200.0, 2.0),
    (750.0, 1.0),
    (2000.0, 0.5),
]

_db_lock = threading.Lock()
_state_lock = threading.Lock()
_geo_db_initialized = False

_GAMES: dict[str, dict[str, Any]] = {}
_ROUNDS: dict[str, dict[str, Any]] = {}
_IMG_CACHE: dict[Any, tuple[float, bytes]] = {}
_MAPILLARY_URL_CACHE: dict[str, tuple[float, str]] = {}
_MAPILLARY_HD_URL_CACHE: dict[str, tuple[float, str]] = {}
_MAPILLARY_SEQ_CACHE: dict[str, dict[str, Any]] = {}
_MAPILLARY_BBOX_CACHE: dict[tuple[int, int], tuple[float, list[dict[str, Any]]]] = {}
_POOL_CACHE: tuple[str, int, list[dict[str, Any]]] | None = None
_BLACKLIST_CACHE: tuple[str, int, dict[str, set[str]]] | None = None
_WALK_FIXTURE_CACHE: tuple[str, int, dict[str, Any]] | None = None
_hd_sem: asyncio.Semaphore | None = None
_api_sem = threading.Semaphore(4)

MIN_STEP_METERS = 8.0
CROSS_MIN_METERS = 5.0
CROSS_RADIUS_METERS = 25.0
MIN_ARROW_SEP_DEG = 35.0
MAX_ARROWS_PER_NODE = 6
MAX_STEPS_PER_ROUND = 500
NAV_WINDOW_LIMIT: int | None = None
SEQ_CACHE_MAX = 64
BBOX_CACHE_MAX = 256


def _get_hd_sem() -> asyncio.Semaphore:
    global _hd_sem
    if _hd_sem is None:
        _hd_sem = asyncio.Semaphore(2)
    return _hd_sem


def _utc_today() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def _ensure_geo_tables(con) -> None:
    global _geo_db_initialized
    if _geo_db_initialized:
        return
    con.execute("""CREATE TABLE IF NOT EXISTS geo_wallet(
        username TEXT PRIMARY KEY,
        coins INTEGER NOT NULL DEFAULT 1000,
        best_game INTEGER NOT NULL DEFAULT 0,
        games_played INTEGER NOT NULL DEFAULT 0,
        last_daily TEXT,
        last_rescue TEXT,
        updated_at TEXT
    )""")
    con.execute("""CREATE TABLE IF NOT EXISTS geo_google_usage(
        day TEXT PRIMARY KEY,
        count INTEGER NOT NULL DEFAULT 0
    )""")
    con.execute("""CREATE TABLE IF NOT EXISTS geo_scores(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL,
        total_coins_won INTEGER NOT NULL,
        total_bet INTEGER NOT NULL,
        net_profit INTEGER NOT NULL,
        best_dist_km REAL,
        created_at TEXT
    )""")
    con.execute("""CREATE TABLE IF NOT EXISTS geo_reports(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        round_id TEXT NOT NULL,
        image_id TEXT NOT NULL,
        sequence_id TEXT NOT NULL,
        username TEXT NOT NULL,
        reason TEXT,
        created_at TEXT NOT NULL,
        UNIQUE(round_id, username, sequence_id)
    )""")
    con.commit()
    _geo_db_initialized = True


def _geo_db():
    con = _auth_db()
    _ensure_geo_tables(con)
    return con


def google_config() -> tuple[str, int]:
    """Return (GEO_GOOGLE_KEY, GEO_GOOGLE_DAILY_CAP). Disabled unless both key and cap > 0."""
    key = os.environ.get("GEO_GOOGLE_KEY", "").strip()
    try:
        cap = int(os.environ.get("GEO_GOOGLE_DAILY_CAP", "0") or 0)
    except ValueError:
        cap = 0
    if not key or cap <= 0:
        return "", 0
    return key, cap


def google_allowed(con=None) -> bool:
    """Check if Google Street View is enabled AND under today's UTC daily cap (read-only)."""
    key, cap = google_config()
    if not key or cap <= 0:
        return False
    close_after = con is None
    if con is None:
        con = _geo_db()
    try:
        today = _utc_today()
        row = con.execute("SELECT count FROM geo_google_usage WHERE day = ?", (today,)).fetchone()
        used = int(row[0]) if row else 0
        return used < cap
    finally:
        if close_after:
            con.close()


def consume_google_quota(con=None) -> bool:
    """Atomically check and increment today's UTC Google Street View counter.
    Returns False (and makes 0 increments) if key is missing, cap <= 0, or cap is reached."""
    key, cap = google_config()
    if not key or cap <= 0:
        return False
    close_after = con is None
    if con is None:
        con = _geo_db()
    try:
        today = _utc_today()
        with _db_lock:
            con.execute("INSERT OR IGNORE INTO geo_google_usage(day, count) VALUES (?, 0)", (today,))
            cur = con.execute(
                "UPDATE geo_google_usage SET count = count + 1 WHERE day = ? AND count < ?",
                (today, cap),
            )
            con.commit()
            return cur.rowcount == 1
    finally:
        if close_after:
            con.close()


def get_google_usage_today(con=None) -> dict[str, Any]:
    key, cap = google_config()
    close_after = con is None
    if con is None:
        con = _geo_db()
    try:
        today = _utc_today()
        row = con.execute("SELECT count FROM geo_google_usage WHERE day = ?", (today,)).fetchone()
        used = int(row[0]) if row else 0
        return {"enabled": bool(key and cap > 0), "day": today, "used": used, "cap": cap}
    finally:
        if close_after:
            con.close()


def _pool_candidates() -> list[Path]:
    env_path = os.environ.get("GEO_POOL", "").strip()
    base = Path(__file__).resolve().parent
    paths: list[Path] = []
    if env_path:
        paths.append(Path(env_path))
    # пул лежит рядом с кодом (/app/geo_pool.json на проде); /data/geo_pool.json — необязательная подмена без деплоя
    paths.extend([
        Path("/data/geo_pool.json"),
        base / "geo_pool.json",
        base / "tests" / "fixtures" / "geo_pool_test.json",
    ])
    return paths


def load_geo_pool() -> list[dict[str, Any]]:
    global _POOL_CACHE
    for p in _pool_candidates():
        if p.is_file():
            try:
                st = p.stat()
                key_path = str(p)
                if _POOL_CACHE and _POOL_CACHE[0] == key_path and _POOL_CACHE[1] == st.st_mtime_ns:
                    return _POOL_CACHE[2]
                data = json.loads(p.read_text(encoding="utf-8"))
                if isinstance(data, list) and data:
                    _POOL_CACHE = (key_path, st.st_mtime_ns, data)
                    return data
            except Exception as exc:
                logging.warning(f"Failed to load geo pool {p}: {exc}")
    return []


def _blacklist_candidates() -> list[Path]:
    env_path = os.environ.get("GEO_BLACKLIST", "").strip()
    base = Path(__file__).resolve().parent
    paths: list[Path] = []
    if env_path:
        paths.append(Path(env_path))
    paths.extend([
        Path("/data/geo_blacklist.json"),
        base / "tools" / "geo_blacklist.json",
        base / "geo_blacklist.json",
    ])
    return paths


def load_geo_blacklist() -> dict[str, set[str]]:
    global _BLACKLIST_CACHE
    for p in _blacklist_candidates():
        if p.is_file():
            try:
                st = p.stat()
                key_path = str(p)
                if _BLACKLIST_CACHE and _BLACKLIST_CACHE[0] == key_path and _BLACKLIST_CACHE[1] == st.st_mtime_ns:
                    return _BLACKLIST_CACHE[2]
                raw = json.loads(p.read_text(encoding="utf-8"))
                if isinstance(raw, dict):
                    parsed = {
                        "sequences": {str(x).strip() for x in (raw.get("sequences") or []) if str(x).strip()},
                        "authors": {str(x).strip().lower() for x in (raw.get("authors") or []) if str(x).strip()},
                        "ids": {str(x).strip() for x in (raw.get("ids") or []) if str(x).strip()},
                    }
                    _BLACKLIST_CACHE = (key_path, st.st_mtime_ns, parsed)
                    return parsed
            except Exception as exc:
                logging.warning(f"Failed to load geo blacklist {p}: {exc}")
    return {"sequences": set(), "authors": set(), "ids": set()}


def _reported_excluded_sequences(con=None) -> set[str]:
    close_after = con is None
    if con is None:
        con = _geo_db()
    try:
        rows = con.execute(
            "SELECT sequence_id FROM geo_reports WHERE sequence_id != '' GROUP BY sequence_id HAVING COUNT(DISTINCT username) >= 2"
        ).fetchall()
        return {str(r[0]) for r in rows if r and r[0]}
    finally:
        if close_after:
            con.close()


def is_loc_excluded(
    loc: dict[str, Any],
    blacklist: dict[str, set[str]] | None = None,
    reported_seqs: set[str] | None = None,
) -> bool:
    bl = blacklist if blacklist is not None else load_geo_blacklist()
    lid = str(loc.get("id") or "").strip()
    seq = str(loc.get("sequence") or loc.get("seq") or "").strip()
    auth = str(loc.get("author") or "").strip().lower()
    if lid and (lid in bl["ids"] or (reported_seqs and lid in reported_seqs)):
        return True
    if seq and (seq in bl["sequences"] or (reported_seqs and seq in reported_seqs)):
        return True
    if auth:
        if auth in bl["authors"]:
            return True
        for b_auth in bl["authors"]:
            if len(b_auth) >= 5 and b_auth in auth:
                return True
    return False


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2.0 * r * math.asin(min(1.0, math.sqrt(a)))


def distance_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    return haversine_km(lat1, lng1, lat2, lng2) * 1000.0


def bearing_deg(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dl = math.radians(lng2 - lng1)
    y = math.sin(dl) * math.cos(p2)
    x = math.cos(p1) * math.sin(p2) - math.sin(p1) * math.cos(p2) * math.cos(dl)
    return round((math.degrees(math.atan2(y, x)) + 360.0) % 360.0, 1)


def angle_diff_deg(a: float, b: float) -> float:
    return abs(((a - b + 180.0) % 360.0) - 180.0)


def calc_multiplier(distance_km: float) -> float:
    for max_km, mult in MULTIPLIER_TIERS:
        if distance_km < max_km:
            return mult
    return 0.0


def strip_jpeg_exif(data: bytes) -> bytes:
    """Remove APP1..APP15 (EXIF/XMP/IPTC) and COM markers from JPEG bytes without Pillow."""
    if len(data) < 4 or data[0:2] != b"\xff\xd8":
        return data
    out = bytearray(b"\xff\xd8")
    i = 2
    n = len(data)
    while i < n:
        if data[i] != 0xFF:
            out.extend(data[i:])
            break
        while i < n and data[i] == 0xFF:
            i += 1
        if i >= n:
            break
        marker = data[i]
        i += 1
        if marker == 0xD9:  # EOI
            out.extend(b"\xff\xd9")
            break
        if marker == 0xDA:  # SOS -> rest is scan data until EOI
            out.extend(b"\xff\xda")
            out.extend(data[i:])
            break
        if marker == 0x00 or (0xD0 <= marker <= 0xD8):
            out.extend(bytes([0xFF, marker]))
            continue
        if i + 2 > n:
            break
        seg_len = struct.unpack(">H", data[i:i + 2])[0]
        if seg_len < 2 or i + seg_len > n:
            break
        # Strip APP1..APP15 (0xE1..0xEF) and COM (0xFE); keep APP0 (JFIF) & image tables
        if (0xE1 <= marker <= 0xEF) or marker == 0xFE:
            i += seg_len
            continue
        out.extend(bytes([0xFF, marker]))
        out.extend(data[i:i + seg_len])
        i += seg_len
    return bytes(out)


# Контейнер игр ограничен 256 МБ: брошенные игры/раунды и кэш картинок нужно чистить, иначе память растёт до перезапуска.
GAME_TTL_SEC = 2 * 3600
IMG_CACHE_MAX = 24                         # картинок в памяти (sd ≈ 0.2–2 МБ)
IMG_MAX_BYTES = 6_000_000
HD_IMG_MAX_BYTES = 15_000_000
HD_MAX_WIDTH = 6000                        # оригиналы Mapillary бывают 12288–13888 px (до ~385 МБ в распакованном виде) — телефон упадёт
_last_gc = 0.0


def _img_cache_rid(key: Any) -> str:
    return str(key[0]) if isinstance(key, tuple) else str(key)


def _gc_state(force: bool = False) -> None:
    """Удаляет просроченные раунды, старые игры и лишние картинки. Вызывать без удержания _state_lock."""
    global _last_gc
    now = time.time()
    if not force and now - _last_gc < 30:
        return
    _last_gc = now
    with _state_lock:
        # раунд живёт ещё 10 мин после истечения: поздний ответ засчитается как таймаут, а не «раунд не найден»
        for rid in [k for k, rd in _ROUNDS.items() if rd["expires_at"] + 600 < now]:
            _ROUNDS.pop(rid, None)
        for gid in [k for k, g in _GAMES.items() if g["created_at"] + GAME_TTL_SEC < now]:
            _GAMES.pop(gid, None)
        for ck in [k for k, (exp, _b) in _IMG_CACHE.items() if exp < now or _img_cache_rid(k) not in _ROUNDS]:
            _IMG_CACHE.pop(ck, None)
        if len(_IMG_CACHE) > IMG_CACHE_MAX:
            for ck, _v in sorted(_IMG_CACHE.items(), key=lambda kv: kv[1][0])[: len(_IMG_CACHE) - IMG_CACHE_MAX]:
                _IMG_CACHE.pop(ck, None)
        for lid in [k for k, (exp, _u) in _MAPILLARY_URL_CACHE.items() if exp < now]:
            _MAPILLARY_URL_CACHE.pop(lid, None)
        for lid in [k for k, (exp, _u) in _MAPILLARY_HD_URL_CACHE.items() if exp < now]:
            _MAPILLARY_HD_URL_CACHE.pop(lid, None)
        for sid in [k for k, v in _MAPILLARY_SEQ_CACHE.items() if v.get("exp", 0) < now]:
            _MAPILLARY_SEQ_CACHE.pop(sid, None)
        if len(_MAPILLARY_SEQ_CACHE) > SEQ_CACHE_MAX:
            for sid, _v in sorted(_MAPILLARY_SEQ_CACHE.items(), key=lambda kv: kv[1].get("exp", 0))[: len(_MAPILLARY_SEQ_CACHE) - SEQ_CACHE_MAX]:
                _MAPILLARY_SEQ_CACHE.pop(sid, None)
        for bc in [k for k, (exp, _items) in _MAPILLARY_BBOX_CACHE.items() if exp < now]:
            _MAPILLARY_BBOX_CACHE.pop(bc, None)
        if len(_MAPILLARY_BBOX_CACHE) > BBOX_CACHE_MAX:
            for bc, _v in sorted(_MAPILLARY_BBOX_CACHE.items(), key=lambda kv: kv[1][0])[: len(_MAPILLARY_BBOX_CACHE) - BBOX_CACHE_MAX]:
                _MAPILLARY_BBOX_CACHE.pop(bc, None)


def _has_active_round(username: str) -> bool:
    now = time.time()
    with _state_lock:
        for rd in _ROUNDS.values():
            if rd["username"] == username and not rd["guessed"] and rd["expires_at"] > now:
                return True
    return False


def get_or_init_wallet(username: str, con=None) -> dict[str, Any]:
    close_after = con is None
    if con is None:
        con = _geo_db()
    try:
        today = _utc_today()
        now_iso = datetime.now(timezone.utc).isoformat()
        with _db_lock:
            con.execute(
                "INSERT OR IGNORE INTO geo_wallet(username, coins, best_game, games_played, updated_at) VALUES (?, ?, 0, 0, ?)",
                (username, START_COINS, now_iso),
            )
            row = con.execute(
                "SELECT coins, best_game, games_played, last_daily, last_rescue FROM geo_wallet WHERE username = ?",
                (username,),
            ).fetchone()
            coins, best_game, games_played, last_daily, last_rescue = row
            bonus_given = 0
            bonus_type = None
            if coins < START_COINS and last_daily != today:
                coins += DAILY_BONUS
                last_daily = today
                bonus_given += DAILY_BONUS
                bonus_type = "daily"
            if coins == 0 and last_rescue != today and not _has_active_round(username):
                coins += RESCUE_BONUS
                last_rescue = today
                bonus_given += RESCUE_BONUS
                bonus_type = "rescue"
            if bonus_given > 0:
                con.execute(
                    "UPDATE geo_wallet SET coins = ?, last_daily = ?, last_rescue = ?, updated_at = ? WHERE username = ?",
                    (coins, last_daily, last_rescue, now_iso, username),
                )
            con.commit()
        return {
            "username": username,
            "coins": coins,
            "best_game": best_game,
            "games_played": games_played,
            "bonus_given": bonus_given,
            "bonus_type": bonus_type,
        }
    finally:
        if close_after:
            con.close()


def _resolve_image_url(loc: dict[str, Any], hd: bool = False) -> str:
    src = loc.get("source", "panoramax")
    img_url = loc.get("img_url", "")
    if img_url.startswith("fixture://"):
        return img_url
    if src == "panoramax":
        if hd:
            if loc.get("hd_url"):
                return str(loc["hd_url"])
            if img_url and "/sd.jpg" in img_url:
                return img_url.replace("/sd.jpg", "/hd.jpg")
        if img_url and not hd:
            return img_url
        stac_url = f"https://api.panoramax.xyz/api/search?ids={urllib.parse.quote(str(loc['id']))}"
        req = urllib.request.Request(stac_url, headers={"User-Agent": "LobbyGG-GeoStake/1.0"})
        with urllib.request.urlopen(req, timeout=10) as resp:
            d = json.loads(resp.read().decode("utf-8"))
        feats = d.get("features") or []
        if not feats:
            if img_url:
                return img_url
            raise HTTPException(502, "Panorama not found upstream")
        assets = feats[0].get("assets") or {}
        if hd:
            return (assets.get("hd") or {}).get("href") or (assets.get("sd") or {}).get("href") or img_url
        return (assets.get("sd") or {}).get("href") or (assets.get("hd") or {}).get("href") or ""
    if src == "mapillary":
        tok = mapillary_token()
        if not tok:
            raise HTTPException(503, "Mapillary token unavailable")
        lid = str(loc["id"])
        cache = _MAPILLARY_HD_URL_CACHE if hd else _MAPILLARY_URL_CACHE
        cached = cache.get(lid)
        if cached and cached[0] > time.time():
            return cached[1]                  # для HD может быть "" — значит HD у этой панорамы нет
        api = f"https://graph.mapillary.com/{urllib.parse.quote(lid)}?fields=width,thumb_2048_url,thumb_1024_url,thumb_original_url"
        req = urllib.request.Request(api, headers={"Authorization": f"OAuth {tok}", "User-Agent": "LobbyGG-GeoStake/1.0"})
        with urllib.request.urlopen(req, timeout=10) as resp:
            d = json.loads(resp.read().decode("utf-8"))
        sd_u = d.get("thumb_2048_url") or d.get("thumb_1024_url") or ""
        try:
            width = int(d.get("width") or 0)
        except (TypeError, ValueError):
            width = 0
        # HD — только оригинал разумного размера; "" = HD нет, клиент остаётся на 2048
        hd_u = d.get("thumb_original_url") or "" if 2048 < width <= HD_MAX_WIDTH else ""
        exp = time.time() + 1800
        if sd_u:
            _MAPILLARY_URL_CACHE[lid] = (exp, sd_u)
        _MAPILLARY_HD_URL_CACHE[lid] = (exp, hd_u)
        return hd_u if hd else sd_u
    raise HTTPException(400, f"Unsupported source: {src}")


def _fetch_panorama_bytes(loc: dict[str, Any], hd: bool = False) -> bytes:
    url = _resolve_image_url(loc, hd=hd)
    if not url and hd:
        return b""                            # HD нет (слишком большой оригинал) — отвечаем 204, клиент остаётся на 2048
    if not url:
        raise HTTPException(502, "Empty panorama image URL")
    if url.startswith("fixture://"):
        fname = url[len("fixture://"):]
        fpath = Path(__file__).resolve().parent / "tests" / "fixtures" / fname
        if not fpath.is_file():
            raise HTTPException(404, "Test fixture image missing")
        return strip_jpeg_exif(fpath.read_bytes())

    max_bytes = HD_IMG_MAX_BYTES if hd else IMG_MAX_BYTES
    req = urllib.request.Request(url, headers={"User-Agent": "LobbyGG-GeoStake/1.0"})
    with urllib.request.urlopen(req, timeout=20 if hd else 15) as resp:
        raw = resp.read(max_bytes + 1)
    if len(raw) > max_bytes:
        raise HTTPException(502, "Panorama image too large")
    return strip_jpeg_exif(raw)


def mapillary_token() -> str:
    """MAPILLARY_TOKEN из окружения, иначе из файла (/data/mapillary_token на проде или ~/.mapillary_token локально) —
    так токен не нужно вшивать в docker run и он не попадает в git."""
    tok = os.environ.get("MAPILLARY_TOKEN", "").strip()
    if tok:
        return tok
    env_file = os.environ.get("MAPILLARY_TOKEN_FILE")
    candidates = [env_file] if env_file is not None else ["/data/mapillary_token", str(Path.home() / ".mapillary_token")]
    for path in candidates:
        try:
            with open(path, encoding="utf-8") as fh:
                v = fh.read().strip()
                if v:
                    return v
        except OSError:
            continue
    return ""


def _loc_country(loc: dict[str, Any]) -> str:
    c = str(loc.get("country") or "").strip().upper()
    if c:
        return c
    reg = str(loc.get("region") or "")
    if "," in reg:
        c = reg.split(",")[-1].strip().upper()
        return {"UK": "GB"}.get(c, c)
    return ""


def _select_location(
    used_ids: set[str],
    used_countries: set[str] | None = None,
    reported_seqs: set[str] | None = None,
) -> dict[str, Any]:
    pool = load_geo_pool()
    if not pool:
        raise HTTPException(503, "Geo panorama pool is empty")
    bl = load_geo_blacklist()
    rep = reported_seqs if reported_seqs is not None else _reported_excluded_sequences()
    clean_pool = [loc for loc in pool if not is_loc_excluded(loc, bl, rep)]
    if not clean_pool:
        raise HTTPException(503, "Geo panorama pool is empty")
    avail = [loc for loc in clean_pool if loc["id"] not in used_ids]
    if not avail:
        avail = clean_pool
    # Filter out mapillary if token is not configured
    has_mapillary = bool(mapillary_token())
    filtered = [loc for loc in avail if loc.get("source") != "mapillary" or has_mapillary or str(loc.get("img_url", "")).startswith("fixture://")]
    if not filtered:
        # Например, пропал токен Mapillary: не открываем раунд, который не сможет показать картинку (монеты целы)
        raise HTTPException(503, "Panoramas are temporarily unavailable")
    if used_countries:
        fresh_country = [loc for loc in filtered if _loc_country(loc) not in used_countries]
        if fresh_country:
            filtered = fresh_country
    # Uniformly pick a country first so rare countries appear as often as large ones
    by_country: dict[str, list[dict[str, Any]]] = {}
    for loc in filtered:
        by_country.setdefault(_loc_country(loc) or "_", []).append(loc)
    chosen_country = random.choice(list(by_country.keys()))
    return random.choice(by_country[chosen_country])


def _auth_username(request: Request) -> str | None:
    u = current_user(request)
    if isinstance(u, dict):
        return u.get("username")
    return u if isinstance(u, str) and u else None


@router.get("/api/geo/wallet")
async def geo_wallet(request: Request):
    user = _auth_username(request)
    if not user:
        raise HTTPException(401, "auth_required")
    w = get_or_init_wallet(user)
    return {
        **w,
        "multipliers": [
            {"max_km": m[0], "mult": m[1]} for m in MULTIPLIER_TIERS
        ],
        "min_bet": MIN_BET,
        "rounds_per_game": ROUNDS_PER_GAME,
    }


@router.post("/api/geo/start")
async def geo_start(request: Request):
    _gc_state()
    user = _auth_username(request)
    if not user:
        raise HTTPException(401, "auth_required")
    w = get_or_init_wallet(user)
    game_id = secrets.token_urlsafe(12)
    with _state_lock:
        _GAMES[game_id] = {
            "game_id": game_id,
            "username": user,
            "rounds_total": ROUNDS_PER_GAME,
            "round_num": 0,
            "used_ids": set(),
            "used_countries": set(),
            "total_bet": 0,
            "total_won": 0,
            "best_dist_km": None,
            "finished": False,
            "created_at": time.time(),
        }
    return {"game_id": game_id, "rounds_total": ROUNDS_PER_GAME, "wallet": w}


@router.post("/api/geo/round")
async def geo_round(request: Request):
    _gc_state()
    user = _auth_username(request)
    if not user:
        raise HTTPException(401, "auth_required")
    try:
        body = await request.json()
    except Exception:
        body = {}
    game_id = str(body.get("game_id") or "")
    try:
        bet = int(body.get("bet") or 0)
    except (TypeError, ValueError):
        raise HTTPException(400, "invalid_bet")

    if bet < MIN_BET:
        raise HTTPException(400, "bet_too_small")

    with _state_lock:
        game = _GAMES.get(game_id)
        if not game or game["username"] != user:
            raise HTTPException(404, "game_not_found")
        if game["finished"] or game["round_num"] >= game["rounds_total"]:
            raise HTTPException(400, "game_finished")
        # Ensure previous round in this game is guessed or expired
        for rd in _ROUNDS.values():
            if rd["game_id"] == game_id and not rd["guessed"] and rd["expires_at"] > time.time():
                raise HTTPException(409, "active_round_exists")
        if game.get("opening"):   # параллельный запрос уже открывает раунд этой игры
            raise HTTPException(409, "active_round_exists")
        game["opening"] = True

    try:
        return await _open_round(user, game, game_id, bet)
    finally:
        with _state_lock:
            game["opening"] = False


async def _open_round(user: str, game: dict[str, Any], game_id: str, bet: int) -> dict[str, Any]:
    with _state_lock:
        loc = _select_location(game["used_ids"], game.get("used_countries"))   # до списания: пустой пул → 503 без потери монет
    con = _geo_db()
    try:
        w = get_or_init_wallet(user, con=con)
        if w["coins"] < bet:
            raise HTTPException(400, "insufficient_coins")
        with _db_lock:
            cur = con.execute(
                "UPDATE geo_wallet SET coins = coins - ?, updated_at = ? WHERE username = ? AND coins >= ?",
                (bet, datetime.now(timezone.utc).isoformat(), user, bet),
            )
            con.commit()
            if cur.rowcount != 1:
                raise HTTPException(400, "insufficient_coins")
            new_coins = con.execute("SELECT coins FROM geo_wallet WHERE username = ?", (user,)).fetchone()[0]
    finally:
        con.close()

    with _state_lock:
        game["used_ids"].add(loc["id"])
        c = _loc_country(loc)
        if c:
            game.setdefault("used_countries", set()).add(c)
        game["round_num"] += 1
        game["total_bet"] += bet
        round_num = game["round_num"]
        round_id = secrets.token_urlsafe(14)
        expires_at = time.time() + ROUND_TIMEOUT_SEC
        _ROUNDS[round_id] = {
            "round_id": round_id,
            "game_id": game_id,
            "username": user,
            "round_num": round_num,
            "bet": bet,
            "loc": loc,
            "guessed": False,
            "expires_at": expires_at,
        }

    seq0 = str(loc.get("sequence") or loc.get("seq") or "")
    if seq0:   # запись грузится, пока игрок смотрит на первый кадр — стрелки на старте без ожидания
        threading.Thread(target=_ensure_seq_loaded, args=(seq0, str(loc.get("id") or "")), daemon=True).start()

    return {
        "round_id": round_id,
        "round_num": round_num,
        "rounds_total": game["rounds_total"],
        "bet": bet,
        "coins": new_coins,
        "heading": float(loc.get("heading") or 0.0),
        "img_url": f"/games/api/geo/img/{round_id}",
        "expires_at": expires_at,
        "timeout_sec": ROUND_TIMEOUT_SEC,
    }


@router.get("/api/geo/active")
async def geo_active(request: Request):
    _gc_state()
    user = _auth_username(request)
    if not user:
        raise HTTPException(401, "auth_required")
    now = time.time()
    active_rd = None
    active_game = None
    with _state_lock:
        for rd in _ROUNDS.values():
            if rd["username"] == user and not rd["guessed"] and rd["expires_at"] > now:
                active_rd = dict(rd)
                g = _GAMES.get(rd["game_id"])
                active_game = dict(g) if g else None
                break
    if not active_rd:
        return {"active": None}
    loc = active_rd["loc"]
    w = get_or_init_wallet(user)
    return {
        "active": {
            "game_id": active_rd["game_id"],
            "round_id": active_rd["round_id"],
            "round_num": active_rd["round_num"],
            "rounds_total": active_game["rounds_total"] if active_game else ROUNDS_PER_GAME,
            "bet": active_rd["bet"],
            "coins": w["coins"],
            "heading": float(loc.get("heading") or 0.0),
            "img_url": f"/games/api/geo/img/{active_rd['round_id']}",
            "expires_at": active_rd["expires_at"],
            "remaining_sec": max(1, int(math.ceil(active_rd["expires_at"] - now))),
            "timeout_sec": ROUND_TIMEOUT_SEC,
        }
    }


def _load_walk_fixture() -> dict[str, Any] | None:
    global _WALK_FIXTURE_CACHE
    p_str = os.environ.get("GEO_WALK_FIXTURE", "").strip()
    if not p_str:
        return None
    p = Path(p_str)
    if not p.is_file():
        return None
    try:
        st = p.stat()
        if _WALK_FIXTURE_CACHE and _WALK_FIXTURE_CACHE[0] == p_str and _WALK_FIXTURE_CACHE[1] == st.st_mtime_ns:
            return _WALK_FIXTURE_CACHE[2]
        data = json.loads(p.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            _WALK_FIXTURE_CACHE = (p_str, st.st_mtime_ns, data)
            return data
    except Exception as exc:
        logging.warning(f"Failed to load GEO_WALK_FIXTURE {p}: {exc}")
    return None


def _parse_frame_item(item: dict[str, Any], default_seq: str = "", default_source: str = "mapillary") -> dict[str, Any] | None:
    fid = str(item.get("id") or "").strip()
    if not fid:
        return None
    lat = item.get("lat")
    lng = item.get("lng")
    if lat is None or lng is None:
        geom = item.get("computed_geometry") or item.get("geometry") or {}
        coords = geom.get("coordinates") if isinstance(geom, dict) else None
        if isinstance(coords, (list, tuple)) and len(coords) >= 2:
            lng, lat = coords[0], coords[1]
    try:
        lat_f = float(lat)
        lng_f = float(lng)
    except (TypeError, ValueError):
        return None
    if not (-90.0 <= lat_f <= 90.0 and -180.0 <= lng_f <= 180.0):
        return None
    ang = item.get("computed_compass_angle")
    if ang is None:
        ang = item.get("compass_angle")
    if ang is None:
        ang = item.get("heading")
    heading_f: float | None = None
    if ang is not None:
        try:
            heading_f = float(ang) % 360.0
        except (TypeError, ValueError):
            heading_f = None
    cap = item.get("captured_at") or 0
    try:
        cap_i = int(cap)
    except (TypeError, ValueError):
        cap_i = 0
    raw_seq = item.get("sequence") or item.get("seq") or default_seq
    if isinstance(raw_seq, dict):
        raw_seq = raw_seq.get("id") or default_seq
    out: dict[str, Any] = {
        "id": fid,
        "seq": str(raw_seq or ""),
        "lat": lat_f,
        "lng": lng_f,
        "heading": heading_f,
        "captured_at": cap_i,
        "source": str(item.get("source") or default_source),
    }
    if item.get("img_url"):
        out["img_url"] = str(item["img_url"])
    if item.get("author"):
        out["author"] = str(item["author"])
    return out


def thin_sequence_frames(
    raw_frames: list[dict[str, Any]],
    anchor_id: str | None = None,
    min_step_m: float = MIN_STEP_METERS,
    window_limit: int | None = None,
) -> list[dict[str, Any]]:
    """Order sequence frames and drop frames closer than min_step_m to the previous kept frame,
    preserving anchor_id when present so every step forward or backward moves >= min_step_m."""
    parsed: list[tuple[int, int, dict[str, Any]]] = []
    seen_ids: set[str] = set()
    for idx, raw in enumerate(raw_frames):
        pf = _parse_frame_item(raw)
        if pf is None or pf["id"] in seen_ids:
            continue
        seen_ids.add(pf["id"])
        parsed.append((pf["captured_at"], idx, pf))
    if not parsed:
        return []
    if any(t[0] > 0 for t in parsed):
        parsed.sort(key=lambda t: (t[0], t[1]))
    ordered = [t[2] for t in parsed]

    anchor_idx = 0
    if anchor_id:
        for i, f in enumerate(ordered):
            if f["id"] == anchor_id:
                anchor_idx = i
                break

    fwd: list[dict[str, Any]] = []
    last_f = ordered[anchor_idx]
    for i in range(anchor_idx + 1, len(ordered)):
        cand = ordered[i]
        if distance_m(last_f["lat"], last_f["lng"], cand["lat"], cand["lng"]) >= min_step_m:
            fwd.append(dict(cand))
            last_f = cand

    bwd_rev: list[dict[str, Any]] = []
    last_b = ordered[anchor_idx]
    for i in range(anchor_idx - 1, -1, -1):
        cand = ordered[i]
        if distance_m(last_b["lat"], last_b["lng"], cand["lat"], cand["lng"]) >= min_step_m:
            bwd_rev.append(dict(cand))
            last_b = cand
    bwd_rev.reverse()

    eff_limit = NAV_WINDOW_LIMIT if window_limit is None else window_limit
    if eff_limit is not None:
        bwd_rev = bwd_rev[-eff_limit:]
        fwd = fwd[:eff_limit]

    thinned = bwd_rev + [dict(ordered[anchor_idx])] + fwd
    for i, f in enumerate(thinned):
        if f.get("heading") is None:
            if i + 1 < len(thinned):
                f["heading"] = bearing_deg(f["lat"], f["lng"], thinned[i + 1]["lat"], thinned[i + 1]["lng"])
            elif i > 0:
                f["heading"] = bearing_deg(thinned[i - 1]["lat"], thinned[i - 1]["lng"], f["lat"], f["lng"])
            else:
                f["heading"] = 0.0
    return thinned


def _fetch_mapillary_seq_chunk(seq_id: str, after: str | None = None) -> tuple[list[dict[str, Any]], str | None]:
    fx = _load_walk_fixture()
    if fx is not None:
        seqs = fx.get("sequences") or {}
        all_items = list(seqs.get(seq_id) or [])
        page_size = int(fx.get("page_size") or len(all_items) or 500)
        start = int(after) if (after and after.isdigit()) else 0
        chunk = all_items[start : start + page_size]
        next_after = str(start + page_size) if (start + page_size) < len(all_items) else None
        out = [p for p in (_parse_frame_item(it, default_seq=seq_id) for it in chunk) if p is not None]
        return out, next_after

    tok = mapillary_token()
    if not tok or not seq_id:
        return [], None
    q = f"https://graph.mapillary.com/images?sequence_ids={urllib.parse.quote(seq_id)}&fields=id,computed_geometry,geometry,computed_compass_angle,compass_angle,captured_at&limit=500"
    if after:
        q += f"&after={urllib.parse.quote(after)}"
    with _api_sem:
        req = urllib.request.Request(q, headers={"Authorization": f"OAuth {tok}", "User-Agent": "LobbyGG-GeoStake/1.0"})
        # холодный запрос большой записи (1–2 тыс. кадров) у Mapillary идёт 5–10 с; повторный ~1 с
        with urllib.request.urlopen(req, timeout=25) as resp:
            d = json.loads(resp.read().decode("utf-8"))
    raw_list = d.get("data") or []
    parsed = [p for p in (_parse_frame_item(it, default_seq=seq_id) for it in raw_list) if p is not None]
    paging = d.get("paging") or {}
    cursors = paging.get("cursors") or {}
    next_after = cursors.get("after") if paging.get("next") or cursors.get("after") else None
    if not raw_list:
        next_after = None
    return parsed, next_after


def _ensure_seq_loaded(seq_id: str, target_id: str = "", load_next_chunk: bool = False) -> tuple[list[dict[str, Any]], bool]:
    """Load sequence frames in chunks and cache them. Returns (frames, is_complete)."""
    if not seq_id:
        return [], True
    now = time.time()
    with _state_lock:
        entry = _MAPILLARY_SEQ_CACHE.get(seq_id)
        if entry and entry.get("exp", 0) <= now:
            entry = None
            _MAPILLARY_SEQ_CACHE.pop(seq_id, None)
        if entry is None:
            entry = {"exp": now + 1800, "frames": [], "seen": set(), "after": None, "started": False, "done": False,
                     "lock": threading.Lock(), "retry_at": 0.0}
            _MAPILLARY_SEQ_CACHE[seq_id] = entry
        if entry.get("retry_at", 0) > now and not entry["frames"]:
            return [], False   # недавно не загрузилось — не долбим API на каждом шаге
    # один загрузчик на запись: предзагрузка при открытии раунда и первый /nav не качают её дважды
    with entry["lock"]:
        return _ensure_seq_loaded_locked(seq_id, entry, target_id, load_next_chunk)


def _ensure_seq_loaded_locked(seq_id: str, entry: dict[str, Any], target_id: str, load_next_chunk: bool) -> tuple[list[dict[str, Any]], bool]:
    pages_fetched = 0
    while pages_fetched < 6:
        with _state_lock:
            frames_snap = list(entry["frames"])
            done = bool(entry["done"])
            started = bool(entry["started"])
            after = entry["after"]
            has_target = (not target_id) or any(f["id"] == target_id for f in frames_snap)
            target_pos = next((i for i, f in enumerate(frames_snap) if f["id"] == target_id), -1) if target_id else 0

        if done:
            break
        need_fetch = False
        if not started:
            need_fetch = True
        elif not has_target:
            need_fetch = True
        elif target_id and target_pos >= 0 and (len(frames_snap) - 1 - target_pos) < 25:
            need_fetch = True
        elif load_next_chunk and pages_fetched == 0:
            need_fetch = True

        if not need_fetch:
            break

        try:
            chunk, next_after = _fetch_mapillary_seq_chunk(seq_id, after=after if started else None)
        except Exception as exc:
            logging.warning(f"geo: sequence fetch failed ({type(exc).__name__}), retry later")
            with _state_lock:
                if entry["frames"]:
                    entry["done"] = True          # часть записи уже есть — гуляем по ней
                else:
                    entry["retry_at"] = time.time() + 20   # пустой результат НЕ кэшируем на 30 минут
            break

        pages_fetched += 1
        with _state_lock:
            entry["started"] = True
            entry["exp"] = time.time() + 1800
            added = 0
            for item in chunk:
                if item["id"] not in entry["seen"]:
                    entry["seen"].add(item["id"])
                    entry["frames"].append(item)
                    added += 1
            if not next_after or next_after == after or added == 0:
                entry["after"] = None
                entry["done"] = True
            else:
                entry["after"] = next_after

    with _state_lock:
        if len(_MAPILLARY_SEQ_CACHE) > SEQ_CACHE_MAX:
            for sid, _v in sorted(_MAPILLARY_SEQ_CACHE.items(), key=lambda kv: kv[1].get("exp", 0))[: len(_MAPILLARY_SEQ_CACHE) - SEQ_CACHE_MAX]:
                if sid != seq_id:
                    _MAPILLARY_SEQ_CACHE.pop(sid, None)
        return list(entry["frames"]), bool(entry["done"])


def _resolve_node_sequence(node: dict[str, Any]) -> str:
    seq = str(node.get("seq") or "").strip()
    if seq:
        return seq
    fx = _load_walk_fixture()
    if fx is not None:
        for s_id, items in (fx.get("sequences") or {}).items():
            if any(str(it.get("id")) == node["id"] for it in items):
                node["seq"] = str(s_id)
                return str(s_id)
        return ""
    if node.get("source") != "mapillary" or str(node.get("img_url") or "").startswith("fixture://"):
        return ""
    tok = mapillary_token()
    if not tok or not node.get("id"):
        return ""
    try:
        api = f"https://graph.mapillary.com/{urllib.parse.quote(str(node['id']))}?fields=sequence,computed_geometry,geometry,computed_compass_angle,compass_angle"
        with _api_sem:
            req = urllib.request.Request(api, headers={"Authorization": f"OAuth {tok}", "User-Agent": "LobbyGG-GeoStake/1.0"})
            with urllib.request.urlopen(req, timeout=6) as resp:
                meta = json.loads(resp.read().decode("utf-8"))
        pf = _parse_frame_item(meta)
        if pf:
            node["seq"] = pf["seq"]
            node["lat"] = pf["lat"]
            node["lng"] = pf["lng"]
            if pf["heading"] is not None:
                node["heading"] = pf["heading"]
            return pf["seq"]
    except Exception:
        pass
    return ""


def _fetch_nearby_panos(lat: float, lng: float, radius_m: float = CROSS_RADIUS_METERS) -> list[dict[str, Any]]:
    fx = _load_walk_fixture()
    if fx is not None:
        out: list[dict[str, Any]] = []
        for s_id, items in (fx.get("sequences") or {}).items():
            for it in items:
                pf = _parse_frame_item(it, default_seq=str(s_id))
                if pf and distance_m(lat, lng, pf["lat"], pf["lng"]) <= radius_m + 5.0:
                    out.append(pf)
        return out

    tok = mapillary_token()
    if not tok:
        return []
    # ~12m cache grid so nearby frames reuse intersection lookups
    cell_key = (int(round(lat / 0.00011)), int(round(lng / 0.00015)))
    now = time.time()
    with _state_lock:
        cached = _MAPILLARY_BBOX_CACHE.get(cell_key)
        if cached and cached[0] > now:
            return list(cached[1])

    pad_m = radius_m + 6.0
    dlat = pad_m / 111320.0
    dlng = pad_m / (111320.0 * max(0.2, math.cos(math.radians(lat))))
    bbox = f"{lng - dlng:.6f},{lat - dlat:.6f},{lng + dlng:.6f},{lat + dlat:.6f}"
    api = (
        f"https://graph.mapillary.com/images?bbox={bbox}"
        "&is_pano=true&fields=id,computed_geometry,geometry,sequence,computed_compass_angle,compass_angle&limit=50"
    )
    try:
        with _api_sem:
            req = urllib.request.Request(api, headers={"Authorization": f"OAuth {tok}", "User-Agent": "LobbyGG-GeoStake/1.0"})
            with urllib.request.urlopen(req, timeout=6) as resp:
                d = json.loads(resp.read().decode("utf-8"))
        items = [p for p in (_parse_frame_item(it) for it in (d.get("data") or [])) if p is not None]
    except Exception:
        items = []

    with _state_lock:
        _MAPILLARY_BBOX_CACHE[cell_key] = (now + 1800, items)
        if len(_MAPILLARY_BBOX_CACHE) > BBOX_CACHE_MAX:
            for bc, _v in sorted(_MAPILLARY_BBOX_CACHE.items(), key=lambda kv: kv[1][0])[: len(_MAPILLARY_BBOX_CACHE) - BBOX_CACHE_MAX]:
                if bc != cell_key:
                    _MAPILLARY_BBOX_CACHE.pop(bc, None)
    return list(items)


def _init_walk_state(loc: dict[str, Any]) -> dict[str, Any]:
    lid = str(loc.get("id") or "")
    home_node: dict[str, Any] = {
        "id": lid,
        "source": str(loc.get("source") or "mapillary"),
        "seq": str(loc.get("sequence") or loc.get("seq") or ""),
        "lat": float(loc.get("lat") or 0.0),
        "lng": float(loc.get("lng") or 0.0),
        "heading": float(loc.get("heading") or 0.0),
        "img_url": str(loc.get("img_url") or ""),
    }
    return {
        "cur": "home",
        "steps": 0,
        "nodes": {"home": home_node},
        "id_to_tok": {lid: "home"} if lid else {},
        "thinned_seqs": {},
        "seq_anchors": {},
        "seq_raw_counts": {},
    }


def _alloc_walk_token(walk: dict[str, Any], frame: dict[str, Any]) -> str:
    fid = str(frame["id"])
    with _state_lock:
        existing = walk["id_to_tok"].get(fid)
        if existing and existing in walk["nodes"]:
            nd = walk["nodes"][existing]
            if frame.get("seq") and not nd.get("seq"):
                nd["seq"] = frame["seq"]
            if frame.get("heading") is not None:
                nd["heading"] = float(frame["heading"])
            if frame.get("img_url") and not nd.get("img_url"):
                nd["img_url"] = frame["img_url"]
            return existing
        tok = "st_" + secrets.token_hex(5)
        while tok in walk["nodes"]:
            tok = "st_" + secrets.token_hex(5)
        walk["nodes"][tok] = {
            "id": fid,
            "source": str(frame.get("source") or "mapillary"),
            "seq": str(frame.get("seq") or ""),
            "lat": float(frame["lat"]),
            "lng": float(frame["lng"]),
            "heading": float(frame["heading"] if frame.get("heading") is not None else 0.0),
            "img_url": str(frame.get("img_url") or ""),
        }
        walk["id_to_tok"][fid] = tok
        return tok


def compute_walk_nav(
    round_id: str,
    walk: dict[str, Any],
    cur_tok: str,
    blacklist: dict[str, set[str]] | None = None,
    reported_seqs: set[str] | None = None,
) -> dict[str, Any]:
    """Build directional street arrows with opaque tokens (never exposing lat/lng/sequence/Mapillary IDs)."""
    node = walk["nodes"][cur_tok]
    seq_id = _resolve_node_sequence(node)
    bl = blacklist if blacklist is not None else load_geo_blacklist()
    rep = reported_seqs if reported_seqs is not None else _reported_excluded_sequences()

    arrows: list[dict[str, Any]] = []
    can_step = walk["steps"] < MAX_STEPS_PER_ROUND

    if seq_id:
        thinned = walk["thinned_seqs"].get(seq_id)
        if thinned is None or not any(f["id"] == node["id"] for f in thinned):
            raw_frames, _done = _ensure_seq_loaded(seq_id, target_id=node["id"])
            thinned = thin_sequence_frames(raw_frames, anchor_id=node["id"])
            walk["thinned_seqs"][seq_id] = thinned
            walk["seq_anchors"][seq_id] = node["id"]
            walk["seq_raw_counts"][seq_id] = len(raw_frames)

        pos = next((i for i, f in enumerate(thinned) if f["id"] == node["id"]), -1)
        # If near the end of loaded chunk and upstream sequence has more pages, extend seamlessly
        if pos >= 0 and pos >= len(thinned) - 4 and NAV_WINDOW_LIMIT is None:
            raw_more, _done2 = _ensure_seq_loaded(seq_id, target_id=node["id"], load_next_chunk=True)
            prev_raw_n = walk["seq_raw_counts"].get(seq_id, 0)
            if len(raw_more) > prev_raw_n:
                anchor_id = walk["seq_anchors"].get(seq_id) or node["id"]
                thinned = thin_sequence_frames(raw_more, anchor_id=anchor_id)
                walk["thinned_seqs"][seq_id] = thinned
                walk["seq_raw_counts"][seq_id] = len(raw_more)
                pos = next((i for i, f in enumerate(thinned) if f["id"] == node["id"]), pos)

        if pos >= 0:
            cur_f = thinned[pos]
            node["lat"] = cur_f["lat"]
            node["lng"] = cur_f["lng"]
            if cur_f.get("heading") is not None:
                node["heading"] = float(cur_f["heading"])
            if cur_f.get("img_url") and not node.get("img_url"):
                node["img_url"] = cur_f["img_url"]

            if can_step:
                if pos + 1 < len(thinned):
                    nxt = thinned[pos + 1]
                    arrows.append({
                        "token": _alloc_walk_token(walk, nxt),
                        "bearing": bearing_deg(node["lat"], node["lng"], nxt["lat"], nxt["lng"]),
                        "kind": "forward",
                    })
                if pos - 1 >= 0:
                    prv = thinned[pos - 1]
                    arrows.append({
                        "token": _alloc_walk_token(walk, prv),
                        "bearing": bearing_deg(node["lat"], node["lng"], prv["lat"], prv["lng"]),
                        "kind": "back",
                    })

    # Intersections: panoramas from other sequences within ~25m
    if can_step and (seq_id or _load_walk_fixture() is not None):
        nearby = _fetch_nearby_panos(node["lat"], node["lng"], radius_m=CROSS_RADIUS_METERS)
        side_cands: list[tuple[float, dict[str, Any]]] = []
        for cand in nearby:
            if not cand.get("seq") or cand["seq"] == seq_id or cand["id"] == node["id"]:
                continue
            if is_loc_excluded(cand, bl, rep):
                continue
            d_m = distance_m(node["lat"], node["lng"], cand["lat"], cand["lng"])
            if CROSS_MIN_METERS <= d_m <= CROSS_RADIUS_METERS:
                side_cands.append((abs(d_m - 12.5), cand))
        side_cands.sort(key=lambda pair: pair[0])
        for _score, cand in side_cands:
            if len(arrows) >= MAX_ARROWS_PER_NODE:
                break
            b_side = bearing_deg(node["lat"], node["lng"], cand["lat"], cand["lng"])
            if all(angle_diff_deg(b_side, a["bearing"]) >= MIN_ARROW_SEP_DEG for a in arrows):
                arrows.append({
                    "token": _alloc_walk_token(walk, cand),
                    "bearing": b_side,
                    "kind": "side",
                })

    img_path = f"/games/api/geo/img/{round_id}" if cur_tok == "home" else f"/games/api/geo/img/{round_id}?t={cur_tok}"
    return {
        "cur": cur_tok,
        "is_home": cur_tok == "home",
        "steps_taken": walk["steps"],
        "step_limit": MAX_STEPS_PER_ROUND,
        "heading": round(float(node.get("heading") or 0.0), 1),
        "img_url": img_path,
        "arrows": arrows,
    }


@router.get("/api/geo/img/{round_id}")
async def geo_image(round_id: str, request: Request, hd: int = 0, t: str = ""):
    _gc_state()
    user = _auth_username(request)
    if not user:
        raise HTTPException(401, "auth_required")
    want_hd = bool(hd)
    tok_key = t.strip()
    is_home = (not tok_key) or (tok_key == "home")
    cache_key: Any = round_id if is_home else (round_id, tok_key)
    with _state_lock:
        rd = _ROUNDS.get(round_id)
        if not rd or rd["username"] != user:
            raise HTTPException(404, "round_not_found")
        if is_home:
            target_loc = dict(rd["loc"])
        else:
            walk = rd.get("_walk")
            if not walk or tok_key not in walk["nodes"]:
                raise HTTPException(400, "invalid_nav_step")
            target_loc = dict(walk["nodes"][tok_key])
        if not want_hd:
            cached = _IMG_CACHE.get(cache_key)
            if cached and cached[0] > time.time():
                return Response(
                    content=cached[1],
                    media_type="image/jpeg",
                    headers={"Cache-Control": "private, no-store"},
                )

    if want_hd:
        # HD (~4096px) не кэшируем в _IMG_CACHE и ограничиваем 2 одновременными загрузками (256 МБ контейнер)
        async with _get_hd_sem():
            img_bytes = await asyncio.to_thread(_fetch_panorama_bytes, target_loc, True)
        if not img_bytes:
            return Response(status_code=204, headers={"Cache-Control": "private, no-store"})
    else:
        img_bytes = await asyncio.to_thread(_fetch_panorama_bytes, target_loc)
        with _state_lock:
            if round_id in _ROUNDS and not _ROUNDS[round_id]["guessed"]:
                _IMG_CACHE[cache_key] = (time.time() + 300, img_bytes)
                while len(_IMG_CACHE) > IMG_CACHE_MAX:
                    _IMG_CACHE.pop(min(_IMG_CACHE, key=lambda k: _IMG_CACHE[k][0]), None)
    return Response(
        content=img_bytes,
        media_type="image/jpeg",
        headers={"Cache-Control": "private, no-store"},
    )


@router.get("/api/geo/nav/{round_id}")
async def geo_nav(round_id: str, request: Request, to: str | None = None):
    _gc_state()
    user = _auth_username(request)
    if not user:
        raise HTTPException(401, "auth_required")
    with _state_lock:
        rd = _ROUNDS.get(round_id)
        if not rd or rd["username"] != user:
            raise HTTPException(404, "round_not_found")
        walk = rd.get("_walk")
        if walk is None:
            walk = _init_walk_state(rd["loc"])
            rd["_walk"] = walk
        target_tok = walk["cur"]
        if to is not None:
            t_clean = to.strip()
            if t_clean not in walk["nodes"]:
                raise HTTPException(400, "invalid_nav_step")
            if t_clean != walk["cur"]:
                if t_clean != "home" and walk["steps"] >= MAX_STEPS_PER_ROUND:
                    raise HTTPException(400, "step_limit_reached")
                if t_clean != "home":
                    walk["steps"] += 1
                walk["cur"] = t_clean
            target_tok = t_clean

    nav_payload = await asyncio.to_thread(compute_walk_nav, round_id, walk, target_tok)
    return nav_payload


@router.post("/api/geo/report")
async def geo_report(request: Request):
    user = _auth_username(request)
    if not user:
        raise HTTPException(401, "auth_required")
    try:
        body = await request.json()
    except Exception:
        body = {}
    round_id = str(body.get("round_id") or "").strip()
    reason = str(body.get("reason") or "bad_frame").strip()[:120]
    with _state_lock:
        rd = _ROUNDS.get(round_id)
        if not rd or rd["username"] != user:
            raise HTTPException(404, "round_not_found")
        loc = rd["loc"]
        walk = rd.get("_walk")
        cur_node = walk["nodes"].get(walk["cur"]) if walk else None
        image_id = str((cur_node or loc).get("id") or loc.get("id") or "")
        seq_id = str(
            (cur_node or {}).get("seq")
            or loc.get("sequence")
            or loc.get("seq")
            or image_id
        )

    now_iso = datetime.now(timezone.utc).isoformat()
    con = _geo_db()
    try:
        with _db_lock:
            con.execute(
                "INSERT OR IGNORE INTO geo_reports(round_id, image_id, sequence_id, username, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                (round_id, image_id, seq_id, user, reason, now_iso),
            )
            con.commit()
    finally:
        con.close()
    return {"ok": True, "reported": True}


@router.post("/api/geo/guess")
async def geo_guess(request: Request):
    user = _auth_username(request)
    if not user:
        raise HTTPException(401, "auth_required")
    try:
        body = await request.json()
    except Exception:
        body = {}
    round_id = str(body.get("round_id") or "")
    try:
        g_lat = float(body.get("lat"))
        g_lng = float(body.get("lng"))
    except (TypeError, ValueError):
        raise HTTPException(400, "invalid_coords")

    if not (-90.0 <= g_lat <= 90.0 and -180.0 <= g_lng <= 180.0):
        raise HTTPException(400, "coords_out_of_range")

    now = time.time()
    with _state_lock:
        rd = _ROUNDS.get(round_id)
        if not rd or rd["username"] != user:
            raise HTTPException(404, "round_not_found")
        if rd["guessed"]:
            raise HTTPException(409, "already_guessed")
        rd["guessed"] = True
        for ck in [k for k in _IMG_CACHE if _img_cache_rid(k) == round_id]:
            _IMG_CACHE.pop(ck, None)
        game = _GAMES.get(rd["game_id"])
        timed_out = now > rd["expires_at"]
        loc = rd["loc"]
        bet = rd["bet"]

    dist_km = round(haversine_km(g_lat, g_lng, float(loc["lat"]), float(loc["lng"])), 2)
    mult = 0.0 if timed_out else calc_multiplier(dist_km)
    payout = int(round(bet * mult))

    con = _geo_db()
    try:
        now_iso = datetime.now(timezone.utc).isoformat()
        with _db_lock:
            if payout > 0:
                con.execute(
                    "UPDATE geo_wallet SET coins = coins + ?, updated_at = ? WHERE username = ?",
                    (payout, now_iso, user),
                )
            game_over = False
            game_summary = None
            if game:
                game["total_won"] += payout
                if not timed_out and (game["best_dist_km"] is None or dist_km < game["best_dist_km"]):
                    game["best_dist_km"] = dist_km
                if game["round_num"] >= game["rounds_total"]:
                    game["finished"] = True
                    game_over = True
                    net_profit = game["total_won"] - game["total_bet"]
                    con.execute(
                        "UPDATE geo_wallet SET games_played = games_played + 1, best_game = MAX(best_game, ?), updated_at = ? WHERE username = ?",
                        (game["total_won"], now_iso, user),
                    )
                    con.execute(
                        "INSERT INTO geo_scores(username, total_coins_won, total_bet, net_profit, best_dist_km, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                        (user, game["total_won"], game["total_bet"], net_profit, game["best_dist_km"], now_iso),
                    )
                    game_summary = {
                        "total_bet": game["total_bet"],
                        "total_won": game["total_won"],
                        "net_profit": net_profit,
                        "best_dist_km": game["best_dist_km"],
                    }
            con.commit()
            coins = con.execute("SELECT coins FROM geo_wallet WHERE username = ?", (user,)).fetchone()[0]
    finally:
        con.close()

    return {
        "round_id": round_id,
        "timed_out": timed_out,
        "distance_km": dist_km,
        "multiplier": mult,
        "bet": bet,
        "payout": payout,
        "coins": coins,
        "answer": {"lat": loc["lat"], "lng": loc["lng"]},
        "attribution": {
            "author": loc.get("author") or "Contributor",
            "license": loc.get("license") or "CC-BY-SA-4.0",
            "source": loc.get("source") or "panoramax",
            "captured_at": loc.get("captured_at") or "",
        },
        "game_over": game_over,
        "game_summary": game_summary,
    }


@router.get("/api/geo/leaderboard")
async def geo_leaderboard():
    con = _geo_db()
    try:
        top_coins = [
            {"username": r[0], "coins": r[1], "best_game": r[2], "games_played": r[3]}
            for r in con.execute(
                "SELECT username, coins, best_game, games_played FROM geo_wallet WHERE games_played > 0 ORDER BY coins DESC, best_game DESC LIMIT 20"
            ).fetchall()
        ]
        top_best = [
            {"username": r[0], "coins": r[1], "best_game": r[2], "games_played": r[3]}
            for r in con.execute(
                "SELECT username, coins, best_game, games_played FROM geo_wallet WHERE games_played > 0 ORDER BY best_game DESC, coins DESC LIMIT 20"
            ).fetchall()
        ]
        return JSONResponse({"top_coins": top_coins, "top_best": top_best})
    finally:
        con.close()
