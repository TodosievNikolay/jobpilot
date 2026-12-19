import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState, type DragEvent } from 'react'
import { ScoreBadge } from '../components/AnalysisView'
import { VacancyDialog } from '../components/VacancyDialog'
import { api } from '../lib/api'
import { saveBlob } from '../lib/download'
import { addDays, followUpInfo, formatSalary, localDate, needsFollowUp } from '../lib/format'
import {
  STATUS_LABELS,
  STATUSES,
  type Status,
  type Vacancy,
  type VacancyPage,
} from '../lib/types'
import { useDebounced } from '../lib/useDebounced'

interface DialogState {
  id: number | null
  status: Status
}

export function BoardPage() {
  const queryClient = useQueryClient()
  const [search, setSearch] = useState('')
  const [remoteOnly, setRemoteOnly] = useState(false)
  const [dialog, setDialog] = useState<DialogState | null>(null)
  const [dragOver, setDragOver] = useState<Status | null>(null)
  const q = useDebounced(search.trim(), 300)

  const vacancies = useQuery({
    queryKey: ['vacancies', { q, remoteOnly }],
    queryFn: () => api.listVacancies({ q, remote: remoteOnly }),
    placeholderData: keepPreviousData,
  })

  // Moving a card updates the screen immediately and rolls back if the server refuses.
  const move = useMutation({
    mutationFn: ({ id, status }: { id: number; status: Status }) =>
      api.updateVacancy(id, { status }),
    onMutate: async ({ id, status }) => {
      await queryClient.cancelQueries({ queryKey: ['vacancies'] })
      const snapshots = queryClient.getQueriesData<VacancyPage>({ queryKey: ['vacancies'] })
      queryClient.setQueriesData<VacancyPage>({ queryKey: ['vacancies'] }, (page) =>
        page && {
          ...page,
          items: page.items.map((v) => (v.id === id ? { ...v, status } : v)),
        },
      )
      return { snapshots }
    },
    onError: (_error, _vars, context) => {
      context?.snapshots.forEach(([key, data]) => queryClient.setQueryData(key, data))
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['vacancies'] })
      void queryClient.invalidateQueries({ queryKey: ['reminders'] })
      void queryClient.invalidateQueries({ queryKey: ['stats'] })
    },
  })

  const exportCsv = useMutation({
    mutationFn: async () => saveBlob(await api.exportVacancies(), 'jobpilot-vacancies.csv'),
  })

  const columns = useMemo(() => {
    const groups: Record<Status, Vacancy[]> = {
      wishlist: [],
      applied: [],
      interview: [],
      offer: [],
      rejected: [],
    }
    for (const vacancy of vacancies.data?.items ?? []) groups[vacancy.status].push(vacancy)
    return groups
  }, [vacancies.data])

  const onDrop = (event: DragEvent, status: Status) => {
    event.preventDefault()
    setDragOver(null)
    const id = Number(event.dataTransfer.getData('text/plain'))
    const card = vacancies.data?.items.find((v) => v.id === id)
    if (card && card.status !== status) move.mutate({ id, status })
  }

  const total = vacancies.data?.total ?? 0
  const today = localDate()

  return (
    <div className="board-page">
      <div className="toolbar">
        <input
          type="search"
          placeholder="Search by title or company"
          aria-label="Search vacancies"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <label className="check">
          <input
            type="checkbox"
            checked={remoteOnly}
            onChange={(e) => setRemoteOnly(e.target.checked)}
          />
          Remote only
        </label>
        <span className="spacer" />
        <button
          type="button"
          className="btn secondary"
          disabled={exportCsv.isPending}
          onClick={() => exportCsv.mutate()}
        >
          {exportCsv.isPending ? 'Exporting…' : 'Export CSV'}
        </button>
        <button
          type="button"
          className="btn primary"
          onClick={() => setDialog({ id: null, status: 'wishlist' })}
        >
          + Add vacancy
        </button>
      </div>

      {vacancies.isError && (
        <p role="alert" className="error">
          {vacancies.error.message}
        </p>
      )}
      {move.isError && (
        <p role="alert" className="error">
          Could not move the vacancy: {move.error.message}
        </p>
      )}
      {exportCsv.isError && (
        <p role="alert" className="error">
          Could not export: {exportCsv.error.message}
        </p>
      )}

      <Reminders today={today} onOpen={(vacancy) => setDialog({ id: vacancy.id, status: vacancy.status })} />

      {vacancies.isSuccess && total === 0 && !q && !remoteOnly && (
        <div className="empty">
          <h2>No vacancies yet</h2>
          <p className="muted">
            Add the first one, or paste a posting on the Analyze page to see how well you match.
          </p>
        </div>
      )}

      <div className="board">
        {STATUSES.map((status) => (
          <section
            key={status}
            className={dragOver === status ? 'column drag-over' : 'column'}
            aria-label={STATUS_LABELS[status]}
            onDragOver={(e) => {
              e.preventDefault()
              setDragOver(status)
            }}
            onDragLeave={() => setDragOver((current) => (current === status ? null : current))}
            onDrop={(e) => onDrop(e, status)}
          >
            <header className="column-head">
              <h2>{STATUS_LABELS[status]}</h2>
              <span className="count">{columns[status].length}</span>
              <button
                type="button"
                className="icon-btn"
                aria-label={`Add to ${STATUS_LABELS[status]}`}
                onClick={() => setDialog({ id: null, status })}
              >
                +
              </button>
            </header>
            <ul className="cards">
              {columns[status].map((vacancy) => (
                <VacancyCard
                  key={vacancy.id}
                  vacancy={vacancy}
                  today={today}
                  onOpen={() => setDialog({ id: vacancy.id, status: vacancy.status })}
                  onMove={(next) => move.mutate({ id: vacancy.id, status: next })}
                />
              ))}
            </ul>
          </section>
        ))}
      </div>

      {dialog && (
        <VacancyDialog
          vacancyId={dialog.id}
          initialStatus={dialog.status}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  )
}

const SNOOZE_DAYS = 3

/** Applications that are due for a nudge. A secondary widget: if it fails, stay quiet. */
function Reminders({ today, onOpen }: { today: string; onOpen: (vacancy: Vacancy) => void }) {
  const queryClient = useQueryClient()
  const until = addDays(today, 3)
  const reminders = useQuery({
    queryKey: ['reminders', until],
    queryFn: () => api.reminders(until),
  })

  const reschedule = useMutation({
    mutationFn: ({ id, followUpAt }: { id: number; followUpAt: string | null }) =>
      api.updateVacancy(id, { follow_up_at: followUpAt }),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['reminders'] })
      void queryClient.invalidateQueries({ queryKey: ['vacancies'] })
    },
  })

  const items = reminders.data ?? []
  if (items.length === 0) return null

  return (
    <section className="reminders" aria-label="Follow-ups">
      <header className="reminders-head">
        <h2>Follow-ups</h2>
        <span className="count">{items.length}</span>
      </header>
      <ul>
        {items.map((vacancy) => {
          const due = vacancy.follow_up_at ? followUpInfo(vacancy.follow_up_at, today) : null
          return (
            <li key={vacancy.id}>
              <button type="button" className="card-title" onClick={() => onOpen(vacancy)}>
                {vacancy.title}
              </button>
              <span className="muted">{vacancy.company}</span>
              {due && <span className={`tag due ${due.tone}`}>{due.label}</span>}
              <span className="spacer" />
              <button
                type="button"
                className="btn ghost small"
                disabled={reschedule.isPending}
                aria-label={`Snooze ${vacancy.title} for ${SNOOZE_DAYS} days`}
                onClick={() =>
                  reschedule.mutate({ id: vacancy.id, followUpAt: addDays(today, SNOOZE_DAYS) })
                }
              >
                Snooze {SNOOZE_DAYS}d
              </button>
              <button
                type="button"
                className="btn ghost small"
                disabled={reschedule.isPending}
                aria-label={`Mark the follow-up for ${vacancy.title} as done`}
                onClick={() => reschedule.mutate({ id: vacancy.id, followUpAt: null })}
              >
                Done
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function VacancyCard({
  vacancy,
  today,
  onOpen,
  onMove,
}: {
  vacancy: Vacancy
  today: string
  onOpen: () => void
  onMove: (status: Status) => void
}) {
  const salary = formatSalary(vacancy.salary_min, vacancy.salary_max, vacancy.currency)
  const due =
    vacancy.follow_up_at && needsFollowUp(vacancy.status)
      ? followUpInfo(vacancy.follow_up_at, today)
      : null
  return (
    <li
      className="card"
      draggable
      onDragStart={(e) => e.dataTransfer.setData('text/plain', String(vacancy.id))}
    >
      <div className="card-top">
        <button type="button" className="card-title" onClick={onOpen}>
          {vacancy.title}
        </button>
        {vacancy.match_score !== null && <ScoreBadge score={vacancy.match_score} size="sm" />}
      </div>
      <p className="muted">{vacancy.company}</p>
      <p className="tags">
        {vacancy.remote && <span className="tag">Remote</span>}
        {vacancy.location && <span className="tag">{vacancy.location}</span>}
        {salary && <span className="tag">{salary}</span>}
        {due && <span className={`tag due ${due.tone}`}>{due.label}</span>}
      </p>
      <select
        className="status-select"
        aria-label={`Status of ${vacancy.title}`}
        value={vacancy.status}
        onChange={(e) => onMove(e.target.value as Status)}
      >
        {STATUSES.map((status) => (
          <option key={status} value={status}>
            {STATUS_LABELS[status]}
          </option>
        ))}
      </select>
    </li>
  )
}
