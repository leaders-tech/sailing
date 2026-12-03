"""Handle sign-up, login, refresh, logout, and current-user auth endpoints.

Edit this file when auth endpoint behavior, cookies, or refresh-session rules change.
Copy the route and helper pattern here when you add another small auth endpoint group.
"""

from __future__ import annotations

import hmac
import re
from datetime import UTC, datetime, timedelta
from typing import Any

from aiohttp import web

from backend.app_keys import DB, SETTINGS, SIGNUP_LIMITER
from backend.auth.access import require_user
from backend.auth.passwords import hash_password, verify_password
from backend.auth.tokens import build_access_token, create_refresh_token_pair, hash_refresh_token
from backend.config import Settings
from backend.db.players import ensure_profile
from backend.db.refresh_sessions import create_session, delete_expired_sessions, delete_session, get_session, rotate_session
from backend.db.users import create_user_if_missing, get_user_by_id, get_user_by_username, row_to_user, username_taken
from backend.http.json_api import AppError, ok, read_json
from backend.http.middleware import require_allowed_origin
from backend.http.rate_limit import client_ip

USERNAME_PATTERN = re.compile(r"^[A-Za-z0-9_-]{3,20}$")
MIN_PASSWORD = 8
MAX_PASSWORD = 128


def _set_auth_cookies(response: web.StreamResponse, settings: Settings, user: dict[str, Any], refresh_cookie_value: str) -> None:
    access_token = build_access_token(settings, user)
    response.set_cookie(
        settings.access_cookie_name,
        access_token,
        max_age=settings.access_ttl_seconds,
        httponly=True,
        samesite="Lax",
        secure=settings.secure_cookies,
        path="/",
    )
    response.set_cookie(
        settings.refresh_cookie_name,
        refresh_cookie_value,
        max_age=settings.refresh_ttl_seconds,
        httponly=True,
        samesite="Lax",
        secure=settings.secure_cookies,
        path="/api/auth",
    )


def clear_auth_cookies(response: web.StreamResponse, settings: Settings) -> None:
    response.del_cookie(settings.access_cookie_name, path="/")
    response.del_cookie(settings.refresh_cookie_name, path="/api/auth")


def _parse_refresh_cookie(raw_value: str | None) -> tuple[str, str] | None:
    if not raw_value or "." not in raw_value:
        return None
    session_id, raw_token = raw_value.split(".", 1)
    if not session_id or not raw_token:
        return None
    return session_id, raw_token


async def login(request: web.Request) -> web.Response:
    require_allowed_origin(request)
    payload = await read_json(request)
    username = str(payload.get("username", "")).strip()
    password = str(payload.get("password", ""))
    if not username or not password:
        raise AppError(400, "bad_request", "Username and password are required.")

    db = request.app[DB]
    user_row = await get_user_by_username(db, username)
    if user_row is None or not verify_password(user_row["password_hash"], password):
        raise AppError(401, "invalid_credentials", "Wrong username or password.")

    return await _start_session(request, user_row)


async def _start_session(request: web.Request, user_row) -> web.Response:
    """Create a refresh session and set both login cookies for this user."""
    db = request.app[DB]
    settings = request.app[SETTINGS]
    old_cookie = _parse_refresh_cookie(request.cookies.get(settings.refresh_cookie_name))
    if old_cookie is not None:
        await delete_session(db, old_cookie[0])
    # Old sessions that nobody refreshed would stay forever, so remove them on each login.
    await delete_expired_sessions(db)

    session_id, raw_token = create_refresh_token_pair()
    expires_at = (datetime.now(tz=UTC) + timedelta(seconds=settings.refresh_ttl_seconds)).isoformat(timespec="seconds")
    await create_session(db, session_id, user_row["id"], hash_refresh_token(settings, raw_token), expires_at)

    user = row_to_user(user_row)
    response = ok({"user": user})
    _set_auth_cookies(response, settings, user, f"{session_id}.{raw_token}")
    return response


def signup_problem(username: str, password: str) -> str | None:
    """Return what is wrong with a new username and password, or None when both are fine."""
    if not USERNAME_PATTERN.match(username):
        return "Username must be 3 to 20 letters, digits, _ or -."
    if len(password) < MIN_PASSWORD:
        return f"Password must be at least {MIN_PASSWORD} characters."
    if len(password) > MAX_PASSWORD:
        return f"Password must be at most {MAX_PASSWORD} characters."
    if password.lower() == username.lower():
        return "Password must not be the same as the username."
    return None


async def signup(request: web.Request) -> web.Response:
    """Create a new player account and log it in straight away."""
    require_allowed_origin(request)
    if not request.app[SIGNUP_LIMITER].allow(client_ip(request)):
        raise AppError(429, "too_many_requests", "Too many sign-ups from this network. Try again later.")
    payload = await read_json(request)
    username = str(payload.get("username", "")).strip()
    password = str(payload.get("password", ""))
    problem = signup_problem(username, password)
    if problem:
        raise AppError(400, "bad_request", problem)
    db = request.app[DB]
    if await username_taken(db, username):
        raise AppError(409, "username_taken", "That username is taken. Pick another one.")
    await create_user_if_missing(db, username, hash_password(password), False)
    user_row = await get_user_by_username(db, username)
    if user_row is None:
        raise AppError(409, "username_taken", "That username is taken. Pick another one.")
    await ensure_profile(db, user_row["id"])
    return await _start_session(request, user_row)


async def refresh(request: web.Request) -> web.Response:
    require_allowed_origin(request)
    settings = request.app[SETTINGS]
    parsed_cookie = _parse_refresh_cookie(request.cookies.get(settings.refresh_cookie_name))
    if parsed_cookie is None:
        raise AppError(401, "not_authenticated", "Refresh session is missing.")

    session_id, raw_token = parsed_cookie
    db = request.app[DB]
    session = await get_session(db, session_id)
    if session is None:
        raise AppError(401, "not_authenticated", "Refresh session is invalid.")
    if not hmac.compare_digest(session["token_hash"], hash_refresh_token(settings, raw_token)):
        await delete_session(db, session_id)
        raise AppError(401, "not_authenticated", "Refresh session is invalid.")

    if datetime.fromisoformat(session["expires_at"]) <= datetime.now(tz=UTC):
        await delete_session(db, session_id)
        raise AppError(401, "not_authenticated", "Refresh session expired.")

    user_row = await get_user_by_id(db, session["user_id"])
    if user_row is None:
        await delete_session(db, session_id)
        raise AppError(401, "not_authenticated", "User does not exist.")

    _, new_raw_token = create_refresh_token_pair()
    expires_at = (datetime.now(tz=UTC) + timedelta(seconds=settings.refresh_ttl_seconds)).isoformat(timespec="seconds")
    await rotate_session(db, session_id, hash_refresh_token(settings, new_raw_token), expires_at)

    user = row_to_user(user_row)
    response = ok({"user": user})
    _set_auth_cookies(response, settings, user, f"{session_id}.{new_raw_token}")
    return response


async def logout(request: web.Request) -> web.Response:
    require_allowed_origin(request)
    settings = request.app[SETTINGS]
    parsed_cookie = _parse_refresh_cookie(request.cookies.get(settings.refresh_cookie_name))
    if parsed_cookie is not None:
        await delete_session(request.app[DB], parsed_cookie[0])
    response = ok({"logged_out": True})
    clear_auth_cookies(response, settings)
    return response


async def me(request: web.Request) -> web.Response:
    user = require_user(request)
    db = request.app[DB]
    user_row = await get_user_by_id(db, user["id"])
    if user_row is None:
        raise AppError(401, "not_authenticated", "User does not exist.")
    return ok({"user": row_to_user(user_row)})


def setup_auth_routes(app: web.Application) -> None:
    app.router.add_post("/api/auth/signup", signup)
    app.router.add_post("/api/auth/login", login)
    app.router.add_post("/api/auth/refresh", refresh)
    app.router.add_post("/api/auth/logout", logout)
    app.router.add_post("/api/auth/me", me)
