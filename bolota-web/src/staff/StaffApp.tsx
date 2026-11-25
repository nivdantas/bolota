import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { StaffError, staffFetch } from './api'
import type { Role, StaffUser } from './api'
import { Accounts, Activity, Audit, Inbox, PubMed } from './Panels'
import { Catalogue } from './Catalogue'
import { Settings } from './Settings'
import { staffCopy } from './copy'
import type { Copy, Language } from './copy'
import { errorText } from './helpers'
import { play } from '../lib/sound'
import './staff.css'

const tokenKey = 'bolota-staff-token'
type Section = 'inbox' | 'catalogue' | 'activity' | 'audit' | 'settings' | 'accounts' | 'pubmed'

const sections: Record<Role, Section[]> = {
  owner: ['inbox', 'catalogue', 'activity', 'audit', 'settings', 'accounts', 'pubmed'],
  attendant: ['inbox', 'catalogue', 'activity'],
  vet: ['inbox', 'catalogue', 'activity', 'pubmed'],
}

function Login({ copy, expired, onLogin }: { copy: Copy; expired: boolean; onLogin: (token: string, user: StaffUser) => void }) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>()

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    const fields = new FormData(event.currentTarget)
    play('tap')
    setPending(true)
    setError(undefined)
    try {
      const { token, user } = await staffFetch<{ token: string; user: StaffUser }>('/login', {
        method: 'POST', body: JSON.stringify({ email: String(fields.get('email')).trim(), password: fields.get('password') }),
      })
      onLogin(token, user)
    } catch (failure) {
      setError(failure)
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="staff-login">
      <div className="staff-login-intro">
        <p className="staff-label">{copy.workspace}</p>
        <h1><em>{copy.welcome}</em></h1>
        <p>{copy.intro}</p>
      </div>
      <form className="staff-card staff-form" onSubmit={submit}>
        <h2>{copy.signIn}</h2>
        <label>{copy.email}<input type="email" name="email" autoComplete="username" required maxLength={254} /></label>
        <label>{copy.password}<input type="password" name="password" autoComplete="current-password" required /></label>
        {error ? (
          <p className="staff-error" role="alert">
            {error instanceof StaffError && error.status === 401 ? copy.authError : errorText(copy, error)}
          </p>
        ) : expired && <p role="status" className="staff-muted">{copy.expired}</p>}
        <button type="submit" className="staff-button staff-primary" disabled={pending}>{pending ? copy.signingIn : copy.signIn}</button>
      </form>
    </div>
  )
}

type Session = { token: string; user?: StaffUser } | null

function readSession(): Session {
  const token = sessionStorage.getItem(tokenKey)
  return token ? { token } : null
}

export default function StaffApp({ language }: { language: Language }) {
  const copy = staffCopy[language]
  const [session, setSession] = useState<Session>(readSession)
  const [expired, setExpired] = useState(false)
  const [restoreError, setRestoreError] = useState<unknown>()
  const [restoreAttempt, setRestoreAttempt] = useState(0)
  const [signOutError, setSignOutError] = useState(false)
  const [endingSessions, setEndingSessions] = useState(false)
  const [section, setSection] = useState<Section>('inbox')
  const token = session?.token
  const user = session?.user

  const endSession = useCallback((currentToken: string, didExpire = false) => {
    if (sessionStorage.getItem(tokenKey) !== currentToken) return
    sessionStorage.removeItem(tokenKey)
    setSession(null)
    setExpired(didExpire)
    setSection('inbox')
    setSignOutError(false)
  }, [])

  const request = useCallback(async <T,>(path: string, options?: RequestInit): Promise<T> => {
    try {
      return await staffFetch<T>(path, options, token)
    } catch (error) {
      if (token && error instanceof StaffError && error.status === 401) endSession(token, true)
      throw error
    }
  }, [token, endSession])

  useEffect(() => {
    if (user || !token) return
    const controller = new AbortController()
    void request<{ user: StaffUser }>('/me', { signal: controller.signal }).then(
      ({ user }) => {
        if (!controller.signal.aborted) setSession({ token, user })
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setRestoreError(error)
      },
    )
    return () => controller.abort()
  }, [token, user, request, restoreAttempt])

  if (!session) {
    return <main className="staff-shell" id="main-content"><Login copy={copy} expired={expired} onLogin={(newToken, newUser) => {
      sessionStorage.setItem(tokenKey, newToken)
      setRestoreError(undefined)
      setSession({ token: newToken, user: newUser })
    }} /></main>
  }

  if (!user) {
    return <main className="staff-shell" id="main-content">
      {restoreError ? <div className="staff-state staff-state-error" role="alert">
        <p>{errorText(copy, restoreError)}</p>
        <button type="button" className="staff-button" onClick={() => {
          setRestoreError(undefined)
          setRestoreAttempt(value => value + 1)
        }}>{copy.retry}</button>
        <button type="button" className="staff-button" onClick={() => endSession(session.token)}>{copy.signOut}</button>
      </div> : <p className="staff-state" role="status">{copy.loading}</p>}
    </main>
  }

  async function signOutEverywhere() {
    if (!token || !window.confirm(copy.confirmSignOutAll)) return
    setEndingSessions(true)
    setSignOutError(false)
    try {
      await request<void>('/logout-all', { method: 'POST' })
      endSession(token)
    } catch {
      if (sessionStorage.getItem(tokenKey) === token) setSignOutError(true)
    } finally {
      setEndingSessions(false)
    }
  }

  const allowed = sections[user.role]
  const current = allowed.includes(section) ? section : 'inbox'
  const props = { request, copy, language }
  return (
    <main className="staff-shell" id="main-content">
      <header className="staff-heading">
        <div>
          <p className="staff-label">{copy.team}</p>
          <h1><em>{copy.workspace}</em></h1>
        </div>
        <div className="staff-account-summary">
          <div><strong>{user.name}</strong><small>{copy[user.role]}</small></div>
          <div className="staff-actions">
            <button type="button" className="staff-button staff-quiet" disabled={endingSessions} onClick={signOutEverywhere}>{copy.signOutAll}</button>
            <button type="button" className="staff-button" onClick={() => endSession(session.token)}>{copy.signOut}</button>
          </div>
          {signOutError && <p className="staff-error" role="alert">{copy.signOutFailed}</p>}
        </div>
      </header>
      <div className="staff-workspace">
        <nav className="staff-navigation" aria-label={copy.navigation}>
          {allowed.map(item => <button type="button" key={item} aria-current={current === item ? 'page' : undefined}
            onClick={() => {
              if (item !== current) play('page')
              setSection(item)
            }}>{copy[item]}</button>)}
        </nav>
        <section key={current} className="staff-panel" aria-labelledby="staff-panel-title">
          <div className="staff-panel-heading">
            <h2 id="staff-panel-title">{copy[current]}</h2>
            <p>{copy[`${current}Copy`]}</p>
          </div>
          {current === 'inbox' && <Inbox {...props} role={user.role} />}
          {current === 'catalogue' && <Catalogue {...props} role={user.role} />}
          {current === 'activity' && <Activity {...props} />}
          {current === 'audit' && <Audit {...props} />}
          {current === 'settings' && <Settings {...props} />}
          {current === 'accounts' && <Accounts {...props} />}
          {current === 'pubmed' && <PubMed {...props} />}
        </section>
      </div>
    </main>
  )
}
