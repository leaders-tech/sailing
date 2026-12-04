"""Add the player's chosen boat colours (hull and sails) to player_profiles.

Edit this file only if this migration has not been used yet.
Create a new migration file instead when you need another schema change.
"""

from yoyo import step

steps = [
    step(
        "ALTER TABLE player_profiles ADD COLUMN hull_color TEXT",
        "ALTER TABLE player_profiles DROP COLUMN hull_color",
    ),
    step(
        "ALTER TABLE player_profiles ADD COLUMN sail_color TEXT",
        "ALTER TABLE player_profiles DROP COLUMN sail_color",
    ),
]
