import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import Markdown from 'react-markdown'
import { ApiError, request } from './api'
import { copy } from './copy'
import type { Copy, Language } from './copy'
import { Icon } from './icons'
import Mascot from './Mascot'
import type { Mood } from './Mascot'
import { readPreference, writePreference } from './lib/preferences'
import { play } from './lib/sound'

type Product = {
  sku: string
  description: string
  priceCents: number
  availability: 'available' | 'low' | 'out'
  stock?: number
  prescriptionRequired: boolean | null
  checkedAt: string
  alternatives?: Product[]
}

type Shop = {
  name: string | null
  address: string | null
  emergencyReferral: string | null
  openNow: boolean | null
  hours?: { day: number; open: string; close: string }[]
}

type Info = { shop: Shop; privacyText: string; sessionHours: number }
type Reply = {
  reply: string
  sessionId: string | null
  messageId: string
  kind: 'normal' | 'emergency' | 'refusal'
  products: Product[]
  shop: Shop
}

type Turn = { message: string; reply?: Reply }
type DialogMode = 'privacy' | 'remove' | 'handoff'

const SESSION = 'bolota-session'
const PAST_SESSIONS = 'bolota-past-sessions'

function storedPastSessions(): string[] {
  try {
    const ids: unknown = JSON.parse(readPreference(PAST_SESSIONS, 'session') ?? '[]')
    return Array.isArray(ids) ? ids.filter(id => typeof id === 'string') : []
  } catch {
    return []
  }
}
const LIMIT = 1500

function ProductCard({ product, language, nested = false }: { product: Product; language: Language; nested?: boolean }) {
  const t = copy[language]
  const price = new Intl.NumberFormat(language, { style: 'currency', currency: 'BRL' }).format(product.priceCents / 100)
  const checked = new Intl.DateTimeFormat(language, { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' }).format(new Date(product.checkedAt))
  return (
    <article className={nested ? 'product product-alt' : 'product'}>
      <div className="product-heading">
        <Icon name="box" size={19}/>
        <div><span className="mono">SKU {product.sku}</span><h3 lang="pt-BR">{product.description}</h3></div>
      </div>
      <p className="product-price">{price}</p>
      <div className="product-flags">
        <span className="product-status" data-availability={product.availability}>{product.stock === undefined ? t.availability[product.availability] : t.units(product.stock)}</span>
        {product.prescriptionRequired && <span className="product-status">{t.prescription}</span>}
      </div>
      <p className="product-time">{t.checked} <time dateTime={product.checkedAt}>{checked}</time></p>
      {product.alternatives && product.alternatives.length > 0 && <div className="product-alts">
        <p className="mono">{t.alternatives}</p>
        {product.alternatives.map(alternative => <ProductCard key={alternative.sku} product={alternative} language={language} nested />)}
      </div>}
    </article>
  )
}

function Avatar() {
  return <span className="avatar"><Icon name="paw" size={16}/></span>
}

function ShopPanel({ shop, t, onHandoff, busy }: { shop?: Shop; t: Copy; onHandoff: () => void; busy: boolean }) {
  const hours = Array.isArray(shop?.hours) ? shop.hours : []
  return <aside className="chat-aside">
    <section className="side-card">
      <span className="side-icon"><Icon name="chat"/></span>
      <h2>{shop?.name || t.shop}</h2>
      {shop?.openNow != null && <div className="open-status" data-open={shop.openNow}>{shop.openNow ? t.open : t.closed}</div>}
      {shop?.address && <p className="shop-address"><Icon name="pin" size={17}/>{shop.address}</p>}
      {hours.length > 0 && <details><summary>{t.hours}</summary><ul>{hours.map(({day, open, close}, index) => <li key={index}><span>{t.weekdays[day]}</span> <span>{open}–{close}</span></li>)}</ul></details>}
      {shop?.emergencyReferral && <p><strong>{t.referral}</strong><br/>{shop.emergencyReferral}</p>}
      <p>{t.contactHelp}</p>
      <button type="button" className="contact-button" disabled={busy} onClick={onHandoff}>{t.contact}<Icon name="arrow" size={17}/></button>
    </section>
    <section className="safety-panel">
      <span className="side-icon"><Icon name="shield"/></span>
      <div><h2>{t.askVet}</h2><p>{t.safety}</p></div>
    </section>
  </aside>
}

export default function Chat({ language }: { language: Language }) {
  const t = copy[language]
  const [info, setInfo] = useState<Info>()
  const [infoError, setInfoError] = useState(false)
  const [infoRetry, setInfoRetry] = useState(0)
  const [session, setSession] = useState(() => readPreference(SESSION, 'session'))
  const [pastSessions, setPastSessions] = useState(storedPastSessions)
  const [consent, setConsent] = useState(() => Boolean(session))
  const [turns, setTurns] = useState<Turn[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<'generic' | 'expired'>()
  const [feedback, setFeedback] = useState<Record<string, 'pending' | 'done'>>({})
  const [notice, setNotice] = useState('')
  const [dialogMode, setDialogMode] = useState<DialogMode>('privacy')
  const [dialogBusy, setDialogBusy] = useState(false)
  const [dialogError, setDialogError] = useState(false)
  const [handoff, setHandoff] = useState<{ url: string | null }>()
  const [sleepy, setSleepy] = useState(false)
  const section = useRef<HTMLElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const chatLog = useRef<HTMLDivElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const queued = useRef<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    request<Info>(`/chat/info?locale=${language}`, { signal: controller.signal })
      .then(data => { setInfo(data); setInfoError(false) })
      .catch(() => { if (!controller.signal.aborted) setInfoError(true) })
    return () => controller.abort()
  }, [language, infoRetry])

  useEffect(() => {
    const log = chatLog.current
    if (log) log.scrollTop = log.scrollHeight
  }, [turns, busy, error])

  useEffect(() => {
    let timer = 0
    function restart() {
      setSleepy(false)
      window.clearTimeout(timer)
      timer = window.setTimeout(() => setSleepy(true), 60_000)
    }
    restart()
    window.addEventListener('pointerdown', restart)
    window.addEventListener('keydown', restart)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('pointerdown', restart)
      window.removeEventListener('keydown', restart)
    }
  }, [])

  const latest = turns.at(-1)?.reply
  let mood: Mood = 'idle'
  if (sleepy) mood = 'sleepy'
  if (latest?.products.some(product => product.availability !== 'out')) mood = 'happy'
  if (error || latest?.products.some(product => product.availability === 'out')) mood = 'sad'
  if (/\d[\d ().+-]{6,}$/.test(input)) mood = 'shy'
  if (busy) mood = 'thinking'
  if (!busy && (latest?.kind === 'refusal' || latest?.kind === 'emergency')) mood = 'neutral'

  function moveToChat() {
    play('tap')
    section.current?.scrollIntoView({ block: 'start' })
    field.current?.focus({ preventScroll: true })
  }

  function rememberSession(id: string | null) {
    if (session && id !== session) {
      const expired = [...new Set([...pastSessions, session])]
      setPastSessions(expired)
      writePreference(PAST_SESSIONS, JSON.stringify(expired), 'session')
    }
    setSession(id)
    writePreference(SESSION, id, 'session')
  }

  function showDialog(mode: DialogMode) {
    setDialogMode(mode)
    setDialogError(false)
    setHandoff(undefined)
    dialog.current?.showModal()
  }

  async function send(message: string, retry = false) {
    if (!message || busy) return
    setBusy(true)
    setError(undefined)
    setNotice('')
    if (!retry) setTurns(previous => [...previous, { message }])
    setInput('')
    play('tap')
    try {
      const reply = await request<Reply>('/webhook', {
        method: 'POST',
        body: JSON.stringify({ message, locale: language, sessionId: session || undefined, consent: true }),
      })
      rememberSession(reply.sessionId)
      setTurns(previous => previous.map((turn, index) => index === previous.length - 1 ? { ...turn, reply } : turn))
      if (reply.kind === 'normal') play('success')
    } catch (failure) {
      if (failure instanceof ApiError && failure.code === 'session_expired') {
        rememberSession(null)
        setError('expired')
      } else {
        setError('generic')
      }
      play('error')
    } finally {
      setBusy(false)
    }
  }

  function submit(message: string) {
    const trimmed = message.trim()
    if (!trimmed || busy) return
    if (!consent) {
      queued.current = trimmed
      showDialog('privacy')
      return
    }
    void send(trimmed)
  }

  function accept() {
    const next = queued.current
    setConsent(true)
    dialog.current?.close()
    if (next) void send(next)
  }

  async function sendFeedback(reply: Reply, kind: 'helpful' | 'flagged') {
    if (!reply.sessionId || feedback[reply.messageId]) return
    setNotice('')
    setFeedback(previous => ({ ...previous, [reply.messageId]: 'pending' }))
    try {
      await request('/chat/feedback', { method: 'POST', body: JSON.stringify({ sessionId: reply.sessionId, messageId: reply.messageId, kind }) })
      setFeedback(previous => ({ ...previous, [reply.messageId]: 'done' }))
    } catch {
      setFeedback(previous => {
        const updated = { ...previous }
        delete updated[reply.messageId]
        return updated
      })
      setNotice(t.error)
    }
  }

  async function submitDialog(event: FormEvent) {
    event.preventDefault()
    if (dialogBusy) return
    if (dialogMode === 'privacy') {
      accept()
      return
    }
    setDialogBusy(true)
    setDialogError(false)
    try {
      if (dialogMode === 'handoff') {
        try {
          const result = await request<{ url: string | null; sessionId: string }>('/chat/handoff', {
            method: 'POST',
            body: JSON.stringify({ sessionId: session || undefined, locale: language, consent: true }),
          })
          rememberSession(result.sessionId)
          setHandoff(result)
        } catch (failure) {
          if (failure instanceof ApiError && failure.code === 'session_expired') rememberSession(null)
          throw failure
        }
      } else {
        for (const id of [...pastSessions, session]) {
          if (id) await request('/chat/session', { method: 'DELETE', body: JSON.stringify({ sessionId: id }) })
        }
        setSession(null)
        setPastSessions([])
        writePreference(SESSION, null, 'session')
        writePreference(PAST_SESSIONS, null, 'session')
        setConsent(false)
        setTurns([])
        setInput('')
        setError(undefined)
        setFeedback({})
        setNotice(t.removed)
        dialog.current?.close()
      }
      play('success')
    } catch {
      setDialogError(true)
      play('error')
    } finally {
      setDialogBusy(false)
    }
  }

  const whatsapp = handoff?.url?.startsWith('https://wa.me/') ? handoff.url : null
  const dialogTitle = { privacy: t.privacyTitle, handoff: t.handoffTitle, remove: t.remove }[dialogMode]

  return (
    <main className="shell main-content">
      <section className="hero">
        <div className="hero-copy">
          <p className="mono hero-label"><span/>{t.label}</p>
          <h1>{t.heading} <em>Bolota.</em></h1>
          <p className="hero-description">{t.hero}</p>
          <button type="button" className="primary hero-cta" onClick={moveToChat}>{t.start}<Icon name="arrow" size={19}/></button>
        </div>
        <div className="hero-pet"><Mascot mood={mood} label={t.poke}/></div>
      </section>
      <div className="chat-layout">
        <section className="chat-panel" aria-labelledby="chat-title" ref={section}>
          <div className="chat-heading"><Icon name="chat" size={19}/><h2 id="chat-title">{t.chat}</h2></div>
          <div className="chat-log" role="log" aria-label={t.chat} aria-live="polite" ref={chatLog}>
            <div className="message assistant-message"><Avatar/><div><strong>Bolota</strong><p>{t.welcome}</p></div></div>
            {turns.map(({ message, reply }, index) => <div className="turn" key={index}>
              <div className="message user-message"><div><strong>{t.self}</strong><p>{message}</p></div></div>
              {reply && <div className="message assistant-message" data-kind={reply.kind}>
                <Avatar/>
                <div>
                  <strong>Bolota</strong>
                  <div className="reply-text"><Markdown skipHtml components={{ a: ({ children }) => <>{children}</>, img: () => null }}>{reply.reply}</Markdown></div>
                  {reply.products.length > 0 && <div className="product-grid">{reply.products.map(product => <ProductCard key={product.sku} product={product} language={language}/>)}</div>}
                  {reply.sessionId && <div className="feedback">
                    {feedback[reply.messageId] === 'done' ? <span>{t.sentFeedback}</span> : <>
                      <button type="button" disabled={Boolean(feedback[reply.messageId])} onClick={() => void sendFeedback(reply, 'helpful')}><Icon name="heart" size={15}/>{t.useful}</button>
                      <button type="button" disabled={Boolean(feedback[reply.messageId])} onClick={() => void sendFeedback(reply, 'flagged')}><Icon name="flag" size={15}/>{t.wrong}</button>
                    </>}
                  </div>}
                </div>
              </div>}
            </div>)}
            {busy && <div className="message assistant-message" role="status"><Avatar/><p className="typing">{t.typing}</p></div>}
            {error && <div className="failure" role="alert"><p>{error === 'expired' ? t.expired : t.error}</p><button type="button" onClick={() => void send(turns.at(-1)!.message, true)}>{t.retry}</button></div>}
            {notice && <p className="notice" role="status">{notice}</p>}
          </div>
          {!turns.length && <div className="suggestions">{t.suggestions.map(suggestion => <button type="button" key={suggestion.icon} onClick={() => submit(suggestion.prompt)}><Icon name={suggestion.icon} size={16}/>{suggestion.text}</button>)}</div>}
          <form className="composer" onSubmit={event => { event.preventDefault(); submit(input) }}>
            <textarea ref={field} value={input} onChange={event => setInput(event.target.value)} maxLength={LIMIT} aria-label={t.placeholder} placeholder={t.placeholder} rows={1} onKeyDown={event => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault()
                submit(input)
              }
            }}/>
            {input.length > LIMIT - 150 && <span className="input-count">{input.length}/{LIMIT}</span>}
            <button className="send-button" type="submit" disabled={busy || !input.trim()} aria-label={t.send} title={t.send}><Icon name="up" size={21}/></button>
          </form>
          <div className="chat-meta">
            <button type="button" onClick={() => showDialog('privacy')}><Icon name="shield" size={15}/>{t.privacy}</button>
            {(session || pastSessions.length > 0) && <button type="button" disabled={busy} onClick={() => showDialog('remove')}>{t.remove}</button>}
          </div>
        </section>
        <ShopPanel shop={latest?.shop ?? info?.shop} t={t} onHandoff={() => showDialog('handoff')} busy={busy}/>
      </div>
      <dialog ref={dialog} className="dialog" aria-labelledby="dialog-title" onClose={() => { queued.current = null }} onCancel={event => { if (dialogBusy) event.preventDefault() }}>
        <form onSubmit={submitDialog}>
          <div className="dialog-heading">
            <h2 id="dialog-title">{dialogTitle}</h2>
            <button className="utility" type="button" aria-label={t.dismiss} disabled={dialogBusy} onClick={() => dialog.current?.close()}><Icon name="close" size={19}/></button>
          </div>
          {dialogMode === 'privacy' && <>
            <p>{t.privacyBody}</p>
            {info && <p>{t.retention(info.sessionHours)}</p>}
            {info?.privacyText && <p className="privacy-text">{info.privacyText}</p>}
            {!info && infoError && <div className="failure" role="alert"><p>{t.error}</p><button type="button" onClick={() => { setInfoError(false); setInfoRetry(infoRetry + 1) }}>{t.retry}</button></div>}
          </>}
          {dialogMode === 'handoff' && <p role={handoff ? 'status' : undefined}>{handoff ? t.handoffDone : t.handoffBody}</p>}
          {dialogMode === 'remove' && <p>{t.removeBody}</p>}
          {dialogError && <p className="failure" role="alert">{t.error}</p>}
          <div className="dialog-actions">
            <button className="secondary" type="button" disabled={dialogBusy} onClick={() => dialog.current?.close()}>{handoff || consent && dialogMode === 'privacy' ? t.dismiss : t.cancel}</button>
            {whatsapp && <a className="primary" href={whatsapp} target="_blank" rel="noreferrer">{t.whatsapp}<Icon name="external" size={16}/></a>}
            {!handoff && !(consent && dialogMode === 'privacy') && <button className="primary" disabled={dialogBusy || dialogMode === 'privacy' && !info} type="submit">
              {{ privacy: t.accept, handoff: t.handoff, remove: t.remove }[dialogMode]}
            </button>}
          </div>
        </form>
      </dialog>
    </main>
  )
}
