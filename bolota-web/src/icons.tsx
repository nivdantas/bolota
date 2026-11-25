import type { ReactNode } from 'react'

const paths: Record<string, ReactNode> = {
  paw: <><ellipse cx="5.5" cy="10" rx="2" ry="2.6" transform="rotate(-25 5.5 10)"/><ellipse cx="10" cy="6" rx="1.8" ry="2.6"/><ellipse cx="14.5" cy="6.3" rx="1.8" ry="2.6" transform="rotate(15 14.5 6.3)"/><ellipse cx="18.5" cy="10" rx="1.8" ry="2.6" transform="rotate(28 18.5 10)"/><path d="M6.6 17c0-2.3 3-5.3 5.4-5.3s5.4 3 5.4 5.3c0 1.5-1.2 2.5-2.7 2.1l-2.7-.8-2.7.8c-1.5.4-2.7-.6-2.7-2.1Z"/></>,
  moon: <path d="M20.5 14.2A9 9 0 0 1 9.8 3.5a9 9 0 1 0 10.7 10.7Z"/>,
  sun: <><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/></>,
  volume: <><path d="M11 5 6 9H3v6h3l5 4V5Zm4 4a4.5 4.5 0 0 1 0 6m3-9a8.5 8.5 0 0 1 0 12"/></>,
  muted: <path d="M11 5 6 9H3v6h3l5 4V5Zm5 4 5 6m0-6-5 6"/>,
  arrow: <path d="M4 12h15m-6-6 6 6-6 6"/>,
  up: <path d="M12 20V4m-6 6 6-6 6 6"/>,
  box: <><path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Zm0 9 8-4.5M12 12 4 7.5M12 12v9m-4-15.7 8 4.5"/></>,
  tag: <><path d="M3 4h8l9 9a2 2 0 0 1 0 2.8l-4.2 4.2a2 2 0 0 1-2.8 0l-9-9V4Z"/><circle cx="8" cy="8" r="1"/></>,
  clock: <><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></>,
  shield: <><path d="m12 3 7 3v5c0 4.7-2.6 7.6-7 10-4.4-2.4-7-5.3-7-10V6l7-3Z"/><path d="m9 12 2 2 4-4"/></>,
  chat: <path d="M20 11.5a7.8 7.8 0 0 1-8 7.5c-1 0-2.1-.2-3-.6L4 20l1.2-4A7.2 7.2 0 0 1 4 11.5 7.8 7.8 0 0 1 12 4a7.8 7.8 0 0 1 8 7.5Z"/>,
  pin: <><path d="M19 10c0 5-7 10-7 10s-7-5-7-10a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2.5"/></>,
  heart: <path d="M20.8 8.6c0 4.7-8.8 10-8.8 10s-8.8-5.3-8.8-10a4.4 4.4 0 0 1 8.8-.5 4.4 4.4 0 0 1 8.8.5Z"/>,
  flag: <path d="M5 21V4m0 1c5-5 8 5 14 0v10c-6 5-9-5-14 0"/>,
  close: <path d="m6 6 12 12M18 6 6 18"/>,
  external: <path d="M8 16 19 5m-8 0h8v8M15 19H5V9"/>,
}

export function Icon({ name, size = 20 }: { name: keyof typeof paths; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>
}
