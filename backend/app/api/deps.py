import hashlib
from typing import Annotated

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings
from app.core.security import TokenError, decode_access_token
from app.db.session import get_session
from app.models import User
from app.services.analysis import AnalysisService
from app.services.cache import Cache
from app.services.letters import LetterService

oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/auth/login")


def get_settings(request: Request) -> Settings:
    return request.app.state.settings


def get_cache(request: Request) -> Cache:
    return request.app.state.cache


def get_analysis_service(request: Request) -> AnalysisService:
    return request.app.state.analysis


def get_letter_service(request: Request) -> LetterService:
    return request.app.state.letters


SessionDep = Annotated[AsyncSession, Depends(get_session)]
SettingsDep = Annotated[Settings, Depends(get_settings)]
CacheDep = Annotated[Cache, Depends(get_cache)]
AnalysisDep = Annotated[AnalysisService, Depends(get_analysis_service)]
LettersDep = Annotated[LetterService, Depends(get_letter_service)]


async def get_current_user(
    token: Annotated[str, Depends(oauth2_scheme)],
    session: SessionDep,
    settings: SettingsDep,
) -> User:
    unauthorized = HTTPException(
        status.HTTP_401_UNAUTHORIZED,
        "Invalid or expired token",
        headers={"WWW-Authenticate": "Bearer"},
    )
    try:
        data = decode_access_token(token, settings.secret_key)
    except TokenError:
        raise unauthorized from None
    user = await session.get(User, data.user_id)
    if user is None or user.session_key != data.session_key:
        raise unauthorized
    return user


CurrentUser = Annotated[User, Depends(get_current_user)]


async def _limit(cache: Cache, key: str, limit: int, window: int, message: str) -> None:
    """Fixed-window limit. Counting comes first, so parallel requests cannot slip through."""
    if await cache.incr(key, window) > limit:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS, message, headers={"Retry-After": str(window)}
        )


async def ai_rate_limit(user: CurrentUser, cache: CacheDep, settings: SettingsDep) -> None:
    """Limit per user for endpoints that cost money (LLM calls)."""
    await _limit(
        cache,
        f"rl:ai:{user.id}",
        settings.ai_rate_limit_per_minute,
        60,
        "Too many AI requests, please wait a minute",
    )


def client_address(request: Request) -> str:
    """Behind the proxy this is the browser's address, thanks to uvicorn's --proxy-headers."""
    return request.client.host if request.client else "unknown"


def _wait_message(settings: Settings) -> str:
    minutes = max(1, round(settings.auth_window_seconds / 60))
    return f"Too many attempts, please try again in {minutes} minutes"


async def auth_rate_limit(request: Request, cache: CacheDep, settings: SettingsDep) -> None:
    """Limit per address for signing in and up: both cost a password hash, and an account gives
    access to the AI endpoints."""
    await _limit(
        cache,
        f"rl:auth:{client_address(request)}",
        settings.auth_attempts_per_address,
        settings.auth_window_seconds,
        _wait_message(settings),
    )


class PasswordAttempts:
    """Limits guesses of one account's password from one address.

    The address is part of the key on purpose: a limit on the account alone would let anyone
    lock its owner out. Only wrong guesses add up, a right one starts the count again.
    """

    def __init__(self, request: Request, cache: CacheDep, settings: SettingsDep) -> None:
        self._address = client_address(request)
        self._cache = cache
        self._settings = settings

    def _key(self, email: str) -> str:
        # Hashed: no e-mail addresses in the cache, and no keys as long as a caller likes.
        digest = hashlib.sha256(email.lower().encode()).hexdigest()
        return f"rl:password:{self._address}:{digest}"

    async def count(self, email: str) -> None:
        await _limit(
            self._cache,
            self._key(email),
            self._settings.login_attempts_per_account,
            self._settings.auth_window_seconds,
            _wait_message(self._settings),
        )

    async def reset(self, email: str) -> None:
        await self._cache.delete(self._key(email))


PasswordAttemptsDep = Annotated[PasswordAttempts, Depends()]
