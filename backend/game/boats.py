"""List the boats in the boat shop with their prices in coins.

Edit this file when a boat is added to or repriced in frontend/src/game/sim/yachts.ts (keep both in sync).
Copy one line here when you add another boat.
"""

from __future__ import annotations

# The server decides prices, so a player cannot buy a boat cheaper by changing the browser code.
BOAT_PRICES: dict[str, int] = {
    "cruiser25": 0,
    "sport20": 0,
    "sprint20": 0,
    "skiff18": 0,
    "racer30": 0,
    "cat20": 0,
    "racer40": 0,
    "waverider": 0,
}

# Every new player gets this boat for free.
STARTER_BOAT = "cruiser25"


def is_known_boat(boat_id: object) -> bool:
    return isinstance(boat_id, str) and boat_id in BOAT_PRICES
