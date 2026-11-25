function preferenceStorage(kind: 'local' | 'session') {
  return kind === 'local' ? localStorage : sessionStorage
}

export function readPreference(key: string, kind: 'local' | 'session' = 'local') {
  try { return preferenceStorage(kind).getItem(key) } catch { return null }
}

export function writePreference(key: string, value: string | null, kind: 'local' | 'session' = 'local') {
  try {
    const storage = preferenceStorage(kind)
    if (value === null) storage.removeItem(key)
    else storage.setItem(key, value)
  } catch {
    // The app still works without persistent preferences.
  }
}
