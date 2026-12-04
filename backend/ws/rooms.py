"""Keep multiplayer rooms: who is in which room, boat colours, the shared wind (and its mode), the
shared race with optional bots (run by the host's browser), and host actions like resetting boats.

Plain Python with no networking, so tests can drive it directly. backend/ws/routes.py turns
websocket messages into calls here and sends the results to the players.
Edit this file when room rules change (size limits, race flow, what a boat state may contain).
Copy the small check-then-change method style here when you add another room action.
"""

from __future__ import annotations

import math
import random
import string
from dataclasses import dataclass, field
from typing import Any

from backend.game.boats import is_known_boat
from backend.game.colors import clean_colors

MAX_ROOMS = 30
MAX_PLAYERS = 8
ROOM_KINDS = ("open", "race")
WIND_MODES = ("steady", "natural")
# Bots in a race room: the host's browser sails them and sends their boats with its own.
MAX_BOTS = 5
BOT_SKILLS = 3  # 0 = expert, 1 = good, 2 = novice (same order as BOT_SKILLS in sim/bot.ts)
BOT_NAMES = ("Albatross", "Petrel", "Tern", "Gannet", "Shearwater")
COUNTDOWN_SECONDS = 30
# A race cannot be finished faster than this (a short course still takes minutes).
MIN_RACE_SECONDS = 30
MAX_WIND_KN = 60


@dataclass
class Player:
    id: int  # one id per websocket connection
    user_id: int
    name: str
    yacht: str
    state: dict[str, Any] | None = None
    # Chosen paint: "#rrggbb" or None for the yacht's own colours.
    colors: dict[str, str | None] = field(default_factory=lambda: {"hull": None, "sail": None})

    def public(self) -> dict[str, Any]:
        return {"id": self.id, "name": self.name, "yacht": self.yacht, "colors": self.colors}


@dataclass
class Room:
    code: str
    name: str
    kind: str
    host: int
    created: float
    wind_dir: float  # degrees the wind blows from
    wind_kn: float
    seed: int
    wind_mode: str = "steady"
    players: dict[int, Player] = field(default_factory=dict)
    # Bots chosen by the host: [{"name", "yacht", "skill"}]. In results and entrants bot i has id -(i + 1).
    bots: list[dict[str, Any]] = field(default_factory=list)
    # Race rooms: "waiting" -> "countdown" -> "racing" -> "finished". Open-world rooms stay "open".
    phase: str = "open"
    race_start_at: float | None = None
    entrants: set[int] = field(default_factory=set)
    results: list[dict[str, Any]] = field(default_factory=list)


class RoomError(Exception):
    """A room action that is not allowed. The message is shown to the player."""


def _number(value: object, low: float, high: float) -> float | None:
    if isinstance(value, bool) or not isinstance(value, int | float):
        return None
    if not math.isfinite(value) or value < low or value > high:
        return None
    return float(value)


def _numbers(value: object, count: int, low: float, high: float) -> list[float] | None:
    if not isinstance(value, list) or len(value) != count:
        return None
    out = [_number(v, low, high) for v in value]
    if any(v is None for v in out):
        return None
    return [v for v in out if v is not None]


def clean_boat_state(raw: object) -> dict[str, Any] | None:
    """Check a boat state sent by a browser. Returns a clean copy, or None if anything is wrong."""
    if not isinstance(raw, dict):
        return None
    x = _number(raw.get("x"), -50_000, 50_000)
    z = _number(raw.get("z"), -50_000, 50_000)
    heading = _number(raw.get("h"), -10, 10)
    heel = _number(raw.get("heel"), -2, 2)
    speed = _number(raw.get("u"), -20, 40)
    sails = _numbers(raw.get("sails"), 3, -3.2, 3.2)
    hoist = _numbers(raw.get("hoist"), 3, 0, 1)
    flog = _numbers(raw.get("flog"), 3, 0, 1)
    leg = raw.get("leg")
    if None in (x, z, heading, heel, speed, sails, hoist, flog):
        return None
    if isinstance(leg, bool) or not isinstance(leg, int) or not -1 <= leg <= 50:
        return None
    return {"x": x, "z": z, "h": heading, "heel": heel, "u": speed, "sails": sails, "hoist": hoist, "flog": flog, "leg": leg}


def bot_id(index: int) -> int:
    """Bots use negative ids so they never clash with players: bot 0 is -1."""
    return -(index + 1)


def clean_bots(raw: object) -> list[dict[str, Any]] | None:
    """Check the host's bot list [{"yacht", "skill"}]. Returns clean bots with names, or None."""
    if not isinstance(raw, list) or len(raw) > MAX_BOTS:
        return None
    bots = []
    for i, item in enumerate(raw):
        if not isinstance(item, dict) or not is_known_boat(item.get("yacht")):
            return None
        skill = item.get("skill")
        if isinstance(skill, bool) or not isinstance(skill, int) or not 0 <= skill < BOT_SKILLS:
            return None
        bots.append({"name": BOT_NAMES[i], "yacht": str(item["yacht"]), "skill": skill})
    return bots


def clean_room_name(raw: object, fallback: str) -> str:
    name = raw.strip() if isinstance(raw, str) else ""
    name = "".join(ch for ch in name if ch.isprintable())[:30]
    return name or fallback


class RoomManager:
    def __init__(self, rng: random.Random | None = None) -> None:
        self.rooms: dict[str, Room] = {}
        self._room_of: dict[int, str] = {}
        self._rng = rng or random.Random()

    # ---- Looking things up ----

    def room_of(self, player_id: int) -> Room | None:
        code = self._room_of.get(player_id)
        return self.rooms.get(code) if code else None

    def lobby(self) -> list[dict[str, Any]]:
        return [
            {"code": r.code, "name": r.name, "kind": r.kind, "players": len(r.players), "max": MAX_PLAYERS, "phase": r.phase, "bots": len(r.bots)}
            for r in sorted(self.rooms.values(), key=lambda r: r.created)
        ]

    def view(self, room: Room, now: float) -> dict[str, Any]:
        """Everything a player needs when joining: players, wind, the room clock, and the race."""
        return {
            "code": room.code,
            "name": room.name,
            "kind": room.kind,
            "host": room.host,
            "clock": now - room.created,
            "wind": self.wind(room),
            "phase": room.phase,
            "countdown": max(0.0, room.race_start_at - now) if room.race_start_at and room.phase == "countdown" else 0.0,
            "race_clock": now - room.race_start_at if room.race_start_at and room.phase in ("racing", "finished") else 0.0,
            "entrants": sorted(room.entrants),
            "results": room.results,
            "players": [p.public() for p in room.players.values()],
            "bots": room.bots,
        }

    def wind(self, room: Room) -> dict[str, Any]:
        return {"dir": room.wind_dir, "kn": room.wind_kn, "seed": room.seed, "mode": room.wind_mode}

    def find(self, code_or_name: object) -> Room | None:
        """A room by its code, or else by its name (any letter case)."""
        if not isinstance(code_or_name, str):
            return None
        text = code_or_name.strip()
        room = self.rooms.get(text.upper())
        if room is not None:
            return room
        matches = [r for r in self.rooms.values() if r.name.casefold() == text.casefold()]
        return matches[0] if matches else None

    # ---- Joining and leaving ----

    def _new_code(self) -> str:
        while True:
            code = "".join(self._rng.choice(string.ascii_uppercase) for _ in range(5))
            if code not in self.rooms:
                return code

    def create(self, player: Player, name: object, kind: object, now: float) -> Room:
        if kind not in ROOM_KINDS:
            raise RoomError("Room type must be open world or race.")
        if len(self.rooms) >= MAX_ROOMS:
            raise RoomError("There are too many rooms right now. Join one from the list.")
        self.leave(player.id)
        room = Room(
            code=self._new_code(),
            name=clean_room_name(name, f"{player.name}'s room"),
            kind=str(kind),
            host=player.id,
            created=now,
            wind_dir=0.0,
            wind_kn=12.0,
            seed=self._rng.randint(1, 1_000_000),
            phase="waiting" if kind == "race" else "open",
        )
        self.rooms[room.code] = room
        self._add(room, player)
        return room

    def join(self, player: Player, code: object) -> Room:
        """Join by room code or by room name."""
        room = self.find(code)
        if room is None:
            raise RoomError("No room with that name or code.")
        if player.id in room.players:
            return room
        if len(room.players) >= MAX_PLAYERS:
            raise RoomError("That room is full.")
        self.leave(player.id)
        self._add(room, player)
        return room

    def _add(self, room: Room, player: Player) -> None:
        if not is_known_boat(player.yacht):
            player.yacht = "cruiser25"
        room.players[player.id] = player
        self._room_of[player.id] = room.code

    def leave(self, player_id: int) -> tuple[Room | None, bool]:
        """Take a player out of their room. Returns (room, host_changed). Empty rooms are deleted."""
        code = self._room_of.pop(player_id, None)
        room = self.rooms.get(code) if code else None
        if room is None:
            return None, False
        room.players.pop(player_id, None)
        room.entrants.discard(player_id)
        if not room.players:
            del self.rooms[room.code]
            return room, False
        host_changed = False
        if room.host == player_id:
            room.host = next(iter(room.players))
            host_changed = True
            # The old host's browser was sailing the bots: bots still racing drop out.
            finished = {r["id"] for r in room.results}
            room.entrants = {e for e in room.entrants if e > 0 or e in finished}
        self._maybe_end_race(room)
        return room, host_changed

    # ---- Boats, wind, and races ----

    def update_state(self, player_id: int, raw: object, yacht: object = None, colors: object = None) -> tuple[Room, dict[str, Any]]:
        room = self.room_of(player_id)
        if room is None:
            raise RoomError("Join a room first.")
        state = clean_boat_state(raw)
        if state is None:
            raise RoomError("Bad boat state.")
        player = room.players[player_id]
        if yacht is not None and is_known_boat(yacht):
            player.yacht = str(yacht)
        if colors is not None:
            player.colors = clean_colors(colors)
        player.state = state
        return room, state

    def bot_states(self, player_id: int, raw: object) -> list[dict[str, Any]] | None:
        """The host's bot boats, checked. None when the sender is not the host or anything is wrong."""
        room = self.room_of(player_id)
        if room is None or room.host != player_id or not isinstance(raw, list) or len(raw) > len(room.bots):
            return None
        states = [clean_boat_state(s) for s in raw]
        if any(s is None for s in states):
            return None
        return [s for s in states if s is not None]

    def _host_room(self, player_id: int) -> Room:
        room = self.room_of(player_id)
        if room is None:
            raise RoomError("Join a room first.")
        if room.host != player_id:
            raise RoomError("Only the host can do that.")
        return room

    def set_wind(self, player_id: int, direction: object, kn: object, mode: object = None) -> Room:
        room = self._host_room(player_id)
        d = _number(direction, -720, 720)
        k = _number(kn, 2, MAX_WIND_KN)
        if d is None or k is None or (mode is not None and mode not in WIND_MODES):
            raise RoomError("Bad wind.")
        room.wind_dir = d % 360
        room.wind_kn = k
        if mode is not None:
            room.wind_mode = str(mode)
        return room

    def set_bots(self, player_id: int, raw: object) -> Room:
        """The host picks the bots for the next race (not while one is running)."""
        room = self._host_room(player_id)
        if room.kind != "race":
            raise RoomError("Bots only sail in race rooms.")
        if room.phase in ("countdown", "racing"):
            raise RoomError("Change the bots after this race.")
        bots = clean_bots(raw)
        if bots is None:
            raise RoomError(f"Pick up to {MAX_BOTS} bots with a known boat and skill.")
        room.bots = bots
        return room

    def reset_targets(self, player_id: int, target: object) -> tuple[Room, list[int]]:
        """The host sends one player (target = their id) or everyone (target = "all") back to the start."""
        room = self._host_room(player_id)
        if target == "all":
            return room, list(room.players)
        if isinstance(target, bool) or not isinstance(target, int) or target not in room.players:
            raise RoomError("That player is not in this room.")
        return room, [target]

    def slot_of(self, room: Room, player_id: int) -> int:
        """Where a player lines up at the start: their place in the player list."""
        return list(room.players).index(player_id)

    def start_race(self, player_id: int, now: float) -> Room:
        room = self._host_room(player_id)
        if room.kind != "race":
            raise RoomError("This is an open-world room. Create a race room to race.")
        if room.phase in ("countdown", "racing"):
            raise RoomError("A race is already running.")
        room.phase = "countdown"
        room.race_start_at = now + COUNTDOWN_SECONDS
        room.entrants = set(room.players) | {bot_id(i) for i in range(len(room.bots))}
        room.results = []
        return room

    def tick(self, room: Room, now: float) -> bool:
        """Move a counting-down race to racing when the gun goes. Returns True if the phase changed."""
        if room.phase == "countdown" and room.race_start_at is not None and now >= room.race_start_at:
            room.phase = "racing"
            return True
        return False

    def finish(self, player_id: int, elapsed: object, now: float) -> tuple[Room, dict[str, Any]]:
        """Record a player crossing the finish line. Returns the room and this player's result."""
        room = self.room_of(player_id)
        if room is None:
            raise RoomError("Join a room first.")
        self.tick(room, now)
        if room.phase != "racing" or room.race_start_at is None:
            raise RoomError("No race is running.")
        if player_id not in room.entrants:
            raise RoomError("You joined after the start, so this race does not count for you.")
        if any(r["id"] == player_id for r in room.results):
            raise RoomError("You have already finished.")
        seconds = _number(elapsed, MIN_RACE_SECONDS, 100_000)
        # The browser times the race; it must agree with the server clock (a little slack for lag).
        if seconds is None or seconds > now - room.race_start_at + 3:
            raise RoomError("That finish time does not add up.")
        player = room.players[player_id]
        result = {"id": player_id, "name": player.name, "yacht": player.yacht, "seconds": round(seconds, 1), "place": len(room.results) + 1}
        room.results.append(result)
        self._maybe_end_race(room)
        return room, result

    def bot_finish(self, player_id: int, index: object, elapsed: object, now: float) -> Room:
        """The host reports that one of its bots crossed the finish line."""
        room = self._host_room(player_id)
        self.tick(room, now)
        if room.phase != "racing" or room.race_start_at is None:
            raise RoomError("No race is running.")
        if isinstance(index, bool) or not isinstance(index, int) or not 0 <= index < len(room.bots):
            raise RoomError("No such bot.")
        bid = bot_id(index)
        if bid not in room.entrants or any(r["id"] == bid for r in room.results):
            raise RoomError("That bot is not racing.")
        seconds = _number(elapsed, MIN_RACE_SECONDS, 100_000)
        if seconds is None or seconds > now - room.race_start_at + 3:
            raise RoomError("That finish time does not add up.")
        bot = room.bots[index]
        room.results.append({"id": bid, "name": bot["name"], "yacht": bot["yacht"], "seconds": round(seconds, 1), "place": len(room.results) + 1, "bot": True})
        self._maybe_end_race(room)
        return room

    def _maybe_end_race(self, room: Room) -> None:
        if room.phase == "racing" and room.entrants and all(any(r["id"] == p for r in room.results) for p in room.entrants):
            room.phase = "finished"
