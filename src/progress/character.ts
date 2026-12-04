import type { RehabLog } from '../db/types.ts'
import { isWorkSet, type SessionEntry } from '../history/stats.ts'
import { addDays } from '../rehab/today.ts'

/**
 * Character attributes, pure parts. An estimate, not a measurement:
 * each attribute follows a fitness-fatigue model (Banister). Every day's training load
 * feeds a slow average ("fitness", CTL) and a fast one ("fatigue", ATL):
 *   CTL += (load − CTL) · (1 − e^(−1/τ))
 * The level is a saturating curve of fitness, so the first weeks count most and
 * a break slowly lowers it again:  level = 100 · (1 − e^(−CTL/k)).
 * k is chosen so that a solid routine lands around 70–85:
 *   Strength  load = hard sets per day (sets with more than 4 reps in reserve count half)
 *             4 × 18 sets a week → ~84
 *   Cardio    load = TRIMP (Banister): min × HRr × 0.64 · e^(1.92 · HRr), HRr from resting and max heart rate;
 *             without heart rate: min × RPE × 0.3 (RPE 4 if missing).  3 × 45 min Zone 2 → ~68
 *   Mobility  load = routine rounds + ½ per stabi exercise, reduced by pain (−5 % per pain point).
 *             daily routine + stabi → ~85
 *   Mental    load = meditation minutes.  10 min a day → ~75
 */

export type Attr = 'strength' | 'cardio' | 'mobility' | 'mental'
export const ATTRS: Attr[] = ['strength', 'cardio', 'mobility', 'mental']

export const ATTR_LABELS: Record<Attr, string> = {
  strength: 'Strength',
  cardio: 'Cardio',
  mobility: 'Mobility',
  mental: 'Mental',
}

const MODEL: Record<Attr, { tau: number; k: number }> = {
  strength: { tau: 42, k: 5.6 },
  cardio: { tau: 42, k: 20.6 },
  mobility: { tau: 28, k: 1.44 },
  mental: { tau: 28, k: 7.2 },
}
const FATIGUE_TAU = 7

export interface HrSettings {
  rest: number
  max: number
}
export const DEFAULT_HR: HrSettings = { rest: 60, max: 190 }

export interface ScoreInput {
  entries: SessionEntry[]
  rehabLogs: Pick<RehabLog, 'datum' | 'mini' | 'stabi' | 'schmerzRe' | 'schmerzLi' | 'deleted_at'>[]
  meditations: { date: string; minutes: number; deleted_at: string | null }[]
  hr: HrSettings
}

export type Form = 'frisch' | 'gut' | 'müde'

export interface AttrScore {
  /** 0–100, one decimal. */
  level: number
  /** Level change against 7 days ago, in points. */
  weekDelta: number
  /** Fatigue against fitness; null without recent training. */
  form: Form | null
  /** Last 7 days (incl. today): number of days with load and the summed amount (sets, minutes, rounds). */
  week: { days: number; amount: number }
  /** Levels of the last days, oldest first (for a sparkline). */
  series: { date: string; level: number }[]
}

export type Scores = Record<Attr, AttrScore>

/** Hard sets of a strength session. */
export function strengthLoad(e: SessionEntry): number {
  if (e.session.plan_type !== 'strength') return 0
  let n = 0
  for (const { logs } of e.items) for (const l of logs) if (isWorkSet(l)) n += l.rir != null && l.rir > 4 ? 0.5 : 1
  return n
}

/** Heart-rate reserve fraction, clamped to 0–1. */
const hrr = (hr: number, s: HrSettings) => Math.min(Math.max((hr - s.rest) / Math.max(s.max - s.rest, 1), 0), 1)

/** TRIMP of a cardio session (or a heart-rate-free estimate from RPE). */
export function cardioLoad(e: SessionEntry, hr: HrSettings): number {
  if (e.session.plan_type !== 'cardio') return 0
  const results = e.items.map((i) => i.item.result).filter((r) => r != null)
  let load = 0
  let minutesCovered = 0
  for (const r of results) {
    const min = r.duration_min
    if (!min) continue
    minutesCovered += min
    load += unitLoad(min, r.avg_hr, r.rpe, hr)
  }
  // No per-item duration: fall back to the session clock with the first known intensity.
  if (minutesCovered === 0 && e.minutes) {
    const r = results.find((x) => x.avg_hr != null || x.rpe != null)
    load = unitLoad(e.minutes, r?.avg_hr ?? null, r?.rpe ?? null, hr)
  }
  return load
}

function unitLoad(min: number, avgHr: number | null, rpe: number | null, hr: HrSettings) {
  if (avgHr != null && avgHr > 0) {
    const x = hrr(avgHr, hr)
    return min * x * 0.64 * Math.exp(1.92 * x)
  }
  return min * (rpe ?? 4) * 0.3
}

export function mobilityLoad(l: ScoreInput['rehabLogs'][number]): number {
  const stabi = Object.values(l.stabi ?? {}).filter(Boolean).length
  const raw = (l.mini ?? 0) + stabi * 0.5
  const pain = Math.max(l.schmerzRe ?? 0, l.schmerzLi ?? 0)
  return raw * Math.max(1 - pain / 20, 0.5)
}

type Loads = Record<Attr, Map<string, number>>

/** Daily load per attribute. `skipSession` leaves one session out (to measure its effect). */
export function dailyLoads(input: ScoreInput, skipSession?: string): Loads {
  const loads: Loads = { strength: new Map(), cardio: new Map(), mobility: new Map(), mental: new Map() }
  const add = (a: Attr, date: string, v: number) => v > 0 && loads[a].set(date, (loads[a].get(date) ?? 0) + v)
  for (const e of input.entries) {
    if (e.session.id === skipSession) continue
    add('strength', e.session.date, strengthLoad(e))
    add('cardio', e.session.date, cardioLoad(e, input.hr))
  }
  for (const l of input.rehabLogs) if (!l.deleted_at) add('mobility', l.datum, mobilityLoad(l))
  for (const m of input.meditations) if (!m.deleted_at) add('mental', m.date, m.minutes)
  return loads
}

const levelOf = (ctl: number, k: number) => Math.round(1000 * (1 - Math.exp(-ctl / k))) / 10

/** Runs the model over every day up to `until` and returns CTL/ATL per day from `from` on. */
function run(load: Map<string, number>, attr: Attr, until: string, from: string) {
  const { tau, k } = MODEL[attr]
  const a = 1 - Math.exp(-1 / tau)
  const b = 1 - Math.exp(-1 / FATIGUE_TAU)
  const dates = [...load.keys()].sort()
  const out: { date: string; level: number; ctl: number; atl: number }[] = []
  let ctl = 0
  let atl = 0
  const start = dates[0] && dates[0] < from ? dates[0] : from
  for (let d = start, n = 0; d <= until && n < 5000; d = addDays(d, 1), n++) {
    const x = load.get(d) ?? 0
    ctl += (x - ctl) * a
    atl += (x - atl) * b
    if (d >= from) out.push({ date: d, level: levelOf(ctl, k), ctl, atl })
  }
  return out
}

function formOf(ctl: number, atl: number): Form | null {
  if (ctl < 0.05 && atl < 0.05) return null
  const ratio = atl / Math.max(ctl, 1e-6)
  if (ratio > 1.5) return 'müde'
  if (ratio < 0.8) return 'frisch'
  return 'gut'
}

/** Levels as of `today`, with the change against a week ago and a 30-day series. */
export function computeScores(input: ScoreInput, today: string, seriesDays = 30): Scores {
  const loads = dailyLoads(input)
  const from = addDays(today, -Math.max(seriesDays - 1, 7))
  const weekFrom = addDays(today, -6)
  const out = {} as Scores
  for (const attr of ATTRS) {
    const days = run(loads[attr], attr, today, from)
    const now = days[days.length - 1]
    const weekAgo = days[days.length - 8]
    let wDays = 0
    let amount = 0
    for (const [d, v] of loads[attr]) {
      if (d < weekFrom || d > today) continue
      wDays++
      amount += attr === 'strength' || attr === 'mental' || attr === 'mobility' ? v : 0
    }
    if (attr === 'cardio') amount = cardioMinutes(input.entries, weekFrom, today)
    out[attr] = {
      level: now.level,
      weekDelta: Math.round((now.level - (weekAgo?.level ?? 0)) * 10) / 10,
      form: formOf(now.ctl, now.atl),
      week: { days: wDays, amount: Math.round(amount * 10) / 10 },
      series: days.slice(-seriesDays).map(({ date, level }) => ({ date, level })),
    }
  }
  return out
}

function cardioMinutes(entries: SessionEntry[], from: string, to: string) {
  let n = 0
  for (const e of entries) if (e.session.plan_type === 'cardio' && e.session.date >= from && e.session.date <= to) n += e.minutes ?? 0
  return n
}

/** Overall form for the headline: tired if Strength or Cardio is, fresh if every trained attribute is. */
export function overallForm(scores: Scores): Form | null {
  const forms = ATTRS.map((a) => scores[a].form).filter((f): f is Form => f !== null)
  if (forms.length === 0) return null
  if (scores.strength.form === 'müde' || scores.cardio.form === 'müde') return 'müde'
  if (forms.every((f) => f === 'frisch')) return 'frisch'
  return 'gut'
}

/**
 * What one session added: the levels on its day with and without it, in points.
 * Only attributes the session touched are returned.
 */
export function sessionGain(input: ScoreInput, sessionId: string): Partial<Record<Attr, number>> {
  const entry = input.entries.find((e) => e.session.id === sessionId)
  if (!entry) return {}
  const day = entry.session.date
  const withIt = dailyLoads(input)
  const without = dailyLoads(input, sessionId)
  const out: Partial<Record<Attr, number>> = {}
  for (const attr of ['strength', 'cardio'] as const) {
    if ((withIt[attr].get(day) ?? 0) === (without[attr].get(day) ?? 0)) continue
    const a = run(withIt[attr], attr, day, day)[0].level
    const b = run(without[attr], attr, day, day)[0].level
    out[attr] = Math.round((a - b) * 10) / 10
  }
  return out
}

/** Days in a row with at least one meditation, ending today (or yesterday, the day is not over). */
export function meditationStreak(dates: string[], today: string): number {
  const set = new Set(dates)
  let d = set.has(today) ? today : addDays(today, -1)
  let n = 0
  while (set.has(d) && n < 10_000) {
    n++
    d = addDays(d, -1)
  }
  return n
}

/** "+1,2", "−0,4", "± 0" */
export function formatDelta(v: number): string {
  if (Math.abs(v) < 0.05) return '± 0'
  const s = Math.abs(v).toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
  return `${v > 0 ? '+' : '−'}${s}`
}

