"""Шпион: свои наборы карточек (за аккаунтом хоста) и ИИ-крафт по любой теме, не только персонажи."""
import asyncio
import json
import sys
from pathlib import Path
from unittest.mock import patch

import fastapi.staticfiles

ROOT = Path(__file__).resolve().parent.parent
_ORIG_SF_INIT = fastapi.staticfiles.StaticFiles.__init__
with patch.object(fastapi.staticfiles.StaticFiles, "__init__",
                  lambda self, *a, **kw: _ORIG_SF_INIT(self, *a, **{**kw, "check_dir": False})):
    sys.path.insert(0, str(ROOT))
    import server  # noqa: E402


class WS:
    def __init__(self):
        self.sent = []

    async def send_json(self, m):
        self.sent.append(m)


def room_with(host_user="katok"):
    room = {"code": "T", "host": "a", "state": "lobby", "game": "spy",
            "players": {k: {"name": k.upper(), "ws": WS(), "role": None, "alive": True, "user": host_user if k == "a" else "x" + k}
                        for k in "abc"}}
    server.spy_init(room)
    return room


CARDS = "Госпром\nЗеркальная струя, Сумская\nСумская\nБарабашово; Парк Горького\nметро Holodna Gora\n<b>Площадь</b> Свободы"


def test_parse_cards_splits_dedups_and_strips_html():
    c = server.parse_pack_cards(CARDS)
    assert c == ["Госпром", "Зеркальная струя", "Сумская", "Барабашово", "Парк Горького", "метро Holodna Gora", "bПлощадь/b Свободы"]


def test_save_activate_play_and_persist(tmp_path, monkeypatch):
    monkeypatch.setattr(server, "USER_PACKS_FILE", str(tmp_path / "u.json"))
    monkeypatch.setattr(server, "USER_PACKS", {})
    room = room_with()
    assert server.spy_mine_save(room, "Мой Харьков", CARDS) is None
    assert "me:Мой Харьков" in room["spy_active"]
    saved = json.loads((tmp_path / "u.json").read_text(encoding="utf-8"))
    assert list(saved["katok"]) == ["Мой Харьков"]
    pl = server.spy_packs_payload(room)
    assert pl["mine"][0]["name"] == "Мой Харьков" and pl["mine"][0]["count"] == 7 and pl["mine"][0]["active"]
    # играем только своим набором
    room["spy_active"] = ["me:Мой Харьков"]
    asyncio.new_event_loop().run_until_complete(server.start_spy(room, 5))
    roles = [m for p in room["players"].values() for m in p["ws"].sent if m.get("type") == "role"]
    assert roles, [p["ws"].sent for p in room["players"].values()]
    words = {json.dumps(r, ensure_ascii=False) for r in roles}
    assert any(c in w for w in words for c in server.parse_pack_cards(CARDS))
    # новая комната того же хоста видит набор (переживает комнату)
    assert server.spy_packs_payload(room_with())["mine"][0]["name"] == "Мой Харьков"
    # другой хост — не видит
    assert server.spy_packs_payload(room_with("someone"))["mine"] == []


def test_validation_rename_delete_and_limit(tmp_path, monkeypatch):
    monkeypatch.setattr(server, "USER_PACKS_FILE", str(tmp_path / "u.json"))
    monkeypatch.setattr(server, "USER_PACKS", {})
    room = room_with()
    assert server.spy_mine_save(room, "  ", CARDS) == "pack_no_name"
    assert server.spy_mine_save(room, "Мало", "a, b, c, a, A") == "pack_few_cards"
    assert server.spy_mine_save(room, "Old", CARDS) is None
    assert server.spy_mine_save(room, "New", CARDS + "\nХТЗ", old_name="Old") is None
    assert list(server.USER_PACKS["katok"]) == ["New"] and "me:Old" not in room["spy_active"]
    server.spy_mine_delete(room, "New")
    assert server.USER_PACKS["katok"] == {} and "me:New" not in room["spy_active"]
    for i in range(server.USER_PACKS_MAX):
        assert server.spy_mine_save(room, f"p{i}", CARDS) is None
    assert server.spy_mine_save(room, "one more", CARDS) == "pack_limit"


def test_llm_pack_prompt_is_theme_aware_and_output_clean(monkeypatch):
    seen = {}

    def fake_ask(prompt, **kw):
        seen["p"] = prompt
        return 'Вот: ["Госпром", "Сумская", "Сумская", "<i>ХТЗ</i>", "Барабашово", "Зеркальная струя", "Парк Горького"]'
    monkeypatch.setattr(server.llm, "ask", fake_ask)
    out = server.llm_pack("Локации Харькова", 15)
    assert "реально существующие известные места" in seen["p"] and "ничего не выдумывай" in seen["p"]
    assert out == ["Госпром", "Сумская", "iХТЗ/i", "Барабашово", "Зеркальная струя", "Парк Горького"]
