import 'fake-indexeddb/auto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { TrainingDB } from '../db/db.ts'
import type { SetLog } from '../db/types.ts'
import { commitImport } from '../plan/importPlan.ts'
import type { CardioItemData } from '../plan/schema.ts'
import { validatePlanText } from '../plan/validate.ts'
import {
  derivedResult,
  expandCardio,
  finalResult,
  plannedMinutes,
  resultGhost,
  timerPosition,
  timerSegments,
  upcomingEnds,
  type TimerState,
} from './cardio.ts'
import { finishCardioSession, lastCardio, logCardioRow, saveCardioResult, startSession, weekProgress } from './session.ts'

const fourByFour: CardioItemData = {
  modality: 'bike',
  name: '4×4',
  warmup_min: 10,
  intervals: [
    {
      repeats: 4,
      work: { duration_sec: 240, intensity: { hr_zone: 4, rpe: '8-9' } },
      recover: { duration_sec: 180, intensity: { hr_zone: 1 } },
    },
  ],
  cooldown_min: 10,
}

const zone2: CardioItemData = { modality: 'bike', name: 'Zone 2', duration_min: 30, intensity: { hr_zone: 2 } }

const log = (set_index: number, duration_sec: number | null, distance_km: number | null = null) =>
  ({ set_index, duration_sec, distance_km }) as SetLog

describe('cardio rows', () => {
  it('expands warm-up, every repetition and cool-down; no recovery after the last repetition', () => {
    const rows = expandCardio(fourByFour)
    expect(rows.map((r) => r.label)).toEqual(['Aufwärmen', 'Intervall 1/4', 'Intervall 2/4', 'Intervall 3/4', 'Intervall 4/4', 'Cool-down'])
    expect(rows.map((r) => r.index)).toEqual([0, 1, 2, 3, 4, 5])
    expect(rows[1].recover?.duration_sec).toBe(180)
    expect(rows[4].recover).toBeNull()
    expect(plannedMinutes(fourByFour)).toBe(10 + 16 + 9 + 10)
  })

  it('turns a steady unit into one main row', () => {
    const rows = expandCardio(zone2)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ kind: 'main', seconds: 1800, meters: null })
    expect(plannedMinutes(zone2)).toBe(30)
    // Distance only: open-ended, no planned minutes.
    expect(plannedMinutes({ modality: 'run', warmup_min: 10, distance_km: 5 })).toBeNull()
  })

  it('derives the result from checked rows, typed values win', () => {
    const logs = [log(0, 600), log(1, 240), log(2, 240)]
    // Recovery between rep 1 and 2 counts, the one after rep 2 not (rep 3 open).
    expect(derivedResult(fourByFour, logs).duration_min).toBe(Math.round((600 + 240 + 180 + 240) / 60))
    expect(resultGhost(fourByFour, []).duration_min).toBe(45)
    expect(finalResult(fourByFour, [], null)).toEqual({ duration_min: null, distance_km: null, avg_hr: null, rpe: null })
    expect(finalResult(zone2, [log(0, 1800)], { duration_min: 32, distance_km: null, avg_hr: 138, rpe: 4 })).toEqual({
      duration_min: 32,
      distance_km: null,
      avg_hr: 138,
      rpe: 4,
    })
  })
})

describe('interval timer', () => {
  const rows = expandCardio(fourByFour)
  const segments = timerSegments(rows, 0)
  const state: TimerState = { sessionId: 's', itemId: 'i', segments, index: 0, startedAt: 0 }

  it('chains work and recovery segments', () => {
    expect(segments.map((s) => s.label).slice(0, 4)).toEqual(['Aufwärmen', 'Intervall 1/4', 'Erholung', 'Intervall 2/4'])
    expect(segments).toHaveLength(6 + 3)
  })

  it('walks forward by time and reports finished rows', () => {
    const t = (sec: number) => sec * 1000
    expect(timerPosition(state, t(599))).toMatchObject({ index: 0, endsAt: t(600), finishedRows: [] })
    const pos = timerPosition(state, t(600 + 240 + 10))
    expect(pos.index).toBe(2)
    expect(pos.segmentStart).toBe(t(840))
    expect(pos.finishedRows).toEqual([
      { row: 0, seconds: 600 },
      { row: 1, seconds: 240 },
    ])
    const end = timerPosition(state, t(100000))
    expect(end.index).toBe(segments.length)
    expect(end.finishedRows.map((f) => f.row)).toEqual([0, 1, 2, 3, 4, 5])
    expect(upcomingEnds(state, 0)).toHaveLength(segments.length)
  })

  it('stops at open-ended segments', () => {
    const open = timerSegments(expandCardio({ modality: 'run', warmup_min: 10, distance_km: 5, cooldown_min: 5 }), 0)
    const s: TimerState = { ...state, segments: open }
    const pos = timerPosition(s, 10 * 60 * 1000 + 3_600_000)
    expect(pos.index).toBe(1)
    expect(pos.endsAt).toBeNull()
    expect(upcomingEnds(s, 0)).toEqual([600_000])
  })
})

describe('cardio sessions', () => {
  it('logs rows, fills the result on finish, backdates and advances the week', async () => {
    const db = new TrainingDB(`test-${Math.random()}`)
    const res = validatePlanText(readFileSync(new URL('../../docs/examples/cardio.json', import.meta.url), 'utf8'))
    if (!res.ok) throw new Error('invalid example')
    const plan = await commitImport(db, { plan: res.plan, refs: [], resolved: new Map(), decisions: new Map(), activate: true })
    const [easy, intervals] = plan.data.weeks[0].days

    const s1 = await startSession(db, plan, 1, easy)
    const [item1] = await db.session_items.where('session_id').equals(s1).toArray()
    expect(item1.exercise_id).toBeNull()
    await logCardioRow(db, { item: item1, row: expandCardio(item1.planned as CardioItemData)[0] })
    await saveCardioResult(db, item1, { duration_min: null, distance_km: 5.8, avg_hr: 141, rpe: 3 })
    await finishCardioSession(db, s1, 'locker', { date: '2026-11-23' })
    expect(await db.sessions.get(s1)).toMatchObject({ date: '2026-11-23', notes: 'locker' })
    expect((await db.session_items.get(item1.id))?.result).toEqual({ duration_min: 35, distance_km: 5.8, avg_hr: 141, rpe: 3 })

    const s2 = await startSession(db, plan, 1, intervals)
    const [item2] = await db.session_items.where('session_id').equals(s2).toArray()
    const rows = expandCardio(item2.planned as CardioItemData)
    for (const row of rows) await logCardioRow(db, { item: item2, row })
    expect(await db.set_logs.where('session_id').equals(s2).count()).toBe(rows.length)
    const finished = await finishCardioSession(db, s2)
    expect(finished.advancedTo).toBe(2)
    expect((await db.session_items.get(item2.id))?.result?.duration_min).toBe(10 + 15 + 8 + 5)

    const fresh = (await db.plans.get(plan.id))!
    expect(weekProgress(fresh, await db.sessions.toArray()).week.week).toBe(2)
    expect(await lastCardio(db, item1.planned as CardioItemData, 'none')).toMatchObject({ date: '2026-11-23', done: 1 })
  })
})
