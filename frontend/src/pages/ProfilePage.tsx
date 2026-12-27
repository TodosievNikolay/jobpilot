import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useAuth } from '../auth/AuthContext'
import { AccountSettings } from '../components/AccountSettings'
import { api } from '../lib/api'
import type { User } from '../lib/types'

const SUGGESTIONS = [
  'Python',
  'FastAPI',
  'Django',
  'SQL',
  'PostgreSQL',
  'Docker',
  'Git',
  'JavaScript',
  'TypeScript',
  'React',
  'Redis',
  'REST API',
]

const MIN_RESUME_CHARS = 20

/** Paste a resume, get skill suggestions. The text is analysed on request and never stored. */
function ResumeImport({ skills, onAdd }: { skills: string[]; onAdd: (found: string[]) => void }) {
  const [text, setText] = useState('')
  const find = useMutation({ mutationFn: () => api.skillsFromResume(text) })

  const have = new Set(skills.map((s) => s.toLowerCase()))
  const fresh = (find.data?.skills ?? []).filter((s) => !have.has(s.toLowerCase()))

  return (
    <details className="foldout resume-import">
      <summary>Import skills from your resume</summary>
      <div className="stack">
        <label>
          Resume text
          <textarea
            rows={7}
            maxLength={20000}
            placeholder="Paste the text of your resume or CV"
            value={text}
            onChange={(e) => {
              setText(e.target.value)
              find.reset()
            }}
          />
        </label>
        <p className="muted small">
          The text is analysed once and not saved. When an AI provider is configured, it is sent
          there for the analysis.
        </p>
        <div className="row">
          <button
            type="button"
            className="btn secondary"
            disabled={text.trim().length < MIN_RESUME_CHARS || find.isPending}
            onClick={() => find.mutate()}
          >
            {find.isPending ? 'Looking…' : 'Find skills'}
          </button>
        </div>

        {find.isError && (
          <p role="alert" className="error">
            {find.error.message}
          </p>
        )}
        {find.isSuccess && fresh.length === 0 && (
          <p role="status" className="muted">
            {find.data.skills.length === 0
              ? 'No known technologies were found in this text.'
              : 'Everything found is already in your profile.'}
          </p>
        )}
        {fresh.length > 0 && (
          <div className="stack">
            <p role="status" className="small">
              Found {fresh.length} new {fresh.length === 1 ? 'skill' : 'skills'}
              <span className="muted"> (via {find.data?.provider})</span>
            </p>
            <ul className="chips">
              {fresh.map((skill) => (
                <li key={skill}>
                  <button
                    type="button"
                    className="chip suggestion"
                    aria-label={`Add ${skill} from resume`}
                    onClick={() => onAdd([skill])}
                  >
                    + {skill}
                  </button>
                </li>
              ))}
            </ul>
            <div className="row">
              <button type="button" className="btn secondary" onClick={() => onAdd(fresh)}>
                Add all ({fresh.length})
              </button>
            </div>
          </div>
        )}
      </div>
    </details>
  )
}

export function ProfilePage() {
  const { user } = useAuth()
  // The form is keyed by the user so it is initialised once, from the loaded profile.
  return user ? (
    <div className="narrow">
      <ProfileForm key={user.id} user={user} />
      <AccountSettings />
    </div>
  ) : null
}

function ProfileForm({ user }: { user: User }) {
  const queryClient = useQueryClient()
  const [fullName, setFullName] = useState(user.full_name)
  const [skills, setSkills] = useState<string[]>(user.skills)
  const [about, setAbout] = useState(user.about)
  const [draft, setDraft] = useState('')

  const save = useMutation({
    mutationFn: () => api.updateMe({ full_name: fullName.trim(), skills, about }),
    onSuccess: (updated) => {
      queryClient.setQueryData(['me'], updated)
      // The server has compared every analysed vacancy with the new skills.
      void queryClient.invalidateQueries({ queryKey: ['vacancies'] })
      void queryClient.invalidateQueries({ queryKey: ['stats'] })
    },
  })

  const addSkill = (raw: string) => {
    const skill = raw.trim().replace(/,$/, '').trim()
    if (!skill || skills.some((s) => s.toLowerCase() === skill.toLowerCase())) return
    setSkills([...skills, skill])
    setDraft('')
    save.reset()
  }

  const removeSkill = (skill: string) => {
    setSkills(skills.filter((s) => s !== skill))
    save.reset()
  }

  const addSkills = (found: string[]) => {
    const known = new Set(skills.map((s) => s.toLowerCase()))
    const fresh = found.filter((s) => !known.has(s.toLowerCase()))
    if (fresh.length === 0) return
    setSkills([...skills, ...fresh])
    save.reset()
  }

  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    save.mutate()
  }

  const suggestions = SUGGESTIONS.filter((s) => !skills.some((k) => k.toLowerCase() === s.toLowerCase()))

  return (
    <form onSubmit={onSubmit}>
      <h1>Profile</h1>
      <p className="muted">{user.email}</p>

      <label>
        Name
        <input maxLength={120} value={fullName} onChange={(e) => setFullName(e.target.value)} />
      </label>

      <fieldset>
        <legend>Your skills</legend>
        <p className="muted small">
          Your vacancies are scored against these. When you save new skills, all scores are updated.
        </p>
        {skills.length > 0 && (
          <ul className="chips">
            {skills.map((skill) => (
              <li key={skill} className="chip neutral">
                {skill}
                <button
                  type="button"
                  className="chip-remove"
                  aria-label={`Remove ${skill}`}
                  onClick={() => removeSkill(skill)}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="row">
          <input
            aria-label="Add a skill"
            placeholder="Type a skill and press Enter"
            maxLength={40}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ',') {
                e.preventDefault()
                addSkill(draft)
              }
            }}
          />
          <button type="button" className="btn secondary" onClick={() => addSkill(draft)}>
            Add
          </button>
        </div>
        {suggestions.length > 0 && (
          <div className="suggestions">
            <span className="muted small">Quick add:</span>
            {suggestions.map((skill) => (
              <button
                key={skill}
                type="button"
                className="chip suggestion"
                onClick={() => addSkill(skill)}
              >
                + {skill}
              </button>
            ))}
          </div>
        )}
      </fieldset>

      <ResumeImport skills={skills} onAdd={addSkills} />

      <label>
        About you
        <textarea
          rows={6}
          maxLength={3000}
          placeholder="What you have built, with what, and what came out of it"
          value={about}
          onChange={(e) => {
            setAbout(e.target.value)
            save.reset()
          }}
        />
        <span className="muted small hint">
          Cover letters are written from this, your skills and your name, and from nothing else.
          When an AI provider is configured, they are sent there together with the posting.
        </span>
      </label>

      {save.isError && (
        <p role="alert" className="error">
          {save.error.message}
        </p>
      )}
      {save.isSuccess && (
        <p role="status" className="success">
          Saved.
        </p>
      )}
      <button type="submit" className="btn primary" disabled={save.isPending}>
        {save.isPending ? 'Saving…' : 'Save profile'}
      </button>
    </form>
  )
}
