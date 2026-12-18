from pydantic import BaseModel


class SkillCount(BaseModel):
    skill: str
    count: int


class SalaryStat(BaseModel):
    currency: str
    vacancies: int
    avg_min: int | None
    avg_max: int | None


class Stats(BaseModel):
    total: int
    by_status: dict[str, int]
    active: int  # applied + interview: still waiting for an outcome
    applications_sent: int  # everything that is past the wishlist
    interview_rate: float  # (interview + offer) / applications_sent, 0..1
    avg_match_score: float | None
    top_skills: list[SkillCount]  # most requested across the saved vacancies
    skill_gaps: list[SkillCount]  # requested but missing from the profile
    salary: list[SalaryStat]
