import { useState } from 'react'
import type { FormEvent } from 'react'
import type { Day, Interval, ShopSettings } from './api'
import { errorText, useStaffResource } from './helpers'
import type { PanelProps } from './helpers'
import { Status } from './shared'

const days = ['0', '1', '2', '3', '4', '5', '6'] as const

function SettingsForm({ request, copy, language, settings, persist }: PanelProps & {
  settings: ShopSettings; persist: (settings: ShopSettings) => void
}) {
  const [draft, setDraft] = useState(settings)
  const [holiday, setHoliday] = useState('')
  const [retention, setRetention] = useState(String(settings.retentionDays))
  const [pending, setPending] = useState(false)
  const [feedback, setFeedback] = useState<{ saved?: true; error?: unknown }>({})
  const dayFormatter = new Intl.DateTimeFormat(language, { weekday: 'long', timeZone: 'UTC' })
  const holidayFormatter = new Intl.DateTimeFormat(language, { dateStyle: 'long', timeZone: 'UTC' })

  function setHours(day: Day, hours: Interval[]) {
    setDraft(previous => ({ ...previous, hours: { ...previous.hours, [day]: hours } }))
  }

  function addHoliday() {
    if (!holiday || draft.holidays.includes(holiday)) return
    setDraft(previous => ({ ...previous, holidays: [...previous.holidays, holiday].sort() }))
    setHoliday('')
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    setPending(true)
    setFeedback({})
    try {
      const payload = { ...draft, retentionDays: Number(retention) }
      if (holiday && payload.holidays.length < 365 && !payload.holidays.includes(holiday)) payload.holidays = [...payload.holidays, holiday].sort()
      const response = await request<{ settings: ShopSettings }>('/settings', {
        method: 'PUT', body: JSON.stringify({ settings: payload }),
      })
      setDraft(response.settings)
      setRetention(String(response.settings.retentionDays))
      setHoliday('')
      persist(response.settings)
      setFeedback({ saved: true })
    } catch (failure) {
      setFeedback({ error: failure })
    } finally {
      setPending(false)
    }
  }

  return <form className="staff-settings" onSubmit={save}>
    <div className="staff-card staff-form">
      <h3>{copy.shopDetails}</h3>
      <div className="staff-form-grid">
        <label>{copy.shopName}<input maxLength={100} value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} /></label>
        <label>{copy.address}<input maxLength={300} value={draft.address} onChange={event => setDraft({ ...draft, address: event.target.value })} /></label>
        <div className="staff-field">
          <label>{copy.whatsapp}<input type="tel" value={draft.whatsapp} aria-describedby="staff-whatsapp-hint"
            onChange={event => setDraft({ ...draft, whatsapp: event.target.value })} /></label>
          <small id="staff-whatsapp-hint">{copy.whatsappHint}</small>
        </div>
        <label>{copy.emergencyContact}<input maxLength={300} value={draft.emergencyContact}
          onChange={event => setDraft({ ...draft, emergencyContact: event.target.value })} /></label>
      </div>
      <label className="staff-checkbox"><input type="checkbox" checked={draft.showExactStock}
        onChange={event => setDraft({ ...draft, showExactStock: event.target.checked })} />{copy.exactStock}</label>
    </div>
    <div className="staff-card staff-form">
      <h3>{copy.hours}</h3>
      <p className="staff-muted">{copy.timeZone}</p>
      <div className="staff-hours">
        {days.map(day => {
          const intervals = draft.hours[day] ?? []
          const label = dayFormatter.format(new Date(Date.UTC(2024, 0, 7 + Number(day))))
          return <fieldset key={day}>
            <legend>{label}</legend>
            {intervals.length === 0 && <p className="staff-muted">{copy.closed}</p>}
            {intervals.map((interval, index) => <div className="staff-interval" key={index}>
              <label>{copy.open}<input type="time" value={interval.open} required onChange={event => {
                setHours(day, intervals.map((value, slot) => slot === index ? { ...value, open: event.target.value } : value))
              }} /></label>
              <label>{copy.closeTime}<input type="text" inputMode="text" placeholder="17:00" maxLength={5}
                pattern="([01][0-9]|2[0-3]):[0-5][0-9]|24:00" value={interval.close} required onChange={event => {
                setHours(day, intervals.map((value, slot) => slot === index ? { ...value, close: event.target.value } : value))
              }} /></label>
              <button type="button" className="staff-button staff-quiet" aria-label={`${copy.remove} ${label} ${index + 1}`}
                onClick={() => setHours(day, intervals.filter((_, slot) => slot !== index))}>{copy.remove}</button>
            </div>)}
            <button type="button" className="staff-button" aria-label={`${copy.addHours} · ${label}`} disabled={intervals.length >= 6}
              onClick={() => setHours(day, [...intervals, { open: '09:00', close: '17:00' }])}>{copy.addHours}</button>
          </fieldset>
        })}
      </div>
      <h3>{copy.holidays}</h3>
      {draft.holidays.length ? <ul className="staff-list staff-row-list">
        {draft.holidays.map(date => <li key={date}>
          <time dateTime={date}>{holidayFormatter.format(new Date(`${date}T00:00:00Z`))}</time>
          <button type="button" className="staff-button staff-quiet" aria-label={`${copy.remove} ${holidayFormatter.format(new Date(`${date}T00:00:00Z`))}`}
            onClick={() => setDraft(previous => ({ ...previous, holidays: previous.holidays.filter(value => value !== date) }))}>{copy.remove}</button>
        </li>)}
      </ul> : <p className="staff-muted">{copy.noHolidays}</p>}
      <div className="staff-interval">
        <label>{copy.holiday}<input type="date" value={holiday} onChange={event => setHoliday(event.target.value)} /></label>
        <button type="button" className="staff-button" disabled={!holiday || draft.holidays.includes(holiday) || draft.holidays.length >= 365} onClick={addHoliday}>{copy.addHoliday}</button>
      </div>
    </div>
    <div className="staff-card staff-form">
      <h3>{copy.privacy}</h3>
      <div className="staff-form-grid">
        <label>{copy.privacyPt}<textarea maxLength={3000} rows={5} value={draft.privacyPt} onChange={event => setDraft({ ...draft, privacyPt: event.target.value })} /></label>
        <label>{copy.privacyEn}<textarea maxLength={3000} rows={5} value={draft.privacyEn} onChange={event => setDraft({ ...draft, privacyEn: event.target.value })} /></label>
      </div>
      <label>{copy.retentionDays}<input className="staff-short-input" type="number" min={1} max={365} step={1} value={retention} required
        onChange={event => setRetention(event.target.value)} /></label>
    </div>
    {feedback.error !== undefined && <p className="staff-error" role="alert">{errorText(copy, feedback.error)}</p>}
    {feedback.saved && <p className="staff-muted" role="status">{copy.saved}</p>}
    <button type="submit" className="staff-button staff-primary" disabled={pending}>{pending ? copy.saving : copy.save}</button>
  </form>
}

export function Settings(props: PanelProps) {
  const { data, error, loading, refresh, replace } = useStaffResource<{ settings: ShopSettings }>(props.request, '/settings')
  return <>
    <Status copy={props.copy} {...{ loading, error }} retry={refresh} />
    {data && <SettingsForm {...props} settings={data.settings} persist={settings => replace({ settings })} />}
  </>
}
