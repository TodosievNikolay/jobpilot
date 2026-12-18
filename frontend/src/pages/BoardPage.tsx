import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState, type DragEvent } from 'react'
import { ScoreBadge } from '../components/AnalysisView'
import { VacancyDialog } from '../components/VacancyDialog'
import { api } from '../lib/api'
import { formatSalary } from '../lib/format'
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
      void queryClient.invalidateQueries({ queryKey: ['stats'] })
    },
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

function VacancyCard({
  vacancy,
  onOpen,
  onMove,
}: {
  vacancy: Vacancy
  onOpen: () => void
  onMove: (status: Status) => void
}) {
  const salary = formatSalary(vacancy.salary_min, vacancy.salary_max, vacancy.currency)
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
