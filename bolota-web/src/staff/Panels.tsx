import { useState } from 'react'
import type { FormEvent } from 'react'
import type { Article, AuditEntry, Counts, InboxItem, Role, StaffUser, Unmatched } from './api'
import { dateLabel, errorText, useStaffResource } from './helpers'
import type { PanelProps } from './helpers'
import { SearchForm, Status } from './shared'

export function Inbox({ request, copy, language, role }: PanelProps & { role: Role }) {
  const [filter, setFilter] = useState<'all' | InboxItem['status']>('all')
  const [updating, setUpdating] = useState<InboxItem['id']>()
  const [reviewError, setReviewError] = useState<unknown>()
  const { data, error, loading, refresh, replace } = useStaffResource<{ items: InboxItem[] }>(request, '/inbox')
  const items = data?.items.filter(item => filter === 'all' || item.status === filter)

  async function review(id: InboxItem['id'], status: 'ok' | 'problem') {
    if (!data || updating !== undefined) return
    setUpdating(id)
    setReviewError(undefined)
    try {
      const { item } = await request<{ item: InboxItem }>(`/inbox/${encodeURIComponent(id)}`, {
        method: 'PATCH', body: JSON.stringify({ status }),
      })
      replace({ items: data.items.map(previous => previous.id === id ? item : previous) })
    } catch (failure) {
      setReviewError(failure)
    } finally {
      setUpdating(undefined)
    }
  }

  return <>
    <div className="staff-toolbar">
      <div className="staff-filter" role="group" aria-label={copy.inbox}>
        {(['all', 'pending', 'ok', 'problem'] as const).map(status => <button type="button" key={status}
          className="staff-button staff-quiet" aria-pressed={filter === status} onClick={() => setFilter(status)}>
          {copy[status]}
        </button>)}
      </div>
      <button className="staff-button" type="button" disabled={loading || updating !== undefined} onClick={refresh}>{copy.refresh}</button>
    </div>
    <Status {...{ copy, loading, error }} retry={refresh} />
    {reviewError !== undefined && <p role="alert" className="staff-error">{errorText(copy, reviewError)}</p>}
    {items?.length === 0 && <p className="staff-state">{copy.emptyInbox}</p>}
    {!!items?.length && <ul className="staff-list">
      {items.map(item => <li key={item.id} className="staff-card staff-inbox-item">
        <div className="staff-toolbar">
          <div className="staff-actions">
            <h3>{copy[item.kind]}</h3>
            <span className="staff-tag" data-status={item.status}>{copy[item.status]}</span>
          </div>
          <time dateTime={item.createdAt}>{dateLabel(item.createdAt, language)}</time>
        </div>
        {item.summary && <p className="staff-summary">{item.summary}</p>}
        {item.reviewedAt && <p className="staff-muted">{copy.reviewed} · {dateLabel(item.reviewedAt, language)}</p>}
        {role !== 'attendant' && <div className="staff-actions">
          <button className="staff-button" type="button" disabled={updating !== undefined || item.status === 'ok'}
            onClick={() => void review(item.id, 'ok')}>{copy.markOk}</button>
          <button className="staff-button" type="button" disabled={updating !== undefined || item.status === 'problem'}
            onClick={() => void review(item.id, 'problem')}>{copy.markProblem}</button>
        </div>}
      </li>)}
    </ul>}
  </>
}

export function Activity({ request, copy, language }: PanelProps) {
  const { data, error, loading, refresh } = useStaffResource<{ counts: Counts; unmatched: Unmatched[] }>(request, '/counts')
  const metrics: Array<keyof Counts> = ['products', 'outOfStock', 'handoffs', 'emergencies', 'helpful', 'flags', 'unmatched']
  const number = new Intl.NumberFormat(language)
  return <>
    <Status {...{ copy, loading, error }} retry={refresh} />
    {data && <>
      <dl className="staff-metrics">
        {metrics.map(metric => <div className="staff-card" key={metric}>
          <dt>{copy[metric]}</dt><dd>{number.format(data.counts[metric])}</dd>
        </div>)}
      </dl>
      <h3 className="staff-subheading">{copy.unmatched}</h3>
      {data.unmatched.length ? <ul className="staff-list staff-row-list">
        {data.unmatched.map(item => <li key={item.query}>
          <div><strong>{item.query}</strong><time dateTime={item.lastSeen}>{dateLabel(item.lastSeen, language)}</time></div>
          <span className="staff-tag">{number.format(item.count)}</span>
        </li>)}
      </ul> : <p className="staff-state">{copy.noUnmatched}</p>}
    </>}
  </>
}

export function Audit({ request, copy, language }: PanelProps) {
  const { data, error, loading, refresh } = useStaffResource<{ entries: AuditEntry[] }>(request, '/audit')
  const actions = new Map([
    ['product.update', copy.auditProductUpdate], ['product.import', copy.auditProductImport],
    ['product.quote', copy.auditProductQuote], ['settings.update', copy.auditSettingsUpdate],
    ['inbox.review', copy.auditInboxReview], ['staff.create', copy.auditStaffCreate],
  ])
  return <>
    <Status {...{ copy, loading, error }} retry={refresh} />
    {data?.entries.length === 0 && <p className="staff-state">{copy.noAudit}</p>}
    {!!data?.entries.length && <ul className="staff-list">
      {data.entries.map(entry => <li className="staff-card staff-inbox-item" key={entry.id}>
        <div className="staff-toolbar">
          <h3>{entry.subject}</h3>
          <time dateTime={entry.createdAt}>{dateLabel(entry.createdAt, language)}</time>
        </div>
        <p className="staff-muted">{entry.actor} · {actions.get(entry.action) ?? entry.action}</p>
        {entry.details !== null && entry.details !== undefined && <details>
          <summary>{copy.auditDetails}</summary>
          <pre>{JSON.stringify(entry.details, null, 2)}</pre>
        </details>}
      </li>)}
    </ul>}
  </>
}

export function Accounts({ request, copy }: PanelProps) {
  const [pending, setPending] = useState(false)
  const [feedback, setFeedback] = useState<{ error?: unknown; saved?: true }>({})
  const { data, error, loading, refresh, replace } = useStaffResource<{ users: StaffUser[] }>(request, '/users')

  async function createAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending || !data) return
    const form = event.currentTarget
    const fields = new FormData(form)
    setPending(true)
    setFeedback({})
    try {
      const { user } = await request<{ user: StaffUser }>('/users', {
        method: 'POST',
        body: JSON.stringify({
          name: String(fields.get('name')).trim(), email: String(fields.get('email')).trim(),
          password: fields.get('password'), role: fields.get('role'),
        }),
      })
      form.reset()
      setFeedback({ saved: true })
      replace({ users: [...data.users, user] })
    } catch (failure) {
      setFeedback({ error: failure })
    } finally {
      setPending(false)
    }
  }

  return <>
    <Status {...{ copy, loading, error }} retry={refresh} />
    {data && <>
      <h3 className="staff-subheading">{copy.existingAccounts}</h3>
      <ul className="staff-list staff-row-list">
        {data.users.map(user => <li key={user.id}>
          <div><strong>{user.name}</strong><small>{user.email}</small></div>
          <span className="staff-tag">{copy[user.role]}</span>
        </li>)}
      </ul>
      <form className="staff-card staff-form" onSubmit={createAccount}>
        <h3>{copy.addAccount}</h3>
        <div className="staff-form-grid">
          <label>{copy.staffName}<input name="name" type="text" required maxLength={80} autoComplete="off" /></label>
          <label>{copy.email}<input name="email" type="email" required maxLength={254} autoComplete="off" /></label>
          <div className="staff-field">
            <label>{copy.password}<input name="password" type="password" required minLength={12} maxLength={72} autoComplete="new-password"
              aria-describedby="staff-password-hint" /></label>
            <small id="staff-password-hint">{copy.passwordHint}</small>
          </div>
          <label>{copy.role}<select name="role" defaultValue="attendant">
            {(['attendant', 'vet', 'owner'] as const).map(role => <option value={role} key={role}>{copy[role]}</option>)}
          </select></label>
        </div>
        {feedback.error !== undefined && <p className="staff-error" role="alert">{errorText(copy, feedback.error)}</p>}
        {feedback.saved && <p className="staff-muted" role="status">{copy.accountAdded}</p>}
        <button type="submit" className="staff-button staff-primary" disabled={pending}>{pending ? copy.saving : copy.addAccount}</button>
      </form>
    </>}
  </>
}

export function PubMed({ request, copy }: PanelProps) {
  const [input, setInput] = useState('')
  const [query, setQuery] = useState('')
  const { data, error, loading, refresh } = useStaffResource<{ articles: Article[] }>(request, query ? `/pubmed?q=${encodeURIComponent(query)}` : null)
  return <>
    <SearchForm value={input} onChange={setInput} required maxLength={180} label={copy.pubmedSearch} search={copy.search} onSearch={() => {
      if (input.trim() === query && query) refresh()
      else setQuery(input.trim())
    }} />
    <Status {...{ copy, loading, error }} retry={refresh} />
    {data?.articles.length === 0 && <p className="staff-state">{copy.noArticles}</p>}
    {!!data?.articles.length && <ul className="staff-list">
      {data.articles.map(article => <li className="staff-card staff-inbox-item" key={article.id}>
        <h3>{article.title}</h3>
        <p className="staff-muted">{[Array.isArray(article.authors) ? article.authors.join(', ') : article.authors, article.pubDate].filter(Boolean).join(' · ')}</p>
        {/^[0-9]+$/.test(article.id) && <a className="staff-link" href={`https://pubmed.ncbi.nlm.nih.gov/${article.id}/`} target="_blank"
          rel="noopener noreferrer">{copy.openPubmed} ↗</a>}
      </li>)}
    </ul>}
  </>
}
