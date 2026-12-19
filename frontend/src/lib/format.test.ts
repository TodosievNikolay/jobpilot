import { describe, expect, it } from 'vitest'
import {
  addDays,
  daysBetween,
  followUpInfo,
  formatSalary,
  localDate,
  needsFollowUp,
  percent,
  scoreTone,
} from './format'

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

describe('calendar days', () => {
  it('formats a local date with zero padding', () => {
    expect(localDate(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05') // local time, not UTC
  })

  it('adds days across month, year and leap-day boundaries', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02')
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
    expect(addDays('2026-12-19', 0)).toBe('2026-12-19')
  })

  it('counts whole days, also over daylight-saving changes', () => {
    expect(daysBetween('2026-12-19', '2026-12-22')).toBe(3)
    expect(daysBetween('2026-12-22', '2026-12-19')).toBe(-3)
    expect(daysBetween('2026-03-28', '2026-03-30')).toBe(2)
    expect(daysBetween('2026-10-24', '2026-10-26')).toBe(2)
  })
})

describe('followUpInfo', () => {
  const today = '2026-12-19'

  it.each([
    ['2026-12-10', 'Overdue by 9d', 'overdue'],
    ['2026-12-18', 'Overdue by 1d', 'overdue'],
    ['2026-12-19', 'Follow up today', 'today'],
    ['2026-12-20', 'Follow up tomorrow', 'soon'],
    ['2026-12-22', 'Follow up in 3d', 'soon'],
    ['2026-12-23', 'Follow up in 4d', 'later'],
  ])('%s -> %s', (day, label, tone) => {
    expect(followUpInfo(day, today)).toEqual({ label, tone })
  })

  it('only active applications need a follow-up', () => {
    expect(needsFollowUp('applied')).toBe(true)
    expect(needsFollowUp('interview')).toBe(true)
    for (const status of ['wishlist', 'offer', 'rejected']) expect(needsFollowUp(status)).toBe(false)
  })
})
