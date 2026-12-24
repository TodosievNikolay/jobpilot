from collections.abc import Awaitable, Callable

import pytest
from fastapi import FastAPI
from sqlalchemy import event

from app.schemas.analysis import SkillExtraction
from app.services.analysis import AnalysisService
from app.services.letters import LetterService
from tests.conftest import FakeExtractor, vacancy_payload
from tests.sample_vacancy import PYTHON_FULLSTACK


async def create(client, auth, **overrides) -> dict:
    response = await client.post("/api/vacancies", headers=auth, json=vacancy_payload(**overrides))
    assert response.status_code == 201, response.text
    return response.json()


async def set_skills(client, auth, skills: list[str]) -> None:
    response = await client.patch("/api/auth/me", headers=auth, json={"skills": skills})
    assert response.status_code == 200


async def test_analyze_a_vacancy_stores_the_result(client, auth, fake_extractor):
    await set_skills(client, auth, ["python", "Postgres"])
    vacancy = await create(client, auth)

    response = await client.post(f"/api/vacancies/{vacancy['id']}/analyze", headers=auth)

    assert response.status_code == 200
    analysis = response.json()
    assert analysis["required_skills"] == ["Python", "FastAPI", "PostgreSQL"]
    assert analysis["matched_skills"] == ["Python", "PostgreSQL"]
    assert analysis["missing_skills"] == ["FastAPI", "Redis"]
    assert analysis["match_score"] == 57  # 2 required matches x 2 = 4 of 3 x 2 + 1 = 7 points
    assert analysis["provider"] == "fake"

    stored = (await client.get(f"/api/vacancies/{vacancy['id']}", headers=auth)).json()
    assert stored["match_score"] == analysis["match_score"]
    assert stored["analysis"]["matched_skills"] == analysis["matched_skills"]


class SlowModel(FakeExtractor):
    """Lets a test look around, or act as another request, while the model is thinking."""

    def __init__(self, meanwhile: Callable[[], Awaitable[None]]):
        super().__init__()
        self._meanwhile = meanwhile

    async def extract(self, text: str, kind: str = "vacancy") -> SkillExtraction:
        await self._meanwhile()
        return await super().extract(text, kind)


def use_model(app: FastAPI, model: FakeExtractor) -> None:
    app.state.analysis = AnalysisService(model, app.state.cache, extraction_ttl=60)


class SlowWriter:
    """The same for cover letters."""

    name = "slow"

    def __init__(self, meanwhile: Callable[[], Awaitable[None]]):
        self._meanwhile = meanwhile

    async def write(self, brief):
        await self._meanwhile()
        yield "Hello"

    async def aclose(self) -> None:
        pass


@pytest.mark.parametrize("endpoint", ["vacancy", "text", "resume", "letter"])
async def test_no_database_connection_is_held_while_the_model_thinks(client, app, auth, endpoint):
    vacancy = await create(client, auth)
    in_use = 0
    seen: list[int] = []

    def checked_out(*_) -> None:
        nonlocal in_use
        in_use += 1

    def checked_in(*_) -> None:
        nonlocal in_use
        in_use -= 1

    async def look() -> None:
        seen.append(in_use)

    event.listen(app.state.engine.sync_engine, "checkout", checked_out)
    event.listen(app.state.engine.sync_engine, "checkin", checked_in)
    use_model(app, SlowModel(look))
    app.state.letters = LetterService(SlowWriter(look))

    url, body = {
        "vacancy": (f"/api/vacancies/{vacancy['id']}/analyze", None),
        "text": ("/api/ai/analyze", {"description": "Python and FastAPI wanted here."}),
        "resume": ("/api/ai/profile-skills", {"text": RESUME}),
        "letter": ("/api/ai/cover-letter", {"title": "Python Developer", "company": "Acme"}),
    }[endpoint]
    response = await client.post(url, headers=auth, json=body)

    assert response.status_code == 200, response.text
    assert seen == [0]


async def test_an_edit_during_the_analysis_is_not_given_a_stale_score(client, app, auth):
    vacancy = await create(client, auth)
    url = f"/api/vacancies/{vacancy['id']}"

    async def edit() -> None:
        changed = await client.patch(url, headers=auth, json={"description": "Now we need Go."})
        assert changed.status_code == 200

    use_model(app, SlowModel(edit))
    response = await client.post(f"{url}/analyze", headers=auth)

    assert response.status_code == 409
    stored = (await client.get(url, headers=auth)).json()
    assert stored["description"] == "Now we need Go."
    assert stored["analysis"] is None
    assert stored["match_score"] is None


async def test_an_edit_of_another_field_during_the_analysis_is_kept(client, app, auth):
    vacancy = await create(client, auth)
    url = f"/api/vacancies/{vacancy['id']}"

    async def edit() -> None:
        assert (await client.patch(url, headers=auth, json={"notes": "Call Anna"})).is_success

    use_model(app, SlowModel(edit))
    assert (await client.post(f"{url}/analyze", headers=auth)).status_code == 200

    stored = (await client.get(url, headers=auth)).json()
    assert stored["notes"] == "Call Anna"
    assert stored["analysis"]["provider"] == "fake"


async def test_a_vacancy_deleted_during_the_analysis_is_a_404(client, app, auth):
    vacancy = await create(client, auth)
    url = f"/api/vacancies/{vacancy['id']}"

    async def remove() -> None:
        assert (await client.delete(url, headers=auth)).status_code == 204

    use_model(app, SlowModel(remove))
    assert (await client.post(f"{url}/analyze", headers=auth)).status_code == 404


async def test_reanalysing_after_a_profile_change_updates_the_score(client, auth, fake_extractor):
    vacancy = await create(client, auth)
    first = (await client.post(f"/api/vacancies/{vacancy['id']}/analyze", headers=auth)).json()
    await set_skills(client, auth, ["Python", "FastAPI", "PostgreSQL", "Redis"])
    second = (await client.post(f"/api/vacancies/{vacancy['id']}/analyze", headers=auth)).json()

    assert first["match_score"] == 0
    assert second["match_score"] == 100
    assert fake_extractor.calls == 1  # the expensive extraction was served from the cache


async def test_analyzing_without_a_description_is_a_validation_error(client, auth, fake_extractor):
    vacancy = await create(client, auth, description="")
    response = await client.post(f"/api/vacancies/{vacancy['id']}/analyze", headers=auth)
    assert response.status_code == 422
    assert fake_extractor.calls == 0


async def test_ad_hoc_analysis_saves_nothing(client, auth, fake_extractor):
    response = await client.post(
        "/api/ai/analyze", headers=auth, json={"description": "Python, FastAPI and PostgreSQL."}
    )
    assert response.status_code == 200
    assert response.json()["required_skills"] == ["Python", "FastAPI", "PostgreSQL"]
    assert (await client.get("/api/vacancies", headers=auth)).json()["total"] == 0


async def test_ad_hoc_analysis_validates_input(client, auth):
    assert (
        await client.post("/api/ai/analyze", headers=auth, json={"description": "short"})
    ).status_code == 422
    too_long = {"description": "x" * 20_001}
    assert (await client.post("/api/ai/analyze", headers=auth, json=too_long)).status_code == 422


async def test_heuristic_works_end_to_end_without_any_api_key(client, auth):
    await set_skills(client, auth, ["Python", "FastAPI", "PostgreSQL", "Docker", "Git"])
    response = await client.post(
        "/api/ai/analyze", headers=auth, json={"description": PYTHON_FULLSTACK}
    )
    analysis = response.json()
    assert analysis["provider"] == "heuristic"
    assert analysis["seniority"] == "junior"
    assert {"Python", "FastAPI", "PostgreSQL", "Docker", "Git"} <= set(analysis["matched_skills"])
    assert "Django" in analysis["missing_skills"]
    assert 0 < analysis["match_score"] < 100


async def test_an_llm_outage_degrades_to_the_heuristic_instead_of_failing(client, app, auth):
    from app.services.heuristic import HeuristicExtractor
    from app.services.llm import ExtractionError, ResilientExtractor
    from tests.test_llm import Failing

    resilient = ResilientExtractor(Failing(ExtractionError("down")), HeuristicExtractor())
    app.state.analysis = AnalysisService(resilient, app.state.cache, extraction_ttl=60)

    response = await client.post(
        "/api/ai/analyze", headers=auth, json={"description": "We need Python and Django."}
    )
    assert response.status_code == 200
    assert response.json()["provider"] == "heuristic-fallback"
    assert response.json()["required_skills"] == ["Python", "Django"]


async def test_ai_endpoints_are_rate_limited_per_user(client, app, register, fake_extractor):
    app.state.settings.ai_rate_limit_per_minute = 2
    alice = await register("alice@example.com")
    bob = await register("bob@example.com")
    body = {"description": "Python and FastAPI wanted here."}

    assert (await client.post("/api/ai/analyze", headers=alice, json=body)).status_code == 200
    assert (await client.post("/api/ai/analyze", headers=alice, json=body)).status_code == 200
    blocked = await client.post("/api/ai/analyze", headers=alice, json=body)
    assert blocked.status_code == 429
    assert blocked.headers["retry-after"] == "60"

    # the limit is per user, and it also covers the per-vacancy endpoint
    assert (await client.post("/api/ai/analyze", headers=bob, json=body)).status_code == 200
    vacancy = await create(client, alice)
    assert (
        await client.post(f"/api/vacancies/{vacancy['id']}/analyze", headers=alice)
    ).status_code == 429


async def test_ai_endpoints_require_authentication(client):
    assert (await client.post("/api/ai/analyze", json={"description": "x" * 30})).status_code == 401
    assert (await client.post("/api/vacancies/1/analyze")).status_code == 401


async def test_extraction_is_shared_between_users_but_scores_are_not(
    client, register, fake_extractor
):
    alice = await register("alice@example.com")
    bob = await register("bob@example.com")
    await set_skills(client, alice, ["Python", "FastAPI", "PostgreSQL", "Redis"])
    body = {"description": "The very same posting text, long enough."}

    a = (await client.post("/api/ai/analyze", headers=alice, json=body)).json()
    b = (await client.post("/api/ai/analyze", headers=bob, json=body)).json()

    assert fake_extractor.calls == 1
    assert (a["match_score"], b["match_score"]) == (100, 0)


RESUME = (
    "Junior backend developer. Built REST APIs with Python, FastAPI and PostgreSQL, "
    "containerised them with Docker and kept the code in Git. Some React on the side."
)


async def test_resume_skills_are_suggested_but_not_saved(client, auth):
    response = await client.post("/api/ai/profile-skills", headers=auth, json={"text": RESUME})

    assert response.status_code == 200
    body = response.json()
    assert body["provider"] == "heuristic"
    assert {"Python", "FastAPI", "PostgreSQL", "Docker", "Git", "React"} <= set(body["skills"])
    assert (await client.get("/api/auth/me", headers=auth)).json()["skills"] == []


async def test_resume_mode_merges_both_lists_and_is_never_cached(client, auth, fake_extractor):
    body = {"text": RESUME}

    first = await client.post("/api/ai/profile-skills", headers=auth, json=body)
    second = await client.post("/api/ai/profile-skills", headers=auth, json=body)

    assert first.json()["skills"] == ["Python", "FastAPI", "PostgreSQL", "Redis"]
    assert first.json() == second.json()
    assert fake_extractor.kinds == ["resume", "resume"]  # a resume is personal data: no cache


async def test_resume_endpoint_validates_input_and_requires_login(client, auth):
    url = "/api/ai/profile-skills"
    assert (await client.post(url, headers=auth, json={"text": "short"})).status_code == 422
    too_long = {"text": "x" * 20_001}
    assert (await client.post(url, headers=auth, json=too_long)).status_code == 422
    assert (await client.post(url, json={"text": RESUME})).status_code == 401


async def test_extractor_result_object_is_not_mutated_by_analysis(client, auth, fake_extractor):
    before = fake_extractor.result.model_copy(deep=True)
    await client.post("/api/ai/analyze", headers=auth, json={"description": "text " * 10})
    assert fake_extractor.result == before
