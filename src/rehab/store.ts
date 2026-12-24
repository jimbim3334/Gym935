import type { TrainingDB } from '../db/db.ts'
import { alive, newId, nowIso, putRows } from '../db/mutate.ts'
import type { RehabAdjustment, RehabLadder, RehabLog, RehabPlan } from '../db/types.ts'
import { cleanJsonText, type PlanMessage } from '../plan/validate.ts'
import { computeAmpel } from './ampel.ts'
import {
  rehabBundleSchema,
  rehabLogSchema,
  rehabPlanSchema,
  type RehabBundle,
  type RehabLogData,
  type RehabPlanData,
} from './schema.ts'

/** JSON with sorted keys, for "is this the same plan?" checks. */
export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`
  }
  return JSON.stringify(value)
}

/** FNV-1a, enough to build stable ids for adjustment log entries. */
function hash(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(36)
}

export const adjustmentId = (datum: string, text: string) => `adj:${datum}:${hash(text.trim())}`

const where = (path: PropertyKey[]) => (path.length ? path.map((p) => (typeof p === 'number' ? `[${p + 1}]` : String(p))).join(' › ') : 'JSON')

/** Sections only a mobility plan has, enough to recognize one that is incomplete. */
const MOBILITY_SECTIONS = ['ampel', 'miniRoutine', 'stabiBlock', 'wiedereinfuehrung']

const asObject = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null)

/**
 * Does this text belong to the Mobility tab? True for a mobility plan (alone or as an export with
 * check-ins) and for a weekly plan with type "rehab", which parseRehabJson then explains.
 */
export function isMobilityJson(input: string): boolean {
  let raw: Record<string, unknown> | null
  try {
    raw = asObject(JSON.parse(cleanJsonText(input)))
  } catch {
    return false
  }
  if (!raw) return false
  const plan = asObject(raw.plan) ?? raw
  return raw.type === 'rehab' || MOBILITY_SECTIONS.some((k) => k in plan)
}

/** Weekly plans (Strength, Cardio, the former "rehab" type) have a format the Mobility tab can't show. */
function weeklyPlanError(raw: unknown): PlanMessage | null {
  const obj = asObject(raw)
  if (!obj || !Array.isArray(obj.weeks)) return null
  if (obj.type === 'strength' || obj.type === 'cardio') {
    return { where: 'Plan', message: `Das ist ein ${obj.type === 'strength' ? 'Strength' : 'Cardio'}-Plan. Importiere ihn unter „Mehr“ → „Plan importieren“.` }
  }
  return {
    where: 'Plan',
    message: 'Das ist ein Wochenplan mit Trainingstagen, den der Mobility-Tab nicht anzeigen kann. Lass ihn mit dem Mobility-Prompt unter „Mehr“ → „KI-Prompt kopieren“ neu schreiben.',
  }
}

export type RehabParseResult =
  | { ok: true; kind: 'bundle'; bundle: RehabBundle }
  | { ok: true; kind: 'plan'; plan: RehabPlanData }
  | { ok: false; errors: PlanMessage[] }

/**
 * Accepts either a full bundle ({ plan, logs, anpassungslog }, like the seed or an export)
 * or just a plan (what the rehab chat sends back after an evaluation).
 */
export function parseRehabJson(input: string): RehabParseResult {
  let raw: unknown
  try {
    raw = JSON.parse(cleanJsonText(input))
  } catch (err) {
    return { ok: false, errors: [{ where: 'JSON', message: `Ungültiges JSON: ${err instanceof Error ? err.message : err}` }] }
  }
  const weekly = weeklyPlanError(raw)
  if (weekly) return { ok: false, errors: [weekly] }
  const isBundle = !!raw && typeof raw === 'object' && 'plan' in raw
  const res = (isBundle ? rehabBundleSchema : rehabPlanSchema).safeParse(raw)
  if (!res.success) {
    return { ok: false, errors: res.error.issues.map((i) => ({ where: where(i.path), message: i.message })) }
  }
  return isBundle
    ? { ok: true, kind: 'bundle', bundle: res.data as RehabBundle }
    : { ok: true, kind: 'plan', plan: res.data as RehabPlanData }
}

export async function getActiveRehabPlan(db: TrainingDB): Promise<RehabPlan | null> {
  const rows = alive(await db.rehab_plans.toArray()).filter((p) => p.is_active)
  return rows.sort((a, b) => b.version - a.version)[0] ?? null
}

/** Ladder rows straight from the plan; existing dates are kept. */
function ladderFromPlan(plan: RehabPlanData, existing: Map<string, RehabLadder>): RehabLadder[] {
  return plan.wiedereinfuehrung.uebungen.map((u) => {
    const prev = existing.get(u.id)
    return {
      id: u.id,
      status: u.status,
      stufe: u.stufe,
      freigeschaltet_am: prev?.freigeschaltet_am ?? null,
      zuletzt_trainiert: prev?.zuletzt_trainiert ?? null,
      created_at: prev?.created_at ?? nowIso(),
      updated_at: nowIso(),
      deleted_at: null,
    }
  })
}

export interface PlanImportResult {
  plan: RehabPlan
  /** false when the same plan was already stored (nothing changed). */
  created: boolean
}

/**
 * Stores a plan as a new active version. Identical plans are not stored twice.
 * The imported plan's ladder status/stage overwrites the current ladder state on purpose:
 * exports carry the current state, so an imported plan is the intended state.
 */
export async function importRehabPlan(
  db: TrainingDB,
  plan: RehabPlanData,
  opts: { source: RehabPlan['source']; note?: string },
): Promise<PlanImportResult> {
  return db.transaction('rw', [db.rehab_plans, db.rehab_ladder, db.rehab_adjustments, db.sync_queue], async () => {
    const all = alive(await db.rehab_plans.toArray())
    const key = stableStringify(plan)
    const same = all.find((p) => stableStringify(p.plan) === key)
    if (same) {
      if (!same.is_active) {
        await putRows(db, 'rehab_plans', [
          ...all.filter((p) => p.is_active).map((p) => ({ ...p, is_active: false })),
          { ...same, is_active: true },
        ])
      }
      return { plan: same, created: false }
    }

    const ts = nowIso()
    const row: RehabPlan = {
      id: newId(),
      version: all.reduce((v, p) => Math.max(v, p.version), 0) + 1,
      is_active: true,
      imported_at: ts,
      source: opts.source,
      plan,
      created_at: ts,
      updated_at: ts,
      deleted_at: null,
    }
    await putRows(db, 'rehab_plans', [...all.filter((p) => p.is_active).map((p) => ({ ...p, is_active: false })), row])

    const existing = new Map(alive(await db.rehab_ladder.toArray()).map((l) => [l.id, l]))
    await putRows(db, 'rehab_ladder', ladderFromPlan(plan, existing))

    if (opts.note) {
      const datum = ts.slice(0, 10)
      await putRows(db, 'rehab_adjustments', [{ id: adjustmentId(datum, opts.note), datum, text: opts.note, quelle: 'import' }])
    }
    return { plan: row, created: true }
  })
}

/** Normalizes a log and (re)computes its traffic light with the given plan. */
export function toLogRow(data: RehabLogData, plan: RehabPlanData, prev?: RehabLog): Omit<RehabLog, 'created_at' | 'updated_at' | 'deleted_at'> & { created_at?: string } {
  const parsed = rehabLogSchema.parse(data)
  const { ampel, gruende } = computeAmpel(parsed, plan)
  return { ...parsed, id: parsed.datum, created_at: prev?.created_at, ampel, ampelGruende: gruende }
}

export interface BundleImportResult {
  planCreated: boolean
  planVersion: number
  logsAdded: number
  logsSkipped: number
  adjustmentsAdded: number
}

/**
 * Imports seed or export bundles. Idempotent: logs are keyed by date and never overwrite
 * a day that already exists locally, adjustment entries by date + text.
 */
export async function importRehabBundle(db: TrainingDB, bundle: RehabBundle, source: RehabPlan['source'] = 'seed'): Promise<BundleImportResult> {
  const { plan, created } = await importRehabPlan(db, bundle.plan, { source })

  const existingLogs = new Set(await db.rehab_logs.toCollection().primaryKeys())
  const newLogs = bundle.logs.filter((l) => !existingLogs.has(l.datum))
  await putRows(db, 'rehab_logs', newLogs.map((l) => toLogRow(l, bundle.plan)))

  const existingAdj = new Set(await db.rehab_adjustments.toCollection().primaryKeys())
  const adjustments: Omit<RehabAdjustment, 'created_at' | 'updated_at' | 'deleted_at'>[] = []
  for (const a of bundle.anpassungslog) {
    const id = adjustmentId(a.datum, a.text)
    if (existingAdj.has(id) || adjustments.some((x) => x.id === id)) continue
    adjustments.push({ id, datum: a.datum, text: a.text, quelle: a.quelle ?? 'import' })
  }
  await putRows(db, 'rehab_adjustments', adjustments)

  return {
    planCreated: created,
    planVersion: plan.version,
    logsAdded: newLogs.length,
    logsSkipped: bundle.logs.length - newLogs.length,
    adjustmentsAdded: adjustments.length,
  }
}

export async function addAdjustment(db: TrainingDB, text: string, quelle: RehabAdjustment['quelle'], datum = nowIso().slice(0, 10)) {
  await putRows(db, 'rehab_adjustments', [{ id: adjustmentId(datum, text), datum, text, quelle }])
}

/** Saves (creates or replaces) the check-in of one day. */
export async function saveLog(db: TrainingDB, data: RehabLogData, plan: RehabPlanData) {
  const prev = await db.rehab_logs.get(data.datum)
  await putRows(db, 'rehab_logs', [toLogRow(data, plan, prev)])
}

export const emptyLog = (datum: string): RehabLogData => rehabLogSchema.parse({ datum })

/** Strips the sync columns, leaving the check-in data. */
export function logData(row: RehabLog | undefined, datum: string): RehabLogData {
  if (!row) return emptyLog(datum)
  const { id: _id, created_at: _c, updated_at: _u, deleted_at: _d, user_id: _uid, ...data } = row
  return rehabLogSchema.parse(data)
}

/**
 * Changes some fields of a day's check-in, reading the stored row first so that
 * the Today screen (counter, checklist) and the check-in form never overwrite each other.
 */
export async function patchLog(
  db: TrainingDB,
  datum: string,
  plan: RehabPlanData,
  patch: Partial<RehabLogData> | ((current: RehabLogData) => Partial<RehabLogData>),
) {
  await db.transaction('rw', [db.rehab_logs, db.sync_queue], async () => {
    const prev = await db.rehab_logs.get(datum)
    const current = logData(prev, datum)
    const changes = typeof patch === 'function' ? patch(current) : patch
    await putRows(db, 'rehab_logs', [toLogRow({ ...current, ...changes, datum }, plan, prev)])
  })
}

/** Drops empty values so the export stays short for the chat. */
function compact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(compact)
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) {
      const c = compact(v)
      const empty =
        c === null || c === undefined || c === '' || (Array.isArray(c) && c.length === 0) || (typeof c === 'object' && c !== null && !Array.isArray(c) && Object.keys(c).length === 0)
      if (!empty) out[k] = c
    }
    return out
  }
  return value
}

/** The plan with the current ladder state written back into it (what an import expects). */
export function planWithLadder(plan: RehabPlanData, ladder: RehabLadder[]): RehabPlanData {
  const byId = new Map(ladder.map((l) => [l.id, l]))
  return {
    ...plan,
    wiedereinfuehrung: {
      ...plan.wiedereinfuehrung,
      uebungen: plan.wiedereinfuehrung.uebungen.map((u) => {
        const l = byId.get(u.id)
        return l ? { ...u, status: l.status, stufe: l.stufe } : u
      }),
    },
  }
}

/**
 * Compact JSON for the rehab chat: current plan (incl. ladder state), check-ins of the
 * last `days` days and the adjustment log.
 */
export function buildClaudeExport(
  args: { plan: RehabPlanData; ladder: RehabLadder[]; logs: RehabLog[]; adjustments: RehabAdjustment[]; today: string },
  days = 14,
): string {
  const { plan, ladder, logs, adjustments, today } = args
  const [y, m, d] = today.split('-').map(Number)
  const from = new Date(y, m - 1, d - (days - 1))
  const fromIso = `${from.getFullYear()}-${String(from.getMonth() + 1).padStart(2, '0')}-${String(from.getDate()).padStart(2, '0')}`
  const ladderState = Object.fromEntries(
    ladder.map((l) => [l.id, compact({ status: l.status, stufe: l.stufe, freigeschaltetAm: l.freigeschaltet_am, zuletztTrainiert: l.zuletzt_trainiert })]),
  )
  const payload = {
    _info: `Export aus der Gym-App vom ${today}: Reha-Plan mit aktuellem Leiterstand, Check-ins der letzten ${days} Tage, Anpassungslog. Ein geänderter Plan kann mit derselben Struktur wie "plan" wieder importiert werden.`,
    plan: planWithLadder(plan, ladder),
    leiterStand: ladderState,
    logs: logs
      .filter((l) => l.datum >= fromIso && l.datum <= today && !l.deleted_at)
      .map((l) => {
        const { id: _i, created_at: _c, updated_at: _u, deleted_at: _d, user_id: _uid, ...rest } = l
        return compact(rest)
      }),
    anpassungslog: adjustments
      .filter((a) => !a.deleted_at)
      .map((a) => ({ datum: a.datum, text: a.text, quelle: a.quelle }))
      .sort((a, b) => (a.datum < b.datum ? -1 : 1)),
  }
  return JSON.stringify(payload)
}
