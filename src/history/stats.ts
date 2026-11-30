import type { Muscle } from '../catalog/muscles.ts'
import type { Exercise, Session, SessionItem, SetLog } from '../db/types.ts'
import type { CardioItemData, ExerciseItemData, PlanType } from '../plan/schema.ts'
import { e1rm } from '../progress/progression.ts'
import { addDays, weekStart } from '../rehab/today.ts'
import { CARDIO_LABELS } from '../plan/format.ts'
import { EMPTY_RESULT, type CardioResult } from '../session/cardio.ts'

/**
 * History and stats, pure parts. Only finished, not deleted sessions count.
 * - Volume = weight × reps of every non-warm-up set; per-side exercises count both sides,
 *   assisted exercises and holds add no volume (they still count as sets).
 * - Per muscle: primary muscles get the full set (and volume), secondary muscles half.
 */

export interface HistoryInput {
  sessions: Session[]
  items: SessionItem[]
  logs: SetLog[]
  exercises: Map<string, Exercise>
}

/** Everything about one finished session, indexed once for all views. */
export interface SessionEntry {
  session: Session
  items: { item: SessionItem; logs: SetLog[] }[]
  /** Non-warm-up sets (strength), checked rows (cardio). */
  sets: number
  volume: number
  /** Minutes: cardio result if given, else start → finish (capped at 5 h, null if implausible). */
  minutes: number | null
  distance_km: number | null
}

export const isWorkSet = (l: SetLog) => l.set_type !== 'warmup' && !!l.completed_at

/** Volume of one logged set. */
export function setVolume(log: SetLog, item: SessionItem, exercise: Exercise | undefined): number {
  if (!isWorkSet(log) || exercise?.assisted || !log.weight_kg || !log.reps) return 0
  const perSide = !!(item.planned as ExerciseItemData | null)?.per_side
  return log.weight_kg * log.reps * (perSide ? 2 : 1)
}

const byDateDesc = (a: Session, b: Session) =>
  a.date === b.date ? b.started_at.localeCompare(a.started_at) : b.date.localeCompare(a.date)

/** Finished sessions, newest first, with their items and logs. */
export function buildEntries(input: HistoryInput): SessionEntry[] {
  const itemsBySession = groupBy(input.items.filter((i) => !i.deleted_at), (i) => i.session_id)
  const logsByItem = groupBy(input.logs.filter((l) => !l.deleted_at), (l) => l.session_item_id)
  return input.sessions
    .filter((s) => !s.deleted_at && s.finished_at)
    .sort(byDateDesc)
    .map((session) => {
      const items = (itemsBySession.get(session.id) ?? [])
        .sort((a, b) => a.position - b.position)
        .map((item) => ({ item, logs: (logsByItem.get(item.id) ?? []).sort((a, b) => a.set_index - b.set_index) }))
      let sets = 0
      let volume = 0
      let cardioMin: number | null = null
      let km: number | null = null
      for (const { item, logs } of items) {
        if (session.plan_type === 'cardio') {
          sets += logs.length
          const r = item.result
          if (r?.duration_min != null) cardioMin = (cardioMin ?? 0) + r.duration_min
          if (r?.distance_km != null) km = (km ?? 0) + r.distance_km
        } else {
          const ex = item.exercise_id ? input.exercises.get(item.exercise_id) : undefined
          for (const l of logs) {
            if (!isWorkSet(l)) continue
            sets++
            volume += setVolume(l, item, ex)
          }
        }
      }
      return { session, items, sets, volume, minutes: cardioMin ?? clockMinutes(session), distance_km: km }
    })
}

function clockMinutes(s: Session): number | null {
  if (!s.finished_at) return null
  const min = Math.round((Date.parse(s.finished_at) - Date.parse(s.started_at)) / 60_000)
  return min >= 1 && min <= 300 ? min : null
}

function groupBy<T>(rows: T[], key: (r: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>()
  for (const r of rows) {
    const k = key(r)
    const list = m.get(k)
    if (list) list.push(r)
    else m.set(k, [r])
  }
  return m
}

/* ---- Calendar and week summary ---- */

/** Which kinds of training happened on each date. Mobility counts from check-ins with routine work. */
export function trainingDays(entries: SessionEntry[], mobilityDates: string[] = []): Map<string, Set<PlanType>> {
  const days = new Map<string, Set<PlanType>>()
  const add = (date: string, t: PlanType) => {
    const set = days.get(date) ?? new Set<PlanType>()
    set.add(t)
    days.set(date, set)
  }
  for (const e of entries) add(e.session.date, e.session.plan_type)
  for (const d of mobilityDates) add(d, 'rehab')
  return days
}

/** Weeks (Mon–Sun) of a month view: dates, with null for padding outside the month. */
export function monthGrid(year: number, month: number): (string | null)[][] {
  const first = `${year}-${String(month).padStart(2, '0')}-01`
  const daysInMonth = new Date(year, month, 0).getDate()
  const weeks: (string | null)[][] = []
  let day = weekStart(first)
  while (true) {
    const week = Array.from({ length: 7 }, (_, i) => {
      const d = addDays(day, i)
      return d.slice(0, 7) === first.slice(0, 7) ? d : null
    })
    weeks.push(week)
    day = addDays(day, 7)
    if (day > `${first.slice(0, 8)}${String(daysInMonth).padStart(2, '0')}`) break
  }
  return weeks
}

export interface WeekSummary {
  sessions: number
  strengthSets: number
  volume: number
  cardioMinutes: number
  cardioKm: number
}

export function weekSummary(entries: SessionEntry[], anyDateInWeek: string): WeekSummary {
  const from = weekStart(anyDateInWeek)
  const to = addDays(from, 6)
  const sum: WeekSummary = { sessions: 0, strengthSets: 0, volume: 0, cardioMinutes: 0, cardioKm: 0 }
  for (const e of entries) {
    if (e.session.date < from || e.session.date > to) continue
    sum.sessions++
    if (e.session.plan_type === 'cardio') {
      sum.cardioMinutes += e.minutes ?? 0
      sum.cardioKm += e.distance_km ?? 0
    } else {
      sum.strengthSets += e.sets
      sum.volume += e.volume
    }
  }
  return sum
}

/* ---- Strength: volume and muscles ---- */

export interface Point {
  date: string
  value: number
  /** Session the point belongs to (for tap-through). */
  sessionId?: string
}

/** Share of a set that counts for a muscle: 1 primary, 0.5 secondary, 0 otherwise. */
export function muscleShare(ex: Exercise | undefined, muscle: Muscle): number {
  if (!ex) return 0
  if (ex.primary_muscles.includes(muscle)) return 1
  if (ex.secondary_muscles.includes(muscle)) return 0.5
  return 0
}

/** Volume per strength session, oldest first. With a muscle: only that muscle's share. */
export function volumeSeries(entries: SessionEntry[], exercises: Map<string, Exercise>, muscle?: Muscle): Point[] {
  return entries
    .filter((e) => e.session.plan_type === 'strength')
    .map((e) => {
      let value = e.volume
      if (muscle) {
        value = 0
        for (const { item, logs } of e.items) {
          const ex = item.exercise_id ? exercises.get(item.exercise_id) : undefined
          const share = muscleShare(ex, muscle)
          if (share) for (const l of logs) value += setVolume(l, item, ex) * share
        }
      }
      return { date: e.session.date, value: Math.round(value), sessionId: e.session.id }
    })
    .reverse()
}

/** Muscles with any work in the given sessions, most sets first. */
export function trainedMuscles(entries: SessionEntry[], exercises: Map<string, Exercise>): Muscle[] {
  const totals = new Map<Muscle, number>()
  for (const e of entries) {
    for (const { item, logs } of e.items) {
      const ex = item.exercise_id ? exercises.get(item.exercise_id) : undefined
      if (!ex) continue
      const n = logs.filter(isWorkSet).length
      for (const m of ex.primary_muscles) totals.set(m, (totals.get(m) ?? 0) + n)
      for (const m of ex.secondary_muscles) totals.set(m, (totals.get(m) ?? 0) + n / 2)
    }
  }
  return [...totals].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).map(([m]) => m)
}

/** Sets per muscle for each of the last `weeks` weeks up to the week of `today` (oldest week first). */
export function muscleSetsByWeek(
  entries: SessionEntry[],
  exercises: Map<string, Exercise>,
  today: string,
  weeks: number,
): { weeks: string[]; rows: { muscle: Muscle; sets: number[] }[] } {
  const starts = Array.from({ length: weeks }, (_, i) => addDays(weekStart(today), -7 * (weeks - 1 - i)))
  const table = new Map<Muscle, number[]>()
  for (const e of entries) {
    if (e.session.plan_type !== 'strength') continue
    const w = starts.indexOf(weekStart(e.session.date))
    if (w < 0) continue
    for (const { item, logs } of e.items) {
      const ex = item.exercise_id ? exercises.get(item.exercise_id) : undefined
      if (!ex) continue
      const n = logs.filter(isWorkSet).length
      if (!n) continue
      const add = (m: Muscle, v: number) => {
        const row = table.get(m) ?? Array<number>(weeks).fill(0)
        row[w] += v
        table.set(m, row)
      }
      for (const m of ex.primary_muscles) add(m, n)
      for (const m of ex.secondary_muscles) add(m, n / 2)
    }
  }
  const rows = [...table]
    .map(([muscle, sets]) => ({ muscle, sets }))
    .sort((a, b) => b.sets.reduce((x, y) => x + y, 0) - a.sets.reduce((x, y) => x + y, 0))
  return { weeks: starts, rows }
}

/* ---- Strength: one exercise ---- */

export interface ExerciseSession {
  sessionId: string
  date: string
  sets: SetLog[]
  /** null when no set carried weight and reps (bodyweight, assisted, holds). */
  bestE1rm: number | null
  topWeight: number | null
  maxReps: number | null
  volume: number
  /** Best e1RM (or reps without load) beat every earlier session. */
  record: boolean
}

export interface ExerciseRecords {
  bestE1rm: { value: number; date: string; set: SetLog } | null
  heaviest: { set: SetLog; date: string } | null
  mostReps: { set: SetLog; date: string } | null
  mostVolume: { value: number; date: string } | null
}

/** Sessions with this exercise, oldest first, plus all-time records. */
export function exerciseHistory(
  entries: SessionEntry[],
  exercise: Exercise | undefined,
  exerciseId: string,
): { sessions: ExerciseSession[]; records: ExerciseRecords } {
  const out: ExerciseSession[] = []
  const records: ExerciseRecords = { bestE1rm: null, heaviest: null, mostReps: null, mostVolume: null }
  // Records are tracked per kind: e1RM for loaded sets, reps for sets without load.
  const bestSoFar = { e1rm: null as number | null, reps: null as number | null }
  for (const e of [...entries].reverse()) {
    const matching = e.items.filter(({ item }) => item.exercise_id === exerciseId)
    if (!matching.length) continue
    const sets = matching.flatMap(({ logs }) => logs.filter(isWorkSet))
    if (!sets.length) continue
    let best: number | null = null
    let top: number | null = null
    let maxReps: number | null = null
    let volume = 0
    for (const { item, logs } of matching) for (const l of logs) volume += setVolume(l, item, exercise)
    for (const s of sets) {
      const reps = s.reps ?? null
      if (reps !== null && (maxReps === null || reps > maxReps)) maxReps = reps
      if (reps !== null && (!records.mostReps || reps > (records.mostReps.set.reps ?? 0))) records.mostReps = { set: s, date: e.session.date }
      if (!s.weight_kg || exercise?.assisted) continue
      if (top === null || s.weight_kg > top) top = s.weight_kg
      if (!records.heaviest || s.weight_kg > records.heaviest.set.weight_kg!) records.heaviest = { set: s, date: e.session.date }
      if (!reps) continue
      const v = e1rm(s.weight_kg, reps, s.rir ?? 0)
      if (best === null || v > best) best = v
      if (!records.bestE1rm || v > records.bestE1rm.value) records.bestE1rm = { value: v, date: e.session.date, set: s }
    }
    if (volume && (!records.mostVolume || volume > records.mostVolume.value)) records.mostVolume = { value: volume, date: e.session.date }
    const kind = best !== null ? 'e1rm' : 'reps'
    const score = best ?? maxReps
    const prev = bestSoFar[kind]
    const record = score !== null && prev !== null && score > prev
    if (score !== null && (prev === null || score > prev)) bestSoFar[kind] = score
    out.push({ sessionId: e.session.id, date: e.session.date, sets, bestE1rm: best, topWeight: top, maxReps, volume, record })
  }
  return { sessions: out, records }
}

/** Exercises that were trained, most recent first. */
export function trainedExercises(entries: SessionEntry[]): { exerciseId: string; lastDate: string; sessions: number }[] {
  const map = new Map<string, { exerciseId: string; lastDate: string; sessions: number }>()
  for (const e of entries) {
    if (e.session.plan_type !== 'strength') continue
    const seen = new Set<string>()
    for (const { item, logs } of e.items) {
      const id = item.exercise_id
      if (!id || seen.has(id) || !logs.some(isWorkSet)) continue
      seen.add(id)
      const cur = map.get(id)
      if (cur) cur.sessions++
      else map.set(id, { exerciseId: id, lastDate: e.session.date, sessions: 1 })
    }
  }
  return [...map.values()]
}

/* ---- Cardio ---- */

export interface CardioPoint {
  sessionId: string
  date: string
  result: CardioResult
  /** Checked rows. */
  done: number
}

export interface CardioUnit {
  key: string
  label: string
  modality: CardioItemData['modality']
  intervals: boolean
  points: CardioPoint[]
}

/** Same rule as "last time" while logging: modality, name and whether the unit has intervals. */
export const unitKey = (p: CardioItemData) => `${p.modality}|${p.name ?? ''}|${p.intervals?.length ? 'i' : 's'}`

/** Cardio results grouped by unit, units with the most recent session first; points oldest first. */
export function cardioUnits(entries: SessionEntry[]): CardioUnit[] {
  const units = new Map<string, CardioUnit>()
  for (const e of entries) {
    if (e.session.plan_type !== 'cardio') continue
    for (const { item, logs } of e.items) {
      const p = item.planned as CardioItemData | null
      if (!p) continue
      const key = unitKey(p)
      let unit = units.get(key)
      if (!unit) {
        unit = { key, label: p.name ?? CARDIO_LABELS[p.modality], modality: p.modality, intervals: !!p.intervals?.length, points: [] }
        units.set(key, unit)
      }
      unit.points.push({ sessionId: e.session.id, date: e.session.date, result: item.result ?? EMPTY_RESULT, done: logs.length })
    }
  }
  for (const u of units.values()) u.points.reverse()
  return [...units.values()]
}

/** Minutes per kilometre, for running-like modalities. */
export const paceMinPerKm = (r: CardioResult) =>
  r.duration_min && r.distance_km ? r.duration_min / r.distance_km : null

/** km/h, for bike, row and the like. */
export const speedKmh = (r: CardioResult) => (r.duration_min && r.distance_km ? (r.distance_km / r.duration_min) * 60 : null)

export const PACE_MODALITIES = new Set<CardioItemData['modality']>(['run', 'walk', 'swim'])

/** "5:24 /km" */
export function formatPace(minPerKm: number): string {
  const total = Math.round(minPerKm * 60)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')} /km`
}

/** Cardio minutes per week for the last `weeks` weeks (oldest first). */
export function cardioMinutesByWeek(entries: SessionEntry[], today: string, weeks: number): Point[] {
  const starts = Array.from({ length: weeks }, (_, i) => addDays(weekStart(today), -7 * (weeks - 1 - i)))
  const values = starts.map(() => 0)
  for (const e of entries) {
    if (e.session.plan_type !== 'cardio') continue
    const w = starts.indexOf(weekStart(e.session.date))
    if (w >= 0) values[w] += e.minutes ?? 0
  }
  return starts.map((date, i) => ({ date, value: values[i] }))
}

/** Keeps points from `days` days before `today` on; null = all. */
export const sinceDays = <T extends { date: string }>(points: T[], today: string, days: number | null) =>
  days === null ? points : points.filter((p) => p.date >= addDays(today, -days))

/** ISO calendar week (KW) of a date. */
export function isoWeek(date: string): number {
  const [y, m, d] = date.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d))
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7))
  const yearStart = Date.UTC(t.getUTCFullYear(), 0, 1)
  return Math.ceil(((t.getTime() - yearStart) / 86_400_000 + 1) / 7)
}
