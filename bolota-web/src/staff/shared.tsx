import type { FormEvent } from 'react'
import type { Copy } from './copy'
import { errorText } from './helpers'

export function Status({ copy, loading, error, retry }: { copy: Copy; loading: boolean; error: unknown; retry: () => void }) {
  if (loading) return <p className="staff-state" role="status">{copy.loading}</p>
  if (!error) return null
  return (
    <div className="staff-state staff-state-error" role="alert">
      <p>{errorText(copy, error)}</p>
      <button type="button" className="staff-button" onClick={retry}>{copy.retry}</button>
    </div>
  )
}

export function SearchForm({ value, onChange, onSearch, label, search, required, maxLength = 200 }: {
  value: string; onChange: (query: string) => void; onSearch: () => void; label: string; search: string; required?: boolean; maxLength?: number
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    onSearch()
  }
  return (
    <form className="staff-search" role="search" aria-label={label} onSubmit={submit}>
      <input type="search" aria-label={label} placeholder={label} maxLength={maxLength} value={value}
        onChange={event => onChange(event.target.value)} required={required} />
      <button type="submit" className="staff-button">{search}</button>
    </form>
  )
}
