import 'fake-indexeddb/auto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { TrainingDB } from '../db/db.ts'
import { putRows, softDelete } from '../db/mutate.ts'
import { ensureSeed } from '../db/seed.ts'
import type { Plan, Session } from '../db/types.ts'
import { rehabPlanSchema } from '../rehab/schema.ts'
import { getActiveRehabPlan, importRehabPlan } from '../rehab/store.ts'
import { AccountMismatchError, getLink, linkAccount, syncOnce, type PulledRow, type PushRow, type Remote } from './engine.ts'

const ME = '00000000-0000-0000-0000-000000000001'
const OTHER = '00000000-0000-0000-0000-000000000002'
const schema = readFileSync(new URL('../../supabase/schema.sql', import.meta.url), 'utf8')

let pg: PGlite

/** Runs the real schema with the parts of Supabase it relies on: roles, auth.users, auth.uid(). */
beforeAll(async () => {
  pg = new PGlite()
  await pg.exec(`
    create role anon; create role authenticated;
    create schema auth; grant usage on schema auth to anon, authenticated;
    create table auth.users (id uuid primary key);
    insert into auth.users values ('${ME}'), ('${OTHER}');
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('app.uid', true), '')::uuid $$;
  `)
  await pg.exec(schema)
  await pg.exec(schema) // Running it twice must be harmless.
}, 60_000)

beforeEach(() => pg.exec('delete from public.sync_rows'))

const as = <T>(role: 'anon' | 'authenticated', uid: string, sql: string, params: unknown[] = []) =>
  pg.transaction(async (tx) => {
    await tx.exec(`set local role ${role}; set local app.uid = '${uid}';`)
    return (await tx.query<T>(sql, params)).rows
  })

const remoteFor = (uid: string): Remote => ({
  pull: async (after, limit) =>
    (await as<PulledRow>('authenticated', uid, 'select tbl, id, data, seq from public.sync_rows where seq > $1 order by seq limit $2', [after, limit])).map(
      (r) => ({ ...r, seq: Number(r.seq) }),
    ),
  push: async (rows: PushRow[]) => void (await as('authenticated', uid, 'select public.push_rows($1::jsonb)', [JSON.stringify(rows)])),
})

const device = async () => {
  const db = new TrainingDB(`sync-${Math.random()}`)
  await ensureSeed(db)
  return db
}
const sync = (db: TrainingDB) => syncOnce(db, remoteFor(ME), ME)

const session = (id: string, extra: Partial<Session> = {}) =>
  ({ id, plan_id: null, plan_type: 'strength', plan_version: null, week: null, day_key: null, day_name: id, date: '2026-12-20', started_at: '2026-12-20T10:00:00.000Z', finished_at: null, ...extra }) as Session

const plan = (id: string, extra: Partial<Plan> = {}) =>
  ({ id, type: 'strength', name: 'Plan', version: 1, is_active: true, imported_at: '2026-12-01T00:00:00.000Z', source: 'import', current_week: 1, data: { weeks: [] }, ...extra }) as unknown as Plan

/** updated_at has millisecond resolution; make sure the next write is newer. */
const tick = () => new Promise((r) => setTimeout(r, 3))

describe('sync', () => {
  it('uploads existing data on first sign-in, but not the untouched catalog', async () => {
    const a = await device()
    await putRows(a, 'sessions', [session('s1')])
    await a.sync_queue.clear() // e.g. data from before the queue existed
    expect(await sync(a)).toEqual({ pulled: 0, pushed: 1 })
    expect(await a.sync_queue.count()).toBe(0)

    const b = await device()
    expect(await sync(b)).toEqual({ pulled: 1, pushed: 0 })
    expect((await b.sessions.get('s1'))?.day_name).toBe('s1')
    expect(await b.sync_queue.count()).toBe(0)
  })

  it('carries the exercise list of the mini routine to the other device', async () => {
    const base = JSON.parse(readFileSync(new URL('../rehab/fixtures/rehab-plan.json', import.meta.url), 'utf8'))
    base.miniRoutine.uebungen = [{ id: 'eins', name: 'Übung 1', dosierung: '1 × 10', cues: ['Cue'], beiRot: true }]
    const mobility = rehabPlanSchema.parse(base)
    const [a, b] = [await device(), await device()]
    await importRehabPlan(a, mobility, { source: 'import' })
    await sync(a)
    await sync(b)
    expect((await getActiveRehabPlan(b))?.plan).toEqual(mobility)
  })

  it('carries edits and deletions both ways', async () => {
    const [a, b] = [await device(), await device()]
    await putRows(a, 'sessions', [session('s1'), session('s2')])
    await sync(a)
    await sync(b)
    await tick()
    await putRows(b, 'sessions', [{ ...(await b.sessions.get('s1'))!, notes: 'vom Mac' }])
    await softDelete(b, 'sessions', 's2')
    await sync(b)
    await sync(a)
    expect((await a.sessions.get('s1'))?.notes).toBe('vom Mac')
    expect((await a.sessions.get('s2'))?.deleted_at).toBeTruthy()
  })

  it('keeps the newer edit, whichever device syncs first', async () => {
    for (const olderFirst of [true, false]) {
      const [a, b] = [await device(), await device()]
      const id = `c-${olderFirst}`
      await putRows(a, 'sessions', [session(id)])
      await sync(a)
      await sync(b)
      await tick()
      await putRows(a, 'sessions', [{ ...(await a.sessions.get(id))!, notes: 'alt' }])
      await tick()
      await putRows(b, 'sessions', [{ ...(await b.sessions.get(id))!, notes: 'neu' }])
      for (const db of olderFirst ? [a, b, a] : [b, a, b]) await sync(db)
      expect([(await a.sessions.get(id))?.notes, (await b.sessions.get(id))?.notes]).toEqual(['neu', 'neu'])
    }
  })

  it('pages through more rows than one request holds', async () => {
    const [a, b] = [await device(), await device()]
    await putRows(a, 'sessions', Array.from({ length: 1203 }, (_, i) => session(`n${i}`)))
    expect((await sync(a)).pushed).toBe(1203)
    expect((await sync(b)).pulled).toBe(1203)
    expect((await sync(b)).pulled).toBe(0)
  })

  it('keeps changes queued when the upload fails or a row changes meanwhile', async () => {
    const a = await device()
    await linkAccount(a, ME)
    await putRows(a, 'sessions', [session('s1')])
    const real = remoteFor(ME)
    await expect(syncOnce(a, { ...real, push: () => Promise.reject(new Error('offline')) }, ME)).rejects.toThrow('offline')
    expect(await a.sync_queue.count()).toBe(1)

    let first = true
    await syncOnce(
      a,
      {
        ...real,
        push: async (rows) => {
          await real.push(rows)
          if (!first) return
          first = false
          await tick()
          await putRows(a, 'sessions', [{ ...(await a.sessions.get('s1'))!, notes: 'während Upload' }])
        },
      },
      ME,
    )
    const b = await device()
    await sync(b)
    expect((await b.sessions.get('s1'))?.notes).toBe('während Upload')
  })

  it('leaves one active plan per type: the one trained with last', async () => {
    const [phone, mac] = [await device(), await device()]
    await putRows(phone, 'plans', [plan('phone', { current_week: 4 })])
    await putRows(phone, 'sessions', [session('s1', { plan_id: 'phone' })])
    await sync(phone)
    await tick()
    await putRows(mac, 'plans', [plan('mac'), plan('run', { type: 'cardio' })])
    await sync(mac)
    await sync(phone)
    for (const db of [phone, mac]) {
      const active = (await db.plans.toArray()).filter((p) => p.is_active).map((p) => p.id)
      expect(active.sort()).toEqual(['phone', 'run'])
    }
  })

  it('refuses to mix accounts and downloads again after a table update', async () => {
    const a = await device()
    await putRows(a, 'sessions', [session('s1')])
    await sync(a)
    await expect(syncOnce(a, remoteFor(OTHER), OTHER)).rejects.toThrow(AccountMismatchError)

    await a.meta.put({ key: 'sync_link', value: { ...(await getLink(a))!, tables: 'sessions' } })
    await a.sessions.clear()
    expect((await sync(a)).pulled).toBe(1)
  })
})

describe('access rules', () => {
  it('shows and changes only own rows, nothing without sign-in', async () => {
    const row = { tbl: 'sessions', id: 's1', data: { id: 's1', updated_at: '2026-12-20T10:00:00.000Z', n: 1 } }
    await remoteFor(ME).push([row])
    expect(await remoteFor(OTHER).pull(0, 10)).toEqual([])

    // Same id from another account is a separate row.
    await remoteFor(OTHER).push([{ ...row, data: { ...row.data, n: 2, updated_at: '2026-12-21T10:00:00.000Z' } }])
    expect((await remoteFor(ME).pull(0, 10)).map((r) => (r.data as { n: number }).n)).toEqual([1])

    await expect(as('authenticated', OTHER, `insert into public.sync_rows values ('${ME}', 't', 'x', '{}', now(), 1)`)).rejects.toThrow(/row-level security/)
    await expect(as('anon', '', 'select * from public.sync_rows')).rejects.toThrow(/permission denied/)
    await expect(as('anon', '', `select public.push_rows('[]')`)).rejects.toThrow(/permission denied/)
    await expect(as('authenticated', '', `select public.push_rows('[]')`)).rejects.toThrow(/not authenticated/)
  })
})
