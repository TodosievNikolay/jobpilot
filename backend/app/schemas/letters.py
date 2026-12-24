from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints

LetterLanguage = Literal["en", "pl", "uk", "ru"]

_Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]


class CoverLetterRequest(BaseModel):
    """What the letter is for. Who it is from comes from the user's profile."""

    title: _Name
    company: _Name
    description: str = Field("", max_length=50_000)
    language: LetterLanguage = "en"
