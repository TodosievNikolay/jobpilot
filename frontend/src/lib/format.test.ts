import { describe, expect, it } from 'vitest'
import { formatSalary, percent, scoreTone } from './format'

describe('scoreTone', () => {
  it.each([
    [100, 'good'],
    [70, 'good'],
    [69, 'ok'],
    [40, 'ok'],
    [39, 'low'],
    [0, 'low'],
  ])('%i -> %s', (score, tone) => {
    expect(scoreTone(score)).toBe(tone)
  })
})

describe('formatSalary', () => {
  it('formats a range', () => {
    expect(formatSalary(1000, 3000, 'USD')).toBe('$1,000 – $3,000')
  })

  it('formats open-ended and single values', () => {
    expect(formatSalary(1000, null, 'USD')).toBe('from $1,000')
    expect(formatSalary(null, 3000, 'USD')).toBe('up to $3,000')
    expect(formatSalary(2000, 2000, 'USD')).toBe('$2,000')
  })

  it('returns null without a salary', () => {
    expect(formatSalary(null, null, 'USD')).toBeNull()
  })

  it('survives an unknown currency code', () => {
    expect(formatSalary(100, 200, 'XXQ')).toContain('XXQ')
  })
})

describe('percent', () => {
  it('rounds a ratio', () => {
    expect(percent(0.667)).toBe('67%')
    expect(percent(0)).toBe('0%')
  })
})
