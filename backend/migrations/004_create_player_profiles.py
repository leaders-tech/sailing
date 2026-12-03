"""Create the player profile tables: coins, chosen boat, and boats each player owns.

Edit this file only if this migration has not been used yet.
Create a new migration file instead when you need another schema change.
"""

from yoyo import step

steps = [
    step(
        """
        CREATE TABLE player_profiles (
            user_id INTEGER PRIMARY KEY,
            coins INTEGER NOT NULL CHECK (coins >= 0),
            selected_boat TEXT NOT NULL,
            last_reward_at TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
        ) STRICT
        """,
        "DROP TABLE player_profiles",
    ),
    step(
        """
        CREATE TABLE owned_boats (
            user_id INTEGER NOT NULL,
            boat_id TEXT NOT NULL,
            bought_at TEXT NOT NULL,
            PRIMARY KEY (user_id, boat_id),
            FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
        ) STRICT
        """,
        "DROP TABLE owned_boats",
    ),
]
