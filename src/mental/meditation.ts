import type { TrainingDB } from '../db/db.ts'
import { alive, newId, putRows, softDelete } from '../db/mutate.ts'
import type { Meditation } from '../db/types.ts'
import { addDays } from '../rehab/today.ts'

/**
 * Meditation timer state. It lives in localStorage (not in the synced tables), so a
 * running timer survives a reload or the app going to the background, and is based on
 * timestamps instead of a ticking counter.
 */
export interface TimerState {
  minutes: number
  /** Epoch ms of the first start. */
  startedAt: number
  /** Epoch ms when it ends; null while paused. */
  endsAt: number | null
  /** Remaining ms while paused. */
  pausedLeft: number | null
}

export const TIMER_KEY = 'meditation-timer'
export const DURATIONS = [5, 10, 15, 20, 30]

export function startTimer(minutes: number, now: number): TimerState {
  return { minutes, startedAt: now, endsAt: now + minutes * 60_000, pausedLeft: null }
}

export function remainingMs(t: TimerState, now: number): number {
  return t.endsAt === null ? (t.pausedLeft ?? 0) : Math.max(t.endsAt - now, 0)
}

export function pauseTimer(t: TimerState, now: number): TimerState {
  return t.endsAt === null ? t : { ...t, endsAt: null, pausedLeft: remainingMs(t, now) }
}

export function resumeTimer(t: TimerState, now: number): TimerState {
  return t.endsAt !== null ? t : { ...t, endsAt: now + (t.pausedLeft ?? 0), pausedLeft: null }
}

/** Whole minutes actually meditated (planned minus what is left). */
export function doneMinutes(t: TimerState, now: number): number {
  return Math.round((t.minutes * 60_000 - remainingMs(t, now)) / 60_000)
}

export function loadTimer(): TimerState | null {
  try {
    const raw = localStorage.getItem(TIMER_KEY)
    return raw ? (JSON.parse(raw) as TimerState) : null
  } catch {
    return null
  }
}

export function saveTimer(t: TimerState | null) {
  if (t) localStorage.setItem(TIMER_KEY, JSON.stringify(t))
  else localStorage.removeItem(TIMER_KEY)
}

export async function addMeditation(
  db: TrainingDB,
  m: { date: string; minutes: number; started_at: string | null; source: Meditation['source']; note?: string },
) {
  const id = newId()
  await putRows(db, 'meditations', [{ id, ...m }])
  return id
}

export const deleteMeditation = (db: TrainingDB, id: string) => softDelete(db, 'meditations', id)

export async function listMeditations(db: TrainingDB): Promise<Meditation[]> {
  return alive(await db.meditations.toArray()).sort((a, b) =>
    a.date === b.date ? b.created_at.localeCompare(a.created_at) : b.date.localeCompare(a.date),
  )
}

/** Minutes per day for the last `days` days, oldest first. */
export function minutesByDay(rows: Pick<Meditation, 'date' | 'minutes'>[], today: string, days = 7) {
  const sum = new Map<string, number>()
  for (const r of rows) sum.set(r.date, (sum.get(r.date) ?? 0) + r.minutes)
  return Array.from({ length: days }, (_, i) => {
    const date = addDays(today, i - days + 1)
    return { date, value: sum.get(date) ?? 0 }
  })
}
