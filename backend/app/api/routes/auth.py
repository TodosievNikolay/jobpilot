from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.security import OAuth2PasswordRequestForm
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.api.deps import CacheDep, CurrentUser, SessionDep, SettingsDep
from app.core.security import (
    create_access_token,
    dummy_hash,
    hash_password,
    verify_password,
)
from app.models import User
from app.schemas.user import Token, UserCreate, UserRead, UserUpdate
from app.services.rescore import rescore_vacancies

router = APIRouter(prefix="/auth", tags=["auth"])


@router.post("/register", response_model=UserRead, status_code=status.HTTP_201_CREATED)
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


@router.post("/login", response_model=Token)
async def login(
    form: Annotated[OAuth2PasswordRequestForm, Depends()],
    session: SessionDep,
    settings: SettingsDep,
) -> Token:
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
    token = create_access_token(user.id, settings.secret_key, settings.access_token_expire_minutes)
    return Token(access_token=token)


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
