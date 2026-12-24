from collections.abc import AsyncIterator
from dataclasses import asdict

from fastapi import APIRouter, Depends
from fastapi.sse import EventSourceResponse, ServerSentEvent

from app.api.deps import AnalysisDep, CurrentUser, LettersDep, SessionDep, ai_rate_limit
from app.db.session import release_connection
from app.schemas.analysis import AnalyzeRequest, ProfileSkills, ResumeRequest, VacancyAnalysis
from app.schemas.letters import CoverLetterRequest
from app.services.letters import LetterBrief

router = APIRouter(prefix="/ai", tags=["ai"])


@router.post("/analyze", response_model=VacancyAnalysis, dependencies=[Depends(ai_rate_limit)])
async def analyze_text(
    payload: AnalyzeRequest,
    user: CurrentUser,
    session: SessionDep,
    analysis_service: AnalysisDep,
) -> VacancyAnalysis:
    """Analyse pasted job text against the user's profile without saving anything."""
    await release_connection(session)
    return await analysis_service.analyze(payload.description, user.skills)


@router.post("/profile-skills", response_model=ProfileSkills, dependencies=[Depends(ai_rate_limit)])
async def skills_from_resume(
    payload: ResumeRequest,
    user: CurrentUser,
    session: SessionDep,
    analysis_service: AnalysisDep,
) -> ProfileSkills:
    """Suggest profile skills from pasted resume text. Nothing is stored: the client decides
    which suggestions to add to the profile."""
    await release_connection(session)
    return await analysis_service.resume_skills(payload.text)


@router.post(
    "/cover-letter", response_class=EventSourceResponse, dependencies=[Depends(ai_rate_limit)]
)
async def write_cover_letter(
    payload: CoverLetterRequest,
    user: CurrentUser,
    session: SessionDep,
    letters: LettersDep,
) -> AsyncIterator[ServerSentEvent]:
    """Write a cover letter from the user's profile and stream it as server-sent events.

    - `delta` `{"text": "..."}`: the next piece of the letter;
    - `restart` `{}`: drop the text received so far, another letter follows;
    - `done` `{"provider": "..."}`: the letter is complete. If the stream ends without it,
      the connection was lost.

    Nothing is stored: the client saves the letter with the vacancy.
    """
    await release_connection(session)
    brief = LetterBrief(
        **payload.model_dump(), name=user.full_name, skills=user.skills, about=user.about
    )
    async for event in letters.write(brief):
        yield ServerSentEvent(event=type(event).__name__.lower(), data=asdict(event))
