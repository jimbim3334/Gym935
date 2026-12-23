import type { PastSession } from './progression.ts'

/**
 * Guards against progressing too fast.
 *
 * Weight and reps are compared as one number, load = weight × (1 + reps / 30) (Epley, as performed). So 12 kg × 8
 * after 10 kg × 15 is a small step, 12 kg × 15 is a big one.
 *
 * There is no proven injury threshold for lifting. The limits are rules of thumb:
 * - 5 % per week: the upper end of the 3–5 % attributed to Andy Galpin.
 * - 10 %: the upper end of the 2–10 % load step in the 2009 ACSM position stand.
 * The reference is the best set of the last weeks, not just the last session, so an easy week does not lower the bar.
 */
export const WEEKLY_LIMIT = 0.05
export const HARD_LIMIT = 0.1

/** Sessions younger than this belong to the current week and do not raise the reference yet. */
const WEEK_DAYS = 6
const WINDOW_DAYS = 35
/** After this many days without the exercise, the first session back repeats the old load. */
export const BREAK_DAYS = 28

export interface RefSet {
  weight: number
  reps: number
}

export interface Reference {
  best: RefSet
  /** Every set done so far in the window, incl. this week. Repeating one of them is never a jump. */
  done: RefSet[]
}

export interface GuardOptions {
  /** Body weight or assistance is not part of the logged number: only reps at the same weight are comparable. */
  repsOnly?: boolean
}

export const loadScore = (s: RefSet) => s.weight * (1 + s.reps / 30)

export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000)

const bestOf = (sets: RefSet[]) => sets.reduce<RefSet | null>((a, b) => (a && loadScore(a) >= loadScore(b) ? a : b), null)

const setsOf = (sessions: PastSession[]): RefSet[] =>
  sessions.flatMap((s) =>
    s.sets.filter((x) => x.set_type !== 'warmup' && x.weight_kg && x.reps).map((x) => ({ weight: x.weight_kg!, reps: x.reps! })),
  )

/** History newest first; `today` is the date of the session being logged. */
export function referenceFor(history: PastSession[], today: string): Reference | null {
  const inWindow = history.filter((s) => daysBetween(s.date, today) <= WINDOW_DAYS)
  const recent = inWindow.length ? inWindow : history.slice(0, 1)
  const done = setsOf(recent)
  const best = bestOf(setsOf(recent.filter((s) => daysBetween(s.date, today) >= WEEK_DAYS))) ?? bestOf(done)
  return best && { best, done }
}

export interface JumpCheck {
  level: 'fast' | 'spike'
  percent: number
  best: RefSet
}

/** Is this set a big jump compared with the last weeks? null = fine or nothing to compare with. */
export function checkJump(set: { weight: number | null; reps: number | null }, history: PastSession[], today: string, opts: GuardOptions = {}): JumpCheck | null {
  if (!set.reps) return null
  let next: RefSet
  let past = history
  if (opts.repsOnly) {
    // Same (extra) weight only, compared by reps.
    const w = set.weight ?? 0
    next = { weight: 1, reps: set.reps }
    past = history
      .map((s) => ({ ...s, sets: s.sets.filter((x) => (x.weight_kg ?? 0) === w).map((x) => ({ ...x, weight_kg: 1 })) }))
      .filter((s) => s.sets.length > 0)
  } else {
    if (!set.weight) return null
    next = { weight: set.weight, reps: set.reps }
  }
  const ref = referenceFor(past, today)
  if (!ref) return null
  // One more rep than already done is the smallest step there is.
  if (ref.done.some((d) => d.weight >= next.weight && d.reps >= next.reps - 1)) return null
  if (ref.done.some((d) => loadScore(d) >= loadScore(next))) return null
  const change = loadScore(next) / loadScore(ref.best) - 1
  if (change <= WEEKLY_LIMIT + 1e-9) return null
  return { level: change > HARD_LIMIT + 1e-9 ? 'spike' : 'fast', percent: Math.round(change * 100), best: opts.repsOnly ? { weight: set.weight ?? 0, reps: ref.best.reps } : ref.best }
}

/** Heaviest weight for these reps within the weekly limit; never below what was already done for as many reps. */
export function maxWeight(ref: Reference, reps: number, step: number): number {
  const raw = (loadScore(ref.best) * (1 + WEEKLY_LIMIT)) / (1 + reps / 30)
  const rounded = step > 0 ? Math.floor(raw / step + 1e-9) * step : raw
  const proven = ref.done.filter((d) => d.reps >= reps).map((d) => d.weight)
  return Math.round(Math.max(rounded, ...proven) * 100) / 100
}
