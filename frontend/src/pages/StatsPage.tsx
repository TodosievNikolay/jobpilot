import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { api } from '../lib/api'
import { formatSalary, percent } from '../lib/format'
import { STATUS_LABELS, STATUSES, type SkillCount } from '../lib/types'

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="stat">
      <span className="stat-value">{value}</span>
      <span className="muted">{label}</span>
    </div>
  )
}

function BarList({ title, rows, empty }: { title: string; rows: { label: string; count: number }[]; empty: string }) {
  const max = Math.max(1, ...rows.map((row) => row.count))
  return (
    <section className="panel">
      <h2>{title}</h2>
      {rows.length === 0 ? (
        <p className="muted">{empty}</p>
      ) : (
        <ul className="bars">
          {rows.map((row) => (
            <li key={row.label}>
              <span className="bar-label">{row.label}</span>
              <span className="bar-track" aria-hidden="true">
                <span className="bar-fill" style={{ width: `${(row.count / max) * 100}%` }} />
              </span>
              <span className="bar-count">{row.count}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

const asRows = (skills: SkillCount[]) => skills.map((s) => ({ label: s.skill, count: s.count }))

export function StatsPage() {
  const stats = useQuery({ queryKey: ['stats'], queryFn: api.stats })

  if (stats.isPending) return <p className="muted">Loading…</p>
  if (stats.isError) {
    return (
      <p role="alert" className="error">
        {stats.error.message}
      </p>
    )
  }
  const data = stats.data

  if (data.total === 0) {
    return (
      <div className="empty">
        <h2>No data yet</h2>
        <p className="muted">
          Statistics appear once you add vacancies. <Link to="/">Go to the board</Link>
        </p>
      </div>
    )
  }

  return (
    <div className="stats-page">
      <h1>Statistics</h1>
      <div className="stat-row">
        <Stat label="Vacancies" value={data.total} />
        <Stat label="Awaiting an answer" value={data.active} />
        <Stat label="Applications sent" value={data.applications_sent} />
        <Stat
          label="Reached an interview"
          value={data.applications_sent ? percent(data.interview_rate) : '–'}
        />
        <Stat
          label="Average match"
          value={data.avg_match_score === null ? '–' : Math.round(data.avg_match_score)}
        />
      </div>

      <div className="panels">
        <BarList
          title="Pipeline"
          empty=""
          rows={STATUSES.map((s) => ({ label: STATUS_LABELS[s], count: data.by_status[s] }))}
        />
        <BarList
          title="Most requested skills"
          empty="Analyze a few vacancies to see what employers ask for."
          rows={asRows(data.top_skills)}
        />
        <BarList
          title="Skills to learn"
          empty="No gaps found. Either you match everything, or nothing is analysed yet."
          rows={asRows(data.skill_gaps)}
        />
        <section className="panel">
          <h2>Salary</h2>
          {data.salary.length === 0 ? (
            <p className="muted">No vacancy has a salary yet.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th scope="col">Currency</th>
                  <th scope="col">Vacancies</th>
                  <th scope="col">Average range</th>
                </tr>
              </thead>
              <tbody>
                {data.salary.map((row) => (
                  <tr key={row.currency}>
                    <td>{row.currency}</td>
                    <td>{row.vacancies}</td>
                    <td>{formatSalary(row.avg_min, row.avg_max, row.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </div>
  )
}
