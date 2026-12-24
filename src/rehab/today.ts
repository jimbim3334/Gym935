import type { Ampel, MiniExercise, RehabLogData, RehabPlanData, StabiExercise, Tagestyp } from './schema.ts'

type LogLike = Pick<RehabLogData, 'datum' | 'ampel' | 'mini' | 'stabi' | 'tagestyp'>

/** Local calendar date as YYYY-MM-DD. */
export function isoDate(d = new Date()) {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

export function addDays(datum: string, days: number) {
  const [y, m, d] = datum.split('-').map(Number)
  return isoDate(new Date(y, m - 1, d + days))
}

/** Whole days from a to b (b later → positive). */
export function daysBetween(a: string, b: string) {
  const [ya, ma, da] = a.split('-').map(Number)
  const [yb, mb, db] = b.split('-').map(Number)
  return Math.round((Date.UTC(yb, mb - 1, db) - Date.UTC(ya, ma - 1, da)) / 86_400_000)
}

/** Monday of the week that contains the date. */
export function weekStart(datum: string) {
  const [y, m, d] = datum.split('-').map(Number)
  const wd = (new Date(y, m - 1, d).getDay() + 6) % 7
  return addDays(datum, -wd)
}

/**
 * Green days in a row, counted back from today. If today has no traffic light yet, the count
 * starts yesterday (the day is not over). A day without check-in ends the streak.
 */
export function greenStreak(logs: LogLike[], today: string) {
  const byDate = new Map(logs.map((l) => [l.datum, l]))
  let day = byDate.get(today)?.ampel ? today : addDays(today, -1)
  let n = 0
  while (byDate.get(day)?.ampel === 'gruen') {
    n++
    day = addDays(day, -1)
  }
  return n
}

/** Training cycle (week) counted from the program start: 1 = first week. 0 before the start. */
export function cycleOf(plan: Pick<RehabPlanData, 'phase'>, today: string) {
  const d = daysBetween(plan.phase.programmStart, today)
  return d < 0 ? 0 : Math.floor(d / 7) + 1
}

/** Shoot day or the day before one: no stabi block, no upper body. */
export const isRestrictedDay = (tagestyp: readonly Tagestyp[] | undefined) =>
  !!tagestyp && (tagestyp.includes('dreh') || tagestyp.includes('vortag'))

/** Stabi block dosage for today: yellow → one set less per exercise (min 1). */
export function stabiSets(ex: StabiExercise, ampel: Ampel | null | undefined) {
  return ampel === 'gelb' ? Math.max(1, ex.saetze - 1) : ex.saetze
}

export function describeStabi(ex: StabiExercise, sets: number) {
  const amount = ex.wdh ? `${sets} × ${ex.wdh}` : ex.halten ? `${sets} × ${ex.halten}` : `${sets} Sätze`
  const extra = [ex.wdh && ex.halten ? `halten ${ex.halten}` : null, ex.intensitaet || null].filter(Boolean)
  return [amount, ...extra].join(' · ')
}

/**
 * The mini routine's own exercise list for today, or null when the plan has none and
 * bws/aktivWechsel apply. On red days only exercises marked for them are left.
 */
export function miniUebungen(plan: Pick<RehabPlanData, 'miniRoutine'>, ampel: Ampel | null | undefined): MiniExercise[] | null {
  const list = plan.miniRoutine.uebungen
  if (!list?.length) return null
  return ampel === 'rot' ? list.filter((u) => u.beiRot === true) : list
}

/**
 * Which active exercise follows the thoracic extension next: alternates with every
 * mini routine done, across days.
 */
export function nextAktivWechsel(plan: Pick<RehabPlanData, 'miniRoutine'>, logs: LogLike[]) {
  const list = plan.miniRoutine.aktivWechsel
  if (list.length === 0) return null
  const done = logs.reduce((n, l) => n + (l.mini ?? 0), 0)
  return list[done % list.length]
}

/** Days this week (Mon–Sun) on which at least one stabi exercise was ticked. */
export function stabiDaysThisWeek(logs: LogLike[], today: string) {
  const start = weekStart(today)
  return logs.filter((l) => l.datum >= start && l.datum <= today && Object.values(l.stabi ?? {}).some(Boolean)).length
}

/** Last days' traffic lights, newest first (null = no check-in). */
export function recentAmpel(logs: LogLike[], today: string, days: number): (Ampel | null)[] {
  const byDate = new Map(logs.map((l) => [l.datum, l.ampel ?? null]))
  return Array.from({ length: days }, (_, i) => byDate.get(addDays(today, -i)) ?? null)
}
