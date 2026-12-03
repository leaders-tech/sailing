"""Count requests per key (an IP address or a connection) and say when someone sends too many.

Edit this file when the rate-limit rules change.
Copy the RateLimiter use pattern from auth/routes.py when another endpoint needs a limit.
"""

from __future__ import annotations

from collections import deque
from time import monotonic

from aiohttp import web


class RateLimiter:
    """Allow at most `max_hits` per `window_seconds` for each key. Kept in memory only."""

    def __init__(self, max_hits: int, window_seconds: float) -> None:
        self.max_hits = max_hits
        self.window = window_seconds
        self._hits: dict[str, deque[float]] = {}

    def allow(self, key: str, now: float | None = None) -> bool:
        now = monotonic() if now is None else now
        hits = self._hits.setdefault(key, deque())
        while hits and now - hits[0] > self.window:
            hits.popleft()
        if len(hits) >= self.max_hits:
            return False
        hits.append(now)
        # Forget keys that went quiet so the dictionary does not grow forever.
        if len(self._hits) > 10_000:
            self._hits = {k: v for k, v in self._hits.items() if v and now - v[-1] <= self.window}
        return True


def client_ip(request: web.Request) -> str:
    """The browser's IP. Behind the tlfpaas proxy the first X-Forwarded-For address is the real one."""
    forwarded = request.headers.get("X-Forwarded-For", "")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.remote or "unknown"
