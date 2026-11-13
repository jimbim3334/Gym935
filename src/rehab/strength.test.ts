import 'fake-indexeddb/auto'
import { readFileSync } from 'node:fs'
import { beforeEach, expect, it } from 'vitest'
import { TrainingDB } from '../db/db.ts'
import { ensureSeed } from '../db/seed.ts'
import { commitImport } from '../plan/importPlan.ts'
import { buildIndex, collectRefs, resolveRef } from '../plan/match.ts'
import type { ExercisePlanData } from '../plan/schema.ts'
import { validatePlanText } from '../plan/validate.ts'
import { expandRows } from '../session/rows.ts'
import { finishSession, logSet, startSession } from '../session/session.ts'
import { rehabMeta } from './apply.ts'
import { rehabPlanSchema } from './schema.ts'
import { importRehabPlan, patchLog } from './store.ts'
import { addDays } from './today.ts'
import { applyRehabOnFinish, computeShoulder, decide, linkDecisions, prepareRehabStart } from './strength.ts'

let db: TrainingDB
beforeEach(async () => {
  db = new TrainingDB(`test-${Math.random()}`)
  await ensureSeed(db)
})

async function importStrength() {
  const res = validatePlanText(readFileSync(new URL('../../docs/examples/strength.json', import.meta.url), 'utf8'))
  if (!res.ok) throw new Error('invalid')
  const plan = res.plan as ExercisePlanData
  const index = buildIndex(await db.exercises.toArray(), await db.exercise_aliases.toArray())
  const refs = collectRefs(plan)
  const resolved = new Map<string, string>()
  const decisions = new Map()
  for (const ref of refs) {
    const r = resolveRef(ref, index, plan.exercise_definitions)
    if (r.status === 'resolved') resolved.set(ref.key, r.exercise_id)
    else decisions.set(ref.key, { kind: 'create', definition: r.definition! })
  }
  return commitImport(db, { plan, refs, resolved, decisions, activate: true })
}

it('unlock taken on the card is stored on the ladder only after the session is finished', async () => {
  const strength = await importStrength()
  const day = strength.data.weeks[0].days[0]
  const first = (day.items[0] as { exercise_id: string }).exercise_id

  const rehab = rehabPlanSchema.parse(JSON.parse(readFileSync(new URL('./fixtures/rehab-plan.json', import.meta.url), 'utf8')))
  // Treat the day's first exercise as the EZ curls on the ladder; start the program two weeks ago (cycle 3).
  const today = '2026-12-01'
  rehab.phase.programmStart = addDays(today, -14)
  rehab.zuordnung = [{ uebung: first, tag: 'wiedereinfuehrung', rehabId: 'ez-curls', alternative: null }]
  await importRehabPlan(db, rehab, { source: 'seed' })
  for (let i = 0; i < 3; i++) await patchLog(db, addDays(today, -i), rehab, { schmerzRe: 0, schmerzLi: 0, stechen: false })

  const ctx = (await computeShoulder(db, strength, day, today))!
  const unlock = ctx.suggestions.find((s) => s.type === 'unlock')!
  expect(unlock).toMatchObject({ exerciseId: first, ladder: { id: 'ez-curls', action: 'unlock' } })
  await decide(db, ctx, strength, day, [unlock], 'uebernommen')

  const prep = (await prepareRehabStart(db, strength, day, today))!
  const meta = rehabMeta(prep.items[0])
  expect(meta).toMatchObject({ ladderId: 'ez-curls', upper: true })
  expect(prep.items[0].sets.filter((g) => g.type !== 'warmup')).toEqual([expect.objectContaining({ count: 2, rir: 4 })])

  const sessionId = await startSession(db, strength, 1, day, prep)
  await linkDecisions(db, prep.ctx, sessionId)
  expect((await db.rehab_ladder.get('ez-curls'))?.status).toBe('gesperrt')

  const [item] = await db.session_items.where('session_id').equals(sessionId).sortBy('position')
  const row = expandRows(prep.items[0]).find((r) => r.type !== 'warmup')!
  await logSet(db, { item, row, values: { weight_kg: 20, reps: 12, rir: 4 } })
  await finishSession(db, sessionId)
  await applyRehabOnFinish(db, sessionId)

  const l = await db.rehab_ladder.get('ez-curls')
  expect(l).toMatchObject({ status: 'aktiv', stufe: 0 })
  expect(l?.freigeschaltet_am).toBeTruthy()
  expect(l?.zuletzt_trainiert).toBe(l?.freigeschaltet_am)
  const adj = await db.rehab_adjustments.toArray()
  expect(adj).toEqual([expect.objectContaining({ quelle: 'regel', text: expect.stringContaining('freigeschaltet') })])
})
