import { useEffect, useState, useSyncExternalStore } from 'react'
import { scheduleBeeps, unlockAudio } from './sound.ts'

/**
 * Rest timer based on timestamps, so it stays correct when the phone sleeps or the app reloads.
 * State lives in localStorage (this device only, never synced). The end beep comes from sound.ts.
 */

export interface RestState {
  sessionId: string
  startedAt: number
  endsAt: number
}

const KEY = 'rest-timer'
const listeners = new Set<() => void>()
let state: RestState | null = read()

function read(): RestState | null {
  try {
    const raw = localStorage.getItem(KEY)
    return raw ? (JSON.parse(raw) as RestState) : null
  } catch {
    return null
  }
}

function write(next: RestState | null) {
  state = next
  try {
    if (next) localStorage.setItem(KEY, JSON.stringify(next))
    else localStorage.removeItem(KEY)
  } catch {
    // Private mode: the timer still works for this page view.
  }
  scheduleBeeps('rest', next ? [next.endsAt] : [])
  for (const l of listeners) l()
}

export const restTimer = {
  start(sessionId: string, seconds: number) {
    unlockAudio()
    if (seconds <= 0) return write(null)
    const now = Date.now()
    write({ sessionId, startedAt: now, endsAt: now + seconds * 1000 })
  },
  /** Adds (or with a negative value, removes) time; never ends before now. */
  extend(seconds: number) {
    if (!state) return
    const now = Date.now()
    write({ ...state, endsAt: Math.max(now, Math.max(now, state.endsAt) + seconds * 1000) })
  },
  stop() {
    write(null)
  },
}

export function useRestTimer(): RestState | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => state,
  )
}

/** Current time, re-rendering every `ms` while `active`. */
export function useNow(active: boolean, ms = 250) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const id = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(id)
  }, [active, ms])
  return now
}

export function formatClock(ms: number) {
  const total = Math.max(0, Math.round(ms / 1000))
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${String(s).padStart(2, '0')}`
}
