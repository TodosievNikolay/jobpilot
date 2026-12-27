import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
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
import { Modal } from './Modal'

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
  /** `null` opens a form for a new vacancy. */
  vacancyId: number | null
  initialStatus?: Status
  /** The posting of a new vacancy, already analysed elsewhere: saving it brings the score along. */
  posting?: string
  onClose: () => void
  onCreated?: () => void
}

export function VacancyDialog({
  vacancyId,
  initialStatus = 'wishlist',
  posting = '',
  onClose,
  onCreated,
}: Props) {
  const [isNew, setIsNew] = useState(vacancyId === null)
  // Not a state: that would be one render late, and a quick Escape would close the dialog.
  const unsaved = useRef(false)
  const onUnsavedChange = useCallback((value: boolean) => {
    unsaved.current = value
  }, [])
  const [asking, setAsking] = useState(false)
  const detail = useQuery({
    queryKey: ['vacancy', vacancyId],
    queryFn: () => api.getVacancy(vacancyId as number),
    enabled: vacancyId !== null,
    // The form copies this once, when it opens. A cached copy could be older than the board (the
    // card was moved or snoozed since), and saving it would undo that change.
    gcTime: 0,
  })

  // The browser asks before a reload or a closed tab loses what was typed.
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (unsaved.current) event.preventDefault()
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [])

  const requestClose = () => (unsaved.current ? setAsking(true) : onClose())

  const form = {
    initialStatus,
    posting,
    onClose,
    onUnsavedChange,
    onCreated: () => {
      setIsNew(false)
      onCreated?.()
    },
  }
  let body
  if (vacancyId === null) {
    body = <VacancyForm key="new" initial={null} {...form} />
  } else if (detail.isPending) {
    body = <p className="muted">Loading…</p>
  } else if (detail.isError) {
    body = <p role="alert" className="error">{detail.error.message}</p>
  } else {
    body = <VacancyForm key={vacancyId} initial={detail.data} {...form} />
  }

  return (
    <>
      <Modal labelledBy="dialog-title" onClose={requestClose}>
        <header className="dialog-head">
          <h2 id="dialog-title">{isNew ? 'New vacancy' : 'Vacancy'}</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={requestClose}>
            ×
          </button>
        </header>
        {body}
      </Modal>
      {asking && (
        <Modal role="alertdialog" className="dialog ask" labelledBy="ask-title" onClose={() => setAsking(false)}>
          <h2 id="ask-title">Close without saving?</h2>
          <p className="muted">What you changed in this vacancy will be lost.</p>
          <div className="dialog-actions">
            <span className="spacer" />
            <button type="button" className="btn ghost danger-text" onClick={onClose}>
              Discard changes
            </button>
            <button type="button" autoFocus className="btn primary" onClick={() => setAsking(false)}>
              Keep editing
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}

/** Whether both forms would be stored as the same vacancy. */
function sameContent(a: FormState, b: FormState): boolean {
  return JSON.stringify(toPayload(a, null)) === JSON.stringify(toPayload(b, null))
}

function VacancyForm({
  initial,
  initialStatus,
  posting,
  onClose,
  onCreated,
  onUnsavedChange,
}: {
  initial: VacancyDetail | null
  initialStatus: Status
  posting: string
  onClose: () => void
  onCreated: () => void
  onUnsavedChange: (unsaved: boolean) => void
}) {
  const queryClient = useQueryClient()
  // What the server has, as far as this form knows; null until a new vacancy is saved.
  const [stored, setStored] = useState(initial)
  // The form as it was when it was last in step with the server: tells what the user changed.
  const [clean, setClean] = useState<FormState>(() => {
    const start = toForm(initial, initialStatus)
    return initial ? start : { ...start, description: posting }
  })
  const [form, setForm] = useState(clean)
  const [confirmingDelete, setConfirmingDelete] = useState(false)

  const unsaved = !sameContent(form, clean)
  useLayoutEffect(() => onUnsavedChange(unsaved), [unsaved, onUnsavedChange])

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((current) => ({ ...current, [key]: value }))

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['vacancies'] }),
      queryClient.invalidateQueries({ queryKey: ['reminders'] }),
      queryClient.invalidateQueries({ queryKey: ['stats'] }),
      queryClient.invalidateQueries({ queryKey: ['vacancy'] }),
    ])
  }

  const store = async () => {
    const payload = toPayload(form, stored)
    const saved = await (stored ? api.updateVacancy(stored.id, payload) : api.createVacancy(payload))
    setStored(saved)
    setClean(toForm(saved, saved.status))
    // Applying makes the server fill in both dates. Show them, or the next save would send the
    // empty fields back and wipe them; but keep what was typed in the meantime.
    setForm((current) => ({
      ...current,
      appliedAt: current.appliedAt === form.appliedAt ? (saved.applied_at ?? '') : current.appliedAt,
      followUpAt: current.followUpAt === form.followUpAt ? (saved.follow_up_at ?? '') : current.followUpAt,
    }))
    if (!stored) onCreated()
    return saved
  }

  const analyzeStored = async (id: number) => {
    const analysis = await api.analyzeVacancy(id)
    setStored((current) => current && { ...current, analysis, match_score: analysis.match_score })
  }

  const save = useMutation({
    mutationFn: async () => {
      const saved = await store()
      // It was analysed before it was saved, and the server still remembers the answer.
      if (!stored && posting && saved.description.trim()) await analyzeStored(saved.id)
    },
    onSuccess: async () => {
      await refresh()
      onClose()
    },
    onError: refresh, // the vacancy may have been saved already
  })

  // Analysing saves the form first, so the analysis always matches what is on screen.
  const analyze = useMutation({
    mutationFn: async () => analyzeStored((await store()).id),
    onSettled: refresh,
  })

  const remove = useMutation({
    mutationFn: () => api.deleteVacancy(stored?.id as number),
    onSuccess: async () => {
      await refresh()
      onClose()
    },
  })

  const letter = useCoverLetter((text) => set('coverLetter', text))

  const saving = save.isPending || analyze.isPending || remove.isPending
  const busy = saving || letter.isWriting // do not save half a letter
  const error = save.error ?? analyze.error ?? remove.error
  const analysis = stored?.analysis ?? null

  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    analyze.reset() // an old error is no news
    save.mutate()
  }

  return (
    <form onSubmit={onSubmit} className="vacancy-form">
      <div className="grid-2">
        <label>
          Title
          <input
            required
            autoFocus={!initial}
            maxLength={200}
            value={form.title}
            onChange={(e) => set('title', e.target.value)}
          />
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

      {stored && stored.history.length > 0 && (
        <details className="history">
          <summary>History</summary>
          <ol>
            {stored.history.map((change, index) => (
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
        {stored &&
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
        <button
          type="button"
          className="btn secondary"
          disabled={busy || form.description.trim() === ''}
          onClick={(e) => {
            if (!e.currentTarget.form?.reportValidity()) return
            save.reset()
            analyze.mutate()
          }}
        >
          {analyze.isPending ? 'Analysing…' : stored ? 'Analyze with AI' : 'Save and analyze'}
        </button>
        <button type="submit" className="btn primary" disabled={busy}>
          {save.isPending ? 'Saving…' : 'Save'}
        </button>
      </footer>
    </form>
  )
}
