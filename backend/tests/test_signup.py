"""Test public sign-up: validation, duplicate names, auto-login, the starter boat, and the rate limit.

Edit this file when sign-up rules change.
Copy a test pattern here when you add another account endpoint.
"""

from __future__ import annotations

import pytest

from backend.app_keys import SIGNUP_LIMITER
from backend.auth.routes import signup_problem
from backend.http.rate_limit import RateLimiter


def test_signup_problem_rules() -> None:
    assert signup_problem("anna_01", "long enough") is None
    assert signup_problem("ab", "long enough") is not None
    assert signup_problem("has space", "long enough") is not None
    assert signup_problem("x" * 21, "long enough") is not None
    assert signup_problem("anna", "short") is not None
    assert signup_problem("annabelle", "AnnaBelle") is not None
    assert signup_problem("anna", "p" * 129) is not None


@pytest.mark.asyncio
async def test_signup_logs_in_and_gives_starter_boat(client, auth_headers) -> None:
    response = await client.post("/api/auth/signup", json={"username": "anna", "password": "sailing123"}, headers=auth_headers)
    assert response.status == 200
    payload = await response.json()
    assert payload["data"]["user"]["username"] == "anna"
    assert payload["data"]["user"]["is_admin"] is False

    me = await client.post("/api/auth/me", json={})
    assert me.status == 200
    shop = await client.post("/api/shop/state", json={})
    wallet = (await shop.json())["data"]["wallet"]
    assert wallet == {"coins": 0, "selected": "cruiser25", "owned": ["cruiser25"], "colors": {"hull": None, "sail": None}}

    # The new password works for a normal login too.
    login = await client.post("/api/auth/login", json={"username": "anna", "password": "sailing123"}, headers=auth_headers)
    assert login.status == 200


@pytest.mark.asyncio
async def test_signup_rejects_taken_name_any_case(client, create_user, auth_headers) -> None:
    await create_user("Anna", "whatever1")
    response = await client.post("/api/auth/signup", json={"username": "anna", "password": "sailing123"}, headers=auth_headers)
    assert response.status == 409
    assert (await response.json())["error"]["code"] == "username_taken"


@pytest.mark.asyncio
async def test_signup_rejects_bad_input_and_wrong_origin(client, auth_headers) -> None:
    bad = await client.post("/api/auth/signup", json={"username": "a", "password": "sailing123"}, headers=auth_headers)
    assert bad.status == 400
    evil = await client.post("/api/auth/signup", json={"username": "anna", "password": "sailing123"}, headers={"Origin": "http://evil.example"})
    assert evil.status == 403


@pytest.mark.asyncio
async def test_signup_rate_limit(client, app, auth_headers) -> None:
    app[SIGNUP_LIMITER].max_hits = 2
    for name in ("one_1", "two_2"):
        response = await client.post("/api/auth/signup", json={"username": name, "password": "sailing123"}, headers=auth_headers)
        assert response.status == 200
    third = await client.post("/api/auth/signup", json={"username": "three_3", "password": "sailing123"}, headers=auth_headers)
    assert third.status == 429


def test_rate_limiter_window() -> None:
    limiter = RateLimiter(2, 10)
    assert limiter.allow("a", now=0)
    assert limiter.allow("a", now=1)
    assert not limiter.allow("a", now=2)
    assert limiter.allow("b", now=2)
    assert limiter.allow("a", now=12)
