import { useMutation } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useAuth } from '../auth/AuthContext'

export function AccountSettings() {
  return (
    <section className="account" aria-labelledby="account-title">
      <h2 id="account-title">Account</h2>
      <ChangePassword />
      <DeleteAccount />
    </section>
  )
}

function ChangePassword() {
  const { changePassword } = useAuth()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')

  const change = useMutation({
    mutationFn: () => changePassword(current, next),
    onSuccess: () => {
      setCurrent('')
      setNext('')
    },
  })

  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    change.mutate()
  }

  return (
    <details className="foldout">
      <summary>Change password</summary>
      <form className="stack" onSubmit={onSubmit}>
        <label>
          Current password
          <input
            type="password"
            required
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
          />
        </label>
        <label>
          New password
          <input
            type="password"
            required
            minLength={8}
            autoComplete="new-password"
            value={next}
            onChange={(e) => setNext(e.target.value)}
          />
        </label>
        <p className="muted small">At least 8 characters. You will be signed out on all other devices.</p>
        {change.isError && (
          <p role="alert" className="error">
            {change.error.message}
          </p>
        )}
        {change.isSuccess && (
          <p role="status" className="success">
            Password changed.
          </p>
        )}
        <div className="row">
          <button type="submit" className="btn secondary" disabled={change.isPending}>
            {change.isPending ? 'Changing…' : 'Change password'}
          </button>
        </div>
      </form>
    </details>
  )
}

function DeleteAccount() {
  const { deleteAccount } = useAuth()
  const [password, setPassword] = useState('')
  const remove = useMutation({ mutationFn: () => deleteAccount(password) })

  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    remove.mutate()
  }

  return (
    <details className="foldout">
      <summary>Delete account</summary>
      <form className="stack" onSubmit={onSubmit}>
        <p className="small">
          This deletes your profile and all your vacancies with their notes, letters and history. It
          cannot be undone. To keep a copy of the vacancies, use “Export CSV” on the board first.
        </p>
        <label>
          Your password
          <input
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {remove.isError && (
          <p role="alert" className="error">
            {remove.error.message}
          </p>
        )}
        <div className="row">
          <button type="submit" className="btn danger" disabled={remove.isPending}>
            {remove.isPending ? 'Deleting…' : 'Delete my account for good'}
          </button>
        </div>
      </form>
    </details>
  )
}
