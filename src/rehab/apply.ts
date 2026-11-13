import type { ExerciseItemData, SetGroupData } from '../plan/schema.ts'
import { exerciseCues, isUpper, type Suggestion } from './engine.ts'
import type { RehabPlanData } from './schema.ts'
import type { TagInfo } from './zuordnung.ts'

/** Stored with each planned exercise of a session (inside `planned.rehab`). */
export interface RehabItemMeta {
  upper: boolean
  badges: string[]
  cues: string[]
  noIncrease?: boolean
  /** Ladder exercise id, so finishing the session can update the ladder. */
  ladderId?: string
  suggestionIds: string[]
}

export type RehabItem = ExerciseItemData & { rehab?: RehabItemMeta }

export const rehabMeta = (item: unknown): RehabItemMeta | undefined => (item as RehabItem | null)?.rehab

function patchSets(groups: SetGroupData[], fn: (g: SetGroupData) => SetGroupData): SetGroupData[] {
  return groups.map((g) => (g.type === 'warmup' ? g : fn(g)))
}

/**
 * Applies the taken suggestions to the day's exercises (pure). Skipped exercises are removed,
 * swaps change the exercise, doses change sets/RIR/load. Every remaining exercise gets its
 * rehab meta (cues, upper-body flag), whether or not a suggestion was taken.
 */
export function applySuggestions(
  items: ExerciseItemData[],
  accepted: Suggestion[],
  ctx: { plan: RehabPlanData; tags: Map<string, TagInfo>; names?: Record<string, string> },
): { items: RehabItem[]; swappedFrom: (string | null)[] } {
  const out: RehabItem[] = []
  const swappedFrom: (string | null)[] = []
  items.forEach((original, index) => {
    const mine = accepted.filter((s) => s.itemIndex === index && s.patch)
    if (mine.some((s) => s.patch?.skip)) return
    let item: ExerciseItemData = { ...original, sets: original.sets.map((g) => ({ ...g })) }
    let from: string | null = null
    const badges: string[] = []
    let noIncrease = false

    for (const s of mine) {
      const p = s.patch!
      if (p.swapTo) {
        from = original.exercise_id ?? null
        item = { ...item, exercise_id: p.swapTo, exercise: ctx.names?.[p.swapTo] ?? s.to ?? item.exercise }
        badges.push('Reha: getauscht')
      }
      if (p.sets !== undefined) {
        // One working prescription with the ladder's set count.
        const firstWork = item.sets.findIndex((g) => g.type !== 'warmup')
        item = {
          ...item,
          sets: item.sets
            .filter((g, i) => g.type === 'warmup' || i === firstWork)
            .map((g) => (g.type === 'warmup' ? g : { ...g, count: p.sets!, type: 'working' })),
        }
      }
      if (p.rir !== undefined) item = { ...item, sets: patchSets(item.sets, (g) => ({ ...g, rir: p.rir, rpe: undefined })) }
      if (p.minusOneSet) item = { ...item, sets: patchSets(item.sets, (g) => ({ ...g, count: Math.max(1, g.count - 1) })) }
      if (p.loadKg !== undefined) item = { ...item, sets: patchSets(item.sets, (g) => ({ ...g, load: { type: 'kg', kg: p.loadKg! } })) }
      if (p.noIncrease) noIncrease = true
      if (p.badge && !badges.includes(p.badge)) badges.push(p.badge)
    }

    const info = item.exercise_id ? ctx.tags.get(item.exercise_id) : undefined
    const rehab: RehabItemMeta = {
      upper: isUpper(info?.tag),
      badges,
      cues: exerciseCues(ctx.plan, info),
      noIncrease: noIncrease || undefined,
      ladderId: info?.rehabId && ctx.plan.wiedereinfuehrung.uebungen.some((u) => u.id === info.rehabId) ? info.rehabId : undefined,
      suggestionIds: mine.map((s) => s.id),
    }
    out.push({ ...item, rehab })
    swappedFrom.push(from)
  })
  return { items: out, swappedFrom }
}

/** Takes a suggestion plus the ones it carries (replace_session → the skips). */
export function expandAccepted(all: Suggestion[], acceptedIds: Set<string>): Suggestion[] {
  const ids = new Set(acceptedIds)
  for (const s of all) if (ids.has(s.id)) for (const r of s.related ?? []) ids.add(r)
  return all.filter((s) => ids.has(s.id) && s.type !== 'info')
}
