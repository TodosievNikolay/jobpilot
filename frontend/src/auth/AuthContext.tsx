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
  /** Why the stored token could not be checked. The user may well be signed in. */
  error: Error | null
  retry: () => void
  login: (email: string, password: string) => Promise<void>
  register: (email: string, password: string, fullName: string) => Promise<void>
  logout: () => void
  changePassword: (current: string, next: string) => Promise<void>
  deleteAccount: (password: string) => Promise<void>
}

const AuthContext = createContext<AuthValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const [token, setToken] = useState<string | null>(() => tokenStore.get())
  const { data, error, isPending, isFetching, refetch } = useQuery({
    queryKey: ['me'],
    queryFn: api.me,
    enabled: token !== null,
    retry: false,
  })

  // api.ts raises this event when the server rejects the token (expired, revoked).
  useEffect(() => {
    const onUnauthorized = () => {
      setToken(null)
      queryClient.clear()
    }
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized)
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized)
  }, [queryClient])

  const startSession = useCallback(({ access_token }: { access_token: string }) => {
    tokenStore.set(access_token)
    setToken(access_token)
  }, [])

  const login = useCallback(
    async (email: string, password: string) => startSession(await api.login(email, password)),
    [startSession],
  )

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

  const changePassword = useCallback(
    async (current: string, next: string) => startSession(await api.changePassword(current, next)),
    [startSession],
  )

  const deleteAccount = useCallback(
    async (password: string) => {
      await api.deleteAccount(password)
      logout()
    },
    [logout],
  )

  const checking = token !== null && data === undefined
  const value = useMemo<AuthValue>(
    () => ({
      user: token !== null ? (data ?? null) : null,
      loading: checking && (isPending || isFetching),
      error: checking ? error : null,
      retry: () => void refetch(),
      login,
      register,
      logout,
      changePassword,
      deleteAccount,
    }),
    [
      token,
      data,
      error,
      checking,
      isPending,
      isFetching,
      refetch,
      login,
      register,
      logout,
      changePassword,
      deleteAccount,
    ],
  )

  return <AuthContext value={value}>{children}</AuthContext>
}

export function useAuth(): AuthValue {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth must be used inside <AuthProvider>')
  return value
}
