import datetime as dt

from app.models import Vacancy, VacancyStatus
from app.services.followups import FOLLOW_UP_AFTER_DAYS, apply_follow_up_rules, today
from tests.conftest import vacancy_payload

NOW = dt.date(2026, 12, 19)
WEEK = dt.timedelta(days=FOLLOW_UP_AFTER_DAYS)


def day(offset: int) -> dt.date:
    return today() + dt.timedelta(days=offset)


def make(status: VacancyStatus, **fields) -> Vacancy:
    return Vacancy(title="Dev", company="Acme", status=status, **fields)


# --- the rules, as plain functions ---------------------------------------------------------


def test_applying_schedules_a_follow_up_a_week_out():
    vacancy = make(VacancyStatus.APPLIED)
    apply_follow_up_rules(vacancy, status_changed=True, follow_up_given=False, now=NOW)
    assert vacancy.follow_up_at == NOW + WEEK


def test_the_week_counts_from_the_application_date():
    vacancy = make(VacancyStatus.APPLIED, applied_at=NOW - dt.timedelta(days=3))
    apply_follow_up_rules(vacancy, status_changed=True, follow_up_given=False, now=NOW)
    assert vacancy.follow_up_at == NOW + dt.timedelta(days=4)


def test_an_old_application_is_reminded_about_today_not_in_the_past():
    vacancy = make(VacancyStatus.APPLIED, applied_at=NOW - dt.timedelta(days=30))
    apply_follow_up_rules(vacancy, status_changed=True, follow_up_given=False, now=NOW)
    assert vacancy.follow_up_at == NOW


def test_an_existing_follow_up_is_kept_when_applying():
    planned = NOW + dt.timedelta(days=2)
    vacancy = make(VacancyStatus.APPLIED, follow_up_at=planned)
    apply_follow_up_rules(vacancy, status_changed=True, follow_up_given=False, now=NOW)
    assert vacancy.follow_up_at == planned


def test_closing_a_vacancy_clears_its_reminder():
    for status in (VacancyStatus.OFFER, VacancyStatus.REJECTED):
        vacancy = make(status, follow_up_at=NOW)
        apply_follow_up_rules(vacancy, status_changed=True, follow_up_given=False, now=NOW)
        assert vacancy.follow_up_at is None


def test_a_date_given_in_the_same_request_always_wins():
    vacancy = make(VacancyStatus.REJECTED, follow_up_at=NOW)
    apply_follow_up_rules(vacancy, status_changed=True, follow_up_given=True, now=NOW)
    assert vacancy.follow_up_at == NOW


def test_nothing_changes_without_a_status_change():
    vacancy = make(VacancyStatus.APPLIED)
    apply_follow_up_rules(vacancy, status_changed=False, follow_up_given=False, now=NOW)
    assert vacancy.follow_up_at is None


def test_wishlist_and_interview_get_no_automatic_date():
    for status in (VacancyStatus.WISHLIST, VacancyStatus.INTERVIEW):
        vacancy = make(status)
        apply_follow_up_rules(vacancy, status_changed=True, follow_up_given=False, now=NOW)
        assert vacancy.follow_up_at is None


# --- through the API -----------------------------------------------------------------------


async def create(client, auth, **overrides) -> dict:
    response = await client.post("/api/vacancies", headers=auth, json=vacancy_payload(**overrides))
    assert response.status_code == 201, response.text
    return response.json()


async def patch(client, auth, vacancy_id: int, **changes) -> dict:
    response = await client.patch(f"/api/vacancies/{vacancy_id}", headers=auth, json=changes)
    assert response.status_code == 200, response.text
    return response.json()


async def test_creating_an_applied_vacancy_schedules_the_reminder(client, auth):
    vacancy = await create(client, auth, status="applied")
    assert vacancy["follow_up_at"] == (today() + WEEK).isoformat()


async def test_a_wishlist_vacancy_has_no_reminder(client, auth):
    assert (await create(client, auth))["follow_up_at"] is None


async def test_moving_a_card_to_applied_and_then_to_rejected(client, auth):
    vacancy = await create(client, auth)

    applied = await patch(client, auth, vacancy["id"], status="applied")
    assert applied["follow_up_at"] == (today() + WEEK).isoformat()

    interview = await patch(client, auth, vacancy["id"], status="interview")
    assert interview["follow_up_at"] == applied["follow_up_at"]  # an active process keeps it

    rejected = await patch(client, auth, vacancy["id"], status="rejected")
    assert rejected["follow_up_at"] is None


async def test_an_explicit_date_or_an_explicit_clear_beats_the_default(client, auth):
    vacancy = await create(client, auth)

    chosen = await patch(client, auth, vacancy["id"], status="applied", follow_up_at="2027-02-01")
    assert chosen["follow_up_at"] == "2027-02-01"

    cleared = await patch(client, auth, vacancy["id"], follow_up_at=None)
    assert cleared["follow_up_at"] is None

    other = await create(client, auth, title="Other")
    skipped = await patch(client, auth, other["id"], status="applied", follow_up_at=None)
    assert skipped["follow_up_at"] is None


async def test_reminders_list_active_applications_that_are_due(client, auth):
    overdue = await create(
        client, auth, title="Overdue", status="applied", follow_up_at=str(day(-2))
    )
    due_today = await create(
        client, auth, title="Today", status="interview", follow_up_at=str(day(0))
    )
    soon = await create(client, auth, title="Soon", status="applied", follow_up_at=str(day(2)))
    later = await create(client, auth, title="Later", status="applied", follow_up_at=str(day(10)))
    await create(client, auth, title="Closed", status="rejected", follow_up_at=str(day(-1)))
    await create(client, auth, title="Wishlist", follow_up_at=str(day(-1)))
    await create(client, auth, title="No date", status="interview", follow_up_at=None)

    response = await client.get("/api/vacancies/reminders", headers=auth)

    assert response.status_code == 200  # "reminders" is not mistaken for a vacancy id
    assert [v["id"] for v in response.json()] == [overdue["id"], due_today["id"], soon["id"]]

    wider = await client.get(
        "/api/vacancies/reminders", headers=auth, params={"until": str(day(30))}
    )
    assert [v["id"] for v in wider.json()][-1] == later["id"]

    narrower = await client.get(
        "/api/vacancies/reminders", headers=auth, params={"until": str(day(-1))}
    )
    assert [v["id"] for v in narrower.json()] == [overdue["id"]]


async def test_reminders_are_private_and_need_a_login(client, register):
    alice = await register("alice@example.com")
    bob = await register("bob@example.com")
    await create(client, alice, status="applied", follow_up_at=str(day(-1)))

    assert (await client.get("/api/vacancies/reminders", headers=bob)).json() == []
    assert (await client.get("/api/vacancies/reminders")).status_code == 401
    bad_date = await client.get("/api/vacancies/reminders", headers=bob, params={"until": "soon"})
    assert bad_date.status_code == 422


async def test_the_list_can_be_sorted_by_follow_up_date(client, auth):
    later = await create(client, auth, title="Later", status="applied", follow_up_at=str(day(5)))
    sooner = await create(client, auth, title="Sooner", status="applied", follow_up_at=str(day(1)))
    none = await create(client, auth, title="None")

    response = await client.get(
        "/api/vacancies", headers=auth, params={"sort": "follow_up_at", "order": "asc"}
    )

    assert [v["id"] for v in response.json()["items"]] == [sooner["id"], later["id"], none["id"]]
