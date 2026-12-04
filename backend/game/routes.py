"""Handle the boat shop endpoints: wallet state, buying and choosing boats, boat colours, and solo race rewards.

Edit this file when shop rules or shop endpoints change.
Copy the route pattern here when you add another endpoint group backed by backend/db code.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from aiohttp import web

from backend.app_keys import DB
from backend.auth.access import require_user
from backend.db.players import add_coins, buy_boat, get_profile, select_boat, set_colors
from backend.game.boats import BOAT_PRICES, is_known_boat
from backend.game.colors import clean_color
from backend.game.rewards import coins_for_place
from backend.http.json_api import AppError, ok, read_json
from backend.http.middleware import require_allowed_origin

# A solo race (alone or against the bots) cannot be shorter than this, and a player can claim
# at most one solo reward in this time. The browser reports these races, so keep them modest.
MIN_RACE_SECONDS = 60
SOLO_REWARD_GAP = timedelta(seconds=60)
MAX_SOLO_BOATS = 4


def _public(profile: dict[str, object]) -> dict[str, object]:
    return {"coins": profile["coins"], "selected": profile["selected"], "owned": profile["owned"], "colors": profile["colors"]}


async def shop_state(request: web.Request) -> web.Response:
    user = require_user(request)
    profile = await get_profile(request.app[DB], user["id"])
    return ok({"wallet": _public(profile), "prices": BOAT_PRICES})


async def shop_buy(request: web.Request) -> web.Response:
    require_allowed_origin(request)
    user = require_user(request)
    payload = await read_json(request)
    boat_id = payload.get("boat_id")
    if not is_known_boat(boat_id):
        raise AppError(400, "bad_request", "Unknown boat.")
    db = request.app[DB]
    result = await buy_boat(db, user["id"], str(boat_id), BOAT_PRICES[str(boat_id)])
    if result == "poor":
        raise AppError(400, "not_enough_coins", "Not enough coins for this boat yet.")
    if result == "ok":
        await select_boat(db, user["id"], str(boat_id))
    return ok({"wallet": _public(await get_profile(db, user["id"]))})


async def shop_select(request: web.Request) -> web.Response:
    require_allowed_origin(request)
    user = require_user(request)
    payload = await read_json(request)
    boat_id = payload.get("boat_id")
    if not is_known_boat(boat_id):
        raise AppError(400, "bad_request", "Unknown boat.")
    db = request.app[DB]
    # A free boat counts as owned: add it to the player's boats before choosing it.
    if BOAT_PRICES[str(boat_id)] == 0:
        await buy_boat(db, user["id"], str(boat_id), 0)
    if not await select_boat(db, user["id"], str(boat_id)):
        raise AppError(400, "not_owned", "Buy this boat first.")
    return ok({"wallet": _public(await get_profile(db, user["id"]))})


async def shop_colors(request: web.Request) -> web.Response:
    """Save the boat colours: {"hull": "#rrggbb" | null, "sail": "#rrggbb" | null}."""
    require_allowed_origin(request)
    user = require_user(request)
    payload = await read_json(request)
    colors = {}
    for key in ("hull", "sail"):
        raw = payload.get(key)
        colors[key] = clean_color(raw)
        if raw is not None and colors[key] is None:
            raise AppError(400, "bad_request", "Colours must look like #1a2b3c.")
    db = request.app[DB]
    await set_colors(db, user["id"], colors["hull"], colors["sail"])
    return ok({"wallet": _public(await get_profile(db, user["id"]))})


async def shop_race_reward(request: web.Request) -> web.Response:
    """Pay coins for a finished solo race (alone or against bots). Multiplayer races pay in the room."""
    require_allowed_origin(request)
    user = require_user(request)
    payload = await read_json(request)
    place = payload.get("place")
    boats = payload.get("boats")
    seconds = payload.get("seconds")
    if type(place) is not int or type(boats) is not int or not isinstance(seconds, int | float):
        raise AppError(400, "bad_request", "place, boats and seconds are required numbers.")
    if not 1 <= boats <= MAX_SOLO_BOATS or not 1 <= place <= boats:
        raise AppError(400, "bad_request", "Place or number of boats is out of range.")
    if seconds < MIN_RACE_SECONDS:
        raise AppError(400, "bad_request", "That race was too short to count.")
    db = request.app[DB]
    profile = await get_profile(db, user["id"])
    last = profile["last_reward_at"]
    if isinstance(last, str) and datetime.now(tz=UTC) - datetime.fromisoformat(last) < SOLO_REWARD_GAP:
        raise AppError(429, "too_soon", "Race rewards can be claimed once a minute.")
    coins = coins_for_place(place, boats)
    total = await add_coins(db, user["id"], coins, mark_reward_time=True)
    return ok({"coins": coins, "wallet": {**_public(profile), "coins": total}})


def setup_shop_routes(app: web.Application) -> None:
    app.router.add_post("/api/shop/state", shop_state)
    app.router.add_post("/api/shop/buy", shop_buy)
    app.router.add_post("/api/shop/select", shop_select)
    app.router.add_post("/api/shop/race-reward", shop_race_reward)
    app.router.add_post("/api/shop/colors", shop_colors)
