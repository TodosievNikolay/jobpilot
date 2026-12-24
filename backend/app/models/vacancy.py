import datetime as dt
import enum

from sqlalchemy import JSON, Boolean, Date, Enum, ForeignKey, Index, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base
from app.db.types import UTCDateTime, utcnow


class VacancyStatus(enum.StrEnum):
    WISHLIST = "wishlist"
    APPLIED = "applied"
    INTERVIEW = "interview"
    OFFER = "offer"
    REJECTED = "rejected"


def _status_column(**kwargs):
    # Stored as VARCHAR rather than a native enum: adding a status later needs no ALTER TYPE.
    return mapped_column(
        Enum(
            VacancyStatus,
            native_enum=False,
            length=20,
            values_callable=lambda e: [m.value for m in e],
        ),
        **kwargs,
    )


class Vacancy(Base):
    __tablename__ = "vacancies"
    __table_args__ = (
        Index("ix_vacancies_owner_id_status", "owner_id", "status"),
        Index("ix_vacancies_owner_id_follow_up_at", "owner_id", "follow_up_at"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)

    title: Mapped[str] = mapped_column(String(200))
    company: Mapped[str] = mapped_column(String(200))
    location: Mapped[str | None] = mapped_column(String(200), default=None)
    url: Mapped[str | None] = mapped_column(String(1000), default=None)
    description: Mapped[str] = mapped_column(Text, default="")
    notes: Mapped[str] = mapped_column(Text, default="")
    cover_letter: Mapped[str] = mapped_column(Text, default="")

    status: Mapped[VacancyStatus] = _status_column(default=VacancyStatus.WISHLIST)
    remote: Mapped[bool] = mapped_column(Boolean, default=False)
    salary_min: Mapped[int | None] = mapped_column(Integer, default=None)
    salary_max: Mapped[int | None] = mapped_column(Integer, default=None)
    currency: Mapped[str] = mapped_column(String(3), default="USD")
    applied_at: Mapped[dt.date | None] = mapped_column(Date, default=None)
    # When to nudge the recruiter; see services/followups.py for how it is scheduled.
    follow_up_at: Mapped[dt.date | None] = mapped_column(Date, default=None)

    # Result of the last AI analysis; match_score is duplicated into its own column so it
    # can be filtered and sorted in SQL.
    match_score: Mapped[int | None] = mapped_column(Integer, default=None)
    analysis: Mapped[dict | None] = mapped_column(JSON(none_as_null=True), default=None)

    created_at: Mapped[dt.datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_at: Mapped[dt.datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)


class StatusChange(Base):
    """History of status transitions: powers the timeline and funnel analytics."""

    __tablename__ = "status_changes"

    id: Mapped[int] = mapped_column(primary_key=True)
    vacancy_id: Mapped[int] = mapped_column(
        ForeignKey("vacancies.id", ondelete="CASCADE"), index=True
    )
    from_status: Mapped[VacancyStatus | None] = _status_column(default=None, nullable=True)
    to_status: Mapped[VacancyStatus] = _status_column()
    created_at: Mapped[dt.datetime] = mapped_column(UTCDateTime, default=utcnow)
