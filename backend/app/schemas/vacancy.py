import datetime as dt
from typing import Self

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.models.vacancy import VacancyStatus
from app.schemas.analysis import VacancyAnalysis

NON_NULLABLE = (
    "title",
    "company",
    "description",
    "notes",
    "cover_letter",
    "status",
    "remote",
    "currency",
)


def _check_url(value: str | None) -> str | None:
    if value is None or value == "":
        return None
    if not value.startswith(("http://", "https://")):
        raise ValueError("URL must start with http:// or https://")
    return value


def _check_salary_range(low: int | None, high: int | None) -> None:
    if low is not None and high is not None and low > high:
        raise ValueError("salary_min must not exceed salary_max")


class VacancyBase(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    company: str = Field(min_length=1, max_length=200)
    location: str | None = Field(None, max_length=200)
    url: str | None = Field(None, max_length=1000)
    description: str = Field("", max_length=50_000)
    notes: str = Field("", max_length=10_000)
    cover_letter: str = Field("", max_length=10_000)
    status: VacancyStatus = VacancyStatus.WISHLIST
    remote: bool = False
    salary_min: int | None = Field(None, ge=0)
    salary_max: int | None = Field(None, ge=0)
    currency: str = Field("USD", pattern=r"^[A-Z]{3}$")
    applied_at: dt.date | None = None
    follow_up_at: dt.date | None = None

    _validate_url = field_validator("url")(_check_url)

    @field_validator("title", "company")
    @classmethod
    def _strip(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("must not be blank")
        return value

    @model_validator(mode="after")
    def _salary_range(self) -> Self:
        _check_salary_range(self.salary_min, self.salary_max)
        return self


class VacancyCreate(VacancyBase):
    pass


class VacancyUpdate(BaseModel):
    """PATCH payload: only the fields that were sent are changed."""

    title: str | None = Field(None, min_length=1, max_length=200)
    company: str | None = Field(None, min_length=1, max_length=200)
    location: str | None = Field(None, max_length=200)
    url: str | None = Field(None, max_length=1000)
    description: str | None = Field(None, max_length=50_000)
    notes: str | None = Field(None, max_length=10_000)
    cover_letter: str | None = Field(None, max_length=10_000)
    status: VacancyStatus | None = None
    remote: bool | None = None
    salary_min: int | None = Field(None, ge=0)
    salary_max: int | None = Field(None, ge=0)
    currency: str | None = Field(None, pattern=r"^[A-Z]{3}$")
    applied_at: dt.date | None = None
    follow_up_at: dt.date | None = None

    _validate_url = field_validator("url")(_check_url)

    @model_validator(mode="after")
    def _no_explicit_nulls(self) -> Self:
        for name in NON_NULLABLE:
            if name in self.model_fields_set and getattr(self, name) is None:
                raise ValueError(f"{name} cannot be null")
        _check_salary_range(self.salary_min, self.salary_max)
        return self


class StatusChangeRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    from_status: VacancyStatus | None
    to_status: VacancyStatus
    created_at: dt.datetime


class VacancySummary(BaseModel):
    """What a card on the board shows. The long texts come with a single vacancy."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    title: str
    company: str
    location: str | None
    url: str | None
    status: VacancyStatus
    remote: bool
    salary_min: int | None
    salary_max: int | None
    currency: str
    applied_at: dt.date | None
    follow_up_at: dt.date | None
    match_score: int | None
    created_at: dt.datetime
    updated_at: dt.datetime


class VacancyDetail(VacancySummary):
    description: str
    notes: str
    cover_letter: str
    analysis: VacancyAnalysis | None
    history: list[StatusChangeRead] = Field(default_factory=list)


class VacancyPage(BaseModel):
    items: list[VacancySummary]
    total: int
    page: int
    page_size: int
    pages: int
