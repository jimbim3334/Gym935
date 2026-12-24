import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { SEED_EXERCISES } from '../catalog/seed.ts'
import { normalizeName } from '../lib/text.ts'
import { parseDose } from './engine.ts'
import { buildMobilityPrompt, MOBILITY_EXAMPLE } from './prompt.ts'
import { rehabPlanSchema } from './schema.ts'
import { isMobilityJson, parseRehabJson, planWithLadder } from './store.ts'
import { resolveZuordnung } from './zuordnung.ts'

const example = readFileSync(new URL('../../docs/examples/rehab.json', import.meta.url), 'utf8')
const read = (name: string) => readFileSync(new URL(`../../docs/examples/${name}.json`, import.meta.url), 'utf8')
const plan = rehabPlanSchema.parse(MOBILITY_EXAMPLE)
const aliases = SEED_EXERCISES.flatMap((e) => e.aliases.map((a) => ({ alias_norm: normalizeName(a), exercise_id: e.id })))

describe('mobility example', () => {
  it('is importable and matches the docs file', () => {
    expect(parseRehabJson(example)).toMatchObject({ ok: true, kind: 'plan' })
    expect(JSON.parse(example)).toEqual(MOBILITY_EXAMPLE)
  })

  it('only uses doses, ids and exercises the app can resolve', () => {
    expect(plan.wiedereinfuehrung.dosierungsLeiter.map(parseDose)).not.toContain(null)
    expect(resolveZuordnung(plan, SEED_EXERCISES, aliases).unresolved).toEqual([])
    const ids = [...plan.wiedereinfuehrung.uebungen, ...plan.stabiBlock.uebungen].map((u) => u.id)
    for (const z of plan.zuordnung) if (z.rehabId) expect(ids).toContain(z.rehabId)
  })
})

describe('mobility prompt', () => {
  it('shows the example when there is no plan yet', () => {
    const text = buildMobilityPrompt(null, [])
    expect(text).toContain('Erstelle mir einen Mobility-Plan')
    expect(text).toContain(plan.phase.name)
    expect(text).not.toContain('"weeks"')
  })

  it('carries the current plan with its ladder state, so the answer can be imported again', () => {
    const now = '2026-01-20T00:00:00.000Z'
    const ladder = [{ id: 'pushdowns', status: 'aktiv' as const, stufe: 2, freigeschaltet_am: null, zuletzt_trainiert: null, created_at: now, updated_at: now, deleted_at: null }]
    const current = planWithLadder({ ...plan, hinweis: 'Erst „locker“, dann mehr' }, ladder)
    const text = buildMobilityPrompt(current, [{ id: 'dip', name: 'Dip' }], 'Mehr Hüfte')
    expect(text).toContain('Mehr Hüfte')
    const json = text.slice(text.indexOf('## Mein aktueller Plan') + 22, text.indexOf('## Übungsliste'))
    const back = parseRehabJson(json)
    if (!back.ok || back.kind !== 'plan') throw new Error('parse')
    expect(back.plan).toEqual(current)
    expect(back.plan.wiedereinfuehrung.uebungen[0]).toMatchObject({ status: 'aktiv', stufe: 2 })
  })
})

describe('telling plan formats apart', () => {
  const weekly = JSON.stringify({ format_version: 1, type: 'rehab', name: 'Alt', weeks: [] })

  it('recognizes mobility plans, exports, incomplete plans and old weekly ones', () => {
    expect(isMobilityJson(example)).toBe(true)
    expect(isMobilityJson('```json\n' + example + '\n```')).toBe(true)
    expect(isMobilityJson(JSON.stringify({ _info: 'x', plan: MOBILITY_EXAMPLE, logs: [] }))).toBe(true)
    expect(isMobilityJson(JSON.stringify({ version: 2, miniRoutine: {} }))).toBe(true)
    expect(isMobilityJson(weekly)).toBe(true)
  })

  it('leaves strength, cardio and broken input to the normal import', () => {
    for (const text of [read('strength'), read('cardio'), '{ kaputt', '[]', 'null', '']) expect(isMobilityJson(text)).toBe(false)
  })

  it('explains weekly plans instead of listing missing fields', () => {
    const old = parseRehabJson(weekly)
    const strength = parseRehabJson(read('strength'))
    if (old.ok || strength.ok) throw new Error('should fail')
    expect(old.errors).toHaveLength(1)
    expect(old.errors[0].message).toContain('Wochenplan')
    expect(strength.errors).toHaveLength(1)
    expect(strength.errors[0].message).toContain('Strength-Plan')
  })
})
