import pytest

from app.schemas.analysis import SkillExtraction
from app.services.analysis import AnalysisService, build_analysis
from app.services.cache import InMemoryCache
from app.services.heuristic import detect_seniority, detect_years, extract_skills
from app.services.skills import find_skills, normalize_skill, skill_key
from tests.conftest import FakeExtractor
from tests.sample_vacancy import PYTHON_FULLSTACK


class TestSkillDetection:
    def test_finds_skills_in_order_of_appearance(self):
        assert find_skills("We use FastAPI with PostgreSQL and Python") == [
            "FastAPI",
            "PostgreSQL",
            "Python",
        ]

    @pytest.mark.parametrize(
        ("text", "absent"),
        [
            ("JavaScript developer", "Java"),
            ("NoSQL stores", "SQL"),
            ("MySQL and PostgreSQL", "SQL"),
            ("Node.js backend", "JavaScript"),
            ("see https://example.com", "HTTP"),
            ("Mongoose is a library", "MongoDB"),
        ],
    )
    def test_does_not_match_inside_other_words(self, text, absent):
        assert absent not in find_skills(text)

    def test_handles_special_characters(self):
        assert find_skills("C# and .NET, CI/CD") == ["C#", ".NET", "CI/CD"]

    def test_plurals_and_aliases(self):
        assert find_skills("Write unit tests; know REST APIs and Postgres") == [
            "Unit testing",
            "REST API",
            "PostgreSQL",
        ]

    def test_normalize_keeps_unknown_skills(self):
        assert normalize_skill("  postgres ") == "PostgreSQL"
        assert normalize_skill("Tailwind   CSS") == "Tailwind CSS"
        assert skill_key("POSTGRES") == skill_key("postgresql")


class TestHeuristicExtraction:
    def test_separates_required_from_nice_to_have(self):
        result = extract_skills(PYTHON_FULLSTACK)
        assert {"Python", "FastAPI", "Django", "PostgreSQL", "React", "Docker", "Git"} <= set(
            result.required_skills
        )
        assert {"Flask", "MySQL", "REST API", "Unit testing"} <= set(result.required_skills)
        assert {"Redis", "AWS", "Azure", "GCP", "CI/CD", "Asyncio", "LLM APIs"} == set(
            result.nice_to_have_skills
        )

    def test_a_skill_in_both_sections_stays_required(self):
        # "Python" is also named in the nice-to-have section of the sample
        result = extract_skills(PYTHON_FULLSTACK)
        assert "Python" in result.required_skills
        assert "Python" not in result.nice_to_have_skills

    def test_infers_junior_from_years(self):
        result = extract_skills(PYTHON_FULLSTACK)
        assert result.seniority == "junior"
        assert result.min_years_experience == 1
        assert result.provider == "heuristic"

    def test_inline_optional_marker(self):
        result = extract_skills("Python and Django required. Knowledge of Redis is a plus.")
        assert result.required_skills == ["Python", "Django"]
        assert result.nice_to_have_skills == ["Redis"]

    def test_ukrainian_headers(self):
        text = "Вимоги\n- Python, Django\nБуде плюсом\n- Redis\n- Docker"
        result = extract_skills(text)
        assert result.required_skills == ["Python", "Django"]
        assert result.nice_to_have_skills == ["Redis", "Docker"]

    def test_text_without_known_skills(self):
        result = extract_skills("We sell shoes and need a friendly cashier.")
        assert result.required_skills == []
        assert result.nice_to_have_skills == []
        assert "No known technologies" in result.summary


class TestSeniority:
    @pytest.mark.parametrize(
        ("text", "years", "expected"),
        [
            ("Senior Python Developer", None, "senior"),
            ("Python Developer, Team Lead wanted", None, "lead"),
            ("Middle Backend Engineer", None, "middle"),
            ("Junior QA", None, "junior"),
            ("Python Developer", 1, "junior"),
            ("Python Developer", 3, "middle"),
            ("Python Developer", 6, "senior"),
            ("Python Developer", None, "unknown"),
            # no keyword in the title area and no years: fall back to a search of the whole text
            ("Python Developer. " + "x" * 300 + " Middle level", None, "middle"),
            # years win over a keyword that is far from the title (it describes teammates)
            ("Python Developer. " + "x" * 300 + " work with senior engineers", 1, "junior"),
        ],
    )
    def test_detect(self, text, years, expected):
        assert detect_seniority(text, years) == expected

    @pytest.mark.parametrize(
        ("text", "expected"),
        [
            ("1-2 years of experience", 1),
            ("3+ years", 3),
            ("5 років досвіду", 5),
            ("no numbers here", None),
            ("founded 120 years ago", None),
        ],
    )
    def test_detect_years(self, text, expected):
        assert detect_years(text) == expected


class TestMatching:
    def extraction(self) -> SkillExtraction:
        return SkillExtraction(
            required_skills=["Python", "FastAPI", "PostgreSQL", "Docker"],
            nice_to_have_skills=["Redis", "AWS"],
        )

    def test_full_match_scores_100(self):
        skills = ["python", "fastapi", "postgres", "docker", "redis", "aws"]
        analysis = build_analysis(self.extraction(), skills)
        assert analysis.match_score == 100
        assert analysis.missing_skills == []

    def test_no_match_scores_zero(self):
        analysis = build_analysis(self.extraction(), ["Cobol"])
        assert analysis.match_score == 0
        assert analysis.matched_skills == []
        assert len(analysis.missing_skills) == 6

    def test_required_skills_weigh_more_than_optional_ones(self):
        # weights: 4 required x 2 + 2 optional x 1 = 10 points in total
        only_required = build_analysis(
            self.extraction(), ["Python", "FastAPI", "PostgreSQL", "Docker"]
        )
        only_nice = build_analysis(self.extraction(), ["Redis", "AWS"])
        assert only_required.match_score == 80
        assert only_nice.match_score == 20

    def test_aliases_in_profile_match(self):
        analysis = build_analysis(self.extraction(), ["Postgres"])
        assert analysis.matched_skills == ["PostgreSQL"]

    def test_no_skills_means_zero_not_a_division_error(self):
        assert build_analysis(SkillExtraction(), ["Python"]).match_score == 0


class TestAnalysisService:
    async def test_extraction_is_cached_by_text_not_by_user(self):
        extractor = FakeExtractor()
        service = AnalysisService(extractor, InMemoryCache(), extraction_ttl=60)
        first = await service.analyze("same text", ["Python"])
        second = await service.analyze("  same text \n", ["Go"])  # other user, padded text
        assert extractor.calls == 1
        assert first.match_score != second.match_score

    async def test_different_text_is_extracted_again(self):
        extractor = FakeExtractor()
        service = AnalysisService(extractor, InMemoryCache(), extraction_ttl=60)
        await service.analyze("text one", [])
        await service.analyze("text two", [])
        assert extractor.calls == 2

    async def test_fallback_results_are_not_cached(self):
        degraded = SkillExtraction(required_skills=["Python"], provider="heuristic-fallback")
        extractor = FakeExtractor(result=degraded)
        service = AnalysisService(extractor, InMemoryCache(), extraction_ttl=60)
        await service.analyze("text", [])
        await service.analyze("text", [])
        assert extractor.calls == 2

    async def test_corrupt_cache_entry_is_recomputed(self):
        extractor = FakeExtractor()
        cache = InMemoryCache()
        service = AnalysisService(extractor, cache, extraction_ttl=60)
        await service.analyze("text", [])
        for key in list(cache._data):
            await cache.set_json(key, {"seniority": "astronaut"}, ttl=60)
        await service.analyze("text", [])
        assert extractor.calls == 2
