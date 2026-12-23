import type { TrainingDB } from '../db/db.ts'
import { newId, putRows } from '../db/mutate.ts'
import type { Plan } from '../db/types.ts'
import { slugify } from '../catalog/seed.ts'
import type { DayData } from './days.ts'
import { insertPlan } from './importPlan.ts'
import type { CardioItemData, ExerciseItemData, PlanData, PlanType, SetGroupData, WeekData } from './schema.ts'
import { validatePlanObject, type PlanMessage } from './validate.ts'

/**
 * In-app plan editing. A day is edited as a draft; saving applies the difference to one or more weeks.
 *
 * Weeks usually differ on purpose (more sets, lower RIR, deload). So other weeks get a three-way merge: a value is
 * only changed where it was the same as in the edited week. Exercises are matched by id, not by position.
 */

export type Scope = 'week' | 'following' | 'all'

export type PlanItem = ExerciseItemData | CardioItemData
/** A set group (strength) or an interval block (cardio). */
export type IntervalData = NonNullable<CardioItemData['intervals']>[number]
export type PlanPart = SetGroupData | IntervalData

/** A list entry that remembers where it was before editing (null = new). */
export interface Entry<T> {
  uid: string
  origin: number | null
  value: T
}
export interface ItemDraft extends Entry<PlanItem> {
  /** The item's sets or intervals; `value` holds everything else. */
  parts: Entry<PlanPart>[]
}
export interface DayDraft {
  name: string
  notes?: string
  items: ItemDraft[]
}

export class PlanEditError extends Error {
  messages: PlanMessage[]
  constructor(messages: PlanMessage[]) {
    super(messages.map((m) => m.message).join(' '))
    this.messages = messages
  }
}

const partsKey = (type: PlanType) => (type === 'cardio' ? 'intervals' : 'sets')

const partsOf = (item: PlanItem) => (('sets' in item ? item.sets : (item as CardioItemData).intervals) ?? []) as PlanPart[]

const withParts = (item: PlanItem, type: PlanType, parts: PlanPart[]): PlanItem => {
  const next = { ...item } as Record<string, unknown>
  if (parts.length || type !== 'cardio') next[partsKey(type)] = parts
  else delete next.intervals
  return next as unknown as PlanItem
}

export const itemDraft = (item: PlanItem, origin: number | null): ItemDraft => ({
  uid: newId(),
  origin,
  value: item,
  parts: partsOf(item).map((value, i) => ({ uid: newId(), origin: origin === null ? null : i, value })),
})

export const toDraft = (day: DayData): DayDraft => ({ name: day.name, notes: day.notes, items: (day.items as PlanItem[]).map((item, i) => itemDraft(item, i)) })

export const fromItemDraft = (d: ItemDraft, type: PlanType) => withParts(d.value, type, d.parts.map((p) => p.value))

export function fromDraft(draft: DayDraft, key: string, type: PlanType): DayData {
  return clean({ key, name: draft.name.trim(), notes: draft.notes?.trim() || undefined, items: draft.items.map((d) => fromItemDraft(d, type)) }) as DayData
}

/** Drops undefined fields, so equal content compares and validates equally. */
const clean = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T

/** Key order does not matter. */
function eq(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  return [...keys].every((k) => eq((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
}
export const sameDay = (a: DayData, b: DayData) => eq(clean(a), clean(b))

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** Applies the change before → after to `target`, but only where target still equals before. */
function merge3(before: unknown, after: unknown, target: unknown): unknown {
  if (eq(before, after)) return target
  if (eq(before, target)) return after
  // Loads are one unit: half of a "+2.5 kg" mixed into "80 kg" makes no sense.
  if (isObject(before) && isObject(after) && isObject(target) && !('type' in after && 'type' in before && after.type !== before.type)) {
    const out: Record<string, unknown> = {}
    for (const k of new Set([...Object.keys(target), ...Object.keys(before), ...Object.keys(after)])) {
      const v = merge3(before[k], after[k], target[k])
      if (v !== undefined) out[k] = v
    }
    return out
  }
  return target
}

function mergePart(before: PlanPart, after: PlanPart, target: PlanPart): PlanPart {
  const { type: tb, load: lb, ...b } = before as Record<string, unknown>
  const { type: ta, load: la, ...a } = after as Record<string, unknown>
  const { type: tt, load: lt, ...t } = target as Record<string, unknown>
  const out = merge3(b, a, t) as Record<string, unknown>
  // Switching between reps and seconds always applies, a group cannot have both.
  if ((a.reps === undefined) !== (b.reps === undefined)) {
    out.reps = a.reps
    out.hold_seconds = a.hold_seconds
  }
  const type = eq(tb, tt) ? ta : tt
  const load = eq(lb, lt) ? la : lt
  return clean({ ...(type !== undefined && { type }), ...out, load }) as unknown as PlanPart
}

/**
 * Carries list changes (add, remove, reorder, edit) over to another week's list.
 * `originOf[i]` says which original entry target[i] corresponds to; entries without one stay where they are.
 */
function mergeList<T, E extends Entry<unknown>>(entries: E[], target: T[], originOf: (number | null)[], create: (e: E) => T, merge: (e: E, t: T) => T): T[] {
  const kept = new Set(entries.map((e) => e.origin))
  const byOrigin = new Map<number, T>()
  const extras = new Map<number | null, T[]>()
  let anchor: number | null = null
  target.forEach((t, i) => {
    const origin = originOf[i]
    if (origin === null) extras.set(anchor, [...(extras.get(anchor) ?? []), t])
    else {
      byOrigin.set(origin, t)
      if (kept.has(origin)) anchor = origin
    }
  })
  const out: T[] = [...(extras.get(null) ?? [])]
  for (const e of entries) {
    if (e.origin === null) out.push(create(e))
    else {
      const t = byOrigin.get(e.origin)
      if (t !== undefined) out.push(merge(e, t), ...(extras.get(e.origin) ?? []))
    }
  }
  return out
}

/** Same exercise (or sport), counting repeats: the second bench press matches the second one. */
function matchItems(before: PlanItem[], target: PlanItem[]): (number | null)[] {
  const id = (i: PlanItem) => ('modality' in i ? i.modality : (i.exercise_id ?? i.exercise ?? ''))
  const used = new Set<number>()
  return target.map((t) => {
    const i = before.findIndex((b, n) => !used.has(n) && id(b) === id(t))
    if (i < 0) return null
    used.add(i)
    return i
  })
}

export function mergeDay(before: DayData, draft: DayDraft, target: DayData, type: PlanType): DayData {
  const beforeItems = before.items as PlanItem[]
  const targetItems = target.items as PlanItem[]
  const items = mergeList<PlanItem, ItemDraft>(
    draft.items,
    targetItems,
    matchItems(beforeItems, targetItems),
    (d) => fromItemDraft(d, type),
    (d, t) => {
      const b = beforeItems[d.origin!]
      const targetParts = partsOf(t)
      const parts = mergeList<PlanPart, Entry<PlanPart>>(
        d.parts,
        targetParts,
        targetParts.map((_, i) => (i < partsOf(b).length ? i : null)),
        (p) => p.value,
        (p, tp) => mergePart(partsOf(b)[p.origin!], p.value, tp),
      )
      const strip = (i: PlanItem) => clean({ ...i, sets: undefined, intervals: undefined })
      const merged = merge3(strip(b), strip(d.value), strip(t)) as PlanItem
      // A swapped exercise is replaced everywhere, even if its other fields differ.
      if (!('modality' in merged) && !('modality' in d.value)) {
        merged.exercise = d.value.exercise
        merged.exercise_id = d.value.exercise_id
      }
      return withParts(merged, type, parts.length || type === 'cardio' ? parts : targetParts)
    },
  )
  // Nothing in common: leave that week alone instead of emptying it.
  if (!items.length) return target
  const name = target.name === before.name ? draft.name.trim() : target.name
  const notes = (target.notes ?? '') === (before.notes ?? '') ? draft.notes?.trim() || undefined : target.notes
  return clean({ ...target, name, notes, items }) as DayData
}

export const inScope = (scope: Scope, week: number, w: number) => (scope === 'all' ? true : scope === 'following' ? w >= week : w === week)

export const planWeeks = (data: PlanData) => [...data.weeks].sort((a, b) => a.week - b.week) as WeekData[]

const withWeeks = (data: PlanData, weeks: WeekData[]) => ({ ...data, weeks }) as PlanData

const mapWeeks = (data: PlanData, week: number, scope: Scope, fn: (w: WeekData) => WeekData) =>
  withWeeks(data, planWeeks(data).map((w) => (inScope(scope, week, w.week) ? fn(w) : w)))

const withDays = (w: WeekData, days: DayData[]) => ({ ...w, days }) as WeekData

/** Weeks whose days differ between two versions of a plan. */
export function changedWeeks(a: PlanData, b: PlanData): number[] {
  const old = new Map(planWeeks(a).map((w) => [w.week, w]))
  return planWeeks(b).filter((w) => !eq(clean(old.get(w.week) ?? null), clean(w))).map((w) => w.week)
}

export interface DayEdit {
  week: number
  /** null = new day. */
  key: string | null
  /** The day as it was when editing started. */
  before: DayData | null
  draft: DayDraft
  scope: Scope
}

function newDayKey(data: PlanData, name: string) {
  const taken = new Set(data.weeks.flatMap((w) => w.days.map((d) => d.key)))
  const base = (slugify(name) || 'tag').slice(0, 34)
  let key = base
  for (let n = 2; taken.has(key); n++) key = `${base}-${n}`
  return key
}

export const MAX_DAYS = 7

export function applyDay(data: PlanData, edit: DayEdit): PlanData {
  const { week, before, draft, scope } = edit
  if (edit.key === null || !before) {
    const key = newDayKey(data, draft.name)
    return mapWeeks(data, week, scope, (w) => (w.days.length >= MAX_DAYS ? w : withDays(w, [...w.days, fromDraft(draft, key, data.type)])))
  }
  return mapWeeks(data, week, scope, (w) =>
    withDays(
      w,
      w.days.map((d) => {
        if (d.key !== edit.key) return d
        // The edited week takes the draft as it is, unless it changed meanwhile (sync from another device).
        return w.week === week && sameDay(d, before) ? fromDraft(draft, d.key, data.type) : mergeDay(before, draft, d, data.type)
      }),
    ),
  )
}

/** Removes a day; weeks where it is the only one keep it. */
export const removeDay = (data: PlanData, week: number, key: string, scope: Scope) =>
  mapWeeks(data, week, scope, (w) => (w.days.length > 1 ? withDays(w, w.days.filter((d) => d.key !== key)) : w))

/** Moves a day by one position, in this and all following weeks. */
export const moveDay = (data: PlanData, week: number, key: string, by: -1 | 1) =>
  mapWeeks(data, week, 'following', (w) => withDays(w, move(w.days as DayData[], w.days.findIndex((d) => d.key === key), by)))

export function move<T>(list: T[], from: number, by: -1 | 1): T[] {
  const to = from + by
  if (from < 0 || to < 0 || to >= list.length) return list
  const out = [...list]
  ;[out[from], out[to]] = [out[to], out[from]]
  return out
}

export const setWeekInfo = (data: PlanData, week: number, info: { label?: string; deload: boolean }) =>
  mapWeeks(data, week, 'week', (w) => ({ ...w, label: info.label?.trim() || undefined, deload: info.deload }) as WeekData)

export const MAX_WEEKS = 52

/** Appends a copy of the last regular week. */
export function addWeek(data: PlanData): PlanData {
  const weeks = planWeeks(data)
  if (weeks.length >= MAX_WEEKS) return data
  const source = weeks.findLast((w) => !w.deload) ?? weeks[weeks.length - 1]
  const { label: _label, notes: _notes, ...rest } = structuredClone(source)
  return withWeeks(data, [...weeks, { ...rest, deload: false, week: weeks.length + 1 } as WeekData])
}

export function removeLastWeek(data: PlanData): PlanData {
  const weeks = planWeeks(data)
  return weeks.length > 1 ? withWeeks(data, weeks.slice(0, -1)) : data
}

/** Superset labels as runs: singles lose their label, a label used twice gets a new one. */
export function tidySupersets(items: ItemDraft[]): ItemDraft[] {
  const label = (d: ItemDraft | undefined) => (d?.value as ExerciseItemData | undefined)?.superset
  const used = new Set<string>()
  const out: ItemDraft[] = []
  for (let i = 0; i < items.length; ) {
    let end = i + 1
    while (label(items[i]) && end < items.length && label(items[end]) === label(items[i])) end++
    let name = end - i > 1 ? label(items[i]) : undefined
    if (name && used.has(name)) name = freeLabel([...used, ...items.map((d) => label(d) ?? '')])
    if (name) used.add(name)
    for (; i < end; i++) out.push(label(items[i]) === name ? items[i] : { ...items[i], value: { ...items[i].value, superset: name } as PlanItem })
  }
  return out
}

const freeLabel = (taken: string[]) => [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].find((l) => !taken.includes(l)) ?? 'Z'

/** Joins an exercise with the next one into a superset, or separates them. */
export function toggleSuperset(items: ItemDraft[], index: number): ItemDraft[] {
  const label = (i: number) => (items[i].value as ExerciseItemData).superset
  const set = (d: ItemDraft, superset: string | undefined) => ({ ...d, value: { ...d.value, superset } as PlanItem })
  if (index + 1 >= items.length) return items
  const fresh = freeLabel(items.map((_, i) => label(i) ?? ''))
  if (label(index) && label(index) === label(index + 1)) {
    const old = label(index)
    let end = index + 1
    while (end < items.length && label(end) === old) end++
    return tidySupersets(items.map((d, i) => (i > index && i < end ? set(d, fresh) : d)))
  }
  const next = label(index + 1)
  const name = label(index) ?? next ?? fresh
  let end = index + 2
  while (next && end < items.length && label(end) === next) end++
  return tidySupersets(items.map((d, i) => (i >= index && i < end ? set(d, name) : d)))
}

function finalize(data: PlanData): PlanData {
  const weeks = planWeeks(data)
  const regular = weeks.filter((w) => !w.deload)
  const res = validatePlanObject(
    clean({ ...data, weeks, duration_weeks: weeks.length, days_per_week: Math.max(...(regular.length ? regular : weeks).map((w) => w.days.length)) }),
  )
  if (!res.ok) throw new PlanEditError(res.errors)
  return res.plan
}

/** Applies a change to the stored plan. The plan keeps its id, so progress and logged sessions stay linked. */
export async function editPlan(db: TrainingDB, planId: string, change: (data: PlanData) => PlanData): Promise<void> {
  await db.transaction('rw', [db.plans, db.sync_queue], async () => {
    const plan = await db.plans.get(planId)
    if (!plan || plan.deleted_at) throw new PlanEditError([{ where: 'Plan', message: 'Dieser Plan wurde gelöscht.' }])
    const data = finalize(change(plan.data))
    await putRows(db, 'plans', [{ ...plan, name: data.name, data, current_week: Math.min(plan.current_week, data.weeks.length) }])
  })
}

export interface NewPlan {
  type: PlanType
  name: string
  weeks: number
  day: DayDraft
  activate: boolean
}

/** Creates a plan whose weeks all start with the same first day. */
export async function createPlan(db: TrainingDB, input: NewPlan): Promise<Plan> {
  const day = fromDraft(input.day, slugify(input.day.name).slice(0, 40) || 'tag-1', input.type)
  const data = finalize({
    format_version: 1,
    type: input.type,
    name: input.name.trim(),
    duration_weeks: input.weeks,
    days_per_week: 1,
    weeks: Array.from({ length: input.weeks }, (_, i) => ({ week: i + 1, deload: false, days: [structuredClone(day)] })),
  } as unknown as PlanData)
  return db.transaction('rw', [db.plans, db.sync_queue], () => insertPlan(db, data, { activate: input.activate, source: 'editor' }))
}
