from tests.conftest import vacancy_payload


async def create(client, auth, **overrides) -> dict:
    response = await client.post("/api/vacancies", headers=auth, json=vacancy_payload(**overrides))
    assert response.status_code == 201, response.text
    return response.json()


async def move(client, auth, vacancy_id: int, *statuses: str) -> None:
    for status in statuses:
        response = await client.patch(
            f"/api/vacancies/{vacancy_id}", headers=auth, json={"status": status}
        )
        assert response.status_code == 200


async def stats(client, auth) -> dict:
    response = await client.get("/api/stats", headers=auth)
    assert response.status_code == 200
    return response.json()


async def test_empty_account(client, auth):
    body = await stats(client, auth)
    assert body["total"] == 0
    assert body["by_status"] == {
        "wishlist": 0,
        "applied": 0,
        "interview": 0,
        "offer": 0,
        "rejected": 0,
    }
    assert body["interview_rate"] == 0.0
    assert body["avg_match_score"] is None
    assert body["top_skills"] == body["skill_gaps"] == body["salary"] == []


async def test_funnel_uses_history_not_just_the_current_status(client, auth):
    saved = await create(client, auth)  # stays in the wishlist
    ghosted = await create(client, auth)
    rejected_after_interview = await create(client, auth)
    offer = await create(client, auth)
    await move(client, auth, ghosted["id"], "applied")
    await move(client, auth, rejected_after_interview["id"], "applied", "interview", "rejected")
    await move(client, auth, offer["id"], "applied", "interview", "offer")
    assert saved["status"] == "wishlist"

    body = await stats(client, auth)

    assert body["total"] == 4
    assert body["by_status"] == {
        "wishlist": 1,
        "applied": 1,
        "interview": 0,
        "offer": 1,
        "rejected": 1,
    }
    assert body["active"] == 1  # applied + interview
    assert body["applications_sent"] == 3
    # two of the three applications reached an interview, even though one was rejected later
    assert body["interview_rate"] == 0.667


async def test_stats_are_cached_and_invalidated_by_writes(client, auth, app):
    await create(client, auth)
    assert (await stats(client, auth))["total"] == 1
    assert await app.state.cache.get_json("stats:1") is not None

    await create(client, auth)  # a write must drop the cached value
    assert (await stats(client, auth))["total"] == 2

    await client.delete("/api/vacancies/1", headers=auth)
    assert (await stats(client, auth))["total"] == 1


async def test_a_repeated_request_is_served_from_the_cache(client, auth, app):
    await create(client, auth)
    first = await stats(client, auth)
    # change the cached copy: if the next response shows it, the database was not queried again
    cached = await app.state.cache.get_json("stats:1")
    cached["total"] = 999
    await app.state.cache.set_json("stats:1", cached, ttl=60)

    assert (await stats(client, auth))["total"] == 999
    assert first["total"] == 1


async def test_salary_is_summarised_per_currency(client, auth):
    await create(client, auth, salary_min=1000, salary_max=2000)
    await create(client, auth, salary_min=3000, salary_max=4000)
    await create(client, auth, salary_min=900, salary_max=1100, currency="EUR")
    await create(client, auth)  # no salary: ignored

    salary = (await stats(client, auth))["salary"]

    assert salary == [
        {"currency": "USD", "vacancies": 2, "avg_min": 2000, "avg_max": 3000},
        {"currency": "EUR", "vacancies": 1, "avg_min": 900, "avg_max": 1100},
    ]


async def test_skill_demand_and_gaps_follow_the_profile(client, auth, fake_extractor):
    await client.patch("/api/auth/me", headers=auth, json={"skills": ["Python"]})
    for _ in range(2):
        vacancy = await create(client, auth)
        await client.post(f"/api/vacancies/{vacancy['id']}/analyze", headers=auth)

    body = await stats(client, auth)
    assert body["avg_match_score"] is not None
    assert body["top_skills"][0] == {"skill": "Python", "count": 2}
    gaps = {g["skill"] for g in body["skill_gaps"]}
    assert gaps == {"FastAPI", "PostgreSQL", "Redis"}  # Python is known, so it is not a gap

    await client.patch("/api/auth/me", headers=auth, json={"skills": ["Python", "Redis"]})
    gaps_after = {g["skill"] for g in (await stats(client, auth))["skill_gaps"]}
    assert gaps_after == {"FastAPI", "PostgreSQL"}  # the cached stats were invalidated


async def test_stats_require_authentication(client):
    assert (await client.get("/api/stats")).status_code == 401
