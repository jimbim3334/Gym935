import { describe, expect, it } from 'vitest'
import type { Exercise, Session, SessionItem, SetLog } from '../db/types.ts'
import {
  buildEntries,
  cardioUnits,
  exerciseHistory,
  formatPace,
  isoWeek,
  monthGrid,
  muscleSetsByWeek,
  paceMinPerKm,
  trainedExercises,
  trainingDays,
  volumeSeries,
  weekSummary,
  type HistoryInput,
} from './stats.ts'

const sync = { created_at: '', updated_at: '', deleted_at: null }

const exercise = (id: string, primary: Exercise['primary_muscles'], secondary: Exercise['secondary_muscles'] = [], extra: Partial<Exercise> = {}) =>
  ({ ...sync, id, name: id, equipment: 'barbell', mechanic: 'compound', primary_muscles: primary, secondary_muscles: secondary, load_increment_kg: 2.5, kind: 'strength', is_custom: false, ...extra }) as Exercise

const session = (id: string, date: string, plan_type: Session['plan_type'] = 'strength', extra: Partial<Session> = {}): Session => ({
  ...sync,
  id,
  plan_id: 'p',
  plan_type,
  plan_version: 1,
  week: 1,
  day_key: 'a',
  day_name: 'Tag A',
  date,
  started_at: `${date}T10:00:00.000Z`,
  finished_at: `${date}T11:00:00.000Z`,
  ...extra,
})

const item = (id: string, session_id: string, exercise_id: string | null, planned: unknown = {}, extra: Partial<SessionItem> = {}): SessionItem => ({
  ...sync,
  id,
  session_id,
  position: 0,
  exercise_id,
  planned,
  ...extra,
})

let n = 0
const set = (it: SessionItem, weight: number | null, reps: number | null, extra: Partial<SetLog> = {}): SetLog => ({
  ...sync,
  id: `l${n++}`,
  session_id: it.session_id,
  session_item_id: it.id,
  exercise_id: it.exercise_id,
  set_index: n,
  set_type: 'working',
  weight_kg: weight,
  reps,
  rir: 2,
  completed_at: 'x',
  ...extra,
})

const bench = exercise('bench', ['chest'], ['triceps', 'front_delts'])
const curl = exercise('curl', ['biceps'], [], { mechanic: 'isolation' })
const pullup = exercise('pullup', ['lats'], ['biceps'], { assisted: true })
const exercises = new Map([bench, curl, pullup].map((e) => [e.id, e]))

function fixture(): HistoryInput {
  const s1 = session('s1', '2026-11-23')
  const s2 = session('s2', '2026-11-26')
  const open = session('s3', '2026-11-27', 'strength', { finished_at: null })
  const gone = session('s4', '2026-11-27', 'strength', { deleted_at: 'x' })
  const c1 = session('c1', '2026-11-24', 'cardio')
  const i1 = item('i1', 's1', 'bench')
  const i2 = item('i2', 's1', 'curl', { per_side: true })
  const i3 = item('i3', 's2', 'bench')
  const i4 = item('i4', 's2', 'pullup')
  const ic = item('ic', 'c1', null, { modality: 'run', name: 'Locker' }, { result: { duration_min: 30, distance_km: 5, avg_hr: 140, rpe: 3 } })
  const logs = [
    set(i1, 60, 10, { set_type: 'warmup' }),
    set(i1, 80, 8),
    set(i1, 80, 8),
    set(i2, 12, 10),
    set(i3, 82.5, 8),
    set(i3, 82.5, 7),
    set(i4, 20, 8),
    set(i3, 100, 8, { deleted_at: 'x' }),
    set(ic, null, null, { duration_sec: 1800 }),
  ]
  return { sessions: [s1, s2, open, gone, c1], items: [i1, i2, i3, i4, ic], logs, exercises }
}

describe('history entries', () => {
  const entries = buildEntries(fixture())

  it('keeps finished sessions only, newest first, with sets and volume', () => {
    expect(entries.map((e) => e.session.id)).toEqual(['s2', 'c1', 's1'])
    const s1 = entries.find((e) => e.session.id === 's1')!
    // Warm-up left out; curl is per side (×2).
    expect(s1.sets).toBe(3)
    expect(s1.volume).toBe(80 * 8 * 2 + 12 * 10 * 2)
    expect(s1.minutes).toBe(60)
    // Assisted pull-up: a set, but no volume; deleted log ignored.
    const s2 = entries[0]
    expect(s2.sets).toBe(3)
    expect(s2.volume).toBe(82.5 * 15)
    const c1 = entries[1]
    expect(c1).toMatchObject({ sets: 1, minutes: 30, distance_km: 5 })
  })

  it('summarizes a week and marks calendar days', () => {
    expect(weekSummary(entries, '2026-11-29')).toEqual({ sessions: 3, strengthSets: 6, volume: 1280 + 240 + 1237.5, cardioMinutes: 30, cardioKm: 5 })
    expect(weekSummary(entries, '2026-11-30').sessions).toBe(0)
    const days = trainingDays(entries, ['2026-11-23'])
    expect([...days.get('2026-11-23')!]).toEqual(['strength', 'rehab'])
    expect([...days.get('2026-11-24')!]).toEqual(['cardio'])
  })

  it('builds month grids from Monday', () => {
    const nov = monthGrid(2026, 11)
    expect(nov[0]).toEqual([null, null, null, null, null, null, '2026-11-01'])
    expect(nov.at(-1)![0]).toBe('2026-11-30')
    expect(nov.flat().filter(Boolean)).toHaveLength(30)
    expect(monthGrid(2027, 2).flat().filter(Boolean)).toHaveLength(28)
    expect(isoWeek('2026-11-30')).toBe(49)
    expect(isoWeek('2027-01-01')).toBe(53)
    expect(isoWeek('2026-01-01')).toBe(1)
  })
})

describe('strength stats', () => {
  const entries = buildEntries(fixture())

  it('charts volume per session, also per muscle', () => {
    expect(volumeSeries(entries, exercises).map((p) => p.date)).toEqual(['2026-11-23', '2026-11-26'])
    expect(volumeSeries(entries, exercises, 'biceps').map((p) => p.value)).toEqual([240, 0])
    // Triceps is secondary for bench: half the volume.
    expect(volumeSeries(entries, exercises, 'triceps').map((p) => p.value)).toEqual([640, Math.round(1237.5 / 2)])
  })

  it('counts sets per muscle and week', () => {
    const t = muscleSetsByWeek(entries, exercises, '2026-11-29', 2)
    expect(t.weeks).toEqual(['2026-11-16', '2026-11-23'])
    const row = (m: string) => t.rows.find((r) => r.muscle === m)?.sets
    expect(row('chest')).toEqual([0, 4])
    expect(row('triceps')).toEqual([0, 2])
    expect(row('biceps')).toEqual([0, 1.5])
    expect(t.rows[0].muscle).toBe('chest')
  })

  it('tracks an exercise over time with records', () => {
    const h = exerciseHistory(entries, bench, 'bench')
    expect(h.sessions.map((s) => s.date)).toEqual(['2026-11-23', '2026-11-26'])
    expect(h.sessions[0]).toMatchObject({ topWeight: 80, maxReps: 8, volume: 1280, record: false })
    // 82,5 × 8 @ RIR 2 beats 80 × 8 @ RIR 2.
    expect(h.sessions[1].record).toBe(true)
    expect(h.records.heaviest?.set.weight_kg).toBe(82.5)
    expect(h.records.mostVolume).toEqual({ value: 1280, date: '2026-11-23' })
    expect(Math.round(h.records.bestE1rm!.value * 10) / 10).toBe(110)
    // Assisted: no e1RM or load records, reps still count.
    const p = exerciseHistory(entries, pullup, 'pullup')
    expect(p.records.bestE1rm).toBeNull()
    expect(p.records.heaviest).toBeNull()
    expect(p.records.mostReps?.set.reps).toBe(8)
    expect(trainedExercises(entries).map((e) => [e.exerciseId, e.sessions])).toEqual([
      ['bench', 2],
      ['pullup', 1],
      ['curl', 1],
    ])
  })
})

describe('cardio stats', () => {
  it('groups results by unit and derives pace', () => {
    const units = cardioUnits(buildEntries(fixture()))
    expect(units).toHaveLength(1)
    expect(units[0]).toMatchObject({ label: 'Locker', modality: 'run', intervals: false })
    expect(units[0].points[0]).toMatchObject({ date: '2026-11-24', done: 1 })
    expect(formatPace(paceMinPerKm(units[0].points[0].result)!)).toBe('6:00 /km')
    expect(formatPace(5.4)).toBe('5:24 /km')
  })
})
