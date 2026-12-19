from fastapi import APIRouter, Depends

from app.api.deps import AnalysisDep, CurrentUser, ai_rate_limit
from app.schemas.analysis import AnalyzeRequest, ProfileSkills, ResumeRequest, VacancyAnalysis

router = APIRouter(prefix="/ai", tags=["ai"])


@router.post("/analyze", response_model=VacancyAnalysis, dependencies=[Depends(ai_rate_limit)])
async def analyze_text(
    payload: AnalyzeRequest, user: CurrentUser, analysis_service: AnalysisDep
) -> VacancyAnalysis:
    """Analyse pasted job text against the user's profile without saving anything."""
    return await analysis_service.analyze(payload.description, user.skills)


@router.post("/profile-skills", response_model=ProfileSkills, dependencies=[Depends(ai_rate_limit)])
async def skills_from_resume(
    payload: ResumeRequest, user: CurrentUser, analysis_service: AnalysisDep
) -> ProfileSkills:
    """Suggest profile skills from pasted resume text. Nothing is stored: the client decides
    which suggestions to add to the profile."""
    return await analysis_service.resume_skills(payload.text)
