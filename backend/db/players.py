"""Store player profiles: coins, the chosen boat and its colours, and the boats each player owns.

Edit this file when the player_profiles or owned_boats tables or their queries change.
Copy this file as a starting point when you add queries for another table.
"""

from __future__ import annotations

from typing import Any

import aiosqlite

from backend.db.connection import utc_now_text
from backend.game.boats import STARTER_BOAT


async def ensure_profile(db: aiosqlite.Connection, user_id: int) -> None:
    """Create the profile with the free starter boat the first time a player shows up."""
    now = utc_now_text()
    await db.execute(
        """
        INSERT INTO player_profiles (user_id, coins, selected_boat, last_reward_at, created_at, updated_at)
        VALUES (?, 0, ?, NULL, ?, ?)
        ON CONFLICT(user_id) DO NOTHING
        """,
        (user_id, STARTER_BOAT, now, now),
    )
    await db.execute(
        """
        INSERT INTO owned_boats (user_id, boat_id, bought_at)
        VALUES (?, ?, ?)
        ON CONFLICT(user_id, boat_id) DO NOTHING
        """,
        (user_id, STARTER_BOAT, now),
    )
    await db.commit()


async def get_profile(db: aiosqlite.Connection, user_id: int) -> dict[str, Any]:
    await ensure_profile(db, user_id)
    cursor = await db.execute(
        """
        SELECT coins, selected_boat, last_reward_at, hull_color, sail_color
        FROM player_profiles
        WHERE user_id = ?
        """,
        (user_id,),
    )
    row = await cursor.fetchone()
    cursor = await db.execute(
        """
        SELECT boat_id
        FROM owned_boats
        WHERE user_id = ?
        ORDER BY bought_at, boat_id
        """,
        (user_id,),
    )
    owned = [r["boat_id"] for r in await cursor.fetchall()]
    assert row is not None
    return {
        "coins": row["coins"],
        "selected": row["selected_boat"],
        "owned": owned,
        "last_reward_at": row["last_reward_at"],
        "colors": {"hull": row["hull_color"], "sail": row["sail_color"]},
    }


async def set_colors(db: aiosqlite.Connection, user_id: int, hull: str | None, sail: str | None) -> None:
    """Save the player's boat colours ("#rrggbb", or None for the yacht's own colours)."""
    await ensure_profile(db, user_id)
    await db.execute(
        "UPDATE player_profiles SET hull_color = ?, sail_color = ?, updated_at = ? WHERE user_id = ?",
        (hull, sail, utc_now_text(), user_id),
    )
    await db.commit()


async def buy_boat(db: aiosqlite.Connection, user_id: int, boat_id: str, price: int) -> str:
    """Spend coins on a boat. Returns "ok", "owned" (already had it), or "poor" (not enough coins)."""
    await ensure_profile(db, user_id)
    cursor = await db.execute("SELECT 1 FROM owned_boats WHERE user_id = ? AND boat_id = ?", (user_id, boat_id))
    if await cursor.fetchone() is not None:
        return "owned"
    now = utc_now_text()
    # Take the coins only if there are enough; the WHERE makes this safe even for two clicks at once.
    cursor = await db.execute(
        """
        UPDATE player_profiles
        SET coins = coins - ?, updated_at = ?
        WHERE user_id = ? AND coins >= ?
        """,
        (price, now, user_id, price),
    )
    if cursor.rowcount == 0:
        await db.rollback()
        return "poor"
    await db.execute("INSERT INTO owned_boats (user_id, boat_id, bought_at) VALUES (?, ?, ?)", (user_id, boat_id, now))
    await db.commit()
    return "ok"


async def select_boat(db: aiosqlite.Connection, user_id: int, boat_id: str) -> bool:
    """Choose an owned boat to sail. Returns False when the player does not own it."""
    await ensure_profile(db, user_id)
    cursor = await db.execute(
        """
        UPDATE player_profiles
        SET selected_boat = ?, updated_at = ?
        WHERE user_id = ? AND EXISTS (SELECT 1 FROM owned_boats WHERE user_id = ? AND boat_id = ?)
        """,
        (boat_id, utc_now_text(), user_id, user_id, boat_id),
    )
    await db.commit()
    return cursor.rowcount > 0


async def add_coins(db: aiosqlite.Connection, user_id: int, coins: int, mark_reward_time: bool = False) -> int:
    """Give coins and return the new total. `mark_reward_time` remembers when a solo reward was paid."""
    await ensure_profile(db, user_id)
    now = utc_now_text()
    if mark_reward_time:
        await db.execute(
            "UPDATE player_profiles SET coins = coins + ?, last_reward_at = ?, updated_at = ? WHERE user_id = ?",
            (coins, now, now, user_id),
        )
    else:
        await db.execute("UPDATE player_profiles SET coins = coins + ?, updated_at = ? WHERE user_id = ?", (coins, now, user_id))
    await db.commit()
    cursor = await db.execute("SELECT coins FROM player_profiles WHERE user_id = ?", (user_id,))
    row = await cursor.fetchone()
    assert row is not None
    return int(row["coins"])
