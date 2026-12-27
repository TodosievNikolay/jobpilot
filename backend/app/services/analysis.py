"""Vacancy analysis: extract skills from the text (cached), then compare with the candidate."""

import datetime as dt
import hashlib
from typing import Protocol

from pydantic import ValidationError

from app.core.config import Settings
from app.schemas.analysis import ExtractionKind, ProfileSkills, SkillExtraction, VacancyAnalysis
from app.services.cache import Cache
from app.services.llm import FALLBACK_PROVIDER, build_extractor
from app.services.skills import normalize_list, skill_key

REQUIRED_WEIGHT = 2
NICE_WEIGHT = 1


class SkillExtractor(Protocol):
    name: str

    async def extract(self, text: str, kind: ExtractionKind = "vacancy") -> SkillExtraction: ...


def build_analysis(extraction: SkillExtraction, user_skills: list[str]) -> VacancyAnalysis:
    """Deterministic comparison of a vacancy's skills with the candidate's skills.

    Required skills weigh twice as much as nice-to-have ones.
    """
    required = normalize_list(extraction.required_skills)
    nice = [s for s in normalize_list(extraction.nice_to_have_skills) if s not in required]
    have = {skill_key(s) for s in user_skills}

    matched_required = [s for s in required if skill_key(s) in have]
    matched_nice = [s for s in nice if skill_key(s) in have]
    total = REQUIRED_WEIGHT * len(required) + NICE_WEIGHT * len(nice)
    got = REQUIRED_WEIGHT * len(matched_required) + NICE_WEIGHT * len(matched_nice)

    matched = matched_required + matched_nice
    missing = [s for s in required + nice if skill_key(s) not in have]
    return VacancyAnalysis(
        **extraction.model_dump(
            include={"seniority", "min_years_experience", "summary", "provider"}
        ),
        required_skills=required,
        nice_to_have_skills=nice,
        matched_skills=matched,
        missing_skills=missing,
        match_score=round(100 * got / total) if total else 0,
        analyzed_at=dt.datetime.now(dt.UTC),
    )


class AnalysisService:
    def __init__(self, extractor: SkillExtractor, cache: Cache, extraction_ttl: int) -> None:
        self._extractor = extractor
        self._cache = cache
        self._ttl = extraction_ttl

    async def extract(self, description: str) -> SkillExtraction:
        text = description.strip()
        key = "extract:" + hashlib.sha256(text.encode()).hexdigest()

        cached = await self._cache.get_json(key)
        if cached is not None:
            try:
                return SkillExtraction.model_validate(cached)
            except ValidationError:
                pass  # stale format after a deploy: recompute

        extraction = await self._extractor.extract(text)
        # Do not pin a degraded (fallback) answer in the cache: retry the LLM next time.
        if extraction.provider != FALLBACK_PROVIDER:
            await self._cache.set_json(key, extraction.model_dump(mode="json"), self._ttl)
        return extraction

    async def analyze(self, description: str, user_skills: list[str]) -> VacancyAnalysis:
        return build_analysis(await self.extract(description), user_skills)

    async def resume_skills(self, resume: str) -> ProfileSkills:
        """Skills a resume mentions. Deliberately not cached: a resume is personal data."""
        extraction = await self._extractor.extract(resume.strip(), "resume")
        skills = normalize_list([*extraction.required_skills, *extraction.nice_to_have_skills])
        return ProfileSkills(skills=skills, provider=extraction.provider)

    async def aclose(self) -> None:
        close = getattr(self._extractor, "aclose", None)
        if close is not None:
            await close()


def build_analysis_service(settings: Settings, cache: Cache) -> AnalysisService:
    return AnalysisService(build_extractor(settings), cache, settings.extraction_cache_ttl_seconds)
