"""Match scores follow the skills in the profile, without asking the model again."""

import pytest

from app.models import User
from app.services.rescore import current_skills
from tests.test_ai_api import SlowModel, create, set_skills, use_model


async def get(client, auth, vacancy: dict) -> dict:
    return (await client.get(f"/api/vacancies/{vacancy['id']}", headers=auth)).json()


async def analyze(client, auth, vacancy: dict) -> dict:
    response = await client.post(f"/api/vacancies/{vacancy['id']}/analyze", headers=auth)
    assert response.status_code == 200, response.text
    return response.json()


async def test_new_skills_update_the_scores_of_the_whole_board(client, auth, fake_extractor):
    first, second, plain = [await create(client, auth) for _ in range(3)]
    for vacancy in (first, second):
        assert (await analyze(client, auth, vacancy))["match_score"] == 0
    before = await get(client, auth, first)

    await set_skills(client, auth, ["python", "FastAPI"])

    for vacancy in (first, second):
        after = await get(client, auth, vacancy)
        # two of three required skills (2 points each) and one optional (1 point)
        assert after["match_score"] == after["analysis"]["match_score"] == 57
        assert after["analysis"]["matched_skills"] == ["Python", "FastAPI"]
        assert after["analysis"]["missing_skills"] == ["PostgreSQL", "Redis"]
    after = await get(client, auth, first)
    assert after["updated_at"] == before["updated_at"]  # the user did not edit the vacancy
    for unchanged in ("analyzed_at", "summary", "provider", "seniority", "min_years_experience"):
        assert after["analysis"][unchanged] == before["analysis"][unchanged]
    assert (await get(client, auth, plain))["match_score"] is None
    assert fake_extractor.calls == 1

    await set_skills(client, auth, [])
    assert (await get(client, auth, first))["match_score"] == 0


async def test_the_board_and_the_average_show_the_new_scores(client, auth, fake_extractor):
    await analyze(client, auth, await create(client, auth))
    assert (await client.get("/api/stats", headers=auth)).json()["avg_match_score"] == 0

    await set_skills(client, auth, ["Python", "FastAPI", "PostgreSQL", "Redis"])

    assert (await client.get("/api/stats", headers=auth)).json()["avg_match_score"] == 100
    board = (await client.get("/api/vacancies", headers=auth)).json()
    assert [v["match_score"] for v in board["items"]] == [100]


async def test_other_users_keep_their_scores(client, register, fake_extractor):
    alice, bob = await register("alice@example.com"), await register("bob@example.com")
    vacancy = await create(client, bob)
    await analyze(client, bob, vacancy)

    await set_skills(client, alice, ["Python"])

    assert (await get(client, bob, vacancy))["match_score"] == 0


@pytest.mark.parametrize("change", [{"full_name": "New"}, {"about": "Text"}])
async def test_other_changes_of_the_profile_leave_the_scores_alone(
    client, auth, fake_extractor, change
):
    await set_skills(client, auth, ["Python"])
    vacancy = await create(client, auth)
    await analyze(client, auth, vacancy)
    before = await get(client, auth, vacancy)
    assert (await client.patch("/api/auth/me", headers=auth, json=change)).status_code == 200
    assert await get(client, auth, vacancy) == before


async def test_skills_added_while_the_model_was_thinking_count(client, app, auth):
    vacancy = await create(client, auth)

    async def learn() -> None:
        await set_skills(client, auth, ["Python", "FastAPI", "PostgreSQL", "Redis"])

    use_model(app, SlowModel(learn))

    assert (await analyze(client, auth, vacancy))["match_score"] == 100
    assert (await get(client, auth, vacancy))["match_score"] == 100


async def test_a_deleted_account_has_no_skills(app):
    async with app.state.sessionmaker() as session:
        assert await session.get(User, 1) is None
        assert await current_skills(session, 1) == []
