import 'fake-indexeddb/auto'
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it } from 'vitest'
import { exportBackup } from '../backup/backup.ts'
import { TrainingDB } from '../db/db.ts'
import { computeAmpel, type AmpelInput } from './ampel.ts'
import { rehabPlanSchema } from './schema.ts'
import { getActiveRehabPlan, importRehabBundle, importRehabPlan, parseRehabJson, saveLog } from './store.ts'

/** Same structure as the real seed, but without personal log data (the real one stays out of the public repo). */
export const fixtureText = readFileSync(new URL('./fixtures/rehab-plan.json', import.meta.url), 'utf8')
const fixturePlan = rehabPlanSchema.parse(JSON.parse(fixtureText))

const bundle = {
  plan: JSON.parse(fixtureText),
  logs: [
    { datum: '2026-10-31', schmerzRe: null, schmerzLi: null, mini: 1, tagestyp: [] },
    { datum: '2026-11-04', schmerzRe: 0, schmerzLi: 0, stechen: false, morgen: 'gleich', mini: 1, stabi: { 'ar-statisch': true } },
  ],
  anpassungslog: [
    { datum: '2026-10-25', text: 'Plan erstellt' },
    { datum: '2026-11-13', text: 'Plan in die App übertragen' },
  ],
}

let db: TrainingDB
beforeEach(() => {
  db = new TrainingDB(`test-${Math.random()}`)
})

describe('rehab seed import', () => {
  it('parses a bundle and a bare plan', () => {
    expect(parseRehabJson(JSON.stringify(bundle))).toMatchObject({ ok: true, kind: 'bundle' })
    expect(parseRehabJson(fixtureText)).toMatchObject({ ok: true, kind: 'plan' })
    const broken = parseRehabJson(JSON.stringify({ ...bundle.plan, ampel: { gruenMaxSchmerz: 'zwei' } }))
    expect(broken.ok).toBe(false)
  })

  it('is idempotent and fills ladder, logs and adjustments', async () => {
    const parsed = parseRehabJson(JSON.stringify(bundle))
    if (!parsed.ok || parsed.kind !== 'bundle') throw new Error('parse')
    const first = await importRehabBundle(db, parsed.bundle)
    expect(first).toMatchObject({ planCreated: true, planVersion: 1, logsAdded: 2, adjustmentsAdded: 2 })
    const again = await importRehabBundle(db, parsed.bundle)
    expect(again).toMatchObject({ planCreated: false, planVersion: 1, logsAdded: 0, logsSkipped: 2, adjustmentsAdded: 0 })

    expect(await db.rehab_plans.count()).toBe(1)
    expect(await db.rehab_logs.count()).toBe(2)
    expect(await db.rehab_adjustments.count()).toBe(2)
    expect((await db.rehab_ladder.toArray()).map((l) => [l.id, l.status, l.stufe])).toContainEqual(['ez-curls', 'gesperrt', 0])
    // Traffic light is recomputed on import.
    expect((await db.rehab_logs.get('2026-11-04'))?.ampel).toBe('gruen')
    expect((await db.rehab_logs.get('2026-10-31'))?.ampel).toBeNull()
  })

  it('never overwrites a local check-in with seed data', async () => {
    await importRehabPlan(db, fixturePlan, { source: 'seed' })
    await saveLog(db, { ...rehabPlanLog('2026-11-04'), schmerzRe: 4 }, fixturePlan)
    const parsed = parseRehabJson(JSON.stringify(bundle))
    if (!parsed.ok || parsed.kind !== 'bundle') throw new Error('parse')
    await importRehabBundle(db, parsed.bundle)
    expect((await db.rehab_logs.get('2026-11-04'))?.schmerzRe).toBe(4)
  })

  it('stores a changed plan as a new active version and keeps the old one', async () => {
    await importRehabPlan(db, fixturePlan, { source: 'seed' })
    const changed = structuredClone(fixturePlan)
    changed.version = 3
    changed.wiedereinfuehrung.uebungen[0].status = 'aktiv'
    changed.wiedereinfuehrung.uebungen[0].stufe = 1
    const res = await importRehabPlan(db, changed, { source: 'import', note: 'Plan v3 importiert' })
    expect(res).toMatchObject({ created: true, plan: { version: 2 } })
    expect(await db.rehab_plans.count()).toBe(2)
    expect((await getActiveRehabPlan(db))?.plan.version).toBe(3)
    expect(await db.rehab_ladder.get('ez-curls')).toMatchObject({ status: 'aktiv', stufe: 1 })
    expect((await db.rehab_adjustments.toArray()).map((a) => a.quelle)).toEqual(['import'])
  })

  it('includes rehab tables in the backup', async () => {
    await importRehabPlan(db, fixturePlan, { source: 'seed' })
    const backup = await exportBackup(db)
    expect(backup.tables.rehab_plans).toHaveLength(1)
    expect(backup.tables.rehab_ladder?.length).toBeGreaterThan(0)
  })
})

function rehabPlanLog(datum: string) {
  return { datum, stechenWobei: '', instabilWobei: '', morgenNachziehen: false, mini: 0, stabi: {}, tagestyp: [], motorrad: { finger: [] }, rueckenText: '', warnzeichen: [], notiz: '', ampelGruende: [] }
}

describe('ampel', () => {
  const base: AmpelInput = {
    schmerzRe: null,
    schmerzLi: null,
    stechen: false,
    stechenWobei: '',
    instabil: false,
    instabilWobei: '',
    morgen: null,
    morgenNachziehen: false,
    warnzeichen: [],
  }
  const at = (patch: Partial<AmpelInput>) => computeAmpel({ ...base, ...patch }, fixturePlan)

  it.each([
    [0, 'gruen'],
    [2, 'gruen'],
    [3, 'gelb'],
    [4, 'gelb'],
    [5, 'rot'],
    [8, 'rot'],
  ])('pain %i → %s', (s, ampel) => {
    expect(at({ schmerzRe: s }).ampel).toBe(ampel)
    expect(at({ schmerzLi: s, schmerzRe: 0 }).ampel).toBe(ampel)
  })

  it('takes the worse side and ignores a missing one', () => {
    expect(at({ schmerzRe: 1, schmerzLi: 4 }).ampel).toBe('gelb')
    expect(at({ schmerzRe: null, schmerzLi: 1 }).ampel).toBe('gruen')
  })

  it('stabbing pain is red even at pain 0', () => {
    const r = at({ schmerzRe: 0, stechen: true, stechenWobei: 'beim Anziehen' })
    expect(r.ampel).toBe('rot')
    expect(r.gruende[0]).toBe('Stechen (beim Anziehen)')
  })

  it('instability alone is yellow', () => {
    expect(at({ schmerzRe: 0, instabil: true })).toEqual({ ampel: 'gelb', gruende: ['Instabilitätsgefühl'] })
  })

  it('morning pull is yellow, morning worse is red', () => {
    expect(at({ schmerzRe: 0, morgenNachziehen: true }).ampel).toBe('gelb')
    expect(at({ schmerzRe: 0, morgen: 'schlechter' }).ampel).toBe('rot')
  })

  it('any warning sign is red, with its text as reason', () => {
    const r = at({ schmerzRe: 0, warnzeichen: ['nacht'] })
    expect(r.ampel).toBe('rot')
    expect(r.gruende).toEqual(['Warnzeichen: Starke Nachtschmerzen'])
  })

  it('lists every matching condition', () => {
    const r = at({ schmerzRe: 5, instabil: true, morgen: 'schlechter' })
    expect(r.ampel).toBe('rot')
    expect(r.gruende).toHaveLength(3)
  })

  it('is incomplete without pain values', () => {
    expect(at({})).toEqual({ ampel: null, gruende: [] })
    // …unless something makes it red or yellow anyway.
    expect(at({ instabil: true }).ampel).toBe('gelb')
  })

  it('reads thresholds from the plan', () => {
    const strict = { ...fixturePlan, ampel: { ...fixturePlan.ampel, gruenMaxSchmerz: 1, gelbMaxSchmerz: 3 } }
    expect(computeAmpel({ ...base, schmerzRe: 2 }, strict).ampel).toBe('gelb')
    expect(computeAmpel({ ...base, schmerzRe: 4 }, strict).ampel).toBe('rot')
  })
})
