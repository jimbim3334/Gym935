import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../../db/db.ts'
import { alive } from '../../db/mutate.ts'
import type { Exercise, Plan } from '../../db/types.ts'
import { buildEntries, type SessionEntry } from '../../history/stats.ts'
import { num } from '../../plan/format.ts'
import type { PlanType } from '../../plan/schema.ts'
import { EMPTY_RESULT, formatResult, hasResult } from '../../session/cardio.ts'

export type RangeKey = '4w' | '3m' | '1j' | 'alle'
export const RANGES: { value: RangeKey; label: string; days: number | null }[] = [
  { value: '4w', label: '4 W', days: 28 },
  { value: '3m', label: '3 M', days: 91 },
  { value: '1j', label: '1 J', days: 365 },
  { value: 'alle', label: 'Alle', days: null },
]
export const rangeDays = (r: RangeKey) => RANGES.find((x) => x.value === r)!.days

export interface HistoryData {
  entries: SessionEntry[]
  exercises: Map<string, Exercise>
  plans: Map<string, Plan>
  /** Days with a Mobility check-in that has routine or stabi work. */
  mobilityDates: string[]
}

/** Everything the history screens need, live. Deleted exercises and plans stay resolvable for old sessions. */
export function useHistoryData(): HistoryData | undefined {
  return useLiveQuery(async () => {
    const [sessions, items, logs, exercises, plans, rehabLogs] = await Promise.all([
      db.sessions.toArray(),
      db.session_items.toArray(),
      db.set_logs.toArray(),
      db.exercises.toArray(),
      db.plans.toArray(),
      db.rehab_logs.toArray(),
    ])
    const exMap = new Map(exercises.map((e) => [e.id, e]))
    return {
      entries: buildEntries({ sessions, items, logs, exercises: exMap }),
      exercises: exMap,
      plans: new Map(plans.map((p) => [p.id, p])),
      mobilityDates: alive(rehabLogs)
        .filter((l) => (l.mini ?? 0) > 0 || Object.values(l.stabi ?? {}).some(Boolean))
        .map((l) => l.datum),
    }
  }, [])
}

/** Dot / bar color per training type, as a CSS color. */
export const TYPE_COLOR: Record<PlanType, string> = {
  strength: 'var(--strength-ring)',
  cardio: 'var(--cardio-ring)',
  rehab: 'var(--mobility-ring)',
}

/** "2.760 kg", "12,4 t" */
export function formatKg(v: number) {
  return v >= 10_000 ? `${num(Math.round(v / 100) / 10)} t` : `${num(Math.round(v))} kg`
}

/** Long date with weekday: "Montag, 23. November". */
export function longDate(date: string) {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })
}

/** One line of numbers for a session in lists. */
export function entryStats(e: SessionEntry): string {
  if (e.session.plan_type === 'cardio') {
    const results = e.items.map((i) => i.item.result).filter(hasResult)
    if (results.length === 1) return formatResult(results[0] ?? EMPTY_RESULT)
    const parts = [e.minutes !== null && `${num(e.minutes)} min`, e.distance_km !== null && `${num(e.distance_km)} km`, `${e.sets} Abschnitte`]
    return parts.filter(Boolean).join(' · ')
  }
  return [`${e.sets} ${e.sets === 1 ? 'Satz' : 'Sätze'}`, e.volume > 0 && formatKg(e.volume), e.minutes !== null && `${e.minutes} min`]
    .filter(Boolean)
    .join(' · ')
}

