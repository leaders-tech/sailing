"""Handle the logged-in websocket: ping, and multiplayer rooms (lobby, join, boat states, races).

Edit this file when websocket auth, message types, or connection flow changes.
Copy the route pattern here when you add another websocket endpoint.

Messages from the browser (all JSON objects with a "type"):
  ping                                   -> pong
  lobby.list                             -> lobby.rooms
  room.create {name, kind, yacht}        -> room.joined (others get room.player_joined)
  room.join {code, yacht}                -> room.joined (others get room.player_joined)
  room.leave                             -> room.left (others get room.player_left)
  boat.state {s, yacht}                  -> others get boat.state {id, s, yacht}
  room.wind {dir, kn}         (host)     -> everyone gets room.wind
  race.start                  (host)     -> everyone gets race.countdown
  race.finish {seconds}                  -> everyone gets race.results, the finisher gets reward
"""

from __future__ import annotations

import itertools
import json
import logging
from time import monotonic
from typing import Any

from aiohttp import WSMsgType, web

from backend.app_keys import DB, ROOMS, WS_HUB
from backend.auth.access import require_user
from backend.db.players import add_coins
from backend.game.rewards import coins_for_place
from backend.http.middleware import require_allowed_origin
from backend.http.rate_limit import RateLimiter
from backend.ws.rooms import Player, Room, RoomError, RoomManager

LOGGER = logging.getLogger("backend.ws")
# Boat states arrive about 10 times a second; anything far above that is dropped.
MESSAGES_PER_SECOND = 30
MAX_MESSAGE_BYTES = 4096
_connection_ids = itertools.count(1)
# Live sockets by player (connection) id, so a room can send to all its players.
_sockets: dict[int, web.WebSocketResponse] = {}


async def _send(player_id: int, message: dict[str, Any]) -> None:
    ws = _sockets.get(player_id)
    if ws is None or ws.closed:
        return
    try:
        await ws.send_json(message)
    except ConnectionError:
        pass  # The browser went away; its own handler cleans up.


async def _broadcast(room: Room, message: dict[str, Any], skip: int | None = None) -> None:
    for player_id in list(room.players):
        if player_id != skip:
            await _send(player_id, message)


async def _leave(rooms: RoomManager, player_id: int) -> None:
    room, host_changed = rooms.leave(player_id)
    if room is None or not room.players:
        return
    await _broadcast(room, {"type": "room.player_left", "id": player_id})
    if host_changed:
        await _broadcast(room, {"type": "room.host", "id": room.host})


async def _handle(request: web.Request, player: Player, data: dict[str, Any]) -> None:
    rooms = request.app[ROOMS]
    now = monotonic()
    kind = data.get("type")
    if kind == "ping":
        await _send(player.id, {"type": "pong"})
    elif kind == "lobby.list":
        await _send(player.id, {"type": "lobby.rooms", "rooms": rooms.lobby()})
    elif kind in ("room.create", "room.join"):
        yacht = data.get("yacht")
        if isinstance(yacht, str):
            player.yacht = yacht
        if kind == "room.create":
            await _leave(rooms, player.id)
            room = rooms.create(player, data.get("name"), data.get("kind"), now)
        else:
            old = rooms.room_of(player.id)
            if old is not None and old.code != str(data.get("code", "")).strip().upper():
                await _leave(rooms, player.id)
            room = rooms.join(player, data.get("code"))
        await _send(player.id, {"type": "room.joined", "you": player.id, "room": rooms.view(room, now)})
        await _broadcast(room, {"type": "room.player_joined", "player": {"id": player.id, "name": player.name, "yacht": player.yacht}}, skip=player.id)
    elif kind == "room.leave":
        await _leave(rooms, player.id)
        await _send(player.id, {"type": "room.left"})
    elif kind == "boat.state":
        room, state = rooms.update_state(player.id, data.get("s"), data.get("yacht"))
        if rooms.tick(room, now):
            await _broadcast(room, {"type": "race.go"})
        await _broadcast(room, {"type": "boat.state", "id": player.id, "yacht": player.yacht, "s": state}, skip=player.id)
    elif kind == "room.wind":
        room = rooms.set_wind(player.id, data.get("dir"), data.get("kn"))
        await _broadcast(room, {"type": "room.wind", "wind": {"dir": room.wind_dir, "kn": room.wind_kn, "seed": room.seed}})
    elif kind == "race.start":
        room = rooms.start_race(player.id, now)
        await _broadcast(room, {"type": "race.countdown", "room": rooms.view(room, now)})
    elif kind == "race.finish":
        room, result = rooms.finish(player.id, data.get("seconds"), now)
        coins = coins_for_place(result["place"], len(room.entrants), multiplayer=True)
        total = await add_coins(request.app[DB], player.user_id, coins)
        await _broadcast(room, {"type": "race.results", "results": room.results, "phase": room.phase})
        await _send(player.id, {"type": "reward", "coins": coins, "total": total, "place": result["place"]})
    else:
        await _send(player.id, {"type": "error", "code": "bad_request", "message": "Unknown message type."})


async def websocket_handler(request: web.Request) -> web.WebSocketResponse:
    require_allowed_origin(request)
    user = require_user(request)
    ws = web.WebSocketResponse(heartbeat=30.0, max_msg_size=MAX_MESSAGE_BYTES)
    await ws.prepare(request)

    hub = request.app[WS_HUB]
    hub.add(user["id"], ws)
    player = Player(id=next(_connection_ids), user_id=user["id"], name=user["username"], yacht="cruiser25")
    _sockets[player.id] = ws
    limiter = RateLimiter(MESSAGES_PER_SECOND, 1.0)
    LOGGER.info("WebSocket connected user=%s connections=%s", user["id"], hub.count_for_user(user["id"]))
    await ws.send_json({"type": "ws.ready", "user_id": user["id"], "player_id": player.id, "connections": hub.count_for_user(user["id"])})

    try:
        async for message in ws:
            if message.type != WSMsgType.TEXT:
                continue
            if not limiter.allow("all"):
                continue  # Too many messages: quietly drop the extra ones.
            try:
                data = json.loads(message.data)
            except json.JSONDecodeError:
                LOGGER.info("WebSocket bad JSON user=%s", user["id"])
                await ws.send_json({"type": "error", "code": "bad_request", "message": "WebSocket message must be valid JSON."})
                continue
            if not isinstance(data, dict):
                LOGGER.info("WebSocket bad message shape user=%s", user["id"])
                await ws.send_json({"type": "error", "code": "bad_request", "message": "WebSocket message must be an object."})
                continue
            try:
                await _handle(request, player, data)
            except RoomError as error:
                await ws.send_json({"type": "error", "code": "room", "message": str(error), "for": data.get("type")})
    finally:
        await _leave(request.app[ROOMS], player.id)
        _sockets.pop(player.id, None)
        hub.remove(user["id"], ws)
        LOGGER.info("WebSocket disconnected user=%s connections=%s", user["id"], hub.count_for_user(user["id"]))

    return ws


def setup_ws_routes(app: web.Application) -> None:
    app.router.add_get("/ws", websocket_handler)
