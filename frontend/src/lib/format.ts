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
