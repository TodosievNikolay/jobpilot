import type { CSSProperties } from 'react'
import { scoreTone } from '../lib/format'
import type { Analysis } from '../lib/types'

export function ScoreBadge({ score, size = 'md' }: { score: number; size?: 'sm' | 'md' }) {
  return (
    <div
      className={`score score-${scoreTone(score)} score-${size}`}
      style={{ '--pct': `${score}%` } as CSSProperties}
      role="img"
      aria-label={`Match score ${score} out of 100`}
    >
      <span>{score}</span>
    </div>
  )
}

function providerNote(provider: string): string {
  if (provider === 'heuristic') return 'Analysed offline with keyword rules.'
  if (provider === 'heuristic-fallback')
    return 'The AI service was unavailable, so keyword rules were used instead.'
  if (provider.startsWith('anthropic:')) return `Analysed by Claude (${provider.slice(10)}).`
  return `Analysed by ${provider}.`
}

function Chips({ skills, matched, missingTone }: { skills: string[]; matched: Set<string>; missingTone: 'bad' | 'neutral' }) {
  if (skills.length === 0) return <p className="muted">Nothing detected.</p>
  return (
    <ul className="chips">
      {skills.map((skill) => {
        const have = matched.has(skill)
        return (
          <li key={skill} className={`chip ${have ? 'good' : missingTone}`}>
            <span aria-hidden="true">{have ? '✓' : '✗'}</span>
            {skill}
            <span className="sr-only">{have ? ' (you have it)' : ' (missing)'}</span>
          </li>
        )
      })}
    </ul>
  )
}

export function AnalysisView({ analysis }: { analysis: Analysis }) {
  const matched = new Set(analysis.matched_skills)
  const facts = [
    analysis.seniority !== 'unknown' ? `Level: ${analysis.seniority}` : null,
    analysis.min_years_experience !== null ? `${analysis.min_years_experience}+ years` : null,
  ].filter(Boolean)

  return (
    <section className="analysis" aria-label="AI analysis">
      <div className="analysis-head">
        <ScoreBadge score={analysis.match_score} />
        <div>
          <p className="analysis-summary">{analysis.summary}</p>
          {facts.length > 0 && <p className="muted">{facts.join(' · ')}</p>}
        </div>
      </div>

      <h4>Required skills</h4>
      <Chips skills={analysis.required_skills} matched={matched} missingTone="bad" />

      <h4>Nice to have</h4>
      <Chips skills={analysis.nice_to_have_skills} matched={matched} missingTone="neutral" />

      <p className="muted small">{providerNote(analysis.provider)}</p>
    </section>
  )
}
