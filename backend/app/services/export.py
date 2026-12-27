"""CSV export of a user's vacancies."""

import csv
import datetime as dt
import io
from collections.abc import Iterable

from app.models.vacancy import Vacancy

COLUMNS = (
    "id",
    "title",
    "company",
    "location",
    "url",
    "status",
    "remote",
    "salary_min",
    "salary_max",
    "currency",
    "applied_at",
    "follow_up_at",
    "match_score",
    "notes",
    "created_at",
    # The export is also the copy to keep before deleting the account, so nothing typed is missing.
    "cover_letter",
    "description",
)

# Spreadsheets treat a cell that starts with one of these as a formula, so a vacancy titled
# "=HYPERLINK(...)" would run when the file is opened ("CSV injection").
_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


def _cell(value: object) -> str:
    if value is None:
        return ""
    if isinstance(value, bool):
        return "yes" if value else "no"
    if isinstance(value, dt.datetime | dt.date):
        return value.isoformat()
    text = str(getattr(value, "value", value))  # enums export their value, not "Class.MEMBER"
    return "'" + text if text.startswith(_FORMULA_PREFIXES) else text


def vacancies_to_csv(vacancies: Iterable[Vacancy]) -> str:
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(COLUMNS)
    for vacancy in vacancies:
        writer.writerow([_cell(getattr(vacancy, column)) for column in COLUMNS])
    # The BOM makes Excel read the file as UTF-8 (otherwise Cyrillic text turns into mojibake).
    return "\ufeff" + buffer.getvalue()
