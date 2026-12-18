import { useMutation } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { AnalysisView } from '../components/AnalysisView'
import { api } from '../lib/api'
import { SAMPLE_POSTING } from '../lib/sample'

const MIN_LENGTH = 20

export function AnalyzePage() {
  const { user } = useAuth()
  const [text, setText] = useState('')
  const analyze = useMutation({ mutationFn: (description: string) => api.analyzeText(description) })

  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    analyze.mutate(text)
  }

  return (
    <div className="narrow">
      <h1>Analyze a posting</h1>
      <p className="muted">
        Paste a job description to see which skills it asks for and how well you match.
      </p>
      {user && user.skills.length === 0 && (
        <p className="notice">
          Your profile has no skills yet, so the match score will be 0.{' '}
          <Link to="/profile">Add your skills</Link>
        </p>
      )}

      <form onSubmit={onSubmit}>
        <label>
          Job description
          <textarea
            rows={12}
            maxLength={20000}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Paste the posting here…"
          />
        </label>
        <div className="row">
          <button
            type="submit"
            className="btn primary"
            disabled={analyze.isPending || text.trim().length < MIN_LENGTH}
          >
            {analyze.isPending ? 'Analysing…' : 'Analyze'}
          </button>
          <button type="button" className="btn ghost" onClick={() => setText(SAMPLE_POSTING)}>
            Use an example
          </button>
        </div>
      </form>

      {analyze.isError && (
        <p role="alert" className="error">
          {analyze.error.message}
        </p>
      )}
      {analyze.data && <AnalysisView analysis={analyze.data} />}
    </div>
  )
}
