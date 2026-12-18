import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { api, tokenStore, UNAUTHORIZED_EVENT } from '../lib/api'
import type { User } from '../lib/types'

interface AuthValue {
  user: User | null
  /** True while a stored token is being checked against the server. */
  loading: boolean
  login: (email: string, password: string) => Promise<void>
  register: (email: string, password: string, fullName: string) => Promise<void>
  logout: () => void
}

const AuthContext = createContext<AuthValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const [token, setToken] = useState<string | null>(() => tokenStore.get())
  const me = useQuery({ queryKey: ['me'], queryFn: api.me, enabled: token !== null, retry: false })

  // api.ts raises this event when the server rejects the token (expired, revoked).
  useEffect(() => {
    const onUnauthorized = () => {
      setToken(null)
      queryClient.clear()
    }
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized)
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized)
  }, [queryClient])

  const login = useCallback(async (email: string, password: string) => {
    const { access_token } = await api.login(email, password)
    tokenStore.set(access_token)
    setToken(access_token)
  }, [])

  const register = useCallback(
    async (email: string, password: string, fullName: string) => {
      await api.register(email, password, fullName)
      await login(email, password)
    },
    [login],
  )

  const logout = useCallback(() => {
    tokenStore.clear()
    setToken(null)
    queryClient.clear() // never show one account's cached data to the next one
  }, [queryClient])

  const value = useMemo<AuthValue>(
    () => ({
      user: token !== null ? (me.data ?? null) : null,
      loading: token !== null && me.isPending,
      login,
      register,
      logout,
    }),
    [token, me.data, me.isPending, login, register, logout],
  )

  return <AuthContext value={value}>{children}</AuthContext>
}

export function useAuth(): AuthValue {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth must be used inside <AuthProvider>')
  return value
}
