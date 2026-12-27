import csv
import io

from app.services.export import COLUMNS, vacancies_to_csv
from tests.conftest import vacancy_payload


def parse(body: str) -> list[dict[str, str]]:
    assert body.startswith("\ufeff")  # the BOM that makes Excel read UTF-8
    return list(csv.DictReader(io.StringIO(body.removeprefix("\ufeff"))))


async def create(client, auth, **overrides) -> dict:
    response = await client.post("/api/vacancies", headers=auth, json=vacancy_payload(**overrides))
    assert response.status_code == 201, response.text
    return response.json()


async def test_export_downloads_the_users_vacancies_as_csv(client, auth):
    await create(
        client,
        auth,
        title="Python Developer",
        company="Café Привіт",
        status="applied",
        remote=True,
        salary_min=1000,
        salary_max=3000,
        notes="line one\nline two, with a comma",
        cover_letter="Dear Acme,\nhello",
        description="We need Python.",
    )

    response = await client.get("/api/vacancies/export.csv", headers=auth)

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/csv")
    assert "attachment" in response.headers["content-disposition"]
    assert ".csv" in response.headers["content-disposition"]
    [row] = parse(response.text)
    assert tuple(row) == COLUMNS
    assert row["title"] == "Python Developer"
    assert row["company"] == "Café Привіт"
    assert row["status"] == "applied"  # the value, not "VacancyStatus.APPLIED"
    assert row["remote"] == "yes"
    assert (row["salary_min"], row["salary_max"], row["currency"]) == ("1000", "3000", "USD")
    assert row["notes"] == "line one\nline two, with a comma"  # quoting survives a round trip
    assert row["cover_letter"] == "Dear Acme,\nhello"
    assert row["description"] == "We need Python."
    assert row["follow_up_at"] != ""  # applied: a reminder was scheduled
    assert row["location"] == ""  # missing values are empty cells


async def test_export_neutralises_spreadsheet_formulas(client, auth):
    await create(client, auth, title='=HYPERLINK("http://evil.example","click")', company="+1+1")

    [row] = parse((await client.get("/api/vacancies/export.csv", headers=auth)).text)

    assert row["title"].startswith("'=")
    assert row["company"] == "'+1+1"


async def test_export_contains_only_the_callers_vacancies(client, register):
    alice = await register("alice@example.com")
    bob = await register("bob@example.com")
    await create(client, alice, title="Alice's")
    await create(client, bob, title="Bob's")

    rows = parse((await client.get("/api/vacancies/export.csv", headers=bob)).text)

    assert [r["title"] for r in rows] == ["Bob's"]


async def test_export_of_nothing_is_just_the_header(client, auth):
    assert parse((await client.get("/api/vacancies/export.csv", headers=auth)).text) == []


async def test_export_requires_a_login(client):
    assert (await client.get("/api/vacancies/export.csv")).status_code == 401


def test_the_csv_writer_handles_an_empty_iterable():
    assert vacancies_to_csv([]).removeprefix("\ufeff").strip() == ",".join(COLUMNS)
