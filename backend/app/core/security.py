"""Password hashing and JWT helpers.

bcrypt is CPU-bound, so hashing and verification run in a worker thread to keep
the event loop responsive.
"""

import asyncio
import datetime as dt
import secrets
from dataclasses import dataclass
from functools import lru_cache

import bcrypt
import jwt

ALGORITHM = "HS256"


class TokenError(Exception):
    """The token is missing, malformed, expired or has a bad signature."""


def hash_password_sync(password: str, rounds: int = 12) -> str:
    return bcrypt.hashpw(password.encode(), bcrypt.gensalt(rounds=rounds)).decode()


async def hash_password(password: str, rounds: int = 12) -> str:
    return await asyncio.to_thread(hash_password_sync, password, rounds)


def _verify_sync(password: str, hashed: str) -> bool:
    try:
        return bcrypt.checkpw(password.encode(), hashed.encode())
    except ValueError:  # malformed hash or password longer than 72 bytes
        return False


async def verify_password(password: str, hashed: str) -> bool:
    return await asyncio.to_thread(_verify_sync, password, hashed)


@lru_cache
def dummy_hash() -> str:
    """A throwaway hash used to equalise login timing when the e-mail is unknown."""
    return hash_password_sync("not-a-real-password", rounds=12)


def new_session_key() -> str:
    return secrets.token_hex(16)


@dataclass(frozen=True)
class TokenData:
    user_id: int
    session_key: str


def create_access_token(
    subject: int, secret: str, expires_minutes: int, session_key: str = ""
) -> str:
    """`session_key` ties the token to the account's current key (see `User.session_key`)."""
    now = dt.datetime.now(dt.UTC)
    payload = {
        "sub": str(subject),
        "key": session_key,
        "iat": now,
        "exp": now + dt.timedelta(minutes=expires_minutes),
    }
    return jwt.encode(payload, secret, algorithm=ALGORITHM)


def decode_access_token(token: str, secret: str) -> TokenData:
    try:
        payload = jwt.decode(
            token, secret, algorithms=[ALGORITHM], options={"require": ["exp", "sub"]}
        )
        # Tokens from before session keys have none, like the accounts of that time.
        return TokenData(int(payload["sub"]), str(payload.get("key", "")))
    except (jwt.PyJWTError, ValueError, KeyError) as exc:
        raise TokenError(str(exc)) from exc
