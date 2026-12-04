import { describe, expect, it } from 'vitest'
import type { Session, SessionItem, SetLog } from '../db/types.ts'
import { buildEntries, type SessionEntry } from '../history/stats.ts'
import { addDays } from '../rehab/today.ts'
import {
  cardioLoad,
  computeScores,
  DEFAULT_HR,
  formatDelta,
  meditationStreak,
  mobilityLoad,
  overallForm,
  sessionGain,
  strengthLoad,
  type ScoreInput,
} from './character.ts'

const sync = { created_at: '', updated_at: '', deleted_at: null }

const session = (id: string, date: string, plan_type: Session['plan_type']): Session => ({
  ...sync,
  id,
  plan_id: 'p',
  plan_type,
  plan_version: 1,
  week: 1,
  day_key: 'a',
  day_name: 'Tag',
  date,
  started_at: `${date}T10:00:00.000Z`,
  finished_at: `${date}T11:00:00.000Z`,
})

const item = (id: string, session_id: string, extra: Partial<SessionItem> = {}): SessionItem => ({
  ...sync,
  id,
  session_id,
  position: 0,
  exercise_id: 'bench',
  planned: {},
  ...extra,
})

let n = 0
const set = (it: SessionItem, extra: Partial<SetLog> = {}): SetLog => ({
  ...sync,
  id: `l${n++}`,
  session_id: it.session_id,
  session_item_id: it.id,
  exercise_id: it.exercise_id,
  set_index: n,
  set_type: 'working',
  weight_kg: 60,
  reps: 8,
  rir: 2,
  completed_at: 'x',
  ...extra,
})

/** Strength sessions with `sets` working sets on each given date. */
function strength(dates: string[], sets = 18) {
  const sessions: Session[] = []
  const items: SessionItem[] = []
  const logs: SetLog[] = []
  for (const d of dates) {
    const s = session(`s-${d}`, d, 'strength')
    const it = item(`i-${d}`, s.id)
    sessions.push(s)
    items.push(it)
    for (let i = 0; i < sets; i++) logs.push(set(it))
  }
  return buildEntries({ sessions, items, logs, exercises: new Map() })
}

const input = (entries: SessionEntry[], extra: Partial<ScoreInput> = {}): ScoreInput => ({
  entries,
  rehabLogs: [],
  meditations: [],
  hr: DEFAULT_HR,
  ...extra,
})

const TODAY = '2026-12-04'
/** Four sessions a week for `weeks` weeks, ending today. */
const routine = (weeks: number, perWeek = [0, 1, 3, 4]) =>
  Array.from({ length: weeks }, (_, w) => perWeek.map((d) => addDays(TODAY, -(weeks - 1 - w) * 7 - (6 - d)))).flat()

describe('character scores', () => {
  it('counts hard sets; warm-ups do not count and easy sets count half', () => {
    const s = session('s', TODAY, 'strength')
    const it = item('i', 's')
    const logs = [set(it), set(it, { set_type: 'warmup' }), set(it, { rir: 6 }), set(it, { completed_at: null })]
    const [e] = buildEntries({ sessions: [s], items: [it], logs, exercises: new Map() })
    expect(strengthLoad(e)).toBe(1.5)
  })

  it('uses TRIMP with heart rate and an RPE estimate without', () => {
    const s = session('c', TODAY, 'cardio')
    const hr = item('h', 'c', { exercise_id: null, result: { duration_min: 45, distance_km: null, avg_hr: 139, rpe: null } })
    const [withHr] = buildEntries({ sessions: [s], items: [hr], logs: [], exercises: new Map() })
    // HRr = (139 − 60) / 130 ≈ 0.61 → 45 × 0.61 × 0.64 × e^(1.17) ≈ 56
    expect(cardioLoad(withHr, DEFAULT_HR)).toBeCloseTo(56.4, 0)
    const rpe = item('r', 'c', { exercise_id: null, result: { duration_min: 45, distance_km: null, avg_hr: null, rpe: 4 } })
    const [withRpe] = buildEntries({ sessions: [s], items: [rpe], logs: [], exercises: new Map() })
    expect(cardioLoad(withRpe, DEFAULT_HR)).toBeCloseTo(54, 5)
  })

  it('reduces mobility load with pain', () => {
    const base = { datum: TODAY, mini: 1, stabi: { a: true, b: true, c: false }, deleted_at: null }
    expect(mobilityLoad(base)).toBe(2)
    expect(mobilityLoad({ ...base, schmerzRe: 4 })).toBeCloseTo(1.6)
  })

  it('lands a solid strength routine around 80 and rises while training', () => {
    const s = computeScores(input(strength(routine(16))), TODAY)
    expect(s.strength.level).toBeGreaterThan(70)
    expect(s.strength.level).toBeLessThan(90)
    expect(s.strength.week).toEqual({ days: 4, amount: 72 })
    expect(s.cardio.level).toBe(0)
    expect(s.cardio.form).toBeNull()
    const early = computeScores(input(strength(routine(3))), TODAY)
    expect(early.strength.level).toBeLessThan(s.strength.level)
    expect(early.strength.weekDelta).toBeGreaterThan(0)
    expect(early.strength.series).toHaveLength(30)
  })

  it('decays after a break and reports the drop', () => {
    const dates = routine(12).map((d) => addDays(d, -28))
    const s = computeScores(input(strength(dates)), TODAY)
    expect(s.strength.weekDelta).toBeLessThan(0)
    expect(s.strength.form).toBe('frisch')
  })

  it('flags a sudden jump in load as tired', () => {
    const dates = Array.from({ length: 7 }, (_, i) => addDays(TODAY, -i))
    const s = computeScores(input(strength(dates, 25)), TODAY)
    expect(s.strength.form).toBe('müde')
    expect(overallForm(s)).toBe('müde')
  })

  it('scores meditation minutes and the streak', () => {
    const meditations = Array.from({ length: 60 }, (_, i) => ({ date: addDays(TODAY, -i), minutes: 10, deleted_at: null }))
    const s = computeScores(input([], { meditations }), TODAY)
    expect(s.mental.level).toBeGreaterThan(70)
    expect(s.mental.level).toBeLessThan(80)
    expect(s.mental.week).toEqual({ days: 7, amount: 70 })
    expect(meditationStreak(meditations.map((m) => m.date), TODAY)).toBe(60)
    // Today not done yet: the streak still counts from yesterday.
    expect(meditationStreak([addDays(TODAY, -1), addDays(TODAY, -2)], TODAY)).toBe(2)
    expect(meditationStreak([addDays(TODAY, -2)], TODAY)).toBe(0)
  })

  it('measures what one session added', () => {
    const entries = strength(routine(4))
    const last = entries[0].session.id
    const gain = sessionGain(input(entries), last)
    expect(gain.strength).toBeGreaterThan(0)
    expect(gain.cardio).toBeUndefined()
  })

  it('formats deltas the German way', () => {
    expect(formatDelta(1.24)).toBe('+1,2')
    expect(formatDelta(-0.4)).toBe('−0,4')
    expect(formatDelta(0.01)).toBe('± 0')
  })
})

describe('meditation timer', async () => {
  const { startTimer, pauseTimer, resumeTimer, remainingMs, doneMinutes, minutesByDay } = await import('../mental/meditation.ts')

  it('pauses and resumes on timestamps', () => {
    let t = startTimer(10, 0)
    expect(remainingMs(t, 60_000)).toBe(540_000)
    t = pauseTimer(t, 120_000)
    expect(remainingMs(t, 999_999)).toBe(480_000)
    t = resumeTimer(t, 500_000)
    expect(remainingMs(t, 500_000 + 480_000)).toBe(0)
    // 2 min before the pause + 200 s after it
    expect(doneMinutes(t, 700_000)).toBe(5)
  })

  it('sums minutes per day', () => {
    const rows = [
      { date: TODAY, minutes: 10 },
      { date: TODAY, minutes: 5 },
      { date: addDays(TODAY, -2), minutes: 20 },
      { date: addDays(TODAY, -9), minutes: 20 },
    ]
    expect(minutesByDay(rows, TODAY).map((d) => d.value)).toEqual([0, 0, 0, 0, 20, 0, 15])
  })
})
