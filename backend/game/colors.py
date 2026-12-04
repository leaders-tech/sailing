"""Check boat colours sent by a browser: "#rrggbb" strings, or None for the yacht's own colours.

Edit this file when the colour format changes. The palette shown to players lives in
frontend/src/game/shop/colors.ts; any "#rrggbb" colour is accepted here.
"""

from __future__ import annotations

import re

_HEX = re.compile(r"^#[0-9a-f]{6}$")


def clean_color(raw: object) -> str | None:
    """Return a lower-case "#rrggbb" colour, or None when the value is missing or not a colour."""
    if not isinstance(raw, str):
        return None
    value = raw.strip().lower()
    return value if _HEX.match(value) else None


def clean_colors(raw: object) -> dict[str, str | None]:
    """Hull and sail colours from {"hull": ..., "sail": ...}; anything wrong becomes None."""
    data = raw if isinstance(raw, dict) else {}
    return {"hull": clean_color(data.get("hull")), "sail": clean_color(data.get("sail"))}
