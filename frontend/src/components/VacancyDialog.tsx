import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState, type FormEvent } from 'react'
import { api } from '../lib/api'
import { formatDate } from '../lib/format'
import {
  STATUS_LABELS,
  STATUSES,
  type Status,
  type VacancyDetail,
  type VacancyInput,
} from '../lib/types'
import { useCoverLetter } from '../lib/useCoverLetter'
import { AnalysisView } from './AnalysisView'
import { CoverLetter } from './CoverLetter'

interface FormState {
  title: string
  company: string
  location: string
  url: string
  description: string
  notes: string
  coverLetter: string
  status: Status
  remote: boolean
  salaryMin: string
  salaryMax: string
  currency: string
  appliedAt: string
  followUpAt: string
}

function toForm(vacancy: VacancyDetail | null, status: Status): FormState {
  return {
    title: vacancy?.title ?? '',
    company: vacancy?.company ?? '',
    location: vacancy?.location ?? '',
    url: vacancy?.url ?? '',
    description: vacancy?.description ?? '',
    notes: vacancy?.notes ?? '',
    coverLetter: vacancy?.cover_letter ?? '',
    status: vacancy?.status ?? status,
    remote: vacancy?.remote ?? false,
    salaryMin: vacancy?.salary_min?.toString() ?? '',
    salaryMax: vacancy?.salary_max?.toString() ?? '',
    currency: vacancy?.currency ?? 'USD',
    appliedAt: vacancy?.applied_at ?? '',
    followUpAt: vacancy?.follow_up_at ?? '',
  }
}

function toPayload(form: FormState, initial: VacancyDetail | null): VacancyInput {
  const number = (text: string) => (text.trim() === '' ? null : Number(text))
  // Send the follow-up date only when the user touched it: an explicit value (even an empty
  // one) switches off the server's automatic scheduling, which should still happen when the
  // status alone is changed here.
  const followUpChanged = form.followUpAt !== (initial?.follow_up_at ?? '')
  return {
    ...(followUpChanged ? { follow_up_at: form.followUpAt || null } : {}),
    applied_at: form.appliedAt || null,
    title: form.title.trim(),
    company: form.company.trim(),
    location: form.location.trim() || null,
    url: form.url.trim() || null,
    description: form.description,
    notes: form.notes,
    cover_letter: form.coverLetter,
    status: form.status,
    remote: form.remote,
    salary_min: number(form.salaryMin),
    salary_max: number(form.salaryMax),
    currency: form.currency.trim().toUpperCase() || 'USD',
  }
}

interface Props {
  /** `null` opens an empty form for a new vacancy. */
  vacancyId: number | null
  initialStatus?: Status
  onClose: () => void
}

export function VacancyDialog({ vacancyId, initialStatus = 'wishlist', onClose }: Props) {
  const detail = useQuery({
    queryKey: ['vacancy', vacancyId],
    queryFn: () => api.getVacancy(vacancyId as number),
    enabled: vacancyId !== null,
    // The form copies this once, when it opens. A cached copy could be older than the board (the
    // card was moved or snoozed since), and saving it would undo that change.
    gcTime: 0,
  })

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  let body
  if (vacancyId === null) {
    body = <VacancyForm key="new" initial={null} initialStatus={initialStatus} onClose={onClose} />
  } else if (detail.isPending) {
    body = <p className="muted">Loading…</p>
  } else if (detail.isError) {
    body = <p role="alert" className="error">{detail.error.message}</p>
  } else {
    body = <VacancyForm key={vacancyId} initial={detail.data} initialStatus={initialStatus} onClose={onClose} />
  }

  return (
    <div
      className="overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title">
        <header className="dialog-head">
          <h2 id="dialog-title">{vacancyId === null ? 'New vacancy' : 'Vacancy'}</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </header>
        {body}
      </div>
    </div>
  )
}

function VacancyForm({
  initial,
  initialStatus,
  onClose,
}: {
  initial: VacancyDetail | null
  initialStatus: Status
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const [form, setForm] = useState<FormState>(() => toForm(initial, initialStatus))
  // What the server had when the form was last in step with it: tells what the user changed.
  const [baseline, setBaseline] = useState(initial)
  const [confirmingDelete, setConfirmingDelete] = useState(false)

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((current) => ({ ...current, [key]: value }))

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['vacancies'] }),
      queryClient.invalidateQueries({ queryKey: ['reminders'] }),
      queryClient.invalidateQueries({ queryKey: ['stats'] }),
      initial ? queryClient.invalidateQueries({ queryKey: ['vacancy', initial.id] }) : null,
    ])
  }

  const save = useMutation({
    mutationFn: () => {
      const payload = toPayload(form, baseline)
      return initial ? api.updateVacancy(initial.id, payload) : api.createVacancy(payload)
    },
    onSuccess: async () => {
      await refresh()
      onClose()
    },
  })

  // Analysing saves the form first, so the analysis always matches what is on screen.
  const analyze = useMutation({
    mutationFn: async () => {
      if (!initial) throw new Error('Save the vacancy before analysing it')
      const stored = await api.updateVacancy(initial.id, toPayload(form, baseline))
      setBaseline(stored)
      // Applying makes the server fill in both dates. Show them, or the next save would send the
      // empty fields back and wipe them; but keep what was typed in the meantime.
      setForm((current) => ({
        ...current,
        appliedAt: current.appliedAt === form.appliedAt ? (stored.applied_at ?? '') : current.appliedAt,
        followUpAt:
          current.followUpAt === form.followUpAt ? (stored.follow_up_at ?? '') : current.followUpAt,
      }))
      return api.analyzeVacancy(initial.id)
    },
    onSettled: refresh, // also after an error: the form may have been saved already
  })

  const remove = useMutation({
    mutationFn: () => api.deleteVacancy(initial?.id as number),
    onSuccess: async () => {
      await refresh()
      onClose()
    },
  })

  const letter = useCoverLetter((text) => set('coverLetter', text))

  const saving = save.isPending || analyze.isPending || remove.isPending
  const busy = saving || letter.isWriting // do not save half a letter
  const error = save.error ?? analyze.error ?? remove.error
  const analysis = analyze.data ?? initial?.analysis ?? null

  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    save.mutate()
  }

  return (
    <form onSubmit={onSubmit} className="vacancy-form">
      <div className="grid-2">
        <label>
          Title
          <input required maxLength={200} value={form.title} onChange={(e) => set('title', e.target.value)} />
        </label>
        <label>
          Company
          <input required maxLength={200} value={form.company} onChange={(e) => set('company', e.target.value)} />
        </label>
        <label>
          Location
          <input maxLength={200} value={form.location} onChange={(e) => set('location', e.target.value)} />
        </label>
        <label>
          Status
          <select value={form.status} onChange={(e) => set('status', e.target.value as Status)}>
            {STATUSES.map((status) => (
              <option key={status} value={status}>
                {STATUS_LABELS[status]}
              </option>
            ))}
          </select>
        </label>
        <label className="span-2">
          Link to the posting
          <input type="url" placeholder="https://" value={form.url} onChange={(e) => set('url', e.target.value)} />
        </label>
        <label>
          Applied on
          <input type="date" value={form.appliedAt} onChange={(e) => set('appliedAt', e.target.value)} />
        </label>
        <label>
          Follow up on
          <input
            type="date"
            value={form.followUpAt}
            title="Filled in automatically a week after you apply; clear it for no reminder"
            onChange={(e) => set('followUpAt', e.target.value)}
          />
        </label>
        <label>
          Salary from
          <input type="number" min={0} value={form.salaryMin} onChange={(e) => set('salaryMin', e.target.value)} />
        </label>
        <label>
          Salary to
          <input type="number" min={0} value={form.salaryMax} onChange={(e) => set('salaryMax', e.target.value)} />
        </label>
        <label>
          Currency
          <input maxLength={3} value={form.currency} onChange={(e) => set('currency', e.target.value)} />
        </label>
        <label className="check">
          <input type="checkbox" checked={form.remote} onChange={(e) => set('remote', e.target.checked)} />
          Remote
        </label>
      </div>

      <label>
        Job description
        <textarea
          rows={8}
          maxLength={50000}
          placeholder="Paste the posting here, then press “Analyze with AI”."
          value={form.description}
          onChange={(e) => set('description', e.target.value)}
        />
      </label>
      <label>
        Notes
        <textarea rows={3} maxLength={10000} value={form.notes} onChange={(e) => set('notes', e.target.value)} />
      </label>

      {error && (
        <p role="alert" className="error">
          {error.message}
        </p>
      )}

      {analysis && <AnalysisView analysis={analysis} />}

      <CoverLetter
        title={form.title}
        company={form.company}
        description={form.description}
        value={form.coverLetter}
        onChange={(text) => set('coverLetter', text)}
        letter={letter}
        disabled={saving}
      />

      {initial && initial.history.length > 0 && (
        <details className="history">
          <summary>History</summary>
          <ol>
            {initial.history.map((change, index) => (
              <li key={index}>
                {change.from_status ? `${STATUS_LABELS[change.from_status]} → ` : 'Added as '}
                <strong>{STATUS_LABELS[change.to_status]}</strong>
                <span className="muted"> · {formatDate(change.created_at)}</span>
              </li>
            ))}
          </ol>
        </details>
      )}

      <footer className="dialog-actions">
        {initial &&
          (confirmingDelete ? (
            <span className="confirm">
              Delete this vacancy?
              <button type="button" className="btn danger" disabled={busy} onClick={() => remove.mutate()}>
                Yes, delete
              </button>
              <button type="button" className="btn ghost" onClick={() => setConfirmingDelete(false)}>
                Keep
              </button>
            </span>
          ) : (
            <button type="button" className="btn ghost danger-text" onClick={() => setConfirmingDelete(true)}>
              Delete
            </button>
          ))}
        <span className="spacer" />
        {initial && (
          <button
            type="button"
            className="btn secondary"
            disabled={busy || form.description.trim() === ''}
            onClick={() => analyze.mutate()}
          >
            {analyze.isPending ? 'Analysing…' : 'Analyze with AI'}
          </button>
        )}
        <button type="submit" className="btn primary" disabled={busy}>
          {save.isPending ? 'Saving…' : 'Save'}
        </button>
      </footer>
    </form>
  )
}
