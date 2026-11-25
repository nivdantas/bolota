import { useEffect, useRef, useState } from 'react'
import { play } from './lib/sound'

export type Mood = 'idle' | 'thinking' | 'happy' | 'sad' | 'sleepy' | 'shy' | 'neutral'

const mouths: Record<Mood, string> = {
  idle: 'M202 170q12 14 24 0 12 14 24 0',
  thinking: 'M218 178q10-4 19 0',
  happy: 'M203 169q23 10 46 0-4 25-23 25t-23-25Z',
  sad: 'M215 181q11-12 22 0',
  sleepy: 'M218 176q9 7 17 0',
  shy: 'M217 174q9 7 18 0',
  neutral: 'M217 177h18',
}

export default function Mascot({ mood, label }: { mood: Mood; label: string }) {
  const ref = useRef<HTMLButtonElement>(null)
  const lastPoke = useRef({ at: 0, count: 0 })
  const [hop, setHop] = useState({ id: 0, big: false })
  const calm = mood === 'neutral'
  const face = hop.big && mood === 'idle' ? 'happy' : mood

  useEffect(() => {
    const button = ref.current
    if (!button || calm || !matchMedia('(hover: hover) and (prefers-reduced-motion: no-preference)').matches) return
    let frame = 0
    const move = (event: PointerEvent) => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const box = button.getBoundingClientRect()
        const x = event.clientX - box.left - box.width / 2
        const y = event.clientY - box.top - box.height / 2
        button.style.setProperty('--look-x', `${Math.max(-5, Math.min(x / 42, 5))}px`)
        button.style.setProperty('--look-y', `${Math.max(-4, Math.min(y / 42, 4))}px`)
      })
    }
    window.addEventListener('pointermove', move, { passive: true })
    return () => {
      window.removeEventListener('pointermove', move)
      cancelAnimationFrame(frame)
      button.style.removeProperty('--look-x')
      button.style.removeProperty('--look-y')
    }
  }, [calm])

  function poke() {
    if (calm) return
    const now = performance.now()
    const count = now - lastPoke.current.at < 620 ? lastPoke.current.count + 1 : 1
    lastPoke.current = { at: now, count }
    play(count >= 3 ? 'hello' : 'turn')
    setHop(previous => ({ id: previous.id + 1, big: count >= 3 }))
  }

  return (
    <button ref={ref} type="button" className="mascot-button" data-mood={mood} aria-label={label} aria-disabled={calm} onClick={poke}>
      <svg viewBox="0 0 440 342" aria-hidden="true">
        <circle className="mascot-backdrop" cx="222" cy="170" r="142" />
        <circle className="mascot-orbit" cx="222" cy="170" r="154" />
        <g className="mascot-spark" strokeLinecap="round" fill="none">
          <path d="M91 92v22m-11-11h22m255 75v18m-9-9h18M118 223v12m-6-6h12"/>
          <circle cx="335" cy="80" r="4"/><circle cx="83" cy="196" r="3"/><circle cx="353" cy="234" r="3"/>
        </g>
        <ellipse className="mascot-shadow" cx="225" cy="284" rx="105" ry="10"/>
        <g key={hop.id} className={hop.id && !calm ? (hop.big ? 'mascot-hop mascot-hop-big' : 'mascot-hop') : undefined} onAnimationEnd={() => { if (hop.big) setHop({ id: hop.id, big: false }) }}>
          <g className="puppy" stroke="#153a25" strokeWidth="3.5" strokeLinejoin="round" strokeLinecap="round">
            <path d="M294 250c27 1 38-15 47-28 5-7 14-1 12 6-7 24-31 39-56 39Z" fill="#b77c45"/>
            <path d="M141 242c3-36 34-60 83-60 47 0 79 24 81 60 2 26-16 41-45 41h-75c-30 0-46-14-44-41Z" fill="#e6af70"/>
            <path d="M164 253c-17 4-27 14-25 22 2 8 16 10 30 8 14-1 24-6 25-11 1-7-10-17-16-19m94 0c15 1 28 12 27 21-1 8-14 11-29 9-15-1-25-5-26-11-1-7 10-17 16-19" fill="#f3c790"/>
            <path d="m154 277 3-5m12 8 2-5m113 2-3-5m-12 8-2-5" fill="none"/>
            <path d="M152 181c13 14 39 21 72 22s62-7 76-20v25c-18 16-44 20-76 20s-58-5-73-19Z" fill="#2f9554"/>
            <path d="M154 203c20 12 45 17 71 17 26 0 51-5 73-17" fill="none" stroke="#87d3a0" strokeWidth="1.5"/>
            <path d="M224 223v9" strokeWidth="4"/>
            <g strokeWidth="2.5">
              <path d="M213 238h24c1 8-3 14-12 19-9-5-13-11-12-19Z" fill="#f2bb62"/>
              <path d="M210 238c0-11 29-12 30 0-3 4-25 4-30 0Zm15-8c-1-3 0-5 3-7" fill="#b87842"/>
            </g>
            <path d="M138 115c1-43 37-70 85-70 47 0 88 27 89 70 1 45-24 89-88 89-63 0-87-43-86-89Z" fill="#edbb7f"/>
            <path d="M158 64c-20-5-42 9-50 27-11 25-6 53 5 62 9 7 18 2 21-10 3-15 5-41 26-73 1-2 1-5-2-6Zm129 0c19-4 42 9 50 27 11 24 7 53-5 62-9 7-18 2-21-10-3-15-5-41-26-73-1-2-1-5 2-6Z" fill="#a66b3e"/>
            <path d="M124 139c-4-13 1-35 12-49m188 49c4-13-2-35-13-49" fill="none" stroke="#d89459" strokeWidth="2"/>
            <path d="M206 54c-12 15-3 27 18 29 22 1 26-16 15-29-10-7-24-7-33 0Z" fill="#f5d5a8" stroke="none"/>
            <path d="M192 72c5-7 11-11 20-14" fill="none" stroke="#f5d5a8" strokeWidth="4"/>
            <ellipse cx="224" cy="164" rx="47" ry="29" fill="#f7d8a8" stroke="none"/>
            <ellipse cx="165" cy="151" rx="14" ry="8" fill="#df956d" stroke="none"/>
            <ellipse cx="282" cy="151" rx="14" ry="8" fill="#df956d" stroke="none"/>
            <g className="mascot-eyes" fill="#153a25" stroke="none">
              {mood === 'sleepy' ? <path d="M170 129q10 9 20 0m70 0q10 9 20 0" fill="none" stroke="#153a25" /> : <>
                <ellipse cx="181" cy="128" rx="7" ry="9"/><ellipse cx="270" cy="128" rx="7" ry="9"/>
                <circle cx="183" cy="125" r="2" fill="#fff3de"/><circle cx="272" cy="125" r="2" fill="#fff3de"/>
              </>}
            </g>
            <path d="M214 151c3-5 20-5 24 0 3 5-7 12-12 12s-15-7-12-12Z" fill="#153a25"/>
            <path d={mouths[face]} fill={face === 'happy' ? '#a55c48' : 'none'} strokeWidth="2.6"/>
          </g>
        </g>
        {mood === 'sleepy' && <text x="335" y="107" className="mascot-letter">z</text>}
        {mood === 'thinking' && <text x="332" y="105" className="mascot-letter">···</text>}
      </svg>
    </button>
  )
}
