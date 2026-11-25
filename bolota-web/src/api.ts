export const API_BASE = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '')

export function apiUrl(path: string) {
  return `${API_BASE}${path}`
}

export class ApiError extends Error {
  readonly code: string

  constructor(code: string) {
    super(code)
    this.code = code
  }
}

export async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers)
  if (options.body) headers.set('Content-Type', 'application/json')
  const response = await fetch(apiUrl(path), { ...options, headers })
  if (!response.ok) {
    const payload = await response.json().catch(() => null)
    throw new ApiError(payload?.code || String(response.status))
  }
  return (response.status === 204 ? undefined : await response.json()) as T
}
