import { normalizeName } from '../lib/text.ts'
import type { RehabPlanData, ShoulderTag } from './schema.ts'

export interface TagInfo {
  tag: ShoulderTag
  rehabId: string | null
  /** Resolved exercise id of the alternative, if it exists in the catalog. */
  alternativeId: string | null
  alternativeName: string | null
  cues: string[]
}

interface ExerciseRef {
  id: string
  name: string
}
interface AliasRef {
  alias_norm: string
  exercise_id: string
}

/** Finds an exercise by catalog id, name or alias (same normalization as the plan import). */
export function makeResolver(exercises: ExerciseRef[], aliases: AliasRef[]) {
  const ids = new Set(exercises.map((e) => e.id))
  const byNorm = new Map<string, string>()
  for (const a of aliases) byNorm.set(a.alias_norm, a.exercise_id)
  // Names win over aliases.
  for (const e of exercises) byNorm.set(normalizeName(e.name), e.id)
  return (ref: string | null | undefined): string | null => {
    if (!ref) return null
    if (ids.has(ref)) return ref
    return byNorm.get(normalizeName(ref)) ?? null
  }
}

/** exercise id → shoulder tag, from plan.zuordnung. Entries that match no exercise are reported. */
export function resolveZuordnung(plan: Pick<RehabPlanData, 'zuordnung'>, exercises: ExerciseRef[], aliases: AliasRef[]) {
  const resolve = makeResolver(exercises, aliases)
  const nameById = new Map(exercises.map((e) => [e.id, e.name]))
  const tags = new Map<string, TagInfo>()
  const unresolved: string[] = []
  for (const z of plan.zuordnung) {
    const id = resolve(z.uebung)
    if (!id) {
      unresolved.push(z.uebung)
      continue
    }
    const altId = resolve(z.alternative)
    tags.set(id, {
      tag: z.tag,
      rehabId: z.rehabId ?? null,
      alternativeId: altId,
      alternativeName: altId ? (nameById.get(altId) ?? z.alternative ?? null) : (z.alternative ?? null),
      cues: z.cues ?? [],
    })
  }
  return { tags, unresolved }
}
