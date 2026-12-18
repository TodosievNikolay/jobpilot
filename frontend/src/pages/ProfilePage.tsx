import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useAuth } from '../auth/AuthContext'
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

export function ProfilePage() {
  const { user } = useAuth()
  // The form is keyed by the user so it is initialised once, from the loaded profile.
  return user ? <ProfileForm key={user.id} user={user} /> : null
}

function ProfileForm({ user }: { user: User }) {
  const queryClient = useQueryClient()
  const [fullName, setFullName] = useState(user.full_name)
  const [skills, setSkills] = useState<string[]>(user.skills)
  const [draft, setDraft] = useState('')

  const save = useMutation({
    mutationFn: () => api.updateMe({ full_name: fullName.trim(), skills }),
    onSuccess: (updated) => {
      queryClient.setQueryData(['me'], updated)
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

  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    save.mutate()
  }

  const suggestions = SUGGESTIONS.filter((s) => !skills.some((k) => k.toLowerCase() === s.toLowerCase()))

  return (
    <form className="narrow" onSubmit={onSubmit}>
      <h1>Profile</h1>
      <p className="muted">{user.email}</p>

      <label>
        Name
        <input maxLength={120} value={fullName} onChange={(e) => setFullName(e.target.value)} />
      </label>

      <fieldset>
        <legend>Your skills</legend>
        <p className="muted small">
          Each vacancy is scored against these. After changing them, analyze a vacancy again to
          refresh its score.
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
