import datetime as dt
import math
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import func, or_, select, update
from sqlalchemy.orm import load_only

from app.api.deps import (
    AnalysisDep,
    CacheDep,
    CurrentUser,
    SessionDep,
    ai_rate_limit,
)
from app.db.session import release_connection
from app.models import StatusChange, Vacancy, VacancyStatus
from app.schemas.analysis import VacancyAnalysis
from app.schemas.vacancy import (
    StatusChangeRead,
    VacancyCreate,
    VacancyDetail,
    VacancyPage,
    VacancySummary,
    VacancyUpdate,
)
from app.services.analysis import build_analysis
from app.services.export import vacancies_to_csv
from app.services.followups import ACTIVE_STATUSES, apply_follow_up_rules, today
from app.services.rescore import current_skills

router = APIRouter(prefix="/vacancies", tags=["vacancies"])

SortField = Literal[
    "created_at", "updated_at", "title", "company", "match_score", "salary_max", "follow_up_at"
]
_SORT_COLUMNS = {
    "created_at": Vacancy.created_at,
    "updated_at": Vacancy.updated_at,
    "title": Vacancy.title,
    "company": Vacancy.company,
    "match_score": Vacancy.match_score,
    "salary_max": Vacancy.salary_max,
    "follow_up_at": Vacancy.follow_up_at,
}
# Lists leave the long texts (posting, letter, notes, analysis) in the database.
_SUMMARY_COLUMNS = load_only(
    *(getattr(Vacancy, name) for name in VacancySummary.model_fields), raiseload=True
)
REMINDER_WINDOW_DAYS = 3
REMINDER_LIMIT = 50


def _escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


async def _get_owned(session: SessionDep, user: CurrentUser, vacancy_id: int) -> Vacancy:
    vacancy = await session.scalar(
        select(Vacancy).where(Vacancy.id == vacancy_id, Vacancy.owner_id == user.id)
    )
    if vacancy is None:  # 404 rather than 403: do not reveal other users' ids
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Vacancy not found")
    return vacancy


async def _detail(session: SessionDep, vacancy: Vacancy) -> VacancyDetail:
    history = await session.scalars(
        select(StatusChange)
        .where(StatusChange.vacancy_id == vacancy.id)
        .order_by(StatusChange.created_at, StatusChange.id)
    )
    detail = VacancyDetail.model_validate(vacancy)
    detail.history = [StatusChangeRead.model_validate(h) for h in history]
    return detail


@router.get("", response_model=VacancyPage)
async def list_vacancies(
    session: SessionDep,
    user: CurrentUser,
    status_filter: Annotated[VacancyStatus | None, Query(alias="status")] = None,
    q: Annotated[str | None, Query(max_length=100, description="Search title/company")] = None,
    remote: bool | None = None,
    sort: SortField = "created_at",
    order: Literal["asc", "desc"] = "desc",
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=200)] = 20,
) -> VacancyPage:
    conditions = [Vacancy.owner_id == user.id]
    if status_filter is not None:
        conditions.append(Vacancy.status == status_filter)
    if remote is not None:
        conditions.append(Vacancy.remote == remote)
    if q and q.strip():
        pattern = f"%{_escape_like(q.strip())}%"
        conditions.append(
            or_(
                Vacancy.title.ilike(pattern, escape="\\"),
                Vacancy.company.ilike(pattern, escape="\\"),
            )
        )

    total = await session.scalar(select(func.count()).select_from(Vacancy).where(*conditions)) or 0

    column = _SORT_COLUMNS[sort]
    direction = column.desc() if order == "desc" else column.asc()
    rows = await session.scalars(
        select(Vacancy)
        .options(_SUMMARY_COLUMNS)
        .where(*conditions)
        .order_by(direction.nulls_last(), Vacancy.id.desc())  # id: stable pagination
        .offset((page - 1) * page_size)
        .limit(page_size)
    )
    return VacancyPage(
        items=[VacancySummary.model_validate(v) for v in rows],
        total=total,
        page=page,
        page_size=page_size,
        pages=math.ceil(total / page_size) if total else 0,
    )


# The two fixed paths below must stay above "/{vacancy_id}", or they would be read as an id.


@router.get("/reminders", response_model=list[VacancySummary])
async def list_reminders(
    session: SessionDep,
    user: CurrentUser,
    until: Annotated[
        dt.date | None,
        Query(description="Include follow-ups due up to this date; default: three days from now"),
    ] = None,
) -> list[Vacancy]:
    """Applications that need a nudge, most overdue first.

    The client passes `until` computed from its own calendar day, so "today" is right for
    the user's time zone rather than the server's.
    """
    horizon = until or today() + dt.timedelta(days=REMINDER_WINDOW_DAYS)
    rows = await session.scalars(
        select(Vacancy)
        .options(_SUMMARY_COLUMNS)
        .where(
            Vacancy.owner_id == user.id,
            Vacancy.status.in_(ACTIVE_STATUSES),
            Vacancy.follow_up_at.is_not(None),
            Vacancy.follow_up_at <= horizon,
        )
        .order_by(Vacancy.follow_up_at, Vacancy.id)
        .limit(REMINDER_LIMIT)
    )
    return list(rows)


@router.get("/export.csv")
async def export_vacancies(session: SessionDep, user: CurrentUser) -> Response:
    rows = await session.scalars(
        select(Vacancy).where(Vacancy.owner_id == user.id).order_by(Vacancy.created_at, Vacancy.id)
    )
    return Response(
        content=vacancies_to_csv(rows),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="jobpilot-vacancies.csv"'},
    )


@router.post("", response_model=VacancyDetail, status_code=status.HTTP_201_CREATED)
async def create_vacancy(
    payload: VacancyCreate, session: SessionDep, user: CurrentUser, cache: CacheDep
) -> VacancyDetail:
    vacancy = Vacancy(**payload.model_dump(), owner_id=user.id)
    if vacancy.status != VacancyStatus.WISHLIST and vacancy.applied_at is None:
        vacancy.applied_at = today()
    apply_follow_up_rules(
        vacancy, status_changed=True, follow_up_given="follow_up_at" in payload.model_fields_set
    )
    session.add(vacancy)
    await session.flush()
    session.add(StatusChange(vacancy_id=vacancy.id, from_status=None, to_status=vacancy.status))
    await session.commit()
    await cache.delete(f"stats:{user.id}")
    return await _detail(session, vacancy)


@router.get("/{vacancy_id}", response_model=VacancyDetail)
async def get_vacancy(vacancy_id: int, session: SessionDep, user: CurrentUser) -> VacancyDetail:
    return await _detail(session, await _get_owned(session, user, vacancy_id))


@router.patch("/{vacancy_id}", response_model=VacancyDetail)
async def update_vacancy(
    vacancy_id: int,
    payload: VacancyUpdate,
    session: SessionDep,
    user: CurrentUser,
    cache: CacheDep,
) -> VacancyDetail:
    vacancy = await _get_owned(session, user, vacancy_id)
    changes = payload.model_dump(exclude_unset=True)
    old_status = vacancy.status
    old_description = vacancy.description

    for field, value in changes.items():
        setattr(vacancy, field, value)

    # The range can only be checked after merging with the stored values.
    if (
        vacancy.salary_min is not None
        and vacancy.salary_max is not None
        and vacancy.salary_min > vacancy.salary_max
    ):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "salary_min must not exceed salary_max"
        )

    status_changed = vacancy.status != old_status
    if status_changed:
        session.add(
            StatusChange(vacancy_id=vacancy.id, from_status=old_status, to_status=vacancy.status)
        )
        if vacancy.status != VacancyStatus.WISHLIST and vacancy.applied_at is None:
            vacancy.applied_at = today()
    apply_follow_up_rules(
        vacancy, status_changed=status_changed, follow_up_given="follow_up_at" in changes
    )

    if vacancy.description != old_description:  # the stored analysis no longer matches
        vacancy.analysis = None
        vacancy.match_score = None

    await session.commit()
    await cache.delete(f"stats:{user.id}")
    return await _detail(session, vacancy)


@router.delete("/{vacancy_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_vacancy(
    vacancy_id: int, session: SessionDep, user: CurrentUser, cache: CacheDep
) -> Response:
    vacancy = await _get_owned(session, user, vacancy_id)
    await session.delete(vacancy)
    await session.commit()
    await cache.delete(f"stats:{user.id}")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/{vacancy_id}/analyze",
    response_model=VacancyAnalysis,
    dependencies=[Depends(ai_rate_limit)],
)
async def analyze_vacancy(
    vacancy_id: int,
    session: SessionDep,
    user: CurrentUser,
    cache: CacheDep,
    analysis_service: AnalysisDep,
) -> VacancyAnalysis:
    vacancy = await _get_owned(session, user, vacancy_id)
    if not vacancy.description.strip():
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "Add a job description before analysing"
        )
    description = vacancy.description
    await release_connection(session)
    extraction = await analysis_service.extract(description)
    analysis = build_analysis(extraction, await current_skills(session, user.id))

    # The vacancy may have been edited or deleted in the meantime: save only if the text is
    # still the one that was analysed.
    saved = await session.execute(
        update(Vacancy)
        .where(
            Vacancy.id == vacancy_id,
            Vacancy.owner_id == user.id,
            Vacancy.description == description,
        )
        .values(analysis=analysis.model_dump(mode="json"), match_score=analysis.match_score)
        .execution_options(synchronize_session=False)
    )
    if saved.rowcount == 0:
        await _get_owned(session, user, vacancy_id)  # 404 if it is gone
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "The description was changed during the analysis, please analyse it again",
        )
    await session.commit()
    await cache.delete(f"stats:{user.id}")
    return analysis
