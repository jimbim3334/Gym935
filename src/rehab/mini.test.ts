import 'fake-indexeddb/auto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { exportBackup, importBackup } from '../backup/backup.ts'
import { TrainingDB } from '../db/db.ts'
import { diffPlans } from './diff.ts'
import { buildMobilityPrompt } from './prompt.ts'
import type { RehabPlanData } from './schema.ts'
import { buildClaudeExport, getActiveRehabPlan, importRehabBundle, importRehabPlan, parseRehabJson, patchLog } from './store.ts'
import { miniUebungen, nextAktivWechsel } from './today.ts'

/** Plan from before the field existed: bws + aktivWechsel only. */
const oldJson = JSON.parse(readFileSync(new URL('./fixtures/rehab-plan.json', import.meta.url), 'utf8'))
const uebungen = [
  { id: 'eins', name: 'Übung 1', dosierung: '1 × 10', cues: ['Cue „a“', 'Cue b'], beiRot: true },
  { id: 'zwei', name: 'Übung 2', dosierung: '2 × 30 s pro Seite', cues: [], beiRot: false },
  { id: 'drei', name: 'Übung 3', dosierung: '1 × 15', cues: ['Cue c'], beiRot: true },
  { id: 'vier', name: 'Übung 4', dosierung: '3 × 8', cues: [], beiRot: false },
]
const withMini = (mini: object) => ({ ...oldJson, version: 2, miniRoutine: { ...oldJson.miniRoutine, ...mini } })
const parse = (json: unknown): RehabPlanData => {
  const res = parseRehabJson(JSON.stringify(json))
  if (!res.ok || res.kind !== 'plan') throw new Error(JSON.stringify(res))
  return res.plan
}
const errors = (json: unknown) => {
  const res = parseRehabJson(JSON.stringify(json))
  return res.ok ? [] : res.errors.map((e) => `${e.where}: ${e.message}`)
}
const oldPlan = parse(oldJson)
const newPlan = parse(withMini({ uebungen }))
const newDb = () => new TrainingDB(`mini-${Math.random()}`)
const ids = (list: { id: string }[] | null) => list?.map((u) => u.id)

describe('mini routine: which exercises are shown', () => {
  it('keeps bws and aktivWechsel for an old plan, also on red days', () => {
    expect('uebungen' in oldPlan.miniRoutine).toBe(false)
    for (const ampel of ['gruen', 'gelb', 'rot', null] as const) expect(miniUebungen(oldPlan, ampel)).toBeNull()
    expect(oldPlan.miniRoutine.bws?.name).toBe('Übung A')
    expect(nextAktivWechsel(oldPlan, [])?.name).toBe('Übung B')
  })

  it('treats an empty list like a missing one', () => {
    expect(miniUebungen(parse(withMini({ uebungen: [] })), 'gruen')).toBeNull()
  })

  it('lists all four exercises in order, and only the marked ones on red', () => {
    for (const ampel of ['gruen', 'gelb', null] as const) expect(ids(miniUebungen(newPlan, ampel))).toEqual(['eins', 'zwei', 'drei', 'vier'])
    expect(ids(miniUebungen(newPlan, 'rot'))).toEqual(['eins', 'drei'])
    const none = parse(withMini({ uebungen: uebungen.map((u) => ({ ...u, beiRot: false })) }))
    expect(miniUebungen(none, 'rot')).toEqual([])
  })
})

describe('mini routine: import validation', () => {
  it('needs bws only without uebungen', () => {
    const { bws: _bws, aktivWechsel: _a, ...rest } = oldJson.miniRoutine
    expect(errors({ ...oldJson, miniRoutine: { ...rest, uebungen } })).toEqual([])
    expect(errors({ ...oldJson, miniRoutine: rest })[0]).toContain('miniRoutine › bws')
    expect(errors({ ...oldJson, miniRoutine: { ...rest, uebungen: [] } })[0]).toContain('miniRoutine › bws')
  })

  it('fills in missing cues and hides unmarked exercises on red', () => {
    const plan = parse(withMini({ uebungen: [{ id: 'x', name: 'X' }] }))
    expect(plan.miniRoutine.uebungen).toEqual([{ id: 'x', name: 'X', cues: [], beiRot: false }])
    expect(miniUebungen(plan, 'rot')).toEqual([])
  })

  it('reports missing names, wrong types and duplicate ids with their place', () => {
    expect(errors(withMini({ uebungen: [uebungen[0], { id: 'zwei' }] }))[0]).toContain('miniRoutine › uebungen › [2] › name')
    expect(errors(withMini({ uebungen: [{ ...uebungen[0], beiRot: 'ja' }] }))[0]).toContain('[1] › beiRot')
    expect(errors(withMini({ uebungen: [uebungen[0], uebungen[0]] }))[0]).toContain('„eins“ kommt doppelt vor')
  })
})

describe('mini routine: the field is never lost', () => {
  it('survives saving, export for Claude and re-import without a new version', async () => {
    const db = newDb()
    await importRehabPlan(db, newPlan, { source: 'import' })
    const row = (await getActiveRehabPlan(db))!
    expect(row.plan.miniRoutine.uebungen).toEqual(uebungen)

    const text = buildClaudeExport({ plan: row.plan, ladder: await db.rehab_ladder.toArray(), logs: [], adjustments: [], today: '2026-12-24' })
    const back = parseRehabJson(text)
    if (!back.ok || back.kind !== 'bundle') throw new Error('parse')
    expect(back.bundle.plan.miniRoutine).toEqual(newPlan.miniRoutine)
    expect((await importRehabBundle(db, back.bundle)).planCreated).toBe(false)
  })

  it('survives a backup and is in the prompt for the AI', async () => {
    const [db, other] = [newDb(), newDb()]
    await importRehabPlan(db, newPlan, { source: 'import' })
    await importBackup(other, JSON.parse(JSON.stringify(await exportBackup(db))))
    expect((await getActiveRehabPlan(other))?.plan.miniRoutine.uebungen).toEqual(uebungen)

    const prompt = buildMobilityPrompt(newPlan, [])
    const json = prompt.slice(prompt.indexOf('## Mein aktueller Plan') + 22, prompt.indexOf('## Übungsliste'))
    expect(JSON.parse(json).miniRoutine.uebungen).toEqual(uebungen)
    expect(buildMobilityPrompt(oldPlan, [])).toContain('"beiRot"')
  })

  it('keeps counter and check-ins when the plan switches to uebungen', async () => {
    const db = newDb()
    await importRehabPlan(db, oldPlan, { source: 'import' })
    await patchLog(db, '2026-12-23', oldPlan, { mini: 2, schmerzRe: 1, stabi: { 'ar-statisch': true } })
    const before = await db.rehab_logs.toArray()
    await importRehabPlan(db, newPlan, { source: 'import' })
    expect(await db.rehab_logs.toArray()).toEqual(before)
    expect(newPlan.miniRoutine.zielProTag).toBe(oldPlan.miniRoutine.zielProTag)
  })

  it('names added, changed and removed exercises before an import', () => {
    const texts = (a: RehabPlanData, b: RehabPlanData) => diffPlans(a, b).filter((c) => c.bereich === 'Mini-Routine').map((c) => c.text)
    expect(texts(oldPlan, newPlan)).toEqual(['neu: Übung 1', 'neu: Übung 2', 'neu: Übung 3', 'neu: Übung 4'])
    expect(texts(newPlan, oldPlan)).toHaveLength(4)
    const changed = structuredClone(newPlan)
    changed.miniRoutine.uebungen![1].dosierung = '3 × 30 s'
    changed.miniRoutine.zielProTag = 1
    expect(texts(newPlan, changed)).toEqual(['geändert: Übung 2', 'Angaben geändert'])
    const swapped = structuredClone(newPlan)
    swapped.miniRoutine.uebungen!.reverse()
    expect(texts(newPlan, swapped)).toEqual(['Reihenfolge der Übungen geändert'])
  })
})
