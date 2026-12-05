"""Test the boat shop: buying with coins, choosing owned boats, and solo race rewards.

Edit this file when shop prices, rewards, or shop endpoints change.
Copy a test pattern here when you add another shop rule.
"""

from __future__ import annotations

import re
from pathlib import Path

import pytest

from backend.app_keys import DB
from backend.db.players import add_coins
from backend.db.users import get_user_by_username
from backend.game.boats import BOAT_PRICES
from backend.game.rewards import coins_for_place
from backend.tests.conftest import login


def test_server_boat_list_matches_the_game_yachts() -> None:
    yachts_ts = Path(__file__).resolve().parents[2] / "frontend" / "src" / "game" / "sim" / "yachts.ts"
    game_ids = set(re.findall(r'^  id: "(\w+)",$', yachts_ts.read_text(), flags=re.MULTILINE))
    assert {"sprint20", "waverider"} <= game_ids
    assert game_ids == set(BOAT_PRICES)


async def _login_new(client, create_user, auth_headers, name: str = "sam") -> int:
    await create_user(name, "sailing123")
    await login(client, name, "sailing123", auth_headers)
    row = await get_user_by_username(client.app[DB], name)
    return int(row["id"])


def test_rewards_table() -> None:
    assert coins_for_place(1, 4) == 100
    assert coins_for_place(2, 4) == 60
    assert coins_for_place(4, 4) == 20
    assert coins_for_place(1, 1) == 15
    assert coins_for_place(1, 3, multiplayer=True) == 125


@pytest.mark.asyncio
async def test_shop_requires_login(client) -> None:
    response = await client.post("/api/shop/state", json={})
    assert response.status == 401


@pytest.mark.asyncio
async def test_buy_needs_enough_coins_then_selects_boat(client, create_user, auth_headers, monkeypatch) -> None:
    # Every boat is free right now; give one a price to check the buying rules still work.
    monkeypatch.setitem(BOAT_PRICES, "sport20", 300)
    user_id = await _login_new(client, create_user, auth_headers)
    poor = await client.post("/api/shop/buy", json={"boat_id": "sport20"}, headers=auth_headers)
    assert poor.status == 400
    assert (await poor.json())["error"]["code"] == "not_enough_coins"

    await add_coins(client.app[DB], user_id, 350)
    bought = await client.post("/api/shop/buy", json={"boat_id": "sport20"}, headers=auth_headers)
    assert bought.status == 200
    wallet = (await bought.json())["data"]["wallet"]
    assert wallet["coins"] == 350 - BOAT_PRICES["sport20"]
    assert wallet["selected"] == "sport20"
    assert set(wallet["owned"]) == {"cruiser25", "sport20"}

    # Buying again costs nothing more.
    again = await client.post("/api/shop/buy", json={"boat_id": "sport20"}, headers=auth_headers)
    assert (await again.json())["data"]["wallet"]["coins"] == 50


@pytest.mark.asyncio
async def test_select_only_owned_known_boats(client, create_user, auth_headers, monkeypatch) -> None:
    await _login_new(client, create_user, auth_headers)
    monkeypatch.setitem(BOAT_PRICES, "cat20", 1200)
    not_owned = await client.post("/api/shop/select", json={"boat_id": "cat20"}, headers=auth_headers)
    assert not_owned.status == 400
    unknown = await client.post("/api/shop/select", json={"boat_id": "spaceship"}, headers=auth_headers)
    assert unknown.status == 400
    starter = await client.post("/api/shop/select", json={"boat_id": "cruiser25"}, headers=auth_headers)
    assert starter.status == 200


@pytest.mark.asyncio
async def test_every_boat_is_free_to_sail(client, create_user, auth_headers) -> None:
    await _login_new(client, create_user, auth_headers)
    assert all(price == 0 for price in BOAT_PRICES.values())
    chosen = await client.post("/api/shop/select", json={"boat_id": "racer40"}, headers=auth_headers)
    assert chosen.status == 200
    wallet = (await chosen.json())["data"]["wallet"]
    assert wallet["selected"] == "racer40"
    assert wallet["coins"] == 0


@pytest.mark.asyncio
async def test_sprint_20_sportboat_is_in_the_shop(client, create_user, auth_headers) -> None:
    await _login_new(client, create_user, auth_headers)
    assert BOAT_PRICES["sprint20"] == 0
    chosen = await client.post("/api/shop/select", json={"boat_id": "sprint20"}, headers=auth_headers)
    assert chosen.status == 200
    assert (await chosen.json())["data"]["wallet"]["selected"] == "sprint20"


@pytest.mark.asyncio
async def test_solo_race_reward_rules(client, create_user, auth_headers) -> None:
    await _login_new(client, create_user, auth_headers)
    short = await client.post("/api/shop/race-reward", json={"place": 1, "boats": 4, "seconds": 20}, headers=auth_headers)
    assert short.status == 400
    too_many = await client.post("/api/shop/race-reward", json={"place": 1, "boats": 9, "seconds": 600}, headers=auth_headers)
    assert too_many.status == 400
    win = await client.post("/api/shop/race-reward", json={"place": 1, "boats": 4, "seconds": 600}, headers=auth_headers)
    assert win.status == 200
    data = (await win.json())["data"]
    assert data["coins"] == 100
    assert data["wallet"]["coins"] == 100
    # A second claim straight away is refused.
    again = await client.post("/api/shop/race-reward", json={"place": 1, "boats": 4, "seconds": 600}, headers=auth_headers)
    assert again.status == 429


@pytest.mark.asyncio
async def test_boat_colors_are_saved_and_checked(client, create_user, auth_headers) -> None:
    await _login_new(client, create_user, auth_headers, "painter")
    state = await client.post("/api/shop/state", json={}, headers=auth_headers)
    assert (await state.json())["data"]["wallet"]["colors"] == {"hull": None, "sail": None}

    saved = await client.post("/api/shop/colors", json={"hull": "#D9467A", "sail": "#202020"}, headers=auth_headers)
    assert saved.status == 200
    assert (await saved.json())["data"]["wallet"]["colors"] == {"hull": "#d9467a", "sail": "#202020"}

    state = await client.post("/api/shop/state", json={}, headers=auth_headers)
    assert (await state.json())["data"]["wallet"]["colors"]["hull"] == "#d9467a"

    bad = await client.post("/api/shop/colors", json={"hull": "red; drop table", "sail": None}, headers=auth_headers)
    assert bad.status == 400

    # null goes back to the yacht's own colours.
    reset = await client.post("/api/shop/colors", json={"hull": None, "sail": None}, headers=auth_headers)
    assert (await reset.json())["data"]["wallet"]["colors"] == {"hull": None, "sail": None}


@pytest.mark.asyncio
async def test_wave_rider_board_is_in_the_shop(client, create_user, auth_headers) -> None:
    await _login_new(client, create_user, auth_headers)
    assert BOAT_PRICES["waverider"] == 0
    chosen = await client.post("/api/shop/select", json={"boat_id": "waverider"}, headers=auth_headers)
    assert chosen.status == 200
    assert (await chosen.json())["data"]["wallet"]["selected"] == "waverider"
