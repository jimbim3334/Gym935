import type { TrainingDB } from '../db/db.ts'
import { alive, mergeRows, nowIso, putRows } from '../db/mutate.ts'
import { SEED_TS } from '../db/seed.ts'
import { SYNC_TABLES, type Plan, type RowByTable, type SyncTable } from '../db/types.ts'

/**
 * Two-way sync against one server table (supabase/schema.sql). Local data stays the source for
 * the app; the server only relays rows between devices.
 * - Download: everything with seq > cursor. A row replaces the local one only if it is newer.
 * - Upload: the rows named in sync_queue. The server applies the same "newer wins" rule.
 */

export interface PushRow {
  tbl: string
  id: string
  data: object
}
export interface PulledRow extends PushRow {
  seq: number
}
export interface Remote {
  /** Rows with seq > after, ascending. */
  pull(after: number, limit: number): Promise<PulledRow[]>
  push(rows: PushRow[]): Promise<void>
}

const LINK_KEY = 'sync_link'
const PULL_PAGE = 500
const PUSH_BATCH = 200

export interface SyncLink {
  user_id: string
  cursor: number
  /** Tables this app version knows. After an update with new tables everything is downloaded again. */
  tables: string
  last_sync: string | null
}

/** The local data already belongs to another account; mixing them has to be an explicit choice. */
export class AccountMismatchError extends Error {
  constructor() {
    super('Die Daten auf diesem Gerät gehören zu einem anderen Konto.')
  }
}

export const getLink = async (db: TrainingDB) => (await db.meta.get(LINK_KEY))?.value as SyncLink | undefined
const saveLink = (db: TrainingDB, link: SyncLink) => db.meta.put({ key: LINK_KEY, value: link })

/** Ties the local data to an account and queues all of it once (except untouched catalog rows). */
export async function linkAccount(db: TrainingDB, userId: string): Promise<SyncLink> {
  const link: SyncLink = { user_id: userId, cursor: 0, tables: SYNC_TABLES.join(), last_sync: null }
  await db.transaction('rw', [...SYNC_TABLES.map((t) => db.table(t)), db.sync_queue, db.meta], async () => {
    const ts = nowIso()
    await db.sync_queue.clear()
    for (const table of SYNC_TABLES) {
      const rows = (await db.table(table).toArray()) as RowByTable[SyncTable][]
      await db.sync_queue.bulkAdd(rows.filter((r) => r.updated_at !== SEED_TS).map((r) => ({ table, row_id: r.id, queued_at: ts })))
    }
    await saveLink(db, link)
  })
  return link
}

async function openLink(db: TrainingDB, userId: string): Promise<SyncLink> {
  const link = await getLink(db)
  if (!link) return linkAccount(db, userId)
  if (link.user_id !== userId) throw new AccountMismatchError()
  return link.tables === SYNC_TABLES.join() ? link : { ...link, tables: SYNC_TABLES.join(), cursor: 0 }
}

const isRow = (d: unknown): d is { id: string; updated_at: string } =>
  !!d && typeof d === 'object' && typeof (d as { id?: unknown }).id === 'string' && typeof (d as { updated_at?: unknown }).updated_at === 'string'

async function pull(db: TrainingDB, remote: Remote, link: SyncLink): Promise<number> {
  let applied = 0
  for (;;) {
    const page = await remote.pull(link.cursor, PULL_PAGE)
    for (const table of SYNC_TABLES) {
      const rows = page.filter((r) => r.tbl === table && isRow(r.data)).map((r) => r.data)
      if (rows.length) applied += await mergeRows(db, table, rows as RowByTable[typeof table][], { enqueue: false })
    }
    if (page.length) {
      link.cursor = page[page.length - 1].seq
      await saveLink(db, link)
    }
    if (page.length < PULL_PAGE) return applied
  }
}

async function push(db: TrainingDB, remote: Remote): Promise<number> {
  let sent = 0
  for (;;) {
    const entries = await db.sync_queue.orderBy('seq').limit(PUSH_BATCH).toArray()
    if (entries.length === 0) return sent
    const unique = new Map(entries.map((e) => [`${e.table}|${e.row_id}`, e]))
    const rows: PushRow[] = []
    for (const e of unique.values()) {
      const data = (await db.table(e.table).get(e.row_id)) as object | undefined
      if (data) rows.push({ tbl: e.table, id: e.row_id, data })
    }
    if (rows.length) await remote.push(rows)
    // Only the entries read above: a change made during the upload has its own, later entry.
    await db.sync_queue.bulkDelete(entries.map((e) => e.seq!))
    sent += rows.length
  }
}

const desc = (a: string, b: string) => (a < b ? 1 : a > b ? -1 : 0)

/**
 * Two devices may each have an active plan of the same type (e.g. the same plan imported twice).
 * Keeps the one used last: latest session, else latest change. Cheap when there is nothing to settle.
 */
export async function settleActivePlans(db: TrainingDB) {
  await db.transaction('rw', [db.plans, db.rehab_plans, db.sessions, db.sync_queue], async () => {
    const byType = new Map<string, Plan[]>()
    for (const p of alive(await db.plans.toArray())) if (p.is_active) byType.set(p.type, [...(byType.get(p.type) ?? []), p])
    for (const plans of byType.values()) {
      if (plans.length < 2) continue
      const used = new Map<string, string>()
      for (const p of plans) {
        const sessions = alive(await db.sessions.where('plan_id').equals(p.id).toArray())
        used.set(p.id, sessions.reduce((max, s) => (s.started_at > max ? s.started_at : max), ''))
      }
      const [, ...rest] = plans.sort(
        (a, b) => desc(used.get(a.id)!, used.get(b.id)!) || desc(a.updated_at, b.updated_at) || desc(a.id, b.id),
      )
      await putRows(db, 'plans', rest.map((p) => ({ ...p, is_active: false })))
    }

    const rehab = alive(await db.rehab_plans.toArray()).filter((p) => p.is_active)
    if (rehab.length > 1) {
      const [, ...rest] = rehab.sort((a, b) => b.version - a.version || desc(a.imported_at, b.imported_at))
      await putRows(db, 'rehab_plans', rest.map((p) => ({ ...p, is_active: false })))
    }
  })
}

export interface SyncResult {
  pulled: number
  pushed: number
}

/** One full round: download, settle, upload. Safe to repeat and to abort at any point. */
export async function syncOnce(db: TrainingDB, remote: Remote, userId: string): Promise<SyncResult> {
  const link = await openLink(db, userId)
  const pulled = await pull(db, remote, link)
  await settleActivePlans(db)
  const pushed = await push(db, remote)
  await saveLink(db, { ...link, last_sync: nowIso() })
  return { pulled, pushed }
}
