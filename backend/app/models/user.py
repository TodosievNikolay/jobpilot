import datetime as dt

from sqlalchemy import JSON, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.security import new_session_key
from app.db.base import Base
from app.db.types import UTCDateTime, utcnow


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    hashed_password: Mapped[str] = mapped_column(String(255))
    # Every token carries this key, so a new key signs the user out everywhere. Being random, it
    # also keeps the token of a deleted account from opening a later one with the same id.
    session_key: Mapped[str] = mapped_column(String(32), default=new_session_key)
    full_name: Mapped[str] = mapped_column(String(120), default="")
    # The candidate's own skills, used to compute the match score for each vacancy.
    skills: Mapped[list[str]] = mapped_column(JSON, default=list)
    # Experience and projects in the candidate's own words: the facts for cover letters.
    about: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[dt.datetime] = mapped_column(UTCDateTime, default=utcnow)
