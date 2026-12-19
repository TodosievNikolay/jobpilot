export type ScoreTone = 'good' | 'ok' | 'low'

export function scoreTone(score: number): ScoreTone {
  if (score >= 70) return 'good'
  if (score >= 40) return 'ok'
  return 'low'
}

function money(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      maximumFractionDigits: 0,
    }).format(amount)
  } catch {
    return `${amount.toLocaleString('en-US')} ${currency}` // unknown currency code
  }
}

export function formatSalary(
  min: number | null,
  max: number | null,
  currency: string,
): string | null {
  if (min === null && max === null) return null
  if (min !== null && max !== null) {
    return min === max ? money(min, currency) : `${money(min, currency)} – ${money(max, currency)}`
  }
  return min !== null ? `from ${money(min, currency)}` : `up to ${money(max as number, currency)}`
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

export function percent(ratio: number): string {
  return `${Math.round(ratio * 100)}%`
}

// --- calendar days -----------------------------------------------------------------------
// Dates travel as "YYYY-MM-DD" strings. Reminders are about the user's own calendar day, so
// "today" comes from the browser's local time zone, not from UTC.

/** The calendar day of `date` in the local time zone, as YYYY-MM-DD. */
export function localDate(date: Date = new Date()): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

function parseDay(day: string): number {
  const [year = 1970, month = 1, date = 1] = day.split('-').map(Number)
  return Date.UTC(year, month - 1, date)
}

export function addDays(day: string, days: number): string {
  const moved = new Date(parseDay(day) + days * 86_400_000)
  return moved.toISOString().slice(0, 10)
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return Math.round((parseDay(to) - parseDay(from)) / 86_400_000)
}

export type FollowUpTone = 'overdue' | 'today' | 'soon' | 'later'

export function followUpInfo(day: string, today: string): { label: string; tone: FollowUpTone } {
  const diff = daysBetween(today, day)
  if (diff < 0) return { label: `Overdue by ${-diff}d`, tone: 'overdue' }
  if (diff === 0) return { label: 'Follow up today', tone: 'today' }
  if (diff === 1) return { label: 'Follow up tomorrow', tone: 'soon' }
  return { label: `Follow up in ${diff}d`, tone: diff <= 3 ? 'soon' : 'later' }
}

/** Statuses in which a follow-up still makes sense (mirrors the server's rule). */
export function needsFollowUp(status: string): boolean {
  return status === 'applied' || status === 'interview'
}
