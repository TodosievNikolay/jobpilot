import { Navigate, Route, Routes } from 'react-router-dom'
import { useAuth } from './auth/AuthContext'
import { Layout } from './components/Layout'
import { AnalyzePage } from './pages/AnalyzePage'
import { BoardPage } from './pages/BoardPage'
import { LoginPage } from './pages/LoginPage'
import { ProfilePage } from './pages/ProfilePage'
import { StatsPage } from './pages/StatsPage'

function RequireAuth() {
  const { user, loading, error, retry } = useAuth()
  if (loading) return <p className="center muted">Loading…</p>
  if (error) {
    return (
      <div className="center">
        <p role="alert">{error.message}</p>
        <button type="button" className="btn secondary" onClick={retry}>
          Try again
        </button>
      </div>
    )
  }
  if (!user) return <Navigate to="/login" replace />
  return <Layout />
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<RequireAuth />}>
        <Route index element={<BoardPage />} />
        <Route path="analyze" element={<AnalyzePage />} />
        <Route path="stats" element={<StatsPage />} />
        <Route path="profile" element={<ProfilePage />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
