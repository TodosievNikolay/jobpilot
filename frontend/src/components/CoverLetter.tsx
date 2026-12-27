import { useState } from 'react'
import { useAuth } from '../auth/AuthContext'
import { guessLanguage, LETTER_LANGUAGES, letterNote } from '../lib/letters'
import type { LetterLanguage } from '../lib/types'
import type { useCoverLetter } from '../lib/useCoverLetter'

interface Props {
  title: string
  company: string
  description: string
  value: string
  onChange: (text: string) => void
  letter: ReturnType<typeof useCoverLetter>
  disabled: boolean
}

export function CoverLetter({ title, company, description, value, onChange, letter, disabled }: Props) {
  const { user } = useAuth()
  const [chosen, setChosen] = useState<LetterLanguage | null>(null)
  const [previous, setPrevious] = useState('')
  const [copied, setCopied] = useState<'yes' | 'failed' | null>(null)
  // Only the starting state: afterwards the user opens and closes the section.
  const [startOpen] = useState(value !== '')

  const language = chosen ?? guessLanguage(description)
  const { isWriting } = letter

  const write = () => {
    setPrevious(value)
    setCopied(null)
    onChange('')
    letter.write({ title: title.trim(), company: company.trim(), description, language })
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied('yes')
    } catch {
      setCopied('failed') // no permission, or the page is not served over HTTPS
    }
  }

  return (
    <details className="foldout letter" open={startOpen}>
      <summary>Cover letter</summary>
      <div className="stack">
        {user && !user.about && (
          <p className="muted small">
            The letter only uses facts from your profile. A few lines under “About you” there make it
            much better.
          </p>
        )}
        <div className="row">
          <label className="inline">
            Language
            <select
              value={language}
              disabled={isWriting}
              onChange={(e) => setChosen(e.target.value as LetterLanguage)}
            >
              {Object.entries(LETTER_LANGUAGES).map(([code, name]) => (
                <option key={code} value={code}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          {isWriting ? (
            <button type="button" className="btn secondary" onClick={letter.stop}>
              Stop
            </button>
          ) : (
            <button
              type="button"
              className="btn secondary"
              disabled={disabled || !title.trim() || !company.trim()}
              onClick={write}
            >
              {value ? 'Write again' : 'Write a letter'}
            </button>
          )}
          <span className="spacer" />
          {!isWriting && previous && previous !== value && (
            <button
              type="button"
              className="btn ghost"
              onClick={() => {
                onChange(previous)
                setPrevious('')
              }}
            >
              Restore the previous one
            </button>
          )}
          {!isWriting && value && (
            <button type="button" className="btn ghost" onClick={() => void copy()}>
              {copied === 'yes' ? 'Copied' : 'Copy'}
            </button>
          )}
        </div>

        {letter.error && (
          <p role="alert" className="error">
            {letter.error.message}
          </p>
        )}
        {copied === 'failed' && (
          <p role="alert" className="error">
            The browser did not allow copying. Select the text and copy it yourself.
          </p>
        )}

        <textarea
          rows={15}
          maxLength={10000}
          aria-label="Cover letter text"
          aria-busy={isWriting}
          placeholder={isWriting ? 'Writing…' : 'Write your own, or let the app draft one.'}
          readOnly={isWriting}
          value={value}
          onChange={(e) => {
            onChange(e.target.value)
            setCopied(null)
          }}
        />
        {/* Always in the page, so that screen readers announce the change. */}
        <p role="status" className="muted small">
          {isWriting ? 'Writing…' : letter.provider ? letterNote(letter.provider) : ''}
        </p>
      </div>
    </details>
  )
}
