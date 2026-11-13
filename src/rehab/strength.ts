/** Database glue between the rule engine and the Strength tab. */
import type { TrainingDB } from '../db/db.ts'
import { alive, putRows } from '../db/mutate.ts'
import type { Plan, RehabLadder, RehabSuggestionDecision } from '../db/types.ts'
import type { DayData } from '../plan/days.ts'
import type { ExerciseItemData } from '../plan/schema.ts'
import { workingWeight } from '../progress/progression.ts'
import { loadHistory } from '../session/session.ts'
import { applySuggestions, expandAccepted, rehabMeta } from './apply.ts'
import { shoulderStatus, suggestAdjustments, type ShoulderStatus, type Suggestion } from './engine.ts'
import type { RehabPlanData } from './schema.ts'
import { addAdjustment, getActiveRehabPlan } from './store.ts'
import { isoDate } from './today.ts'
import { resolveZuordnung, type TagInfo } from './zuordnung.ts'

export interface ShoulderContext {
  rehab: RehabPlanData
  status: ShoulderStatus
  suggestions: Suggestion[]
  /** suggestion id → decision for today's (not yet started) session of this day. */
  decisions: Map<string, RehabSuggestionDecision>
  tags: Map<string, TagInfo>
  names: Record<string, string>
  unresolved: string[]
  today: string
}

const dayItems = (day: DayData) => day.items as ExerciseItemData[]

export async function computeShoulder(db: TrainingDB, plan: Plan, day: DayData, today = isoDate()): Promise<ShoulderContext | null> {
  if (plan.type !== 'strength') return null
  const row = await getActiveRehabPlan(db)
  if (!row) return null
  const rehab = row.plan
  const [logs, ladder, exercises, aliases] = await Promise.all([
    db.rehab_logs.toArray(),
    db.rehab_ladder.toArray(),
    db.exercises.toArray(),
    db.exercise_aliases.toArray(),
  ])
  const liveExercises = alive(exercises)
  const { tags, unresolved } = resolveZuordnung(rehab, liveExercises, alive(aliases))
  const names = Object.fromEntries(liveExercises.map((e) => [e.id, e.name]))
  const items = dayItems(day)
  const ids = [...new Set(items.map((i) => i.exercise_id).filter((x): x is string => !!x))]
  const history = await loadHistory(db, ids, '')
  const exerciseHistory: Record<string, { lastWorkingWeightKg: number | null; incrementKg?: number }> = {}
  for (const id of ids) {
    const last = history.get(id)?.[0]
    exerciseHistory[id] = {
      lastWorkingWeightKg: last ? workingWeight(last.sets.filter((s) => s.set_type !== 'warmup')) : null,
      incrementKg: liveExercises.find((e) => e.id === id)?.load_increment_kg,
    }
  }

  const input = {
    plan: rehab,
    logs: alive(logs),
    ladder: alive(ladder),
    today,
    tags,
    names,
    exerciseHistory,
    plannedSession: {
      items: items.map((it, index) => ({
        index,
        exerciseId: it.exercise_id ?? null,
        name: (it.exercise_id && names[it.exercise_id]) || it.exercise || 'Übung',
        sets: it.sets,
      })),
    },
  }
  const decisions = alive(await db.rehab_suggestion_decisions.where('datum').equals(today).toArray()).filter(
    (d) => !d.session_id && d.plan_id === plan.id && d.day_key === day.key,
  )
  return {
    rehab,
    status: shoulderStatus(input),
    suggestions: suggestAdjustments(input),
    decisions: new Map(decisions.map((d) => [d.suggestion_id, d])),
    tags,
    names,
    unresolved,
    today,
  }
}

const decisionId = (today: string, planId: string, dayKey: string, suggestionId: string) => `dec:${today}:${planId}:${dayKey}:${suggestionId}`

/** Takes or ignores suggestions for today's session of a day (null = undecided again). */
export async function decide(
  db: TrainingDB,
  ctx: ShoulderContext,
  plan: Plan,
  day: DayData,
  suggestions: Suggestion[],
  decision: RehabSuggestionDecision['decision'] | null,
) {
  const rows = suggestions.flatMap((s) => [s, ...ctx.suggestions.filter((r) => s.related?.includes(r.id))])
  await putRows(
    db,
    'rehab_suggestion_decisions',
    rows.map((s) => {
      const prev = ctx.decisions.get(s.id)
      return {
        id: prev?.id ?? decisionId(ctx.today, plan.id, day.key, s.id),
        created_at: prev?.created_at,
        deleted_at: decision ? null : new Date().toISOString(),
        datum: ctx.today,
        session_id: null,
        plan_id: plan.id,
        day_key: day.key,
        suggestion_id: s.id,
        suggestion_type: s.type,
        exercise_id: s.exerciseId ?? null,
        item_index: s.itemIndex ?? null,
        decision: decision ?? 'ignoriert',
        reason: s.reason,
        ladder: s.ladder ?? null,
      }
    }),
  )
}

/** Day items with the taken suggestions applied, for startSession. Null when there is no rehab plan. */
export async function prepareRehabStart(db: TrainingDB, plan: Plan, day: DayData, today = isoDate()) {
  const ctx = await computeShoulder(db, plan, day, today)
  if (!ctx) return null
  const takenIds = new Set([...ctx.decisions.values()].filter((d) => d.decision === 'uebernommen').map((d) => d.suggestion_id))
  const accepted = expandAccepted(ctx.suggestions, takenIds)
  const { items, swappedFrom } = applySuggestions(dayItems(day), accepted, { plan: ctx.rehab, tags: ctx.tags, names: ctx.names })
  return { ctx, items, swappedFrom }
}

/** Moves today's decisions onto the started session, so they can be traced later. */
export async function linkDecisions(db: TrainingDB, ctx: ShoulderContext, sessionId: string) {
  const rows = [...ctx.decisions.values()]
  await putRows(db, 'rehab_suggestion_decisions', rows.map((d) => ({ ...d, session_id: sessionId })))
}

/** True if the session contains exercises of the reintroduction ladder. */
export const hasLadderItems = (planned: unknown[]) => planned.some((p) => !!rehabMeta(p)?.ladderId)

/**
 * Called when a strength session is finished: stores ladder steps (unlock, step up, complete,
 * rollback) that were taken for this session, and when each ladder exercise was last trained.
 * Writes an adjustment log entry (source "regel") for unlocks, completions and rollbacks.
 */
export async function applyRehabOnFinish(db: TrainingDB, sessionId: string) {
  const session = await db.sessions.get(sessionId)
  if (!session || session.plan_type !== 'strength') return
  const [items, logs, decisions, ladder, rehabRow] = await Promise.all([
    db.session_items.where('session_id').equals(sessionId).toArray(),
    db.set_logs.where('session_id').equals(sessionId).toArray(),
    db.rehab_suggestion_decisions.where('session_id').equals(sessionId).toArray(),
    db.rehab_ladder.toArray(),
    getActiveRehabPlan(db),
  ])
  if (!rehabRow) return
  const leiter = rehabRow.plan.wiedereinfuehrung.dosierungsLeiter
  const nameOf = (id: string) => rehabRow.plan.wiedereinfuehrung.uebungen.find((u) => u.id === id)?.name ?? id
  const trainedItems = new Set(alive(logs).filter((l) => l.completed_at).map((l) => l.session_item_id))
  const taken = alive(decisions).filter((d) => d.decision === 'uebernommen' && d.ladder)
  const state = new Map(alive(ladder).map((l) => [l.id, { ...l }]))
  const changed = new Set<string>()
  const notes: string[] = []

  for (const item of alive(items)) {
    const meta = rehabMeta(item.planned)
    if (!meta?.ladderId || !trainedItems.has(item.id)) continue
    const l = state.get(meta.ladderId)
    if (!l) continue
    const d = taken.find((t) => t.ladder?.id === meta.ladderId && meta.suggestionIds.includes(t.suggestion_id))
    if (d?.ladder && d.ladder.action !== 'hold') {
      l.status = d.ladder.status
      l.stufe = d.ladder.stufe
      if (d.ladder.action === 'unlock') {
        l.freigeschaltet_am = session.date
        notes.push(`${nameOf(l.id)} freigeschaltet (${leiter[0] ?? 'Stufe 1'}).`)
      } else if (d.ladder.action === 'complete') {
        notes.push(`${nameOf(l.id)}: Leiter abgeschlossen.`)
      }
    }
    if (l.status !== 'gesperrt') l.zuletzt_trainiert = session.date
    changed.add(l.id)
  }

  // Rollbacks are session-wide: they count even if the upper body was not trained.
  for (const d of taken.filter((t) => t.ladder?.action === 'rollback')) {
    const l = state.get(d.ladder!.id)
    if (!l) continue
    l.status = d.ladder!.status
    l.stufe = d.ladder!.stufe
    l.zurueckgestuft_am = session.date
    if (l.status === 'gesperrt') l.freigeschaltet_am = null
    changed.add(l.id)
    notes.push(`Rot: ${nameOf(l.id)} eine Stufe zurück (${l.status === 'gesperrt' ? 'wieder gesperrt' : (leiter[l.stufe] ?? `Stufe ${l.stufe + 1}`)}).`)
  }

  if (changed.size) await putRows(db, 'rehab_ladder', [...changed].map((id) => state.get(id)!) as RehabLadder[])
  for (const text of notes) await addAdjustment(db, text, 'regel', session.date)
}
