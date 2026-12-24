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
        user_id = decode_access_token(token, settings.secret_key)
    except TokenError:
        raise unauthorized from None
    user = await session.get(User, user_id)
    if user is None:
        raise unauthorized
    return user


CurrentUser = Annotated[User, Depends(get_current_user)]


async def ai_rate_limit(user: CurrentUser, cache: CacheDep, settings: SettingsDep) -> None:
    """Fixed-window limit per user for endpoints that cost money (LLM calls)."""
    count = await cache.incr(f"rl:ai:{user.id}", 60)
    if count > settings.ai_rate_limit_per_minute:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            "Too many AI requests, please wait a minute",
            headers={"Retry-After": "60"},
        )
