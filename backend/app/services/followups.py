"""Follow-up reminders: when to nudge a recruiter about an application.

The rules are kept here, away from the HTTP layer, so they can be tested as plain functions.
"""

import datetime as dt

from app.models.vacancy import Vacancy, VacancyStatus

FOLLOW_UP_AFTER_DAYS = 7
# Only applications that are still in play can need a nudge.
ACTIVE_STATUSES = (VacancyStatus.APPLIED, VacancyStatus.INTERVIEW)
CLOSED_STATUSES = (VacancyStatus.OFFER, VacancyStatus.REJECTED)


def today() -> dt.date:
    return dt.datetime.now(dt.UTC).date()


def apply_follow_up_rules(
    vacancy: Vacancy, *, status_changed: bool, follow_up_given: bool, now: dt.date | None = None
) -> None:
    """Schedule or clear the reminder after a vacancy was created or edited.

    * Moving a vacancy to "applied" schedules a follow-up a week after the application date,
      but never in the past: old applications logged today are reminded about today.
    * Closing a vacancy (offer or rejected) clears its reminder.
    * A date the user set (or cleared) in the same request always wins.
    """
    if follow_up_given or not status_changed:
        return
    now = now or today()
    if vacancy.status in CLOSED_STATUSES:
        vacancy.follow_up_at = None
    elif vacancy.status == VacancyStatus.APPLIED and vacancy.follow_up_at is None:
        due = (vacancy.applied_at or now) + dt.timedelta(days=FOLLOW_UP_AFTER_DAYS)
        vacancy.follow_up_at = max(due, now)
