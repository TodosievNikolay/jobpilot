export const STATUSES = ['wishlist', 'applied', 'interview', 'offer', 'rejected'] as const
export type Status = (typeof STATUSES)[number]

export const STATUS_LABELS: Record<Status, string> = {
  wishlist: 'Wishlist',
  applied: 'Applied',
  interview: 'Interview',
  offer: 'Offer',
  rejected: 'Rejected',
}

export type Seniority = 'intern' | 'junior' | 'middle' | 'senior' | 'lead' | 'unknown'

export interface User {
  id: number
  email: string
  full_name: string
  skills: string[]
  created_at: string
}

export interface Analysis {
  required_skills: string[]
  nice_to_have_skills: string[]
  seniority: Seniority
  min_years_experience: number | null
  summary: string
  provider: string
  matched_skills: string[]
  missing_skills: string[]
  match_score: number
  analyzed_at: string
}

export interface Vacancy {
  id: number
  title: string
  company: string
  location: string | null
  url: string | null
  description: string
  notes: string
  status: Status
  remote: boolean
  salary_min: number | null
  salary_max: number | null
  currency: string
  applied_at: string | null
  follow_up_at: string | null
  match_score: number | null
  analysis: Analysis | null
  created_at: string
  updated_at: string
}

export interface StatusChange {
  from_status: Status | null
  to_status: Status
  created_at: string
}

export interface VacancyDetail extends Vacancy {
  history: StatusChange[]
}

export interface VacancyPage {
  items: Vacancy[]
  total: number
  page: number
  page_size: number
  pages: number
}

/** What the form sends: everything the user can edit. */
export interface VacancyInput {
  title: string
  company: string
  location: string | null
  url: string | null
  description: string
  notes: string
  status: Status
  remote: boolean
  salary_min: number | null
  salary_max: number | null
  currency: string
  applied_at: string | null
  /** Left out when unchanged, so the server can still schedule it when a card is moved. */
  follow_up_at?: string | null
}

export interface ProfileSkills {
  skills: string[]
  provider: string
}

export interface SkillCount {
  skill: string
  count: number
}

export interface Stats {
  total: number
  by_status: Record<Status, number>
  active: number
  applications_sent: number
  interview_rate: number
  avg_match_score: number | null
  top_skills: SkillCount[]
  skill_gaps: SkillCount[]
  salary: { currency: string; vacancies: number; avg_min: number | null; avg_max: number | null }[]
}
