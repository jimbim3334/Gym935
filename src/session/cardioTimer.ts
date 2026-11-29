import { useSyncExternalStore } from 'react'
import { timerPosition, upcomingEnds, type TimerSegment, type TimerState } from './cardio.ts'
import { scheduleBeeps, unlockAudio } from './sound.ts'

/**
 * Interval timer for cardio units. Timestamp based like the rest timer, so it keeps running
 * through sleep and reloads. Lives in localStorage on this device only. It beeps at every
 * segment end; checking off finished rows is done by the logging screen.
 */

const KEY = 'cardio-timer'
const listeners = new Set<() => void>()
let state: TimerState | null = read()

function read(): TimerState | null {
  try {
    const raw = localStorage.getItem(KEY)
    return raw ? (JSON.parse(raw) as TimerState) : null
  } catch {
    return null
  }
}

function write(next: TimerState | null) {
  state = next
  try {
    if (next) localStorage.setItem(KEY, JSON.stringify(next))
    else localStorage.removeItem(KEY)
  } catch {
    // Private mode: the timer still works for this page view.
  }
  scheduleBeeps('cardio', next ? upcomingEnds(next, Date.now()) : [])
  for (const l of listeners) l()
}

export const cardioTimer = {
  start(sessionId: string, itemId: string, segments: TimerSegment[]) {
    unlockAudio()
    if (segments.length === 0) return write(null)
    write({ sessionId, itemId, segments, index: 0, startedAt: Date.now() })
  },
  /** Ends the current segment now. Returns it with the time actually spent, so the caller can check it off. */
  next(): { segment: TimerSegment; seconds: number } | null {
    if (!state) return null
    unlockAudio()
    const now = Date.now()
    const pos = timerPosition(state, now)
    const segment = state.segments[pos.index]
    if (!segment) {
      write(null)
      return null
    }
    const seconds = Math.max(1, Math.round((now - pos.segmentStart) / 1000))
    if (pos.index + 1 >= state.segments.length) write(null)
    else write({ ...state, index: pos.index + 1, startedAt: now })
    return { segment, seconds }
  },
  stop() {
    write(null)
  },
}

export function useCardioTimer(): TimerState | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => state,
  )
}
