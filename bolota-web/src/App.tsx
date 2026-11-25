import { lazy, Suspense, useEffect, useState, useSyncExternalStore } from 'react'
import Chat from './Chat'
import { copy } from './copy'
import type { Language } from './copy'
import { Icon } from './icons'
import { readPreference, writePreference } from './lib/preferences'

import { isMuted, play, setMuted, subscribeMuted } from './lib/sound'

const StaffApp = lazy(() => import('./staff/StaffApp'))
const themeMedia = matchMedia('(prefers-color-scheme: dark)')

function subscribeTheme(callback: () => void) {
  themeMedia.addEventListener('change', callback)
  return () => themeMedia.removeEventListener('change', callback)
}

export default function App() {
  const [language, setLanguage] = useState<Language>(() => readPreference('bolota-language') === 'en' ? 'en' : 'pt-BR')
  const [override, setOverride] = useState(() => readPreference('bolota-theme'))
  const systemDark = useSyncExternalStore(subscribeTheme, () => themeMedia.matches)
  const dark = override ? override === 'dark' : systemDark
  const muted = useSyncExternalStore(subscribeMuted, isMuted)
  const staff = /^\/staff(?:\/|$)/.test(location.pathname)
  const t = copy[language]

  useEffect(() => { document.documentElement.lang = language }, [language])
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#10291d' : '#f4f6ef')
  }, [dark])

  function toggleLanguage() {
    const next = language === 'pt-BR' ? 'en' : 'pt-BR'
    play('toggle')
    setLanguage(next)
    writePreference('bolota-language', next)
  }

  function toggleTheme() {
    const theme = dark ? 'light' : 'dark'
    play('ink')
    setOverride(theme)
    writePreference('bolota-theme', theme)
  }

  return (
    <>
      <header className="site-header">
        <div className="shell header-row">
          <a href="/" className="brand" aria-label="Bolota">
            <span className="brand-mark"><Icon name="paw" size={22} /></span>
            <span>bolota<span className="wordmark-period">.</span></span>
          </a>
          <div className="header-actions">
            <button className="utility language" onClick={toggleLanguage} type="button" aria-label={language === 'pt-BR' ? 'Switch to English' : 'Mudar para português do Brasil'}>{language === 'pt-BR' ? 'PT' : 'EN'}</button>
            <button className="utility" type="button" aria-label={dark ? t.light : t.dark} title={dark ? t.light : t.dark} onClick={toggleTheme}><Icon name={dark ? 'sun' : 'moon'} size={18}/></button>
            <button className="utility" type="button" aria-pressed={!muted} aria-label={muted ? t.unmute : t.mute} title={muted ? t.unmute : t.mute} onClick={() => { setMuted(!muted); if (muted) play('hello') }}><Icon name={muted ? 'muted' : 'volume'} size={18}/></button>
          </div>
        </div>
      </header>
      {staff ? <Suspense fallback={<p role="status" className="shell">{language === 'en' ? 'Loading…' : 'Carregando…'}</p>}><StaffApp language={language}/></Suspense> : <Chat language={language}/>}
      <footer className="site-footer shell">
        <a className="footer-brand" href="/"><Icon name="paw" size={17}/> Bolota</a>
        <a href={staff ? '/' : '/staff'}>{staff ? t.customer : t.staff} <Icon name="arrow" size={15}/></a>
      </footer>
    </>
  )
}
