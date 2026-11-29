import type { SessionItem, SetLog } from '../db/types.ts'
import { formatIntensity, formatRest, num } from '../plan/format.ts'
import type { CardioItemData, IntensityData, SegmentData } from '../plan/schema.ts'

/**
 * Cardio logging, pure parts. A planned cardio unit expands to checkable rows:
 * warm-up, main part (steady units only), every interval repetition, cool-down.
 * With intervals, `duration_min` / `distance_km` describe the whole unit and only feed the result.
 */

export type CardioRowKind = 'warmup' | 'main' | 'work' | 'cooldown'

export interface CardioRow {
  /** Stored as SetLog.set_index. */
  index: number
  kind: CardioRowKind
  /** "Aufwärmen", "Hauptteil", "Intervall 3/6", "Cool-down". */
  label: string
  /** Short badge: "W", "▶", "3", "C". */
  short: string
  block: number | null
  rep: number | null
  repeats: number | null
  seconds: number | null
  meters: number | null
  intensity: IntensityData | null
  /** Recovery after this repetition (none after the last one of a block). */
  recover: SegmentData | null
}

export function expandCardio(item: CardioItemData): CardioRow[] {
  const rows: CardioRow[] = []
  const push = (r: Omit<CardioRow, 'index'>) => rows.push({ ...r, index: rows.length })
  const base = { block: null, rep: null, repeats: null, meters: null, intensity: null, recover: null }
  if (item.warmup_min) push({ ...base, kind: 'warmup', label: 'Aufwärmen', short: 'W', seconds: Math.round(item.warmup_min * 60) })
  const blocks = item.intervals ?? []
  if (blocks.length === 0 && (item.duration_min !== undefined || item.distance_km !== undefined)) {
    push({
      ...base,
      kind: 'main',
      label: 'Hauptteil',
      short: '▶',
      seconds: item.duration_min !== undefined ? Math.round(item.duration_min * 60) : null,
      meters: item.distance_km !== undefined ? item.distance_km * 1000 : null,
      intensity: item.intensity ?? null,
    })
  }
  const total = blocks.reduce((n, b) => n + b.repeats, 0)
  let n = 0
  blocks.forEach((b, block) => {
    for (let rep = 1; rep <= b.repeats; rep++) {
      n++
      push({
        kind: 'work',
        label: `Intervall ${n}/${total}`,
        short: String(n),
        block,
        rep,
        repeats: b.repeats,
        seconds: b.work.duration_sec ?? null,
        meters: b.work.distance_m ?? null,
        intensity: b.work.intensity ?? null,
        recover: rep < b.repeats ? (b.recover ?? null) : null,
      })
    }
  })
  if (item.cooldown_min) push({ ...base, kind: 'cooldown', label: 'Cool-down', short: 'C', seconds: Math.round(item.cooldown_min * 60) })
  return rows
}

const amount = (seconds: number | null, meters: number | null) =>
  [seconds !== null && formatRest(seconds), meters !== null && (meters >= 1000 ? `${num(meters / 1000)} km` : `${num(meters)} m`)]
    .filter(Boolean)
    .join(' · ')

/** "3 min · Zone 4 · RPE 8", "Erholung 2 min" appended for intervals. */
export function cardioRowTarget(row: CardioRow): string {
  const parts = [amount(row.seconds, row.meters)]
  if (row.intensity) parts.push(formatIntensity({ ...row.intensity, description: undefined }))
  return parts.filter(Boolean).join(' · ')
}

export function recoverText(s: SegmentData): string {
  return `danach ${amount(s.duration_sec ?? null, s.distance_m ?? null)} locker`
}

/** Planned length of the whole unit in minutes, or null if only a distance is planned. */
export function plannedMinutes(item: CardioItemData): number | null {
  const rows = expandCardio(item)
  if (item.intervals?.length && item.duration_min !== undefined) return item.duration_min
  let sec = 0
  for (const r of rows) {
    if (r.seconds === null) return null
    sec += r.seconds + (r.recover?.duration_sec ?? 0)
  }
  return sec ? Math.round(sec / 60) : null
}

/** What actually happened, entered at the end (or derived from the checked rows). */
export interface CardioResult {
  duration_min: number | null
  distance_km: number | null
  avg_hr: number | null
  rpe: number | null
}

export const EMPTY_RESULT: CardioResult = { duration_min: null, distance_km: null, avg_hr: null, rpe: null }

/** Duration and distance from checked rows (incl. the recoveries between checked repetitions). */
export function derivedResult(item: CardioItemData, logs: SetLog[]): Pick<CardioResult, 'duration_min' | 'distance_km'> {
  if (logs.length === 0) return { duration_min: null, distance_km: null }
  const rows = expandCardio(item)
  const done = new Set(logs.map((l) => l.set_index))
  let sec = 0
  let km = 0
  for (const l of logs) {
    sec += l.duration_sec ?? 0
    km += l.distance_km ?? 0
    const row = rows[l.set_index]
    if (row?.recover?.duration_sec && done.has(row.index + 1)) sec += row.recover.duration_sec
  }
  return { duration_min: sec ? Math.max(1, Math.round(sec / 60)) : null, distance_km: km ? Math.round(km * 100) / 100 : null }
}

/** Faint suggestions in the result fields: from checked rows, else from the plan. */
export function resultGhost(item: CardioItemData, logs: SetLog[]): CardioResult {
  const d = derivedResult(item, logs)
  return {
    duration_min: d.duration_min ?? plannedMinutes(item),
    distance_km: d.distance_km ?? item.distance_km ?? null,
    avg_hr: null,
    rpe: null,
  }
}

/** Result saved when the session is finished: typed values win, gaps are filled from checked rows only. */
export function finalResult(item: CardioItemData, logs: SetLog[], typed: CardioResult | null | undefined): CardioResult {
  const d = derivedResult(item, logs)
  const t = typed ?? EMPTY_RESULT
  return {
    duration_min: t.duration_min ?? d.duration_min,
    distance_km: t.distance_km ?? d.distance_km,
    avg_hr: t.avg_hr,
    rpe: t.rpe,
  }
}

export const hasResult = (r: CardioResult | null | undefined) =>
  !!r && (r.duration_min !== null || r.distance_km !== null || r.avg_hr !== null || r.rpe !== null)

/** "35 min · 12,4 km · Ø 138 bpm · RPE 4" */
export function formatResult(r: CardioResult): string {
  return [
    r.duration_min !== null && `${num(r.duration_min)} min`,
    r.distance_km !== null && `${num(r.distance_km)} km`,
    r.avg_hr !== null && `Ø ${num(r.avg_hr)} bpm`,
    r.rpe !== null && `RPE ${num(r.rpe)}`,
  ]
    .filter(Boolean)
    .join(' · ')
}

/** Earlier sessions are matched by modality, name and whether the unit has intervals. */
export function sameUnit(a: CardioItemData, b: CardioItemData) {
  return a.modality === b.modality && (a.name ?? '') === (b.name ?? '') && !!a.intervals?.length === !!b.intervals?.length
}

export const cardioPlanned = (item: SessionItem) => item.planned as CardioItemData

/* ---- Interval timer (pure part) ---- */

export interface TimerSegment {
  /** Row this segment checks off when it ends; null for recoveries. */
  row: number | null
  label: string
  /** null = open-ended (counts up until "Weiter"). */
  seconds: number | null
  recover: boolean
}

/** Segments from the given row on: each row, plus the recovery after an interval. */
export function timerSegments(rows: CardioRow[], fromIndex: number): TimerSegment[] {
  const segs: TimerSegment[] = []
  for (const r of rows.filter((x) => x.index >= fromIndex)) {
    segs.push({ row: r.index, label: r.label, seconds: r.seconds, recover: false })
    if (r.recover) segs.push({ row: null, label: 'Erholung', seconds: r.recover.duration_sec ?? null, recover: true })
  }
  return segs
}

export interface TimerState {
  sessionId: string
  itemId: string
  segments: TimerSegment[]
  /** Segment that was running at `startedAt`. */
  index: number
  startedAt: number
}

export interface TimerPosition {
  /** Current segment, or segments.length when everything is done. */
  index: number
  segmentStart: number
  /** null while the current segment is open-ended. */
  endsAt: number | null
  /** Rows whose segment has ended (in order). */
  finishedRows: { row: number; seconds: number }[]
}

/** Walks forward through timed segments; open-ended segments wait for "Weiter". */
export function timerPosition(state: TimerState, now: number): TimerPosition {
  let index = state.index
  let start = state.startedAt
  const finishedRows: TimerPosition['finishedRows'] = []
  while (index < state.segments.length) {
    const seg = state.segments[index]
    if (seg.seconds === null || now < start + seg.seconds * 1000) break
    if (seg.row !== null) finishedRows.push({ row: seg.row, seconds: seg.seconds })
    start += seg.seconds * 1000
    index++
  }
  const seg = state.segments[index]
  return { index, segmentStart: start, endsAt: seg && seg.seconds !== null ? start + seg.seconds * 1000 : null, finishedRows }
}

/** Ends of the upcoming timed segments, for the beeps. */
export function upcomingEnds(state: TimerState, now: number): number[] {
  const pos = timerPosition(state, now)
  const out: number[] = []
  let t = pos.segmentStart
  for (let i = pos.index; i < state.segments.length; i++) {
    const s = state.segments[i].seconds
    if (s === null) break
    t += s * 1000
    out.push(t)
  }
  return out
}
