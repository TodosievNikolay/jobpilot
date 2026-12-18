"""Dashboard statistics for one user."""

from collections import Counter

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import StatusChange, User, Vacancy, VacancyStatus
from app.schemas.stats import SalaryStat, SkillCount, Stats
from app.services.skills import skill_key

TOP_N = 10
AFTER_WISHLIST = (
    VacancyStatus.APPLIED,
    VacancyStatus.INTERVIEW,
    VacancyStatus.OFFER,
    VacancyStatus.REJECTED,
)


async def _vacancies_that_reached(
    session: AsyncSession, user_id: int, statuses: tuple[VacancyStatus, ...]
) -> int:
    """How many of the user's vacancies were ever moved into one of `statuses`."""
    stmt = (
        select(func.count(func.distinct(StatusChange.vacancy_id)))
        .join(Vacancy, Vacancy.id == StatusChange.vacancy_id)
        .where(Vacancy.owner_id == user_id, StatusChange.to_status.in_(statuses))
    )
    return await session.scalar(stmt) or 0


async def compute_stats(session: AsyncSession, user: User) -> Stats:
    status_rows = await session.execute(
        select(Vacancy.status, func.count())
        .where(Vacancy.owner_id == user.id)
        .group_by(Vacancy.status)
    )
    by_status = {s.value: 0 for s in VacancyStatus}
    for status, count in status_rows:
        by_status[status.value] = count

    # Funnel numbers come from the status history, so a vacancy that was rejected after
    # an interview still counts as an interview.
    sent = await _vacancies_that_reached(session, user.id, AFTER_WISHLIST)
    interviewed = await _vacancies_that_reached(
        session, user.id, (VacancyStatus.INTERVIEW, VacancyStatus.OFFER)
    )

    avg_score = await session.scalar(
        select(func.avg(Vacancy.match_score)).where(
            Vacancy.owner_id == user.id, Vacancy.match_score.is_not(None)
        )
    )

    salary_rows = await session.execute(
        select(
            Vacancy.currency,
            func.count(),
            func.avg(Vacancy.salary_min),
            func.avg(Vacancy.salary_max),
        )
        .where(
            Vacancy.owner_id == user.id,
            (Vacancy.salary_min.is_not(None)) | (Vacancy.salary_max.is_not(None)),
        )
        .group_by(Vacancy.currency)
        .order_by(func.count().desc())
    )
    salary = [
        SalaryStat(
            currency=currency,
            vacancies=count,
            avg_min=None if low is None else round(low),
            avg_max=None if high is None else round(high),
        )
        for currency, count, low, high in salary_rows
    ]

    # Skill statistics: a personal tracker holds tens of vacancies, so counting in Python
    # is simpler than a normalised skills table.
    analyses = (
        await session.scalars(
            select(Vacancy.analysis).where(
                Vacancy.owner_id == user.id, Vacancy.analysis.is_not(None)
            )
        )
    ).all()
    have = {skill_key(s) for s in user.skills}
    demand: Counter[str] = Counter()
    gaps: Counter[str] = Counter()
    for analysis in analyses:
        wanted = [*analysis.get("required_skills", []), *analysis.get("nice_to_have_skills", [])]
        for skill in dict.fromkeys(wanted):
            demand[skill] += 1
            if skill_key(skill) not in have:
                gaps[skill] += 1

    return Stats(
        total=sum(by_status.values()),
        by_status=by_status,
        active=by_status[VacancyStatus.APPLIED] + by_status[VacancyStatus.INTERVIEW],
        applications_sent=sent,
        interview_rate=round(interviewed / sent, 3) if sent else 0.0,
        avg_match_score=None if avg_score is None else round(float(avg_score), 1),
        top_skills=[SkillCount(skill=s, count=c) for s, c in demand.most_common(TOP_N)],
        skill_gaps=[SkillCount(skill=s, count=c) for s, c in gaps.most_common(TOP_N)],
        salary=salary,
    )
