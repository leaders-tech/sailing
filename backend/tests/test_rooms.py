"""Test multiplayer rooms: the room rules on their own, and two players over the real websocket.

Edit this file when room rules or room websocket messages change.
Copy a test pattern here when you add another room action.
"""

from __future__ import annotations

import random

import pytest
from aiohttp.test_utils import TestClient

from backend.tests.conftest import login
from backend.ws.rooms import MAX_PLAYERS, Player, RoomError, RoomManager, clean_boat_state

GOOD_STATE = {"x": 1.5, "z": -3, "h": 0.4, "heel": 0.1, "u": 3.2, "sails": [0.3, 0.2, 0], "hoist": [1, 1, 0], "flog": [0, 0, 1], "leg": 0}


def make(rooms: RoomManager, pid: int) -> Player:
    return Player(id=pid, user_id=pid, name=f"p{pid}", yacht="sport20")


def test_boat_state_validation() -> None:
    assert clean_boat_state(GOOD_STATE) is not None
    assert clean_boat_state({**GOOD_STATE, "x": float("nan")}) is None
    assert clean_boat_state({**GOOD_STATE, "u": 999}) is None
    assert clean_boat_state({**GOOD_STATE, "sails": [1, 2]}) is None
    assert clean_boat_state({**GOOD_STATE, "leg": True}) is None
    assert clean_boat_state("hello") is None
    # Extra keys are dropped, not passed on to other players.
    assert "evil" not in clean_boat_state({**GOOD_STATE, "evil": "<script>"})


def test_create_join_leave_and_cleanup() -> None:
    rooms = RoomManager(random.Random(1))
    room = rooms.create(make(rooms, 1), "Bay", "open", now=0)
    assert room.host == 1 and room.phase == "open"
    rooms.join(
        make(rooms, 2),
        room.code.lower(),
    )
    assert [r["players"] for r in rooms.lobby()] == [2]
    with pytest.raises(RoomError):
        rooms.join(make(rooms, 3), "NOPE1")
    _, host_changed = rooms.leave(1)
    assert host_changed and room.host == 2
    rooms.leave(2)
    assert rooms.lobby() == []


def test_room_cap_and_bad_kind() -> None:
    rooms = RoomManager(random.Random(2))
    room = rooms.create(make(rooms, 1), "Full", "race", now=0)
    for pid in range(2, MAX_PLAYERS + 1):
        rooms.join(make(rooms, pid), room.code)
    with pytest.raises(RoomError):
        rooms.join(make(rooms, 99), room.code)
    with pytest.raises(RoomError):
        rooms.create(make(rooms, 100), "x", "pirates", now=0)


def test_only_host_sets_wind_and_starts_race() -> None:
    rooms = RoomManager(random.Random(3))
    room = rooms.create(make(rooms, 1), "Race", "race", now=0)
    rooms.join(make(rooms, 2), room.code)
    with pytest.raises(RoomError):
        rooms.set_wind(2, 90, 15)
    rooms.set_wind(1, 450, 15)
    assert room.wind_dir == 90 and room.wind_kn == 15
    with pytest.raises(RoomError):
        rooms.start_race(2, now=0)
    rooms.start_race(1, now=10)
    assert room.phase == "countdown" and room.entrants == {1, 2}


def test_race_finish_order_and_time_checks() -> None:
    rooms = RoomManager(random.Random(4))
    room = rooms.create(make(rooms, 1), "Race", "race", now=0)
    rooms.join(make(rooms, 2), room.code)
    rooms.start_race(1, now=0)  # gun at t = 30
    with pytest.raises(RoomError):
        rooms.finish(1, 100, now=20)  # still counting down
    with pytest.raises(RoomError):
        rooms.finish(1, 500, now=200)  # faster than the server clock allows
    _, first = rooms.finish(2, 160, now=200)
    assert first["place"] == 1 and room.phase == "racing"
    with pytest.raises(RoomError):
        rooms.finish(2, 160, now=201)  # only once
    _, second = rooms.finish(1, 170, now=210)
    assert second["place"] == 2 and room.phase == "finished"


def test_open_room_cannot_race() -> None:
    rooms = RoomManager(random.Random(5))
    rooms.create(make(rooms, 1), "Open", "open", now=0)
    with pytest.raises(RoomError):
        rooms.start_race(1, now=0)


async def _ws(client, auth_headers):
    ws = await client.ws_connect("/ws", headers=auth_headers)
    ready = await ws.receive_json()
    assert ready["type"] == "ws.ready"
    return ws


async def _next(ws, kind: str):
    while True:
        message = await ws.receive_json(timeout=5)
        if message["type"] == kind:
            return message


@pytest.mark.asyncio
async def test_two_players_share_a_room_over_websocket(client, create_user, auth_headers) -> None:
    await create_user("alice", "sailing123")
    await create_user("bob", "sailing123")
    # Two browsers: two cookie jars talking to the same server.
    alice = client
    bob = TestClient(client.server)
    await bob.start_server()
    await login(alice, "alice", "sailing123", auth_headers)
    await login(bob, "bob", "sailing123", auth_headers)
    ws_a = await _ws(alice, auth_headers)
    ws_b = await _ws(bob, auth_headers)

    await ws_a.send_json({"type": "room.create", "name": "Sunday race", "kind": "race", "yacht": "cat20"})
    joined = await _next(ws_a, "room.joined")
    code = joined["room"]["code"]

    await ws_b.send_json({"type": "lobby.list"})
    lobby = await _next(ws_b, "lobby.rooms")
    assert [r["code"] for r in lobby["rooms"]] == [code]

    await ws_b.send_json({"type": "room.join", "code": code, "yacht": "sport20"})
    joined_b = await _next(ws_b, "room.joined")
    assert {p["name"] for p in joined_b["room"]["players"]} == {"alice", "bob"}
    arrived = await _next(ws_a, "room.player_joined")
    assert arrived["player"]["name"] == "bob"

    # Bob's boat state reaches Alice, cleaned and tagged with Bob's id.
    await ws_b.send_json({"type": "boat.state", "s": {**GOOD_STATE, "extra": 1}, "yacht": "sport20"})
    relayed = await _next(ws_a, "boat.state")
    assert relayed["id"] == joined_b["you"] and relayed["s"]["x"] == 1.5 and "extra" not in relayed["s"]

    # Only the host may start the race.
    await ws_b.send_json({"type": "race.start"})
    error = await _next(ws_b, "error")
    assert "host" in error["message"]
    await ws_a.send_json({"type": "race.start"})
    countdown = await _next(ws_b, "race.countdown")
    assert countdown["room"]["phase"] == "countdown"

    # Bob disconnects: Alice is told and stays host of the room.
    await ws_b.close()
    left = await _next(ws_a, "room.player_left")
    assert left["id"] == joined_b["you"]
    await ws_a.close()
    await bob.session.close()
