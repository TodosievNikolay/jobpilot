from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Response, status
from fastapi.security import OAuth2PasswordRequestForm
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.api.deps import (
    CacheDep,
    CurrentUser,
    PasswordAttemptsDep,
    SessionDep,
    SettingsDep,
    auth_rate_limit,
)
from app.core.config import Settings
from app.core.security import (
    create_access_token,
    dummy_hash,
    hash_password,
    new_session_key,
    verify_password,
)
from app.models import User
from app.schemas.user import (
    AccountDeletion,
    PasswordChange,
    Token,
    UserCreate,
    UserRead,
    UserUpdate,
)
from app.services.rescore import rescore_vacancies

router = APIRouter(prefix="/auth", tags=["auth"])


def _token_for(user: User, settings: Settings) -> Token:
    return Token(
        access_token=create_access_token(
            user.id, settings.secret_key, settings.access_token_expire_minutes, user.session_key
        )
    )


async def _confirm_password(user: User, password: str, attempts: PasswordAttemptsDep) -> None:
    """Asked again before anything that a stolen token alone must not be enough for."""
    await attempts.count(user.email)
    if not await verify_password(password, user.hashed_password):
        # Not a 401: the session is fine, the client must not end it.
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "The password is not correct")
    await attempts.reset(user.email)


@router.post(
    "/register",
    response_model=UserRead,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(auth_rate_limit)],
)
async def register(payload: UserCreate, session: SessionDep, settings: SettingsDep) -> User:
    email = payload.email.lower()
    if await session.scalar(select(User.id).where(User.email == email)):
        raise HTTPException(status.HTTP_409_CONFLICT, "Email is already registered")

    user = User(
        email=email,
        hashed_password=await hash_password(payload.password, settings.bcrypt_rounds),
        full_name=payload.full_name.strip(),
        skills=[],
    )
    session.add(user)
    try:
        await session.commit()
    except IntegrityError:  # lost a race with a concurrent registration
        await session.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, "Email is already registered") from None
    return user


@router.post("/login", response_model=Token, dependencies=[Depends(auth_rate_limit)])
async def login(
    form: Annotated[OAuth2PasswordRequestForm, Depends()],
    session: SessionDep,
    settings: SettingsDep,
    attempts: PasswordAttemptsDep,
) -> Token:
    await attempts.count(form.username)
    user = await session.scalar(select(User).where(User.email == form.username.lower()))
    # Always verify a hash so the response time does not reveal whether the e-mail exists.
    password_ok = await verify_password(
        form.password, user.hashed_password if user else dummy_hash()
    )
    if user is None or not password_ok:
        raise HTTPException(
            status.HTTP_401_UNAUTHORIZED,
            "Incorrect email or password",
            headers={"WWW-Authenticate": "Bearer"},
        )
    await attempts.reset(form.username)
    return _token_for(user, settings)


@router.get("/me", response_model=UserRead)
async def read_me(user: CurrentUser) -> User:
    return user


@router.patch("/me", response_model=UserRead)
async def update_me(
    payload: UserUpdate, user: CurrentUser, session: SessionDep, cache: CacheDep
) -> User:
    changes = payload.model_dump(exclude_unset=True)
    if "full_name" in changes and changes["full_name"] is not None:
        user.full_name = changes["full_name"].strip()
    if "skills" in changes and changes["skills"] is not None:
        user.skills = changes["skills"]
        await rescore_vacancies(session, user)
    if "about" in changes and changes["about"] is not None:
        user.about = changes["about"].strip()
    await session.commit()
    await cache.delete(f"stats:{user.id}")  # skill gaps depend on the profile
    return user


@router.post("/password", response_model=Token)
async def change_password(
    payload: PasswordChange,
    user: CurrentUser,
    session: SessionDep,
    settings: SettingsDep,
    attempts: PasswordAttemptsDep,
) -> Token:
    """Change the password and sign out everywhere else: only the returned token stays valid."""
    await _confirm_password(user, payload.current_password, attempts)
    user.hashed_password = await hash_password(payload.new_password, settings.bcrypt_rounds)
    user.session_key = new_session_key()
    await session.commit()
    return _token_for(user, settings)


# A POST and not a DELETE with a body, which some proxies drop.
@router.post("/delete-account", status_code=status.HTTP_204_NO_CONTENT)
async def delete_account(
    payload: AccountDeletion,
    user: CurrentUser,
    session: SessionDep,
    cache: CacheDep,
    attempts: PasswordAttemptsDep,
) -> Response:
    """Delete the user with all vacancies and their history, for good."""
    await _confirm_password(user, payload.password, attempts)
    await session.delete(user)  # the database cascades to the vacancies and their history
    await session.commit()
    await cache.delete(f"stats:{user.id}")
    return Response(status_code=status.HTTP_204_NO_CONTENT)
