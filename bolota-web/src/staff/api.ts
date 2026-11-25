import { apiUrl } from '../api'

export type Role = 'owner' | 'attendant' | 'vet'
export type StaffUser = { id: string | number; email: string; name: string; role: Role }

export type Product = {
  sku: string
  description: string
  priceCents: number
  stock: number
  category: string | null
  species: string | null
  weightRange: string | null
  prescriptionRequired: boolean | null
  activeIngredient: string | null
  updatedAt: string
  suggestions?: Partial<Pick<Product, 'category' | 'species' | 'weightRange' | 'prescriptionRequired' | 'activeIngredient'>>
}

export type ImportChange = { sku: string; before: Product | null; after: Product }
export type ImportPreview = { changes: ImportChange[]; unchanged: number; token: string }
export type InboxItem = {
  id: string | number
  kind: 'handoff' | 'emergency' | 'flag'
  summary: string
  status: 'pending' | 'ok' | 'problem'
  createdAt: string
  reviewedAt: string | null
}

export type Interval = { open: string; close: string }
export type Day = '0' | '1' | '2' | '3' | '4' | '5' | '6'
export type ShopSettings = {
  name: string
  address: string
  whatsapp: string
  emergencyContact: string
  privacyPt: string
  privacyEn: string
  showExactStock: boolean
  hours: Record<Day, Interval[]>
  holidays: string[]
  retentionDays: number
}

export type Counts = {
  products: number
  outOfStock: number
  handoffs: number
  emergencies: number
  flags: number
  helpful: number
  unmatched: number
}
export type Unmatched = { query: string; count: number; lastSeen: string }
export type AuditEntry = { id: string | number; actor: string; action: string; subject: string; details: unknown; createdAt: string }
export type Article = { id: string; title: string; authors: string[] | string; pubDate: string; url: string }

export type StaffRequest = <T>(path: string, options?: RequestInit) => Promise<T>

export class StaffError extends Error {
  readonly status: number
  readonly code?: string

  constructor(status: number, code?: string) {
    super(code || `HTTP ${status}`)
    this.status = status
    this.code = code
  }
}

export async function staffFetch<T>(path: string, options?: RequestInit, token?: string): Promise<T> {
  const headers = new Headers(options?.headers)
  if (options?.body) headers.set('Content-Type', 'application/json')
  if (token) headers.set('Authorization', `Bearer ${token}`)
  const response = await fetch(apiUrl(`/staff${path}`), { ...options, headers })
  if (!response.ok) {
    const payload = await response.json().catch(() => ({})) as { code?: string }
    throw new StaffError(response.status, payload.code)
  }
  if (response.status === 204) return undefined as T
  if (path === '/products.csv') return await response.blob() as T
  return await response.json() as T
}
