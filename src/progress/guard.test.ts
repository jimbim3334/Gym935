import { describe, expect, it } from 'vitest'
import type { Exercise, SessionItem, SetLog } from '../db/types.ts'
import type { SetGroupData } from '../plan/schema.ts'
import { buildItemModel } from '../session/model.ts'
import { checkJump, maxWeight, referenceFor } from './guard.ts'
import { recommend, type PastSession } from './progression.ts'

const TODAY = '2026-12-23'
const past = (date: string, ...sets: [number | null, number, number?][]): PastSession => ({
  session_id: date,
  date,
  plan_id: 'p',
  week: 1,
  sets: sets.map(([weight_kg, reps, rir]) => ({ weight_kg, reps, rir: rir ?? null, set_type: 'working', target: null })),
})
const check = (weight: number | null, reps: number, history: PastSession[], repsOnly = false) => checkJump({ weight, reps }, history, TODAY, { repsOnly })

describe('checkJump', () => {
  const week = [past('2026-12-16', [80, 8], [80, 8])]

  it('grades a jump by weight and reps together', () => {
    expect(check(82.5, 8, week)).toBeNull()
    expect(check(85, 8, week)).toMatchObject({ level: 'fast', percent: 6 })
    expect(check(92.5, 8, week)).toMatchObject({ level: 'spike', percent: 16, best: { weight: 80, reps: 8 } })
    expect(check(80, 13, week)).toMatchObject({ level: 'spike' })
  })

  it('accepts more weight for fewer reps, and one more rep', () => {
    expect(check(12, 8, [past('2026-12-16', [10, 15])])).toBeNull()
    expect(check(12, 15, [past('2026-12-16', [10, 15])])).toMatchObject({ level: 'spike', percent: 20 })
    expect(check(140, 2, [past('2026-12-16', [140, 1])])).toBeNull()
  })

  it('compares with the best of the last weeks, not with an easy week', () => {
    expect(check(100, 8, [past('2026-12-16', [80, 8]), past('2026-12-09', [100, 8])])).toBeNull()
    // Too old to count.
    expect(check(100, 8, [past('2026-12-16', [80, 8]), past('2026-10-01', [100, 8])])).toMatchObject({ level: 'spike' })
  })

  it('counts several sessions of one week as one step, but allows repeating', () => {
    const history = [past('2026-12-21', [84, 8]), past('2026-12-15', [80, 8])]
    expect(check(84, 8, history)).toBeNull()
    expect(check(88, 8, history)).toMatchObject({ level: 'fast', percent: 10 })
  })

  it('compares only reps at the same weight for body weight and assistance', () => {
    const history = [past('2026-12-16', [null, 8])]
    expect(check(null, 9, history, true)).toBeNull()
    expect(check(null, 14, history, true)).toMatchObject({ level: 'spike', best: { weight: 0, reps: 8 } })
    expect(check(10, 6, history, true)).toBeNull()
  })

  it('says nothing without history', () => {
    expect(check(80, 8, [])).toBeNull()
    expect(check(80, 8, [past('2026-12-16', [null, 8])])).toBeNull()
  })

  it('gives the heaviest weight within the limit', () => {
    expect(maxWeight(referenceFor(week, TODAY)!, 8, 2.5)).toBe(82.5)
    expect(maxWeight(referenceFor([past('2026-12-16', [10, 12])], TODAY)!, 12, 2)).toBe(10)
  })
})

describe('suggestions stay within the limit', () => {
  const group = (reps: string, extra = {}) => ({ count: 3, type: 'working', reps, rir: 2, ...extra }) as SetGroupData
  const dumbbell = { mechanic: 'isolation' as const, increment: 2 }
  const rec = (g: SetGroupData, history: PastSession[], exercise: Parameters<typeof recommend>[0]['exercise'] = dumbbell) =>
    recommend({ group: g, exercise, history, today: TODAY })

  it('collects reps first when the next dumbbell is a big step', () => {
    expect(rec(group('10-12'), [past('2026-12-16', [4, 12, 2], [4, 12, 2])])).toMatchObject({ kind: 'hold', weight: 4, reps: 13 })
    // Far enough above the range: take the step, it will not get smaller.
    expect(rec(group('10-12'), [past('2026-12-16', [4, 17, 2])])).toMatchObject({ kind: 'increase', weight: 6 })
    expect(rec(group('8-12'), [past('2026-12-16', [20, 12, 2])])).toMatchObject({ kind: 'increase', weight: 22 })
  })

  it('takes one step instead of two when two would be too much', () => {
    const compound = { mechanic: 'compound' as const, increment: 2.5 }
    expect(rec(group('6-8'), [past('2026-12-16', [20, 8, 5])], compound)).toMatchObject({ kind: 'increase', weight: 22.5 })
    expect(rec(group('6-8'), [past('2026-12-16', [100, 8, 5])], compound)).toMatchObject({ kind: 'increase', weight: 105 })
  })

  it('does not increase right after a long break', () => {
    expect(rec(group('8-12'), [past('2026-11-01', [20, 12, 2])])).toMatchObject({ kind: 'hold', weight: 20, reps: 8 })
  })
})

describe('logging', () => {
  const model = (history: PastSession[], logs: Partial<SetLog>[], load?: object) =>
    buildItemModel({
      item: { id: 'i', planned: { exercise: 'x', sets: [{ count: 3, type: 'working', reps: '6-8', rir: 2, ...(load && { load }) }] } } as unknown as SessionItem,
      exercise: { mechanic: 'compound', load_increment_kg: 2.5, equipment: 'barbell' } as Exercise,
      logs: logs.map((l, set_index) => ({ session_item_id: 'i', set_index, set_type: 'working', ...l })) as SetLog[],
      history,
      planId: 'p',
      week: 2,
      deload: false,
      today: TODAY,
    })
  const history = [past('2026-12-16', [80, 7, 2], [80, 7, 2])]

  it('steers back after a set that was a big jump', () => {
    const m = model(history, [{ weight_kg: 95, reps: 8, rir: 2 }])
    expect(m.jump(m.rows[0], 95, 8)).toMatchObject({ level: 'spike' })
    expect(m.advice).toMatchObject({ tone: 'down', weight: 82.5 })
    expect(m.rows[1].ghost.weight).toBe(82.5)
  })

  it('never warns about its own suggestion', () => {
    const m = model([past('2026-12-16', [4, 13, 2])], [])
    const { weight, reps } = m.rows[0].ghost
    expect(m.jump(m.rows[0], weight, reps)).toBeNull()
  })

  it('follows a planned load but points out a big jump', () => {
    const m = model(history, [], { type: 'kg', kg: 95 })
    expect(m.rec).toMatchObject({ weight: 95 })
    expect(m.rec!.reason).toContain('Achtung, +')
  })
})
