import datetime as dt
from typing import Literal

from pydantic import BaseModel, Field

Seniority = Literal["intern", "junior", "middle", "senior", "lead", "unknown"]
# What the text is: a job posting (skills asked for) or a resume (skills the person has).
ExtractionKind = Literal["vacancy", "resume"]


class SkillExtraction(BaseModel):
    """What was found in the job text. Independent of the user, so it can be cached by text."""

    required_skills: list[str] = Field(default_factory=list)
    nice_to_have_skills: list[str] = Field(default_factory=list)
    seniority: Seniority = "unknown"
    min_years_experience: int | None = Field(None, ge=0, le=40)
    summary: str = ""
    provider: str = "heuristic"


class VacancyAnalysis(SkillExtraction):
    """Extraction plus the comparison with the current user's skills."""

    matched_skills: list[str] = Field(default_factory=list)
    missing_skills: list[str] = Field(default_factory=list)
    match_score: int = Field(0, ge=0, le=100)
    analyzed_at: dt.datetime


class AnalyzeRequest(BaseModel):
    description: str = Field(min_length=20, max_length=20_000)


class ResumeRequest(BaseModel):
    text: str = Field(min_length=20, max_length=20_000)


class ProfileSkills(BaseModel):
    """Skills found in a resume, ready to be added to the profile."""

    skills: list[str]
    provider: str
