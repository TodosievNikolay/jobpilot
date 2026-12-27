"""Match scores follow the profile.

What a posting asks for is stored with the vacancy, and comparing it with the profile is plain
code. So when the skills change, every score can be brought up to date without asking the LLM.
"""

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import User, Vacancy
from app.schemas.analysis import VacancyAnalysis
from app.services.analysis import build_analysis


async def rescore_vacancies(session: AsyncSession, user: User) -> None:
    """Compare all analysed vacancies of `user` with the skills set on it. Does not commit."""
    # First the user, then the vacancies: `current_skills` below waits for this row.
    await session.flush()
    rows = await session.execute(
        select(Vacancy.id, Vacancy.analysis, Vacancy.updated_at)
        .where(Vacancy.owner_id == user.id, Vacancy.analysis.is_not(None))
        .order_by(Vacancy.id)
        .with_for_update()  # an edited description must not get its old analysis back
    )
    changes = []
    for vacancy_id, stored, updated_at in rows:
        old = VacancyAnalysis.model_validate(stored)
        new = build_analysis(old, user.skills).model_copy(update={"analyzed_at": old.analyzed_at})
        if new != old:
            changes.append(
                {
                    "id": vacancy_id,
                    "analysis": new.model_dump(mode="json"),
                    "match_score": new.match_score,
                    "updated_at": updated_at,  # the user did not touch the vacancy
                }
            )
    if changes:
        await session.execute(update(Vacancy), changes)


async def current_skills(session: AsyncSession, user_id: int) -> list[str]:
    """The skills as they are now, held still until the end of the transaction.

    An analysis takes seconds, and the profile may change meanwhile. The lock makes the two
    writers take turns, so whichever comes last has seen the new skills. It is the weaker kind
    that does not block adding vacancies.
    """
    skills = await session.scalar(
        select(User.skills).where(User.id == user_id).with_for_update(key_share=True)
    )
    return skills or []  # nothing if the account was deleted
