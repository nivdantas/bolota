import { useEffect, useState } from 'react'
import { StaffError } from './api'
import type { StaffRequest } from './api'
import type { Copy, Language } from './copy'

export type PanelProps = { request: StaffRequest; copy: Copy; language: Language }

export function useStaffResource<T>(request: StaffRequest, path: string | null) {
  const [revision, setRevision] = useState(0)
  type Result = { path: string; revision: number; data: T } | { path: string; revision: number; error: unknown }
  const [result, setResult] = useState<Result>()

  useEffect(() => {
    if (!path) return
    const controller = new AbortController()
    void request<T>(path, { signal: controller.signal }).then(
      data => {
        if (!controller.signal.aborted) setResult({ path, revision, data })
      },
      error => {
        if (!controller.signal.aborted) setResult({ path, revision, error })
      },
    )
    return () => controller.abort()
  }, [request, path, revision])

  const current = result?.path === path && result.revision === revision ? result : undefined
  return {
    data: current && 'data' in current ? current.data : undefined,
    error: current && 'error' in current ? current.error : undefined,
    loading: path !== null && !current,
    refresh: () => setRevision(value => value + 1),
    replace: (data: T) => {
      if (path) setResult({ path, revision, data })
    },
  }
}

export function errorText(copy: Copy, error: unknown): string {
  if (!(error instanceof StaffError)) return copy.error
  switch (error.code) {
    case 'email_taken': return copy.emailTaken
    case 'invalid_password': return copy.passwordHint
    case 'invalid_whatsapp': return copy.invalidWhatsApp
    case 'invalid_hours': return copy.invalidHours
    case 'invalid_holidays': return copy.invalidHolidays
    case 'csv_too_large': return copy.tooLarge
    case 'csv_too_many_rows': return copy.csvRows
    case 'invalid_csv_header': return copy.csvHeaderError
    case 'invalid_csv':
    case 'invalid_csv_price':
    case 'invalid_csv_row': return copy.csvFormatError
    case 'preview_not_found':
    case 'preview_stale': return copy.previewStale
    case 'pubmed_unavailable': return copy.pubmedUnavailable
  }
  switch (error.status) {
    case 400:
    case 422: return copy.invalid
    case 401: return copy.expired
    case 403: return copy.forbidden
    case 409: return copy.conflict
    case 413: return copy.tooLarge
    case 429: return copy.limit
    default: return copy.error
  }
}

export function dateLabel(value: string, language: Language): string {
  const date = new Date(value)
  if (Number.isNaN(date.valueOf())) return value
  return new Intl.DateTimeFormat(language, {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Sao_Paulo',
  }).format(date)
}

export function brl(cents: number, language: Language): string {
  return new Intl.NumberFormat(language, { style: 'currency', currency: 'BRL', currencyDisplay: 'narrowSymbol' }).format(cents / 100)
}
