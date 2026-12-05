"""Test multiplayer rooms: the room rules on their own, and two players over the real websocket.

Edit this file when room rules or room websocket messages change.
Copy a test pattern here when you add another room action.
"""

from __future__ import annotations

import random

import pytest
from aiohttp.test_utils import TestClient

from backend.tests.conftest import login
from backend.ws.rooms import MAX_BOTS, MAX_PLAYERS, Player, RoomError, RoomManager, bot_id, clean_boat_state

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


def test_join_by_room_name_any_case() -> None:
    rooms = RoomManager(random.Random(3))
    room = rooms.create(make(rooms, 1), "Sunday Race", "race", now=0)
    assert rooms.join(make(rooms, 2), "  sunday race ").code == room.code
    assert rooms.join(make(rooms, 3), room.code.lower()).code == room.code
    with pytest.raises(RoomError, match="name or code"):
        rooms.join(make(rooms, 4), "Monday race")
    assert rooms.lobby()[0]["name"] == "Sunday Race"


def test_wind_mode_is_shared_and_checked() -> None:
    rooms = RoomManager(random.Random(4))
    room = rooms.create(make(rooms, 1), "Wind", "open", now=0)
    assert rooms.view(room, 0)["wind"]["mode"] == "steady"
    rooms.set_wind(1, 90, 15, "natural")
    assert rooms.wind(room) == {"dir": 90, "kn": 15, "seed": room.seed, "mode": "natural"}
    # Leaving out the mode keeps it.
    rooms.set_wind(1, 100, 15)
    assert room.wind_mode == "natural"
    with pytest.raises(RoomError):
        rooms.set_wind(1, 100, 15, "hurricane")


def test_player_colors_are_cleaned() -> None:
    rooms = RoomManager(random.Random(6))
    room = rooms.create(make(rooms, 1), "Paint", "open", now=0)
    rooms.update_state(1, GOOD_STATE, "sport20", {"hull": "#FF0000", "sail": "<b>"})
    assert room.players[1].colors == {"hull": "#ff0000", "sail": None}
    assert rooms.view(room, 0)["players"][0]["colors"]["hull"] == "#ff0000"


def test_host_resets_one_player_or_everyone() -> None:
    rooms = RoomManager(random.Random(7))
    room = rooms.create(make(rooms, 1), "Reset", "open", now=0)
    rooms.join(make(rooms, 2), room.code)
    assert rooms.reset_targets(1, 2) == (room, [2])
    assert rooms.reset_targets(1, "all") == (room, [1, 2])
    assert rooms.slot_of(room, 2) == 1
    with pytest.raises(RoomError, match="host"):
        rooms.reset_targets(2, 1)
    with pytest.raises(RoomError):
        rooms.reset_targets(1, 99)


def test_host_can_pick_the_sprint_20_for_a_bot() -> None:
    rooms = RoomManager(random.Random(8))
    room = rooms.create(make(rooms, 1), "Sprint", "race", now=0)
    rooms.set_bots(1, [{"yacht": "sprint20", "skill": 1}])
    assert rooms.view(room, 0)["bots"][0]["yacht"] == "sprint20"


def test_host_can_race_wave_rider_bots() -> None:
    rooms = RoomManager(random.Random(8))
    room = rooms.create(make(rooms, 1), "Boards", "race", now=0)
    rooms.set_bots(1, [{"yacht": "waverider", "skill": 2}, {"yacht": "cat20", "skill": 0}])
    assert [b["yacht"] for b in rooms.view(room, 0)["bots"]] == ["waverider", "cat20"]


def test_bots_race_and_finish_in_the_results() -> None:
    rooms = RoomManager(random.Random(8))
    room = rooms.create(make(rooms, 1), "Bots", "race", now=0)
    rooms.join(make(rooms, 2), room.code)
    with pytest.raises(RoomError):
        rooms.set_bots(2, [{"yacht": "cat20", "skill": 0}])  # not the host
    with pytest.raises(RoomError):
        rooms.set_bots(1, [{"yacht": "spaceship", "skill": 0}])
    with pytest.raises(RoomError):
        rooms.set_bots(1, [{"yacht": "cat20", "skill": 7}])
    with pytest.raises(RoomError):
        rooms.set_bots(1, [{"yacht": "cat20", "skill": 0}] * (MAX_BOTS + 1))
    rooms.set_bots(1, [{"yacht": "cat20", "skill": 0}, {"yacht": "sport20", "skill": 2}])
    assert [b["name"] for b in room.bots] == ["Albatross", "Petrel"]
    assert rooms.view(room, 0)["bots"][1] == {"name": "Petrel", "yacht": "sport20", "skill": 2}

    rooms.start_race(1, now=0)
    assert room.entrants == {1, 2, bot_id(0), bot_id(1)}
    with pytest.raises(RoomError):
        rooms.set_bots(1, [])  # not during a race
    # Only the host's bot states are passed on, and only as many as there are bots.
    assert rooms.bot_states(1, [GOOD_STATE, GOOD_STATE]) is not None
    assert rooms.bot_states(2, [GOOD_STATE]) is None
    assert rooms.bot_states(1, [GOOD_STATE] * 3) is None
    assert rooms.bot_states(1, [{**GOOD_STATE, "x": "far"}]) is None

    with pytest.raises(RoomError):
        rooms.bot_finish(1, 0, 40, now=50)  # faster than the server clock allows
    rooms.bot_finish(1, 0, 75, now=105)
    with pytest.raises(RoomError):
        rooms.bot_finish(1, 0, 76, now=106)  # already finished
    with pytest.raises(RoomError):
        rooms.bot_finish(2, 1, 76, now=106)  # only the host reports bots
    rooms.finish(2, 80, now=110)
    assert [(r["name"], r["place"]) for r in room.results] == [("Albatross", 1), ("p2", 2)]
    assert room.results[0]["bot"] is True

    # The host leaves: its unfinished bot drops out, so the race can still end.
    rooms.leave(1)
    assert bot_id(1) not in room.entrants and bot_id(0) in room.entrants
    assert room.phase == "finished"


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

    # Bob joins by the room's name, with his own colours.
    await ws_b.send_json({"type": "room.join", "code": "sunday RACE", "yacht": "sport20", "colors": {"hull": "#123456", "sail": None}})
    joined_b = await _next(ws_b, "room.joined")
    assert {p["name"] for p in joined_b["room"]["players"]} == {"alice", "bob"}
    arrived = await _next(ws_a, "room.player_joined")
    assert arrived["player"]["name"] == "bob"
    assert arrived["player"]["colors"] == {"hull": "#123456", "sail": None}

    # Bob's boat state reaches Alice, cleaned and tagged with Bob's id.
    await ws_b.send_json({"type": "boat.state", "s": {**GOOD_STATE, "extra": 1}, "yacht": "sport20"})
    relayed = await _next(ws_a, "boat.state")
    assert relayed["id"] == joined_b["you"] and relayed["s"]["x"] == 1.5 and "extra" not in relayed["s"]
    assert relayed["colors"]["hull"] == "#123456"

    # The host picks a bot and sends its boat along with its own; Bob sees it.
    await ws_a.send_json({"type": "room.bots", "bots": [{"yacht": "cruiser25", "skill": 1}]})
    bots = await _next(ws_b, "room.bots")
    assert bots["bots"][0]["name"] == "Albatross"
    await ws_a.send_json({"type": "boat.state", "s": GOOD_STATE, "yacht": "cat20", "bots": [GOOD_STATE]})
    bot_boats = await _next(ws_b, "bots.state")
    assert bot_boats["s"][0]["x"] == 1.5

    # The host sends Bob back to the start line.
    await ws_a.send_json({"type": "room.reset", "id": joined_b["you"]})
    reset = await _next(ws_b, "room.reset")
    assert reset["slot"] == 1 and reset["all"] is False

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
