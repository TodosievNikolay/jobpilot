import datetime as dt
from typing import Annotated

from pydantic import AfterValidator, BaseModel, ConfigDict, EmailStr, Field

MAX_SKILLS = 50
MAX_ABOUT_CHARS = 3000


def _clean_skills(skills: list[str]) -> list[str]:
    """Trim, drop empties and case-insensitive duplicates, keep the original order."""
    seen: set[str] = set()
    cleaned: list[str] = []
    for raw in skills:
        skill = raw.strip()
        if not skill or len(skill) > 40:
            continue
        if skill.lower() not in seen:
            seen.add(skill.lower())
            cleaned.append(skill)
    return cleaned[:MAX_SKILLS]


SkillList = Annotated[list[str], Field(max_length=200), AfterValidator(_clean_skills)]


def _bcrypt_limit(password: str) -> str:
    if len(password.encode()) > 72:
        raise ValueError("Password must be at most 72 bytes long")
    return password


NewPassword = Annotated[str, Field(min_length=8), AfterValidator(_bcrypt_limit)]


class UserCreate(BaseModel):
    email: EmailStr
    password: NewPassword
    full_name: str = Field("", max_length=120)


class UserUpdate(BaseModel):
    full_name: str | None = Field(None, max_length=120)
    skills: SkillList | None = None
    about: str | None = Field(None, max_length=MAX_ABOUT_CHARS)


class UserRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    email: EmailStr
    full_name: str
    skills: list[str]
    about: str
    created_at: dt.datetime


class PasswordChange(BaseModel):
    current_password: str
    new_password: NewPassword


class AccountDeletion(BaseModel):
    password: str


class Token(BaseModel):
    access_token: str
    token_type: str = "bearer"  # noqa: S105
