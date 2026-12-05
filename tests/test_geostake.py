import json
import os
import struct
import sys
import time
from pathlib import Path

from unittest.mock import patch

import fastapi.staticfiles
import pytest
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parent.parent
_ORIG_SF_INIT = fastapi.staticfiles.StaticFiles.__init__
with patch.object(
    fastapi.staticfiles.StaticFiles,
    "__init__",
    lambda self, *a, **kw: _ORIG_SF_INIT(self, *a, **{**kw, "check_dir": False}),
):
    sys.path.insert(0, str(ROOT))
    import server  # noqa: E402
import geostake  # noqa: E402


@pytest.fixture
def client(tmp_path, monkeypatch):
    db_file = tmp_path / "users.db"
    secret_file = tmp_path / "auth_secret.txt"
    monkeypatch.setattr(server, "AUTH_DB", str(db_file))
    monkeypatch.setattr(server, "AUTH_SECRET_PATH", str(secret_file))
    monkeypatch.setattr(server, "_AUTH_SECRET", None)
    monkeypatch.setattr(server, "_auth_db_initialized", False)
    monkeypatch.setattr(geostake, "_geo_db_initialized", False)
    monkeypatch.setattr(server, "_RL", {})   # лимит регистраций (5/час на IP) — свой на каждый тест
    monkeypatch.setenv("GEO_POOL", str(ROOT / "tests" / "fixtures" / "geo_pool_test.json"))
    monkeypatch.delenv("GEO_GOOGLE_KEY", raising=False)
    monkeypatch.delenv("GEO_GOOGLE_DAILY_CAP", raising=False)
    monkeypatch.delenv("MAPILLARY_TOKEN", raising=False)          # тесты не должны брать настоящий ~/.mapillary_token
    monkeypatch.setenv("MAPILLARY_TOKEN_FILE", str(tmp_path / "no_token"))
    monkeypatch.delenv("GEO_WALK_FIXTURE", raising=False)
    monkeypatch.delenv("GEO_BLACKLIST", raising=False)
    monkeypatch.setattr(geostake, "_POOL_CACHE", None)
    monkeypatch.setattr(geostake, "_BLACKLIST_CACHE", None)
    monkeypatch.setattr(geostake, "_WALK_FIXTURE_CACHE", None)
    geostake._MAPILLARY_URL_CACHE.clear()
    geostake._MAPILLARY_HD_URL_CACHE.clear()
    geostake._MAPILLARY_SEQ_CACHE.clear()
    geostake._MAPILLARY_BBOX_CACHE.clear()
    with geostake._state_lock:
        geostake._GAMES.clear()
        geostake._ROUNDS.clear()
        geostake._IMG_CACHE.clear()
    return TestClient(server.app, base_url="https://testserver")


def _register_and_login(client: TestClient, username: str = "geouser") -> None:
    r = client.post("/auth/register", json={"username": username, "password": "password123"})
    assert r.status_code == 200, r.text
    tok = r.cookies.get("jsession") or server._make_session(username, "member")
    client.cookies.set("jsession", tok)


def test_google_guard_disabled_by_default(client, monkeypatch):
    assert geostake.google_allowed() is False
    assert geostake.consume_google_quota() is False
    usage = geostake.get_google_usage_today()
    assert usage["enabled"] is False
    assert usage["used"] == 0
    assert usage["cap"] == 0


def test_google_guard_key_set_but_zero_cap(client, monkeypatch):
    monkeypatch.setenv("GEO_GOOGLE_KEY", "AIzaFakeKey123")
    monkeypatch.setenv("GEO_GOOGLE_DAILY_CAP", "0")
    assert geostake.google_allowed() is False
    assert geostake.consume_google_quota() is False
    usage = geostake.get_google_usage_today()
    assert usage["enabled"] is False
    assert usage["used"] == 0


def test_google_guard_enforces_daily_cap(client, monkeypatch):
    monkeypatch.setenv("GEO_GOOGLE_KEY", "AIzaFakeKey123")
    monkeypatch.setenv("GEO_GOOGLE_DAILY_CAP", "2")
    assert geostake.google_allowed() is True
    assert geostake.consume_google_quota() is True
    assert geostake.consume_google_quota() is True
    assert geostake.google_allowed() is False
    assert geostake.consume_google_quota() is False
    usage = geostake.get_google_usage_today()
    assert usage["enabled"] is True
    assert usage["used"] == 2
    assert usage["cap"] == 2


def test_wallet_start_daily_and_rescue_bonuses(client):
    _register_and_login(client, "alice")
    r = client.get("/api/geo/wallet")
    assert r.status_code == 200
    assert r.json()["coins"] == 1000

    # Drop coins to 500 -> daily bonus +100 once per UTC day
    con = geostake._geo_db()
    con.execute("UPDATE geo_wallet SET coins = 500, last_daily = NULL WHERE username = 'alice'")
    con.commit()
    con.close()

    r2 = client.get("/api/geo/wallet")
    assert r2.json()["coins"] == 600
    assert r2.json()["bonus_given"] == 100

    # Calling again on the same day does NOT grant another daily bonus
    r3 = client.get("/api/geo/wallet")
    assert r3.json()["coins"] == 600
    assert r3.json()["bonus_given"] == 0

    # Drop coins to 0 -> rescue bonus +200 once per UTC day
    con = geostake._geo_db()
    con.execute("UPDATE geo_wallet SET coins = 0, last_rescue = NULL WHERE username = 'alice'")
    con.commit()
    con.close()

    r4 = client.get("/api/geo/wallet")
    assert r4.json()["coins"] == 200
    assert r4.json()["bonus_given"] == 200


def test_multiplier_tiers():
    assert geostake.calc_multiplier(0.2) == 5.0
    assert geostake.calc_multiplier(10.0) == 3.0
    assert geostake.calc_multiplier(100.0) == 2.0
    assert geostake.calc_multiplier(500.0) == 1.0
    assert geostake.calc_multiplier(1500.0) == 0.5
    assert geostake.calc_multiplier(3000.0) == 0.0


def test_strip_jpeg_exif_removes_app1():
    pano = (ROOT / "tests" / "fixtures" / "geo_test_pano.jpg").read_bytes()
    assert pano[:2] == b"\xff\xd8"
    payload = b"Exif\x00\x00SECRET_GPS_LAT_48_85"
    app1 = b"\xff\xe1" + struct.pack(">H", len(payload) + 2) + payload
    with_exif = b"\xff\xd8" + app1 + pano[2:]
    assert b"SECRET_GPS_LAT_48_85" in with_exif
    stripped = geostake.strip_jpeg_exif(with_exif)
    assert stripped[:2] == b"\xff\xd8"
    assert b"SECRET_GPS_LAT_48_85" not in stripped
    assert b"\xff\xe1" not in stripped[:64]


def test_full_round_proxy_single_guess_and_isolation(client, monkeypatch):
    _register_and_login(client, "bob")

    # Start game
    s = client.post("/api/geo/start")
    assert s.status_code == 200
    game_id = s.json()["game_id"]

    # Bet validation: too small & more than balance
    assert client.post("/api/geo/round", json={"game_id": game_id, "bet": 5}).status_code == 400
    assert client.post("/api/geo/round", json={"game_id": game_id, "bet": 99999}).status_code == 400

    # Start round 1 with bet=100
    rd = client.post("/api/geo/round", json={"game_id": game_id, "bet": 100})
    assert rd.status_code == 200
    rj = rd.json()
    assert rj["coins"] == 900
    assert "lat" not in rj and "lng" not in rj and "author" not in rj
    round_id = rj["round_id"]

    # Inject fake EXIF into fixture fetch to verify proxy strips it
    orig_bytes = (ROOT / "tests" / "fixtures" / "geo_test_pano.jpg").read_bytes()
    exif_payload = b"Exif\x00\x00GPS_LEAK_TEST"
    fake_with_exif = b"\xff\xd8\xff\xe1" + struct.pack(">H", len(exif_payload) + 2) + exif_payload + orig_bytes[2:]
    monkeypatch.setattr(geostake, "_fetch_panorama_bytes", lambda loc: geostake.strip_jpeg_exif(fake_with_exif))

    img_resp = client.get(f"/api/geo/img/{round_id}")
    assert img_resp.status_code == 200
    assert img_resp.headers["content-type"] == "image/jpeg"
    assert img_resp.content[:2] == b"\xff\xd8"
    assert b"GPS_LEAK_TEST" not in img_resp.content

    # Another user cannot read bob's image or guess bob's round
    c2 = TestClient(server.app, base_url="https://testserver")
    _register_and_login(c2, "eve")
    assert c2.get(f"/api/geo/img/{round_id}").status_code == 404
    assert c2.post("/api/geo/guess", json={"round_id": round_id, "lat": 0.0, "lng": 0.0}).status_code == 404

    # Exact guess on bob's round -> 5x payout
    ans_lat = geostake._ROUNDS[round_id]["loc"]["lat"]
    ans_lng = geostake._ROUNDS[round_id]["loc"]["lng"]
    g1 = client.post("/api/geo/guess", json={"round_id": round_id, "lat": ans_lat, "lng": ans_lng})
    assert g1.status_code == 200
    gj = g1.json()
    assert gj["distance_km"] == 0.0
    assert gj["multiplier"] == 5.0
    assert gj["payout"] == 500
    assert gj["coins"] == 1400
    assert gj["attribution"]["author"]

    # Second guess on same round -> 409 conflict
    g2 = client.post("/api/geo/guess", json={"round_id": round_id, "lat": ans_lat, "lng": ans_lng})
    assert g2.status_code == 409


def test_round_timeout_returns_zero_payout_and_5_rounds_leaderboard(client):
    _register_and_login(client, "charlie")
    game_id = client.post("/api/geo/start").json()["game_id"]

    # Round 1: expired timeout
    rd1 = client.post("/api/geo/round", json={"game_id": game_id, "bet": 100}).json()
    geostake._ROUNDS[rd1["round_id"]]["expires_at"] = time.time() - 5
    g1 = client.post("/api/geo/guess", json={"round_id": rd1["round_id"], "lat": 0.0, "lng": 0.0}).json()
    assert g1["timed_out"] is True
    assert g1["multiplier"] == 0.0
    assert g1["payout"] == 0
    assert g1["game_over"] is False

    # Rounds 2..5
    for _ in range(4):
        rd = client.post("/api/geo/round", json={"game_id": game_id, "bet": 50}).json()
        loc = geostake._ROUNDS[rd["round_id"]]["loc"]
        res = client.post("/api/geo/guess", json={"round_id": rd["round_id"], "lat": loc["lat"], "lng": loc["lng"]}).json()

    assert res["game_over"] is True
    assert res["game_summary"]["total_bet"] == 300
    assert res["game_summary"]["total_won"] == 1000

    lb = client.get("/api/geo/leaderboard").json()
    assert any(row["username"] == "charlie" for row in lb["top_coins"])
    assert any(row["username"] == "charlie" for row in lb["top_best"])


def test_real_pool_ships_next_to_code(monkeypatch):
    """На проде пул лежит рядом с server.py (/app/geo_pool.json), а не в /data."""
    from collections import Counter

    monkeypatch.delenv("GEO_POOL", raising=False)
    monkeypatch.setattr(geostake, "_POOL_CACHE", None)
    pool_path = ROOT / "geo_pool.json"
    assert pool_path.is_file()
    assert pool_path.stat().st_size <= 3 * 1024 * 1024, "geo_pool.json exceeds 3 MB"

    pool = geostake.load_geo_pool()
    assert len(pool) >= 2500   # после фильтров качества 20c (короткие, «пробки», пустые дороги): 2832
    assert all(
        p.get("lat") is not None
        and p.get("lng") is not None
        and (p.get("img_url") or (p.get("source") == "mapillary" and p.get("id")))
        for p in pool
    )
    countries = [str(p.get("country") or "").upper() for p in pool]
    assert all(len(c) == 2 and c.isalpha() for c in countries)
    assert "UK" not in countries, "ISO-3166: Великобритания — GB"
    counts = Counter(countries)
    assert len(counts) >= 100, f"too few countries: {len(counts)}"
    max_share = max(counts.values()) / len(pool)
    assert max_share <= 0.03, f"country share too high: {max_share:.3f} ({counts.most_common(3)})"
    seqs = [str(p["sequence"]) for p in pool if p.get("sequence")]
    assert len(seqs) == len(set(seqs)), "duplicate sequences in geo_pool.json"


def test_five_round_game_never_repeats_countries(client):
    _register_and_login(client, "countryuser")
    r = client.post("/api/geo/start")
    assert r.status_code == 200, r.text
    game_id = r.json()["game_id"]

    seen_countries = []
    for round_idx in range(1, 6):
        rr = client.post("/api/geo/round", json={"game_id": game_id, "bet": 10})
        assert rr.status_code == 200, f"round {round_idx}: {rr.text}"
        round_id = rr.json()["round_id"]
        gr = client.post("/api/geo/guess", json={"round_id": round_id, "lat": 48.85, "lng": 2.35})
        assert gr.status_code == 200, f"guess {round_idx}: {gr.text}"
        with geostake._state_lock:
            rnd = geostake._ROUNDS[round_id]
            seen_countries.append(geostake._loc_country(rnd["loc"]))

    assert len(seen_countries) == 5
    assert len(set(seen_countries)) == 5, f"repeated countries in 5 rounds: {seen_countries}"


def test_gc_drops_stale_rounds_games_and_images(client):
    _register_and_login(client, "gcuser")
    gid = client.post("/api/geo/start").json()["game_id"]
    rid = client.post("/api/geo/round", json={"game_id": gid, "bet": 10}).json()["round_id"]
    assert client.get(f"/api/geo/img/{rid}").status_code == 200
    assert rid in geostake._IMG_CACHE
    with geostake._state_lock:
        geostake._ROUNDS[rid]["expires_at"] = time.time() - 700
        geostake._GAMES[gid]["created_at"] = time.time() - geostake.GAME_TTL_SEC - 1
    geostake._gc_state(force=True)
    assert rid not in geostake._ROUNDS
    assert gid not in geostake._GAMES
    assert rid not in geostake._IMG_CACHE


def test_image_cache_is_bounded(client, monkeypatch):
    monkeypatch.setattr(geostake, "IMG_CACHE_MAX", 3)
    _register_and_login(client, "cacheuser")
    for _ in range(5):
        gid = client.post("/api/geo/start").json()["game_id"]
        rid = client.post("/api/geo/round", json={"game_id": gid, "bet": 10}).json()["round_id"]
        assert client.get(f"/api/geo/img/{rid}").status_code == 200
    assert len(geostake._IMG_CACHE) <= 3


def test_empty_pool_does_not_take_coins(client, monkeypatch, tmp_path):
    empty = tmp_path / "empty.json"
    empty.write_text("[]")
    monkeypatch.setenv("GEO_POOL", str(empty))
    monkeypatch.setattr(geostake, "_pool_candidates", lambda: [empty])
    _register_and_login(client, "emptyuser")
    before = client.get("/api/geo/wallet").json()["coins"]
    gid = client.post("/api/geo/start").json()["game_id"]
    r = client.post("/api/geo/round", json={"game_id": gid, "bet": 50})
    assert r.status_code == 503
    assert client.get("/api/geo/wallet").json()["coins"] == before
    # после ошибки игра не «залипает» в состоянии открытия раунда
    assert geostake._GAMES[gid].get("opening") is False


def test_mapillary_token_from_env_or_file(monkeypatch, tmp_path):
    monkeypatch.delenv("MAPILLARY_TOKEN", raising=False)
    monkeypatch.setenv("MAPILLARY_TOKEN_FILE", str(tmp_path / "missing"))
    assert geostake.mapillary_token() == ""
    p = tmp_path / "tok"
    p.write_text("MLY|file-token\n")
    monkeypatch.setenv("MAPILLARY_TOKEN_FILE", str(p))
    assert geostake.mapillary_token() == "MLY|file-token"
    monkeypatch.setenv("MAPILLARY_TOKEN", "MLY|env-token")
    assert geostake.mapillary_token() == "MLY|env-token"


def test_hd_image_not_cached_and_active_round_resumes(client):
    _register_and_login(client, "hdresumeuser")
    assert client.get("/api/geo/active").json()["active"] is None
    gid = client.post("/api/geo/start").json()["game_id"]
    rd = client.post("/api/geo/round", json={"game_id": gid, "bet": 20}).json()
    rid = rd["round_id"]

    act = client.get("/api/geo/active").json()["active"]
    assert act is not None and act["round_id"] == rid and act["bet"] == 20

    # HD не кладётся в _IMG_CACHE
    assert client.get(f"/api/geo/img/{rid}?hd=1").status_code == 200
    assert rid not in geostake._IMG_CACHE

    # SD кладётся в _IMG_CACHE
    assert client.get(f"/api/geo/img/{rid}").status_code == 200
    assert rid in geostake._IMG_CACHE

    # После guess активный раунд очищается
    assert client.post("/api/geo/guess", json={"round_id": rid, "lat": 48.85, "lng": 2.35}).status_code == 200
    assert client.get("/api/geo/active").json()["active"] is None


def test_no_mapillary_token_refuses_round_without_taking_coins(client, monkeypatch, tmp_path):
    pool = tmp_path / "mly.json"
    pool.write_text(json.dumps([{"id": "111", "source": "mapillary", "lat": 1.0, "lng": 2.0, "country": "KE",
                                 "heading": 0, "author": "a", "license": "CC-BY-SA-4.0"}]))
    monkeypatch.setattr(geostake, "_pool_candidates", lambda: [pool])
    _register_and_login(client, "notokenuser")
    before = client.get("/api/geo/wallet").json()["coins"]
    gid = client.post("/api/geo/start").json()["game_id"]
    r = client.post("/api/geo/round", json={"game_id": gid, "bet": 50})
    assert r.status_code == 503
    assert client.get("/api/geo/wallet").json()["coins"] == before


class _FakeResp:
    def __init__(self, body: bytes):
        self._b = body
    def read(self, *_a):
        return self._b
    def __enter__(self):
        return self
    def __exit__(self, *_a):
        return False


@pytest.mark.parametrize("width,expect_hd", [(4096, True), (5760, True), (12288, False), (2048, False)])
def test_mapillary_hd_only_for_reasonable_originals(client, monkeypatch, width, expect_hd):
    monkeypatch.setenv("MAPILLARY_TOKEN", "MLY|fake")
    body = json.dumps({"width": width, "thumb_2048_url": "https://x/sd.jpg", "thumb_original_url": "https://x/orig.jpg"}).encode()
    monkeypatch.setattr(geostake.urllib.request, "urlopen", lambda *a, **k: _FakeResp(body))
    loc = {"id": f"hd{width}", "source": "mapillary"}
    assert geostake._resolve_image_url(loc) == "https://x/sd.jpg"
    assert geostake._resolve_image_url(loc, hd=True) == ("https://x/orig.jpg" if expect_hd else "")
    if not expect_hd:
        assert geostake._fetch_panorama_bytes(loc, hd=True) == b""     # → 204, клиент остаётся на 2048


def test_thin_sequence_frames_8m_and_chunked_pagination(client, monkeypatch, tmp_path):
    """20b: прореживание кадров ближе 8 м с сохранением стартового кадра + подгрузка по частям."""
    base_lat, base_lng = 48.85000, 2.35000
    dlat_1m = 1.0 / 111320.0
    # Offsets in meters from anchor: -20, -19, -11, -3, 0 (anchor), +1, +2.5, +7.5, +9, +10, +21
    offsets_m = [-20.0, -19.0, -11.0, -3.0, 0.0, 1.0, 2.5, 7.5, 9.0, 10.0, 21.0]
    raw = [
        {
            "id": f"f_{idx}",
            "lat": base_lat + m * dlat_1m,
            "lng": base_lng,
            "captured_at": 1000 + idx * 10,
        }
        for idx, m in enumerate(offsets_m)
    ]
    anchor_id = "f_4"  # offset 0.0m
    thinned = geostake.thin_sequence_frames(raw, anchor_id=anchor_id, min_step_m=8.0)
    kept_ids = [f["id"] for f in thinned]
    assert anchor_id in kept_ids
    # Every adjacent pair in thinned MUST be >= 8.0 meters apart
    for i in range(len(thinned) - 1):
        step_d = geostake.distance_m(thinned[i]["lat"], thinned[i]["lng"], thinned[i + 1]["lat"], thinned[i + 1]["lng"])
        assert step_d >= 8.0, f"step {i}->{i+1} too short: {step_d:.2f}m"
    # Expected kept: -20 (f_0), -11 (f_2), 0 (f_4), +9 (f_8), +21 (f_10)
    assert kept_ids == ["f_0", "f_2", "f_4", "f_8", "f_10"]

    # Verify chunked pagination across 3 chunks (page_size=20, 55 frames spaced 10m apart)
    dlat_10m = 10.0 / 111320.0
    paged_frames = [
        {
            "id": f"chunk_img_{i}",
            "lat": base_lat + i * dlat_10m,
            "lng": base_lng,
            "heading": 0.0,
            "captured_at": 2000 + i * 100,
            "img_url": "fixture://geo_test_pano.jpg",
        }
        for i in range(55)
    ]
    fx_path = tmp_path / "chunked_walk.json"
    fx_path.write_text(json.dumps({"page_size": 20, "sequences": {"seq_paged": paged_frames}}))
    pool_path = tmp_path / "chunked_pool.json"
    pool_path.write_text(json.dumps([{
        "id": "chunk_img_0",
        "source": "mapillary",
        "sequence": "seq_paged",
        "lat": base_lat,
        "lng": base_lng,
        "heading": 0.0,
        "country": "FR",
        "img_url": "fixture://geo_test_pano.jpg",
    }]))
    monkeypatch.setenv("GEO_WALK_FIXTURE", str(fx_path))
    monkeypatch.setenv("GEO_POOL", str(pool_path))

    _register_and_login(client, "chunkwalker")
    gid = client.post("/api/geo/start").json()["game_id"]
    rid = client.post("/api/geo/round", json={"game_id": gid, "bet": 10}).json()["round_id"]

    # Walk 45 steps forward through all 3 chunks without hitting any ±10 boundary
    nav = client.get(f"/api/geo/nav/{rid}").json()
    for step_idx in range(45):
        fwd = next((a for a in nav["arrows"] if a["kind"] == "forward"), None)
        assert fwd is not None, f"stopped early at step {step_idx}"
        nav = client.get(f"/api/geo/nav/{rid}?to={fwd['token']}").json()
    assert nav["steps_taken"] == 45
    assert nav["is_home"] is False


def test_walk_arrows_side_branches_and_start_frame_scoring(client, monkeypatch, tmp_path):
    """20b: сборка стрелок основной записи и боковых улиц (~25 м), фильтрация дублей (<35°) и расчёт ответа от старта."""
    base_lat, base_lng = 48.85000, 2.35000
    dlat_12m = 12.0 / 111320.0
    dlng_12m = 12.0 / (111320.0 * 0.658)

    seq_main = [
        {"id": f"main_{i}", "lat": base_lat + (i - 2) * dlat_12m, "lng": base_lng, "heading": 0.0,
         "captured_at": 1000 + i * 10, "img_url": "fixture://geo_test_pano.jpg"}
        for i in range(8)
    ]
    # Cross street East & West within 25m of main_2 (base_lat, base_lng)
    seq_cross = [
        {"id": "cross_w1", "lat": base_lat, "lng": base_lng - dlng_12m, "heading": 270.0,
         "captured_at": 2000, "img_url": "fixture://geo_test_pano.jpg"},
        {"id": "cross_e1", "lat": base_lat, "lng": base_lng + dlng_12m, "heading": 90.0,
         "captured_at": 2010, "img_url": "fixture://geo_test_pano.jpg"},
        {"id": "cross_e2", "lat": base_lat, "lng": base_lng + 2 * dlng_12m, "heading": 90.0,
         "captured_at": 2020, "img_url": "fixture://geo_test_pano.jpg"},
    ]
    # Parallel duplicate lane 6m North (~0° bearing, within <35° of forward arrow -> must be suppressed)
    seq_parallel = [
        {"id": "par_1", "lat": base_lat + dlat_12m, "lng": base_lng + 0.00001, "heading": 2.0,
         "captured_at": 3000, "img_url": "fixture://geo_test_pano.jpg"}
    ]
    # Far street 45m away (>25m -> must NOT appear)
    seq_far = [
        {"id": "far_1", "lat": base_lat, "lng": base_lng + 4 * dlng_12m, "heading": 90.0,
         "captured_at": 4000, "img_url": "fixture://geo_test_pano.jpg"}
    ]

    fx_path = tmp_path / "branches.json"
    fx_path.write_text(json.dumps({
        "sequences": {
            "s_main": seq_main,
            "s_cross": seq_cross,
            "s_parallel": seq_parallel,
            "s_far": seq_far,
        }
    }))
    pool_path = tmp_path / "branch_pool.json"
    pool_path.write_text(json.dumps([{
        "id": "main_2",
        "source": "mapillary",
        "sequence": "s_main",
        "lat": base_lat,
        "lng": base_lng,
        "heading": 0.0,
        "country": "FR",
        "img_url": "fixture://geo_test_pano.jpg",
    }]))
    monkeypatch.setenv("GEO_WALK_FIXTURE", str(fx_path))
    monkeypatch.setenv("GEO_POOL", str(pool_path))

    _register_and_login(client, "branchuser")
    gid = client.post("/api/geo/start").json()["game_id"]
    rid = client.post("/api/geo/round", json={"game_id": gid, "bet": 100}).json()["round_id"]

    nav0 = client.get(f"/api/geo/nav/{rid}").json()
    kinds = [a["kind"] for a in nav0["arrows"]]
    assert "forward" in kinds
    assert "back" in kinds
    side_arrows = [a for a in nav0["arrows"] if a["kind"] == "side"]
    assert len(side_arrows) == 2  # East (~90°) and West (~270°); parallel & >25m excluded
    bearings = sorted(round(a["bearing"]) for a in side_arrows)
    assert 80 <= bearings[0] <= 100
    assert 260 <= bearings[1] <= 280

    # Turn East onto s_cross and walk further East
    east_tok = next(a["token"] for a in side_arrows if 80 <= a["bearing"] <= 100)
    nav1 = client.get(f"/api/geo/nav/{rid}?to={east_tok}").json()
    assert nav1["cur"] == east_tok
    fwd_east = next(a for a in nav1["arrows"] if a["kind"] == "forward")
    nav2 = client.get(f"/api/geo/nav/{rid}?to={fwd_east['token']}").json()
    assert nav2["steps_taken"] == 2

    # Final guess MUST still be scored against the STARTING frame (base_lat, base_lng), NOT current walked frame
    g = client.post("/api/geo/guess", json={"round_id": rid, "lat": base_lat, "lng": base_lng}).json()
    assert g["distance_km"] == 0.0
    assert g["multiplier"] == 5.0


def test_anticheat_no_coords_or_ids_in_any_geo_response(client, monkeypatch):
    """20b античит: ни в одном игровом ответе /api/geo/* нет lat/lng/geometry/sequence/ID Mapillary."""
    monkeypatch.setenv("GEO_POOL", str(ROOT / "tests" / "fixtures" / "geo_walk_pool.json"))
    monkeypatch.setenv("GEO_WALK_FIXTURE", str(ROOT / "tests" / "fixtures" / "geo_walk_sequences.json"))

    _register_and_login(client, "anticheatuser")
    forbidden_keys = {
        "lat", "lng", "lon", "latitude", "longitude",
        "geometry", "computed_geometry", "coordinates",
        "sequence", "sequence_id", "seq", "image_id",
    }
    forbidden_substrings = (
        "mly_secret_img_",
        "mly_secret_cross_",
        "seq_secret_walk_",
        "48.85",
        "2.35",
    )

    def _assert_clean_payload(label: str, payload):
        raw_text = json.dumps(payload)
        for sub in forbidden_substrings:
            assert sub not in raw_text, f"Leak '{sub}' in {label}: {raw_text}"

        def _walk_obj(obj):
            if isinstance(obj, dict):
                for k, v in obj.items():
                    assert k not in forbidden_keys, f"Forbidden key '{k}' in {label}: {raw_text}"
                    _walk_obj(v)
            elif isinstance(obj, list):
                for el in obj:
                    _walk_obj(el)

        _walk_obj(payload)

    _assert_clean_payload("wallet", client.get("/api/geo/wallet").json())
    st = client.post("/api/geo/start").json()
    _assert_clean_payload("start", st)
    rd = client.post("/api/geo/round", json={"game_id": st["game_id"], "bet": 20}).json()
    _assert_clean_payload("round", rd)
    rid = rd["round_id"]

    _assert_clean_payload("active", client.get("/api/geo/active").json())
    nav0 = client.get(f"/api/geo/nav/{rid}").json()
    _assert_clean_payload("nav0", nav0)
    assert len(nav0["arrows"]) >= 2

    tok1 = nav0["arrows"][0]["token"]
    assert tok1.startswith("st_")
    nav1 = client.get(f"/api/geo/nav/{rid}?to={tok1}").json()
    _assert_clean_payload("nav1", nav1)

    img_r = client.get(f"/api/geo/img/{rid}?t={tok1}")
    assert img_r.status_code == 200
    assert img_r.headers["content-type"] == "image/jpeg"

    rep = client.post("/api/geo/report", json={"round_id": rid}).json()
    _assert_clean_payload("report", rep)


def test_two_reports_exclude_sequence_and_blacklist_file(client, monkeypatch, tmp_path):
    """20c: после 2 жалоб на запись она исключается; чёрный список geo_blacklist.json фильтрует записи и авторов."""
    pool_data = [
        {"id": "bad_1", "source": "panoramax", "sequence": "seq_bad_rep", "lat": 10.0, "lng": 10.0,
         "country": "IT", "author": "NormalUser", "img_url": "fixture://geo_test_pano.jpg"},
        {"id": "bl_auth_1", "source": "panoramax", "sequence": "seq_freemap", "lat": 48.7, "lng": 19.1,
         "country": "SK", "author": "Freemap.sk Team", "img_url": "fixture://geo_test_pano.jpg"},
        {"id": "bl_seq_1", "source": "panoramax", "sequence": "seq_blacklisted_manual", "lat": 50.1, "lng": 14.4,
         "country": "CZ", "author": "Someone", "img_url": "fixture://geo_test_pano.jpg"},
        {"id": "good_1", "source": "panoramax", "sequence": "seq_clean_ok", "lat": 40.4, "lng": -3.7,
         "country": "ES", "author": "CleanMapper", "img_url": "fixture://geo_test_pano.jpg"},
    ]
    pool_path = tmp_path / "rep_pool.json"
    pool_path.write_text(json.dumps(pool_data))
    bl_path = tmp_path / "blacklist.json"
    bl_path.write_text(json.dumps({
        "sequences": ["seq_blacklisted_manual"],
        "authors": ["freemap.sk"],
        "ids": [],
    }))
    monkeypatch.setenv("GEO_POOL", str(pool_path))
    monkeypatch.setenv("GEO_BLACKLIST", str(bl_path))

    # Blacklisted SK & CZ entries are never selected
    for _ in range(12):
        picked = geostake._select_location(set())
        assert picked["id"] in {"bad_1", "good_1"}

    # Report 1 by user1 on bad_1
    _register_and_login(client, "repuser1")
    gid1 = client.post("/api/geo/start").json()["game_id"]
    # Force round onto bad_1 to report it deterministically
    rd1 = client.post("/api/geo/round", json={"game_id": gid1, "bet": 10}).json()
    with geostake._state_lock:
        geostake._ROUNDS[rd1["round_id"]]["loc"] = dict(pool_data[0])
        geostake._ROUNDS[rd1["round_id"]].pop("_walk", None)
    r_rep1 = client.post("/api/geo/report", json={"round_id": rd1["round_id"]})
    assert r_rep1.status_code == 200
    # Duplicate report in same round by same user does not count twice
    client.post("/api/geo/report", json={"round_id": rd1["round_id"]})
    assert "seq_bad_rep" not in geostake._reported_excluded_sequences()

    # Report 2 by user2 -> now seq_bad_rep has 2 reports and MUST be excluded!
    c2 = TestClient(server.app, base_url="https://testserver")
    _register_and_login(c2, "repuser2")
    gid2 = c2.post("/api/geo/start").json()["game_id"]
    rd2 = c2.post("/api/geo/round", json={"game_id": gid2, "bet": 10}).json()
    with geostake._state_lock:
        geostake._ROUNDS[rd2["round_id"]]["loc"] = dict(pool_data[0])
        geostake._ROUNDS[rd2["round_id"]].pop("_walk", None)
    assert c2.post("/api/geo/report", json={"round_id": rd2["round_id"]}).status_code == 200
    assert "seq_bad_rep" in geostake._reported_excluded_sequences()

    for _ in range(15):
        picked = geostake._select_location(set())
        assert picked["id"] == "good_1"


def test_pool_builder_filters_offline_fixtures(monkeypatch):
    """20c: фильтры tools/build_geo_pool.py работают без сети и без токена на фикстурах."""
    from tools import build_geo_pool as bgp

    monkeypatch.delenv("MAPILLARY_TOKEN", raising=False)
    dlat_12m = 12.0 / 111320.0
    dlat_1m = 1.0 / 111320.0

    good_seq = [{"id": f"g_{i}", "lat": 45.0 + i * dlat_12m, "lng": 7.0, "captured_at": 1000 + i} for i in range(35)]
    short_seq = [{"id": f"s_{i}", "lat": 45.0 + i * dlat_12m, "lng": 7.0, "captured_at": 1000 + i} for i in range(18)]
    # 35 frames, 24 steps of 0.8m (<2m) and 10 steps of 10m -> 24/34 = 70.6% < 2m -> rejected
    crawl_seq = []
    cur_lat = 45.0
    for i in range(35):
        crawl_seq.append({"id": f"c_{i}", "lat": cur_lat, "lng": 7.0, "captured_at": 1000 + i})
        cur_lat += dlat_1m * 0.8 if i < 24 else dlat_12m

    rich_dets = [
        {"value": "construction--structure--building"},
        {"value": "object--traffic-sign--front"},
        {"value": "object--street-light"},
        {"value": "construction--flat--crosswalk-plain"},
    ]
    empty_road_dets = [
        {"value": "nature--sky"},
        {"value": "construction--flat--road"},
        {"value": "nature--vegetation"},
        {"value": "void--ego-vehicle"},
    ]

    fixture_bundle = {
        "blacklist": {
            "sequences": ["seq_banned"],
            "authors": ["freemap.sk"],
            "ids": [],
        },
        "candidates": [
            {"id": "cand_ok", "sequence": "seq_good", "author": "good_mapper", "lat": 45.0, "lng": 7.0, "country": "IT"},
            {"id": "cand_short", "sequence": "seq_short", "author": "good_mapper", "lat": 45.1, "lng": 7.1, "country": "IT"},
            {"id": "cand_crawl", "sequence": "seq_crawl", "author": "good_mapper", "lat": 45.2, "lng": 7.2, "country": "IT"},
            {"id": "cand_empty", "sequence": "seq_good_empty", "author": "good_mapper", "lat": 45.3, "lng": 7.3, "country": "IT"},
            {"id": "cand_bl_author", "sequence": "seq_good_bl", "author": "Freemap.sk", "lat": 48.7, "lng": 19.1, "country": "SK"},
            {"id": "cand_bl_seq", "sequence": "seq_banned", "author": "other", "lat": 48.8, "lng": 19.2, "country": "SK"},
        ],
        "sequences": {
            "seq_good": good_seq,
            "seq_short": short_seq,
            "seq_crawl": crawl_seq,
            "seq_good_empty": good_seq,
            "seq_good_bl": good_seq,
            "seq_banned": good_seq,
        },
        "detections": {
            "cand_ok": rich_dets,
            "cand_short": rich_dets,
            "cand_crawl": rich_dets,
            "cand_empty": empty_road_dets,
            "cand_bl_author": rich_dets,
            "cand_bl_seq": rich_dets,
        },
    }

    accepted, rejected = bgp.filter_pool_from_fixtures(fixture_bundle)
    assert [c["id"] for c in accepted] == ["cand_ok"]
    assert rejected == {
        "cand_short": "short_sequence",
        "cand_crawl": "mostly_duplicate_frames",
        "cand_empty": "empty_road",
        "cand_bl_author": "blacklisted",
        "cand_bl_seq": "blacklisted",
    }


def test_seq_fetch_failure_is_not_cached(monkeypatch):
    """Сбой/тайм-аут Mapillary не должен на 30 минут оставлять запись пустой (раунд без стрелок вперёд/назад)."""
    monkeypatch.setattr(geostake, "_MAPILLARY_SEQ_CACHE", {})
    frames = [{"id": f"f{i}", "seq": "S1", "lat": 50.0 + i * 1e-4, "lng": 10.0, "heading": 0.0, "source": "mapillary"} for i in range(5)]
    calls = {"n": 0}

    def flaky(seq_id, after=None):
        calls["n"] += 1
        if calls["n"] == 1:
            raise TimeoutError("cold Mapillary request")
        return list(frames), None

    monkeypatch.setattr(geostake, "_fetch_mapillary_seq_chunk", flaky)
    got, done = geostake._ensure_seq_loaded("S1", target_id="f2")
    assert got == [] and done is False
    got, _ = geostake._ensure_seq_loaded("S1", target_id="f2")      # сразу после сбоя API не долбим
    assert got == [] and calls["n"] == 1
    geostake._MAPILLARY_SEQ_CACHE["S1"]["retry_at"] = 0              # прошло 20 с
    got, done = geostake._ensure_seq_loaded("S1", target_id="f2")
    assert [f["id"] for f in got] == [f["id"] for f in frames] and done is True and calls["n"] == 2


def test_register_limit_counts_only_created_accounts(client, monkeypatch):
    """Опечатки/занятое имя не должны блокировать регистрацию всей квартире на одном IP (было: 5 любых попыток/час)."""
    import server
    for i in range(12):   # 12 неудачных попыток (короткий пароль)
        assert client.post("/auth/register", json={"username": f"fam{i}", "password": "1"}).json()["ok"] is False
    for i in range(10):   # всё равно можно создать 10 аккаунтов
        r = client.post("/auth/register", json={"username": f"fam_ok{i}", "password": "secret123"}).json()
        assert r["ok"] is True, (i, r)
    r = client.post("/auth/register", json={"username": "fam_ok_x", "password": "secret123"}).json()
    assert r["ok"] is False and "много" in r["error"]
