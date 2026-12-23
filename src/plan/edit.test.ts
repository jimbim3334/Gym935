import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { TrainingDB } from '../db/db.ts'
import type { DayData } from './days.ts'
import {
  addWeek,
  applyDay,
  changedWeeks,
  createPlan,
  editPlan,
  itemDraft,
  moveDay,
  PlanEditError,
  removeDay,
  removeLastWeek,
  toDraft,
  toggleSuperset,
  type DayDraft,
  type Scope,
} from './edit.ts'
import type { CardioItemData, ExerciseItemData, PlanData, SetGroupData } from './schema.ts'

const ex = (id: string, sets: Partial<SetGroupData>[], extra: Partial<ExerciseItemData> = {}) =>
  ({ exercise: id, exercise_id: id, sets: sets.map((s) => ({ count: 3, type: 'working', reps: '8-12', ...s })), ...extra }) as ExerciseItemData
const day = (key: string, items: unknown[]) => ({ key, name: key, items }) as unknown as DayData

/** Week 1–2 alike, week 3 harder with an extra exercise, week 4 deload. */
const plan = (): PlanData =>
  ({
    format_version: 1,
    type: 'strength',
    name: 'Test',
    duration_weeks: 4,
    days_per_week: 2,
    weeks: [
      { week: 1, deload: false, days: [day('a', [ex('bench', [{ rir: 3 }]), ex('row', [{ rir: 3 }])]), day('b', [ex('squat', [{}])])] },
      { week: 2, deload: false, days: [day('a', [ex('bench', [{ rir: 3 }]), ex('row', [{ rir: 3 }])]), day('b', [ex('squat', [{}])])] },
      { week: 3, deload: false, days: [day('a', [ex('bench', [{ rir: 1, count: 4 }]), ex('curl', [{}]), ex('row', [{ rir: 1 }])]), day('b', [ex('squat', [{}])])] },
      { week: 4, deload: true, days: [day('a', [ex('bench', [{ rir: 4, count: 2 }])])] },
    ],
  }) as unknown as PlanData

const dayOf = (p: PlanData, week: number, key = 'a') => p.weeks.find((w) => w.week === week)!.days.find((d) => d.key === key)! as DayData
const items = (p: PlanData, week: number, key = 'a') => dayOf(p, week, key).items as ExerciseItemData[]
const ids = (p: PlanData, week: number, key = 'a') => items(p, week, key).map((i) => i.exercise_id)

const edit = (p: PlanData, change: (d: DayDraft) => void, scope: Scope = 'all', week = 1) => {
  const before = dayOf(p, week)
  const draft = structuredClone(toDraft(before))
  change(draft)
  return applyDay(p, { week, key: 'a', before, draft, scope })
}
const set = (d: DayDraft, item: number, patch: Partial<SetGroupData>, part = 0) =>
  (d.items[item].parts[part].value = { ...d.items[item].parts[part].value, ...patch } as SetGroupData)

describe('applyDay', () => {
  it('changes a value only where it was planned the same', () => {
    const p = edit(plan(), (d) => set(d, 0, { rir: 2, reps: '6-8' }))
    expect([1, 2, 3, 4].map((w) => items(p, w)[0].sets[0].rir)).toEqual([2, 2, 1, 4])
    expect([1, 2, 3, 4].map((w) => items(p, w)[0].sets[0].reps)).toEqual(['6-8', '6-8', '6-8', '6-8'])
    expect([1, 2, 3, 4].map((w) => items(p, w)[0].sets[0].count)).toEqual([3, 3, 4, 2])
  })

  it('respects the scope', () => {
    expect(changedWeeks(plan(), edit(plan(), (d) => set(d, 0, { reps: 5 }), 'week', 2))).toEqual([2])
    expect(changedWeeks(plan(), edit(plan(), (d) => set(d, 0, { reps: 5 }), 'following', 2))).toEqual([2, 3, 4])
    expect(changedWeeks(plan(), edit(plan(), (d) => set(d, 0, { reps: 5 }), 'all', 2))).toEqual([1, 2, 3, 4])
    expect(changedWeeks(plan(), edit(plan(), () => {}))).toEqual([])
  })

  it('swaps an exercise everywhere and keeps the sets of each week', () => {
    const p = edit(plan(), (d) => (d.items[0].value = { ...d.items[0].value, exercise: 'dip', exercise_id: 'dip' } as ExerciseItemData))
    expect([1, 3, 4].map((w) => ids(p, w)[0])).toEqual(['dip', 'dip', 'dip'])
    expect(items(p, 3)[0].sets[0]).toMatchObject({ count: 4, rir: 1 })
  })

  it('adds, removes and reorders, keeping exercises only other weeks have', () => {
    const p = edit(plan(), (d) => {
      d.items = [d.items[1], itemDraft(ex('fly', [{}]), null), d.items[0]]
    })
    expect(ids(p, 1)).toEqual(['row', 'fly', 'bench'])
    expect(ids(p, 3)).toEqual(['row', 'fly', 'bench', 'curl'])
    expect(ids(p, 4)).toEqual(['fly', 'bench'])

    const removed = edit(plan(), (d) => d.items.shift())
    expect(ids(removed, 3)).toEqual(['curl', 'row'])
    // Would leave the day empty: that week stays as it was.
    expect(ids(removed, 4)).toEqual(['bench'])
  })

  it('adds and removes set groups', () => {
    const p = edit(plan(), (d) => d.items[0].parts.unshift({ uid: 'x', origin: null, value: { count: 1, type: 'warmup', reps: 5 } as SetGroupData }))
    expect(items(p, 3)[0].sets.map((s) => [s.type, s.count])).toEqual([['warmup', 1], ['working', 4]])
  })

  it('never leaves both reps and seconds on a set', () => {
    const p = plan()
    items(p, 3)[0].sets[0].reps = '5-6'
    const q = edit(p, (d) => (d.items[0].parts[0].value = { count: 3, type: 'working', hold_seconds: 30, rir: 3 } as SetGroupData))
    expect(items(q, 3)[0].sets[0]).toEqual({ count: 4, type: 'working', hold_seconds: 30, rir: 1 })
  })

  it('replaces a load as one unit', () => {
    const p = plan()
    items(p, 1)[0].sets[0].load = { type: 'kg', kg: 80 }
    items(p, 2)[0].sets[0].load = { type: 'relative', change_kg: 2.5, reference: 'last_week' }
    items(p, 3)[0].sets[0].load = { type: 'kg', kg: 80 }
    const q = edit(p, (d) => set(d, 0, { load: { type: 'percent_1rm', percent: 75 } }))
    expect(items(q, 2)[0].sets[0].load).toEqual({ type: 'relative', change_kg: 2.5, reference: 'last_week' })
    expect(items(q, 3)[0].sets[0].load).toEqual({ type: 'percent_1rm', percent: 75 })
  })

  it('keeps changes that arrived meanwhile from another device', () => {
    const before = dayOf(plan(), 1)
    const draft = structuredClone(toDraft(before))
    set(draft, 0, { reps: 5 })
    const synced = plan()
    items(synced, 1)[1].sets[0].rir = 0
    const p = applyDay(synced, { week: 1, key: 'a', before, draft, scope: 'week' })
    expect(items(p, 1)[0].sets[0].reps).toBe(5)
    expect(items(p, 1)[1].sets[0].rir).toBe(0)
  })

  it('adds a new day with a free key', () => {
    const p = applyDay(plan(), { week: 2, key: null, before: null, draft: { name: 'A', items: [itemDraft(ex('fly', [{}]), null)] }, scope: 'following' })
    expect(p.weeks.map((w) => w.days.map((d) => d.key).join())).toEqual(['a,b', 'a,b,a-2', 'a,b,a-2', 'a,a-2'])
  })

  it('merges cardio progressions', () => {
    const run = (min: number): CardioItemData => ({ modality: 'run', duration_min: min, intensity: { hr_zone: 2 }, intervals: [{ repeats: 4, work: { duration_sec: min * 6 } }] }) as CardioItemData
    const p = { ...plan(), type: 'cardio', duration_weeks: 2, weeks: [30, 40].map((m, i) => ({ week: i + 1, deload: false, days: [day('a', [run(m)])] })) } as unknown as PlanData
    const q = edit(p, (d) => {
      d.items[0].value = { ...(d.items[0].value as CardioItemData), duration_min: 35, intensity: { hr_zone: 3 } }
      d.items[0].parts[0].value = { repeats: 5, work: { duration_sec: 200 } }
    })
    expect((dayOf(q, 2).items as CardioItemData[])[0]).toEqual({ modality: 'run', duration_min: 40, intensity: { hr_zone: 3 }, intervals: [{ repeats: 5, work: { duration_sec: 240 } }] })
  })
})

describe('weeks and days', () => {
  it('appends a copy of the last regular week and removes it again', () => {
    const p = addWeek(plan())
    expect(p.weeks.at(-1)).toMatchObject({ week: 5, deload: false })
    expect(ids(p, 5)).toEqual(['bench', 'curl', 'row'])
    expect(removeLastWeek(p).weeks).toHaveLength(4)
  })

  it('moves and removes days, but never the last one', () => {
    expect(moveDay(plan(), 2, 'b', -1).weeks.map((w) => w.days.map((d) => d.key).join())).toEqual(['a,b', 'b,a', 'b,a', 'a'])
    expect(removeDay(plan(), 1, 'a', 'all').weeks.map((w) => w.days.map((d) => d.key).join())).toEqual(['b', 'b', 'b', 'a'])
  })

  it('links and separates supersets', () => {
    const draft = ['x', 'y', 'z'].map((id, i) => itemDraft(ex(id, [{}]), i))
    const labels = (l: typeof draft) => l.map((d) => (d.value as ExerciseItemData).superset ?? '-').join('')
    const two = toggleSuperset(draft, 0)
    expect(labels(two)).toBe('AA-')
    const three = toggleSuperset(two, 1)
    expect(labels(three)).toBe('AAA')
    expect(labels(toggleSuperset(three, 0))).toBe('-BB')
    expect(labels(toggleSuperset(two, 0))).toBe('---')
  })
})

describe('stored plans', () => {
  let db: TrainingDB
  beforeEach(() => {
    db = new TrainingDB(`edit-${Math.random()}`)
  })
  const create = (name = 'Neu') =>
    createPlan(db, { type: 'strength', name, weeks: 3, activate: true, day: { name: 'Tag A', items: [itemDraft(ex('bench', [{}]), null)] } })

  it('creates a plan, replaces the active one and queues it for sync', async () => {
    const first = await create()
    const second = await create()
    expect(second).toMatchObject({ version: 2, is_active: true, source: 'editor' })
    expect((await db.plans.get(first.id))!.is_active).toBe(false)
    expect(second.data).toMatchObject({ duration_weeks: 3, days_per_week: 1 })
    expect(await db.sync_queue.count()).toBeGreaterThan(0)
  })

  it('edits in place and keeps the current week inside the plan', async () => {
    const p = await create()
    await db.plans.update(p.id, { current_week: 3 })
    await editPlan(db, p.id, (d) => removeLastWeek({ ...d, name: 'Anders' }))
    expect(await db.plans.get(p.id)).toMatchObject({ id: p.id, name: 'Anders', version: 1, current_week: 2, data: { duration_weeks: 2 } })
  })

  it('rejects invalid values and stores nothing', async () => {
    const p = await create()
    const before = dayOf(p.data, 1, 'tag-a')
    const draft = structuredClone(toDraft(before))
    set(draft, 0, { reps: '12-8' })
    const change = (d: PlanData) => applyDay(d, { week: 1, key: 'tag-a', before, draft, scope: 'all' })
    await expect(editPlan(db, p.id, change)).rejects.toThrow(PlanEditError)
    expect((await db.plans.get(p.id))!.data).toEqual(p.data)
  })
})
