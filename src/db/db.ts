import Dexie, { type EntityTable } from 'dexie'
import type {
  Exercise,
  ExerciseAlias,
  Meditation,
  MetaEntry,
  Plan,
  RehabAdjustment,
  RehabLadder,
  RehabLog,
  RehabPlan,
  RehabSuggestionDecision,
  Session,
  SessionItem,
  SetLog,
  SyncQueueEntry,
} from './types.ts'

export class TrainingDB extends Dexie {
  exercises!: EntityTable<Exercise, 'id'>
  exercise_aliases!: EntityTable<ExerciseAlias, 'id'>
  plans!: EntityTable<Plan, 'id'>
  sessions!: EntityTable<Session, 'id'>
  session_items!: EntityTable<SessionItem, 'id'>
  set_logs!: EntityTable<SetLog, 'id'>
  sync_queue!: EntityTable<SyncQueueEntry, 'seq'>
  meta!: EntityTable<MetaEntry, 'key'>
  rehab_plans!: EntityTable<RehabPlan, 'id'>
  rehab_logs!: EntityTable<RehabLog, 'id'>
  rehab_ladder!: EntityTable<RehabLadder, 'id'>
  rehab_adjustments!: EntityTable<RehabAdjustment, 'id'>
  rehab_suggestion_decisions!: EntityTable<RehabSuggestionDecision, 'id'>
  meditations!: EntityTable<Meditation, 'id'>

  constructor(name = 'training') {
    super(name)
    // Only indexed fields are listed; booleans are not indexable in IndexedDB and get filtered in JS.
    this.version(1).stores({
      exercises: 'id, name, updated_at',
      exercise_aliases: 'id, alias_norm, exercise_id, updated_at',
      plans: 'id, type, updated_at',
      sessions: 'id, plan_id, date, started_at, updated_at',
      session_items: 'id, session_id, exercise_id, updated_at',
      set_logs: 'id, session_id, session_item_id, exercise_id, completed_at, updated_at',
      sync_queue: '++seq, table, row_id',
      meta: 'key',
    })
    // Shoulder rehab (Mobility tab).
    this.version(2).stores({
      rehab_plans: 'id, version, updated_at',
      rehab_logs: 'id, datum, updated_at',
      rehab_ladder: 'id, updated_at',
      rehab_adjustments: 'id, datum, updated_at',
      rehab_suggestion_decisions: 'id, datum, session_id, updated_at',
    })
    // Meditation. The Mental tab is currently removed; the table stays, because version 3 has shipped
    // and may hold entries. Backups still include it.
    this.version(3).stores({
      meditations: 'id, date, updated_at',
    })
  }
}

export const db = new TrainingDB()
