import datetime as dt

import pytest
from sqlalchemy import func, select

from app.models import StatusChange
from tests.conftest import vacancy_payload


async def create(client, auth, **overrides) -> dict:
    response = await client.post("/api/vacancies", headers=auth, json=vacancy_payload(**overrides))
    assert response.status_code == 201, response.text
    return response.json()


class TestCreate:
    async def test_create_starts_in_the_wishlist_with_history(self, client, auth):
        vacancy = await create(client, auth)
        assert vacancy["status"] == "wishlist"
        assert vacancy["applied_at"] is None
        assert vacancy["analysis"] is None
        assert [(h["from_status"], h["to_status"]) for h in vacancy["history"]] == [
            (None, "wishlist")
        ]

    async def test_creating_as_applied_stamps_the_date(self, client, auth):
        vacancy = await create(client, auth, status="applied")
        assert vacancy["applied_at"] == dt.datetime.now(dt.UTC).date().isoformat()

    async def test_explicit_applied_date_is_kept(self, client, auth):
        vacancy = await create(client, auth, status="applied", applied_at="2026-01-05")
        assert vacancy["applied_at"] == "2026-01-05"

    @pytest.mark.parametrize(
        "bad",
        [
            {"title": ""},
            {"title": "   "},
            {"company": ""},
            {"url": "ftp://example.com"},
            {"currency": "usd"},
            {"salary_min": 5000, "salary_max": 1000},
            {"salary_min": -1},
            {"status": "dreaming"},
        ],
        ids=lambda d: next(iter(d)) + "=" + str(next(iter(d.values()))),
    )
    async def test_validation(self, client, auth, bad):
        response = await client.post("/api/vacancies", headers=auth, json=vacancy_payload(**bad))
        assert response.status_code == 422

    async def test_blank_url_becomes_null(self, client, auth):
        assert (await create(client, auth, url=""))["url"] is None

    async def test_requires_authentication(self, client):
        assert (await client.post("/api/vacancies", json=vacancy_payload())).status_code == 401
        assert (await client.get("/api/vacancies")).status_code == 401


class TestList:
    @pytest.fixture
    async def seeded(self, client, auth):
        await create(client, auth, title="Backend Engineer", company="Acme", remote=True)
        await create(client, auth, title="Frontend Engineer", company="Globex", status="applied")
        await create(client, auth, title="Data Analyst", company="Initech", salary_max=3000)
        await create(client, auth, title="100% Python", company="Under_score")
        await create(client, auth, title="Zeta Dev", company="Zeta", salary_max=1000)

    async def test_returns_page_metadata(self, client, auth, seeded):
        body = (await client.get("/api/vacancies?page_size=2", headers=auth)).json()
        assert (body["total"], body["page"], body["page_size"], body["pages"]) == (5, 1, 2, 3)
        assert len(body["items"]) == 2

    async def test_pages_do_not_overlap_and_cover_everything(self, client, auth, seeded):
        seen = []
        for page in (1, 2, 3):
            body = (
                await client.get(f"/api/vacancies?page_size=2&page={page}", headers=auth)
            ).json()
            seen += [v["id"] for v in body["items"]]
        assert len(seen) == len(set(seen)) == 5

    async def test_page_beyond_the_end_is_empty(self, client, auth, seeded):
        body = (await client.get("/api/vacancies?page=9", headers=auth)).json()
        assert body["items"] == []
        assert body["total"] == 5

    async def test_filter_by_status_and_remote(self, client, auth, seeded):
        applied = (await client.get("/api/vacancies?status=applied", headers=auth)).json()
        assert [v["title"] for v in applied["items"]] == ["Frontend Engineer"]
        remote = (await client.get("/api/vacancies?remote=true", headers=auth)).json()
        assert [v["title"] for v in remote["items"]] == ["Backend Engineer"]

    async def test_search_is_case_insensitive_on_title_and_company(self, client, auth, seeded):
        by_title = (await client.get("/api/vacancies?q=engineer", headers=auth)).json()
        assert by_title["total"] == 2
        by_company = (await client.get("/api/vacancies?q=GLOBEX", headers=auth)).json()
        assert by_company["total"] == 1

    async def test_search_treats_wildcards_literally(self, client, auth, seeded):
        percent = (await client.get("/api/vacancies?q=%25", headers=auth)).json()
        assert [v["title"] for v in percent["items"]] == ["100% Python"]
        underscore = (await client.get("/api/vacancies?q=_", headers=auth)).json()
        assert [v["company"] for v in underscore["items"]] == ["Under_score"]

    async def test_sorting(self, client, auth, seeded):
        asc = (await client.get("/api/vacancies?sort=title&order=asc", headers=auth)).json()
        titles = [v["title"] for v in asc["items"]]
        assert titles == sorted(titles)
        by_salary = (
            await client.get("/api/vacancies?sort=salary_max&order=desc", headers=auth)
        ).json()
        salaries = [v["salary_max"] for v in by_salary["items"]]
        assert salaries[:2] == [3000, 1000]  # vacancies without a salary go last
        assert salaries[2:] == [None, None, None]

    async def test_unknown_sort_field_is_rejected(self, client, auth):
        assert (await client.get("/api/vacancies?sort=password", headers=auth)).status_code == 422

    async def test_page_size_is_capped(self, client, auth):
        assert (await client.get("/api/vacancies?page_size=1000", headers=auth)).status_code == 422


class TestUpdate:
    async def test_partial_update_changes_only_sent_fields(self, client, auth):
        vacancy = await create(client, auth, location="Kyiv")
        response = await client.patch(
            f"/api/vacancies/{vacancy['id']}", headers=auth, json={"notes": "call on Monday"}
        )
        body = response.json()
        assert body["notes"] == "call on Monday"
        assert body["location"] == "Kyiv"
        assert body["title"] == vacancy["title"]

    async def test_nullable_field_can_be_cleared(self, client, auth):
        vacancy = await create(client, auth, location="Kyiv")
        response = await client.patch(
            f"/api/vacancies/{vacancy['id']}", headers=auth, json={"location": None}
        )
        assert response.json()["location"] is None

    @pytest.mark.parametrize("field", ["title", "company", "status", "description", "currency"])
    async def test_required_fields_cannot_be_nulled(self, client, auth, field):
        vacancy = await create(client, auth)
        response = await client.patch(
            f"/api/vacancies/{vacancy['id']}", headers=auth, json={field: None}
        )
        assert response.status_code == 422

    async def test_status_changes_are_recorded_in_order(self, client, auth):
        vacancy = await create(client, auth)
        for status in ("applied", "interview", "rejected"):
            await client.patch(
                f"/api/vacancies/{vacancy['id']}", headers=auth, json={"status": status}
            )
        body = (await client.get(f"/api/vacancies/{vacancy['id']}", headers=auth)).json()
        assert [(h["from_status"], h["to_status"]) for h in body["history"]] == [
            (None, "wishlist"),
            ("wishlist", "applied"),
            ("applied", "interview"),
            ("interview", "rejected"),
        ]
        assert body["applied_at"] is not None  # stamped when it left the wishlist

    async def test_resending_the_same_status_adds_no_history(self, client, auth):
        vacancy = await create(client, auth)
        response = await client.patch(
            f"/api/vacancies/{vacancy['id']}", headers=auth, json={"status": "wishlist"}
        )
        assert len(response.json()["history"]) == 1

    async def test_salary_range_is_checked_against_stored_values(self, client, auth):
        vacancy = await create(client, auth, salary_min=1000, salary_max=2000)
        response = await client.patch(
            f"/api/vacancies/{vacancy['id']}", headers=auth, json={"salary_min": 5000}
        )
        assert response.status_code == 422

    async def test_changing_the_description_drops_the_stale_analysis(
        self, client, auth, fake_extractor
    ):
        vacancy = await create(client, auth)
        await client.post(f"/api/vacancies/{vacancy['id']}/analyze", headers=auth)
        stored = (await client.get(f"/api/vacancies/{vacancy['id']}", headers=auth)).json()
        assert stored["analysis"] is not None

        response = await client.patch(
            f"/api/vacancies/{vacancy['id']}", headers=auth, json={"description": "something else"}
        )
        assert response.json()["analysis"] is None
        assert response.json()["match_score"] is None

    async def test_updated_at_moves_forward(self, client, auth):
        vacancy = await create(client, auth)
        response = await client.patch(
            f"/api/vacancies/{vacancy['id']}", headers=auth, json={"notes": "x"}
        )
        assert response.json()["updated_at"] >= vacancy["updated_at"]


class TestDelete:
    async def test_delete_removes_the_vacancy_and_its_history(self, client, auth, app):
        vacancy = await create(client, auth)
        response = await client.delete(f"/api/vacancies/{vacancy['id']}", headers=auth)
        assert response.status_code == 204
        assert (
            await client.get(f"/api/vacancies/{vacancy['id']}", headers=auth)
        ).status_code == 404

        async with app.state.sessionmaker() as session:  # the FK cascade removed the history
            assert await session.scalar(select(func.count()).select_from(StatusChange)) == 0

    async def test_delete_twice_is_404(self, client, auth):
        vacancy = await create(client, auth)
        await client.delete(f"/api/vacancies/{vacancy['id']}", headers=auth)
        assert (
            await client.delete(f"/api/vacancies/{vacancy['id']}", headers=auth)
        ).status_code == 404


class TestOwnership:
    """Users must never see or touch each other's data."""

    async def test_other_users_get_404_everywhere(self, client, register, fake_extractor):
        alice = await register("alice@example.com")
        bob = await register("bob@example.com")
        vacancy = await create(client, alice)
        url = f"/api/vacancies/{vacancy['id']}"

        assert (await client.get(url, headers=bob)).status_code == 404
        assert (await client.patch(url, headers=bob, json={"notes": "hacked"})).status_code == 404
        assert (await client.delete(url, headers=bob)).status_code == 404
        assert (await client.post(f"{url}/analyze", headers=bob)).status_code == 404

        assert (await client.get("/api/vacancies", headers=bob)).json()["total"] == 0
        untouched = (await client.get(url, headers=alice)).json()
        assert untouched["notes"] == ""

    async def test_stats_are_per_user(self, client, register):
        alice = await register("alice@example.com")
        bob = await register("bob@example.com")
        await create(client, alice)
        assert (await client.get("/api/stats", headers=alice)).json()["total"] == 1
        assert (await client.get("/api/stats", headers=bob)).json()["total"] == 0

    async def test_unknown_vacancy_is_404(self, client, auth):
        assert (await client.get("/api/vacancies/12345", headers=auth)).status_code == 404
        assert (await client.get("/api/vacancies/abc", headers=auth)).status_code == 422


class TestListsAreLight:
    LONG = ("description", "notes", "cover_letter", "analysis")

    async def test_the_long_texts_come_only_with_a_single_vacancy(self, client, auth):
        created = await create(
            client, auth, status="applied", notes="Call Anna", cover_letter="Dear Acme"
        )
        today = dt.datetime.now(dt.UTC).date()
        until = (today + dt.timedelta(days=30)).isoformat()

        board = (await client.get("/api/vacancies", headers=auth)).json()["items"]
        due = (await client.get(f"/api/vacancies/reminders?until={until}", headers=auth)).json()
        single = (await client.get(f"/api/vacancies/{created['id']}", headers=auth)).json()

        assert board == due
        assert board == [{k: v for k, v in single.items() if k not in (*self.LONG, "history")}]
        assert single["notes"] == "Call Anna"
        assert single["cover_letter"] == "Dear Acme"
