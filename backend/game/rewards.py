"""Work out how many coins a player earns for finishing a race.

Edit this file when race rewards change (keep frontend/src/game/shop/rewards.ts the same).
Copy this file as a starting point for another small game-rule helper.
"""

from __future__ import annotations

# Coins by finishing place: 1st, 2nd, 3rd, then everyone else who finishes.
PLACE_COINS = [100, 60, 40]
FINISHER_COINS = 20
# Sailing a course alone (no other boats) still earns a little.
SOLO_COINS = 15
# Racing real people is worth a bit more.
MULTIPLAYER_BONUS = 25


def coins_for_place(place: int, boats: int, multiplayer: bool = False) -> int:
    """`place` starts at 1; `boats` is how many boats raced, the player included."""
    if boats <= 1:
        return SOLO_COINS
    coins = PLACE_COINS[place - 1] if 1 <= place <= len(PLACE_COINS) else FINISHER_COINS
    if multiplayer:
        coins += MULTIPLAYER_BONUS
    return coins
