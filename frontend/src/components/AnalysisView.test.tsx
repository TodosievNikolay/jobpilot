import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { Analysis } from '../lib/types'
import { AnalysisView } from './AnalysisView'

const analysis: Analysis = {
  required_skills: ['Python', 'FastAPI', 'Django'],
  nice_to_have_skills: ['Redis', 'AWS'],
  seniority: 'junior',
  min_years_experience: 1,
  summary: 'Junior-level role. Core stack: Python, FastAPI, Django.',
  provider: 'heuristic',
  matched_skills: ['Python', 'Redis'],
  missing_skills: ['FastAPI', 'Django', 'AWS'],
  match_score: 57,
  analyzed_at: '2026-12-18T10:00:00Z',
}

describe('AnalysisView', () => {
  it('shows the score, summary and level', () => {
    render(<AnalysisView analysis={analysis} />)
    expect(screen.getByRole('img', { name: 'Match score 57 out of 100' })).toBeInTheDocument()
    expect(screen.getByText(/Core stack: Python, FastAPI, Django/)).toBeInTheDocument()
    expect(screen.getByText('Level: junior · 1+ years')).toBeInTheDocument()
  })

  it('tells matched skills from missing ones in text, not only by colour', () => {
    render(<AnalysisView analysis={analysis} />)
    const required = screen.getByRole('heading', { name: 'Required skills' }).nextElementSibling as HTMLElement
    expect(within(required).getByText('Python').closest('li')).toHaveTextContent('(you have it)')
    expect(within(required).getByText('FastAPI').closest('li')).toHaveTextContent('(missing)')
  })

  it('explains how the analysis was made', () => {
    const { rerender } = render(<AnalysisView analysis={analysis} />)
    expect(screen.getByText('Analysed offline with keyword rules.')).toBeInTheDocument()

    rerender(<AnalysisView analysis={{ ...analysis, provider: 'anthropic:claude-haiku-5-5' }} />)
    expect(screen.getByText('Analysed by Claude (claude-haiku-5-5).')).toBeInTheDocument()

    rerender(<AnalysisView analysis={{ ...analysis, provider: 'heuristic-fallback' }} />)
    expect(screen.getByText(/AI service was unavailable/)).toBeInTheDocument()
  })

  it('handles a posting with no recognised skills', () => {
    render(
      <AnalysisView
        analysis={{ ...analysis, required_skills: [], nice_to_have_skills: [], match_score: 0 }}
      />,
    )
    expect(screen.getAllByText('Nothing detected.')).toHaveLength(2)
  })
})
