import type { CardioResult } from '../session/cardio.ts'
import type { Equipment, Mechanic, Muscle } from '../catalog/muscles.ts'
import type { ExerciseKind } from '../catalog/seed.ts'
import type { PlanData, PlanType } from '../plan/schema.ts'
import type { LadderStatus, RehabLogData, RehabPlanData } from '../rehab/schema.ts'

/** Columns every synced table carries. Timestamps are ISO-8601 UTC strings. */
export interface SyncFields {
  id: string
  created_at: string
  updated_at: string
  /** Soft delete marker, so deletions can be synced. */
  deleted_at: string | null
  /** Filled in once the user is signed in (sync phase). */
  user_id?: string | null
}

export interface Exercise extends SyncFields {
  name: string
  equipment: Equipment
  mechanic: Mechanic
  primary_muscles: Muscle[]
  secondary_muscles: Muscle[]
  /** Smallest practical load jump; overrides the equipment default. */
  load_increment_kg: number
  kind: ExerciseKind
  assisted?: boolean
  notes?: string
  /** true for exercises the user created (not from the starter catalog). */
  is_custom: boolean
}

/** Alternative names, incl. confirmed import mappings ("Bench Press" -> barbell-bench-press). */
export interface ExerciseAlias extends SyncFields {
  alias: string
  /** Normalized form, used for lookups. */
  alias_norm: string
  exercise_id: string
  source: 'seed' | 'user'
}

export interface Plan extends SyncFields {
  type: PlanType
  name: string
  /** Increments when a plan with the same name and type is imported again. */
  version: number
  is_active: boolean
  imported_at: string
  source: 'import' | 'editor'
  /** Week the user is currently in (1-based). */
  current_week: number
  /** The validated plan in the exchange format, with every exercise reference resolved to `exercise_id`. */
  data: PlanData
}

/** One workout (or cardio/rehab unit) as it actually happened. */
export interface Session extends SyncFields {
  plan_id: string | null
  plan_type: PlanType
  /** Plan version at the time, so later re-imports never change history. */
  plan_version: number | null
  week: number | null
  day_key: string | null
  day_name: string
  /** Local calendar date, YYYY-MM-DD. */
  date: string
  started_at: string
  finished_at: string | null
  notes?: string
  /** Rehab: pain / feel score 0-10. */
  pain_score?: number | null
}

/** An exercise (or cardio block) inside a session, in order. Survives swaps and additions. */
export interface SessionItem extends SyncFields {
  session_id: string
  position: number
  exercise_id: string | null
  /** Exercise the plan prescribed, if this one was swapped in. */
  swapped_from_exercise_id?: string | null
  superset?: string | null
  /** Snapshot of the planned item, so history shows target vs. actual forever. */
  planned: unknown | null
  /** Sets added during the workout on top of the plan. */
  extra_sets?: number
  notes?: string
  /** Cardio: what actually happened (duration, distance, average HR, RPE). */
  result?: CardioResult | null
}

export type SetType = 'warmup' | 'working' | 'top' | 'backoff'

/** A logged set (strength/rehab) or interval/segment (cardio). */
export interface SetLog extends SyncFields {
  session_id: string
  session_item_id: string
  exercise_id: string | null
  set_index: number
  set_type: SetType
  side?: 'L' | 'R' | null
  weight_kg?: number | null
  reps?: number | null
  rir?: number | null
  rpe?: number | null
  hold_seconds?: number | null
  duration_sec?: number | null
  distance_km?: number | null
  avg_hr?: number | null
  /** Snapshot of the planned set (reps range, RIR, load). */
  target?: unknown | null
  completed_at: string | null
}

/** Shoulder rehab plan (Mobility tab). Every import is a new row; old versions stay as history. */
export interface RehabPlan extends SyncFields {
  version: number
  is_active: boolean
  imported_at: string
  source: 'seed' | 'import'
  plan: RehabPlanData
}

/** Drops the `[key: string]: unknown` index signature that loose zod objects carry. */
type KnownKeys<T> = { [K in keyof T as string extends K ? never : number extends K ? never : K]: T[K] }

/** One daily check-in. `id` is the local date (YYYY-MM-DD), so there is exactly one per day. */
export type RehabLog = SyncFields & KnownKeys<RehabLogData>

/** Current state of one exercise on the reintroduction ladder. `id` = rehab id from the plan. */
export interface RehabLadder extends SyncFields {
  status: LadderStatus
  /** Index into plan.wiedereinfuehrung.dosierungsLeiter. */
  stufe: number
  freigeschaltet_am: string | null
  zuletzt_trainiert: string | null
  /** Last rollback after a red day, so one red episode rolls back only once. */
  zurueckgestuft_am?: string | null
}

export interface RehabAdjustment extends SyncFields {
  datum: string
  text: string
  quelle: 'manuell' | 'regel' | 'import'
}

/** Which rule-engine suggestions were taken or ignored for a strength session. */
export interface RehabSuggestionDecision extends SyncFields {
  datum: string
  session_id: string | null
  plan_id: string | null
  day_key: string | null
  suggestion_id: string
  suggestion_type: string
  exercise_id: string | null
  decision: 'uebernommen' | 'ignoriert'
  reason: string
  item_index?: number | null
  /** Ladder change carried by the suggestion, applied when the session is finished. */
  ladder?: { id: string; action: string; status: LadderStatus; stufe: number } | null
}

/** One meditation, from the timer or added afterwards. No UI at the moment (Mental tab removed). */
export interface Meditation extends SyncFields {
  /** Local calendar date, YYYY-MM-DD. */
  date: string
  minutes: number
  /** Timer start; null when added afterwards. */
  started_at: string | null
  source: 'timer' | 'manual'
  note?: string
}

export interface SyncQueueEntry {
  seq?: number
  table: SyncTable
  row_id: string
  queued_at: string
}

export interface MetaEntry {
  key: string
  value: unknown
}

export type SyncTable =
  | 'exercises'
  | 'exercise_aliases'
  | 'plans'
  | 'sessions'
  | 'session_items'
  | 'set_logs'
  | 'rehab_plans'
  | 'rehab_logs'
  | 'rehab_ladder'
  | 'rehab_adjustments'
  | 'rehab_suggestion_decisions'
  | 'meditations'

export const SYNC_TABLES: SyncTable[] = [
  'exercises',
  'exercise_aliases',
  'plans',
  'sessions',
  'session_items',
  'set_logs',
  'rehab_plans',
  'rehab_logs',
  'rehab_ladder',
  'rehab_adjustments',
  'rehab_suggestion_decisions',
  'meditations',
]

export interface RowByTable {
  exercises: Exercise
  exercise_aliases: ExerciseAlias
  plans: Plan
  sessions: Session
  session_items: SessionItem
  set_logs: SetLog
  rehab_plans: RehabPlan
  rehab_logs: RehabLog
  rehab_ladder: RehabLadder
  rehab_adjustments: RehabAdjustment
  rehab_suggestion_decisions: RehabSuggestionDecision
  meditations: Meditation
}
