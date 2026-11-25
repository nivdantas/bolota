import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { ImportPreview, Product, Role } from './api'
import type { Copy } from './copy'
import { brl, dateLabel, errorText, useStaffResource } from './helpers'
import type { PanelProps } from './helpers'
import { SearchForm, Status } from './shared'

const metadata = ['category', 'species', 'weightRange', 'activeIngredient'] as const

function prescriptionLabel(value: Product['prescriptionRequired'], copy: Copy): string {
  if (value === null || value === undefined) return copy.unknown
  return value ? copy.yes : copy.no
}

function ProductDetails({ product, copy }: { product: Product; copy: Copy }) {
  return <dl className="staff-details">
    {metadata.map(field => <div key={field}><dt>{copy[field]}</dt><dd>{product[field] || copy.unknown}</dd></div>)}
    <div><dt>{copy.prescriptionRequired}</dt><dd>{prescriptionLabel(product.prescriptionRequired, copy)}</dd></div>
  </dl>
}

function ProductEditor({ product, role, request, copy, language, close, onSave }: PanelProps & {
  product: Product; role: Role; close: () => void; onSave: (product: Product) => void
}) {
  const title = useRef<HTMLHeadingElement>(null)
  const [pending, setPending] = useState(false)
  const [invalidPrice, setInvalidPrice] = useState(false)
  const [error, setError] = useState<unknown>()
  const [usedSuggestions, setUsedSuggestions] = useState(false)
  const [draft, setDraft] = useState(() => ({
    category: product.category ?? '', species: product.species ?? '', weightRange: product.weightRange ?? '',
    activeIngredient: product.activeIngredient ?? '', prescriptionRequired: product.prescriptionRequired,
  }))

  useEffect(() => { title.current?.focus() }, [])

  function applySuggestions() {
    const suggestions = product.suggestions
    if (!suggestions) return
    setDraft(previous => ({
      category: previous.category || suggestions.category || '',
      species: previous.species || suggestions.species || '',
      weightRange: previous.weightRange || suggestions.weightRange || '',
      activeIngredient: previous.activeIngredient || suggestions.activeIngredient || '',
      prescriptionRequired: previous.prescriptionRequired ?? suggestions.prescriptionRequired ?? null,
    }))
    setUsedSuggestions(true)
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    const fields = new FormData(event.currentTarget)
    const price = String(fields.get('price')).trim()
    setError(undefined)
    if (!/^\d{1,7}(?:[.,]\d{1,2})?$/.test(price) || Number(price.replace(',', '.')) > 1_000_000) {
      setInvalidPrice(true)
      return
    }
    const [reais, fraction = ''] = price.split(/[.,]/)
    const priceCents = Number(reais) * 100 + Number(fraction.padEnd(2, '0'))
    const fieldsToSave = role === 'owner' ? {
      priceCents, stock: Number(fields.get('stock')), description: String(fields.get('description')).trim(),
      category: draft.category.trim() || null, species: draft.species.trim() || null,
      weightRange: draft.weightRange.trim() || null, activeIngredient: draft.activeIngredient.trim() || null,
      prescriptionRequired: draft.prescriptionRequired,
    } : { priceCents, stock: Number(fields.get('stock')) }
    const patch = Object.fromEntries(Object.entries(fieldsToSave).filter(([field, value]) => value !== product[field as keyof Product]))
    setPending(true)
    setInvalidPrice(false)
    try {
      const response = await request<{ product: Product }>(`/products/${encodeURIComponent(product.sku)}`, {
        method: 'PATCH', body: JSON.stringify(patch),
      })
      onSave(response.product)
    } catch (failure) {
      setError(failure)
    } finally {
      setPending(false)
    }
  }

  return <section className="staff-card staff-product-editor" aria-labelledby="staff-product-title">
    <div className="staff-toolbar">
      <div><p className="staff-label">{copy.sku} {product.sku}</p><h3 tabIndex={-1} ref={title} id="staff-product-title">{product.description}</h3></div>
      <button type="button" className="staff-button" onClick={close} disabled={pending}>{copy.close}</button>
    </div>
    <p className="staff-muted">{copy.updatedAt} · {dateLabel(product.updatedAt, language)}</p>
    {role === 'vet' ? <ProductDetails product={product} copy={copy} /> : <form className="staff-form" onSubmit={save}>
      {role === 'owner' && <label>{copy.product}<input name="description" required maxLength={240} defaultValue={product.description} /></label>}
      <div className="staff-form-grid">
        <label>{copy.price}<input name="price" required type="text" inputMode="decimal" maxLength={10}
          aria-invalid={invalidPrice || undefined} aria-describedby={invalidPrice ? 'staff-price-error' : undefined}
          defaultValue={(product.priceCents / 100).toFixed(2).replace('.', language === 'pt-BR' ? ',' : '.')}
          onChange={() => setInvalidPrice(false)} /></label>
        <label>{copy.stock}<input name="stock" required type="number" min={0} max={10_000_000} step={1} defaultValue={product.stock} /></label>
      </div>
      {invalidPrice && <p className="staff-error" id="staff-price-error" role="alert">{copy.invalidPrice}</p>}
      {role === 'owner' ? <>
        {product.suggestions && Object.keys(product.suggestions).length > 0 && <div className="staff-actions">
          <button type="button" className="staff-button" onClick={applySuggestions}>{copy.suggestions}</button>
          {usedSuggestions && <p className="staff-muted" role="status">{copy.suggestionsHint}</p>}
        </div>}
        <div className="staff-form-grid">
          {metadata.map(field => <label key={field}>{copy[field]}
            <input name={field} maxLength={100} value={draft[field]} onChange={event => {
              const value = event.target.value
              setDraft(previous => ({ ...previous, [field]: value }))
            }} />
          </label>)}
          <label>{copy.prescriptionRequired}
            <select name="prescriptionRequired" value={String(draft.prescriptionRequired)} onChange={event => {
              const value = event.target.value
              setDraft(previous => ({ ...previous, prescriptionRequired: value === 'null' ? null : value === 'true' }))
            }}>
              <option value="null">{copy.unknown}</option><option value="true">{copy.yes}</option><option value="false">{copy.no}</option>
            </select>
          </label>
        </div>
      </> : <ProductDetails product={product} copy={copy} />}
      {error !== undefined && <p className="staff-error" role="alert">{errorText(copy, error)}</p>}
      <button type="submit" className="staff-button staff-primary" disabled={pending}>{pending ? copy.saving : copy.save}</button>
    </form>}
  </section>
}

function ImportCsv({ request, copy, language, close, onApply }: PanelProps & { close: () => void; onApply: (updated: number) => void }) {
  const [preview, setPreview] = useState<ImportPreview>()
  const [pending, setPending] = useState<'preview' | 'apply'>()
  const [error, setError] = useState<unknown>()
  const [fileError, setFileError] = useState('')
  const title = useRef<HTMLHeadingElement>(null)
  useEffect(() => { title.current?.focus() }, [])

  async function previewFile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    const file = new FormData(event.currentTarget).get('csv')
    if (!(file instanceof File) || file.size === 0) return
    setPreview(undefined)
    setError(undefined)
    setFileError('')
    if (file.size > 500_000) {
      setFileError(copy.tooLarge)
      return
    }
    setPending('preview')
    try {
      const bytes = await file.arrayBuffer()
      let csv: string
      try {
        csv = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
      } catch {
        csv = new TextDecoder('windows-1252').decode(bytes)
      }
      try {
        const result = await request<ImportPreview>('/imports/preview', {
          method: 'POST', body: JSON.stringify({ csv }),
        })
        setPreview(result)
      } catch (failure) {
        setError(failure)
      }
    } catch {
      setFileError(copy.csvReadError)
    } finally {
      setPending(undefined)
    }
  }

  async function apply() {
    if (!preview?.changes.length || pending) return
    setPending('apply')
    setError(undefined)
    try {
      const { updated } = await request<{ updated: number }>('/imports/apply', {
        method: 'POST', body: JSON.stringify({ token: preview.token }),
      })
      onApply(updated)
    } catch (failure) {
      setError(failure)
      setPreview(undefined)
    } finally {
      setPending(undefined)
    }
  }

  function comparison(product: Product) {
    return <>
      <p>{product.description}</p>
      <p className="staff-muted">{copy.price} {brl(product.priceCents, language)} · {copy.stock} {product.stock}</p>
      <ProductDetails product={product} copy={copy} />
    </>
  }

  return <section className="staff-card staff-import" aria-labelledby="staff-import-title">
    <div className="staff-toolbar">
      <h3 tabIndex={-1} ref={title} id="staff-import-title">{copy.importCsv}</h3>
      <button type="button" className="staff-button" onClick={close} disabled={pending !== undefined}>{copy.close}</button>
    </div>
    <form className="staff-form" onSubmit={previewFile}>
      <label>{copy.csvFile}<input type="file" name="csv" accept=".csv,text/csv" aria-describedby="staff-csv-hint" required
        disabled={pending !== undefined} onChange={() => {
          setPreview(undefined)
          setError(undefined)
          setFileError('')
        }} /></label>
      <p className="staff-muted" id="staff-csv-hint">{copy.csvHint}</p>
      <button type="submit" className="staff-button" disabled={pending !== undefined}>{pending === 'preview' ? copy.loading : copy.preview}</button>
    </form>
    {(fileError || error !== undefined) && <p className="staff-error" role="alert">{fileError || errorText(copy, error)}</p>}
    {preview && <>
      <p className="staff-muted" role="status">{copy.changes} {preview.changes.length} · {copy.unchanged} {preview.unchanged}</p>
      {preview.changes.length === 0 ? <p>{copy.noChanges}</p> : <>
        <ul className="staff-list staff-import-changes">
          {preview.changes.map(change => <li key={change.sku}>
            <h4>{copy.sku} {change.sku}</h4>
            <div className="staff-form-grid">
              <div><h5>{copy.before}</h5>{change.before ? comparison(change.before) : <p>{copy.newProduct}</p>}</div>
              <div><h5>{copy.after}</h5>{comparison(change.after)}</div>
            </div>
          </li>)}
        </ul>
        <button type="button" className="staff-button staff-primary" disabled={pending !== undefined}
          onClick={() => void apply()}>{pending === 'apply' ? copy.saving : copy.importApply}</button>
      </>}
    </>}
  </section>
}

export function Catalogue({ role, ...props }: PanelProps & { role: Role }) {
  const { request, copy, language } = props
  const [input, setInput] = useState('')
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<Product>()
  const [importOpen, setImportOpen] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [exportError, setExportError] = useState<unknown>()
  const [feedback, setFeedback] = useState<{ saved: true } | { imported: number }>()
  const editorTrigger = useRef<HTMLButtonElement>(null)
  const { data, error, loading, refresh, replace } = useStaffResource<{ products: Product[] }>(request, `/products?q=${encodeURIComponent(query)}`)

  function closeEditor() {
    setEditing(undefined)
    requestAnimationFrame(() => editorTrigger.current?.focus())
  }

  async function exportCsv() {
    setDownloading(true)
    setExportError(undefined)
    try {
      const blob = await request<Blob>('/products.csv')
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = 'bolota-catalogo.csv'
      document.body.append(anchor)
      anchor.click()
      anchor.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1_000)
    } catch (failure) {
      setExportError(failure)
    } finally {
      setDownloading(false)
    }
  }

  return <>
    <div className="staff-toolbar">
      <SearchForm value={input} onChange={setInput} label={copy.searchProducts} search={copy.search} onSearch={() => {
        setEditing(undefined)
        setFeedback(undefined)
        if (query === input.trim()) refresh()
        else setQuery(input.trim())
      }} />
      {role === 'owner' && <div className="staff-actions">
        <button className="staff-button" type="button" disabled={importOpen} onClick={() => {
          setEditing(undefined)
          setImportOpen(true)
        }}>{copy.importCsv}</button>
        <button className="staff-button" type="button" disabled={downloading} onClick={() => void exportCsv()}>{copy.exportCsv}</button>
      </div>}
    </div>
    {exportError !== undefined && <p className="staff-error" role="alert">{errorText(copy, exportError)}</p>}
    {importOpen && <ImportCsv {...props} close={() => setImportOpen(false)} onApply={updated => {
      setImportOpen(false)
      setFeedback({ imported: updated })
      refresh()
    }} />}
    {feedback && <p className="staff-muted" role="status">{'saved' in feedback ? copy.updated : `${copy.importApplied} ${feedback.imported}`}</p>}
    <Status {...{ copy, loading, error }} retry={refresh} />
    {data?.products.length === 0 && <p className="staff-state">{copy.noProducts}</p>}
    {!!data?.products.length && <ul className="staff-list staff-product-list">
      {data.products.map(product => <li key={product.sku}>
        <div className="staff-product-row">
          <div className="staff-product-name"><small>{copy.sku} {product.sku}</small><strong>{product.description}</strong></div>
          <div className="staff-product-stat"><small>{copy.price}</small><span>{brl(product.priceCents, language)}</span></div>
          <div className="staff-product-stat"><small>{copy.stock}</small><span>{new Intl.NumberFormat(language).format(product.stock)}</span></div>
          <button className="staff-button" type="button" disabled={importOpen || !!editing}
            aria-expanded={editing?.sku === product.sku} aria-label={`${role === 'vet' ? copy.view : copy.edit} ${product.description}`} onClick={event => {
              editorTrigger.current = event.currentTarget
              setFeedback(undefined)
              setEditing(product)
            }}>{role === 'vet' ? copy.view : copy.edit}</button>
        </div>
        {editing?.sku === product.sku && <ProductEditor key={editing.sku} {...props} role={role} product={editing}
          close={closeEditor} onSave={updated => {
            replace({ products: data.products.map(item => item.sku === updated.sku ? updated : item) })
            closeEditor()
            setFeedback({ saved: true })
          }} />}
      </li>)}
    </ul>}
  </>
}
