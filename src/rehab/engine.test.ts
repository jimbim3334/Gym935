import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { suggestAdjustments, type EngineInput, type EngineLog, type LadderState, type PlannedExercise } from './engine.ts'
import { rehabPlanSchema } from './schema.ts'
import type { TagInfo } from './zuordnung.ts'

const plan = rehabPlanSchema.parse(JSON.parse(readFileSync(new URL('./fixtures/rehab-plan.json', import.meta.url), 'utf8')))
// Cycle 1 = 16.–22.11., cycle 2 = 23.–29.11., cycle 3 = 30.11.–6.12.

const tag = (t: TagInfo['tag'], extra: Partial<TagInfo> = {}): TagInfo => ({ tag: t, rehabId: null, alternativeId: null, alternativeName: null, cues: [], ...extra })
const tags = new Map<string, TagInfo>([
  ['leg-press', tag('neutral')],
  ['lat-pulldown', tag('sicher')],
  ['preacher', tag('sicher')],
  ['overhead-tri', tag('sicher')],
  ['reverse-pec', tag('sicher')],
  ['ez-curl', tag('wiedereinfuehrung', { rehabId: 'ez-curls', alternativeId: 'preacher', alternativeName: 'Preacher Curl' })],
  ['pushdown', tag('wiedereinfuehrung', { rehabId: 'pushdowns', alternativeId: 'overhead-tri', alternativeName: 'Overhead-Trizeps' })],
  ['lateral', tag('wiedereinfuehrung', { rehabId: 'seitheben-kh', alternativeId: 'reverse-pec', alternativeName: 'Reverse Pec Deck' })],
  ['hammer', tag('pausiert', { alternativeId: 'preacher', alternativeName: 'Preacher Curl' })],
  ['bench', tag('pausiert')],
  ['band-er', tag('stabi')],
])

const ex = (index: number, exerciseId: string, rir = 3, count = 2): PlannedExercise => ({ index, exerciseId, name: exerciseId, sets: [{ count, type: 'working', rir }] })
const day = (d: string, ampel: EngineLog['ampel'], extra: Partial<EngineLog> = {}): EngineLog => ({ datum: d, ampel, warnzeichen: [], tagestyp: [], instabil: false, ...extra })
const locked = (id: string): LadderState => ({ id, status: 'gesperrt', stufe: 0, freigeschaltet_am: null, zuletzt_trainiert: null })
const baseLadder = () => [locked('ez-curls'), locked('pushdowns'), locked('seitheben-kh')]

function run(over: Partial<EngineInput> & { items: PlannedExercise[] }) {
  const { items, ...rest } = over
  return suggestAdjustments({
    plan,
    logs: [],
    ladder: baseLadder(),
    today: '2026-11-25',
    tags,
    exerciseHistory: {},
    plannedSession: { items },
    ...rest,
  })
}
const byType = (s: ReturnType<typeof run>, type: string) => s.filter((x) => x.type === type)

describe('rule engine', () => {
  it('no check-in: asks for one and treats the day as yellow', () => {
    const s = run({ items: [ex(0, 'lat-pulldown')] })
    expect(s[0]).toMatchObject({ type: 'info', id: 'info:checkin' })
    expect(byType(s, 'hold')[0]).toMatchObject({ exerciseId: 'lat-pulldown', patch: { noIncrease: true } })
  })

  it('warning sign strikes every upper-body exercise, legs stay', () => {
    const s = run({ logs: [day('2026-11-25', 'rot', { warnzeichen: ['nacht'] })], items: [ex(0, 'leg-press'), ex(1, 'lat-pulldown'), ex(2, 'band-er')] })
    expect(s.find((x) => x.id === 'info:warn')?.reason).toMatch(/ärztlich abklären/)
    expect(byType(s, 'skip').map((x) => x.exerciseId)).toEqual(['lat-pulldown', 'band-er'])
    expect(s.some((x) => x.exerciseId === 'leg-press')).toBe(false)
  })

  it('shoot tomorrow (Vortag) locks the upper body and suggests moving the session', () => {
    const s = run({ logs: [day('2026-11-25', 'gruen', { tagestyp: ['vortag'] })], items: [ex(0, 'lat-pulldown'), ex(1, 'band-er')] })
    expect(byType(s, 'skip')).toHaveLength(2)
    expect(byType(s, 'replace_session')[0]).toMatchObject({ related: ['skip:0:lat-pulldown', 'skip:1:band-er'] })
    expect(byType(s, 'replace_session')[0].reason).toMatch(/Morgen ist Dreh/)
  })

  it('yesterday ticked "Vortag" → today counts as shoot day', () => {
    const s = run({ logs: [day('2026-11-24', 'gruen', { tagestyp: ['vortag'] })], items: [ex(0, 'lat-pulldown')] })
    expect(byType(s, 'skip')).toHaveLength(1)
  })

  it('red: upper body replaced, last introduced exercise rolls back one step, no unlock or progress', () => {
    const ladder: LadderState[] = [
      { id: 'ez-curls', status: 'aktiv', stufe: 2, freigeschaltet_am: '2026-11-17', zuletzt_trainiert: '2026-11-23' },
      locked('pushdowns'),
      locked('seitheben-kh'),
    ]
    const s = run({ ladder, logs: [day('2026-11-25', 'rot', { stechen: true } as Partial<EngineLog>)], items: [ex(0, 'leg-press'), ex(1, 'ez-curl'), ex(2, 'pushdown')] })
    expect(byType(s, 'skip').map((x) => x.exerciseId)).toEqual(['ez-curl', 'pushdown'])
    expect(byType(s, 'rollback')[0].ladder).toEqual({ id: 'ez-curls', action: 'rollback', status: 'aktiv', stufe: 1 })
    expect(byType(s, 'unlock')).toHaveLength(0)
    expect(byType(s, 'progress')).toHaveLength(0)
  })

  it('red at stage 0 locks the exercise again, and only once per red episode', () => {
    const ladder: LadderState[] = [{ id: 'ez-curls', status: 'aktiv', stufe: 0, freigeschaltet_am: '2026-11-23', zuletzt_trainiert: '2026-11-23' }]
    const s = run({ ladder, logs: [day('2026-11-25', 'rot')], items: [ex(0, 'leg-press')] })
    expect(byType(s, 'rollback')[0].ladder).toMatchObject({ status: 'gesperrt', stufe: 0 })
    const done = run({ ladder: [{ ...ladder[0], zurueckgestuft_am: '2026-11-25' }], logs: [day('2026-11-25', 'rot')], items: [ex(0, 'leg-press')] })
    expect(byType(done, 'rollback')).toHaveLength(0)
  })

  it('red yesterday still counts today (< 48 h), even with a green check-in', () => {
    const s = run({ logs: [day('2026-11-24', 'rot'), day('2026-11-25', 'gruen')], items: [ex(0, 'lat-pulldown')] })
    expect(byType(s, 'skip')).toHaveLength(1)
    const later = run({ logs: [day('2026-11-23', 'rot'), day('2026-11-24', 'gruen'), day('2026-11-25', 'gruen')], items: [ex(0, 'lat-pulldown')] })
    expect(byType(later, 'skip')).toHaveLength(0)
  })

  it('yellow: no progress, ladder stage held, stabi one set less, safe exercises not increased', () => {
    const ladder: LadderState[] = [
      { id: 'ez-curls', status: 'aktiv', stufe: 1, freigeschaltet_am: '2026-11-17', zuletzt_trainiert: '2026-11-20' },
      locked('pushdowns'),
      locked('seitheben-kh'),
    ]
    const logs = [day('2026-11-21', 'gruen'), day('2026-11-22', 'gruen'), day('2026-11-23', 'gruen'), day('2026-11-24', 'gruen'), day('2026-11-25', 'gelb')]
    const s = run({ ladder, logs, today: '2026-11-25', items: [ex(0, 'ez-curl'), ex(1, 'band-er', 3, 3), ex(2, 'lat-pulldown'), ex(3, 'pushdown')] })
    expect(byType(s, 'progress')).toHaveLength(0)
    expect(byType(s, 'unlock')).toHaveLength(0)
    expect(s.find((x) => x.exerciseId === 'ez-curl')).toMatchObject({ type: 'hold', patch: { sets: 2, rir: 3, noIncrease: true } })
    expect(s.find((x) => x.exerciseId === 'band-er')).toMatchObject({ type: 'reduce_sets', patch: { minusOneSet: true } })
    expect(s.find((x) => x.exerciseId === 'lat-pulldown')).toMatchObject({ type: 'hold', patch: { noIncrease: true } })
    // Locked ladder exercise is swapped to its alternative.
    expect(s.find((x) => x.exerciseId === 'pushdown')).toMatchObject({ type: 'swap', patch: { swapTo: 'overhead-tri' } })
  })

  it('yellow from instability: the last introduced exercise is skipped', () => {
    const ladder: LadderState[] = [{ id: 'ez-curls', status: 'aktiv', stufe: 1, freigeschaltet_am: '2026-11-17', zuletzt_trainiert: '2026-11-20' }]
    const s = run({ ladder, logs: [day('2026-11-25', 'gelb', { instabil: true })], items: [ex(0, 'ez-curl')] })
    expect(s.find((x) => x.exerciseId === 'ez-curl')).toMatchObject({ type: 'skip' })
  })

  it('green: active ladder exercise goes one step up when every day since its last session was green', () => {
    const ladder: LadderState[] = [{ id: 'ez-curls', status: 'aktiv', stufe: 0, freigeschaltet_am: '2026-11-23', zuletzt_trainiert: '2026-11-23' }]
    const green = [day('2026-11-24', 'gruen'), day('2026-11-25', 'gruen')]
    expect(run({ ladder, logs: green, items: [ex(0, 'ez-curl')] }).find((x) => x.exerciseId === 'ez-curl')).toMatchObject({
      type: 'progress',
      patch: { sets: 2, rir: 3 },
      ladder: { action: 'progress', stufe: 1 },
    })
    const gap = [day('2026-11-25', 'gruen')]
    expect(run({ ladder, logs: gap, items: [ex(0, 'ez-curl')] }).find((x) => x.exerciseId === 'ez-curl')?.type).toBe('hold')
  })

  it('green: unlock only when the cycle is reached, the last one is 48 h green and nothing was unlocked this week', () => {
    const green = (from: string, n: number) => Array.from({ length: n }, (_, i) => day(new Date(Date.parse(from) + i * 864e5).toISOString().slice(0, 10), 'gruen'))
    const items = [ex(0, 'ez-curl')]
    // Cycle 1: too early for EZ curls (planned for cycle 2).
    const early = run({ today: '2026-11-18', logs: green('2026-11-16', 3), items })
    expect(byType(early, 'unlock')).toHaveLength(0)
    expect(early.find((x) => x.exerciseId === 'ez-curl')).toMatchObject({ type: 'swap', patch: { swapTo: 'preacher' } })

    // Cycle 2, all green: unlock with the first ladder step and 50 % of the last weight.
    const ok = run({ today: '2026-11-25', logs: green('2026-11-20', 6), items, exerciseHistory: { 'ez-curl': { lastWorkingWeightKg: 30, incrementKg: 2.5 } } })
    expect(byType(ok, 'unlock')[0]).toMatchObject({ patch: { sets: 2, rir: 4, loadKg: 15 }, ladder: { id: 'ez-curls', action: 'unlock', stufe: 0 } })

    // Pushdowns in cycle 3 (from 30.11.), but the curls were unlocked yesterday (29.11.) → not yet 48 h green.
    const sunday: LadderState[] = [
      { id: 'ez-curls', status: 'aktiv', stufe: 0, freigeschaltet_am: '2026-11-29', zuletzt_trainiert: '2026-11-29' },
      locked('pushdowns'),
      locked('seitheben-kh'),
    ]
    const tooSoon = run({ today: '2026-11-30', ladder: sunday, logs: green('2026-11-27', 4), items: [ex(0, 'pushdown')] })
    expect(byType(tooSoon, 'unlock')).toHaveLength(0)
    expect(tooSoon[0].reason).toMatch(/48 h/)

    // Unlocked on Monday of this cycle: green long enough later, but already one unlock this week.
    const ladder: LadderState[] = sunday.map((l) => (l.id === 'ez-curls' ? { ...l, freigeschaltet_am: '2026-11-30' } : l))
    const sameWeek = run({ today: '2026-12-02', ladder, logs: green('2026-11-28', 5), items: [ex(0, 'pushdown')] })
    expect(byType(sameWeek, 'unlock')).toHaveLength(0)
    expect(sameWeek[0].reason).toMatch(/diese Woche/)

    // Next week it is unlocked.
    const ladder2 = ladder.map((l) => (l.id === 'ez-curls' ? { ...l, freigeschaltet_am: '2026-11-27' } : l))
    const nextWeek = run({ today: '2026-12-01', ladder: ladder2, logs: green('2026-11-27', 5), items: [ex(0, 'pushdown')] })
    expect(byType(nextWeek, 'unlock')[0]?.ladder?.id).toBe('pushdowns')
    expect(byType(nextWeek, 'unlock')[0]?.reason).toMatch(/leicht starten/i)
  })

  it('paused exercise is swapped to its alternative, or skipped if there is none or it is already in the session', () => {
    const logs = [day('2026-11-25', 'gruen')]
    expect(run({ logs, items: [ex(0, 'hammer')] })[0]).toMatchObject({ type: 'swap', patch: { swapTo: 'preacher' } })
    expect(run({ logs, items: [ex(0, 'bench')] })[0]).toMatchObject({ type: 'skip' })
    const both = run({ logs, items: [ex(0, 'hammer'), ex(1, 'preacher')] })
    expect(both[0]).toMatchObject({ type: 'skip', exerciseId: 'hammer' })
    expect(both[0].reason).toMatch(/schon dabei/)
  })

  it('upper-body RIR never below 2, legs untouched', () => {
    const logs = [day('2026-11-25', 'gruen')]
    const s = run({ logs, items: [ex(0, 'lat-pulldown', 1), ex(1, 'leg-press', 0)] })
    expect(s).toHaveLength(1)
    expect(s[0]).toMatchObject({ type: 'raise_rir', exerciseId: 'lat-pulldown', patch: { rir: 2 } })
  })

  it('ladder doses never go below the minimum RIR', () => {
    const strict = structuredClone(plan)
    strict.wiedereinfuehrung.minRirOberkoerper = 3
    const ladder: LadderState[] = [{ id: 'ez-curls', status: 'aktiv', stufe: 3, freigeschaltet_am: '2026-11-17', zuletzt_trainiert: '2026-11-23' }]
    const s = suggestAdjustments({ plan: strict, logs: [day('2026-11-25', 'gelb')], ladder, today: '2026-11-25', tags, exerciseHistory: {}, plannedSession: { items: [ex(0, 'ez-curl')] } })
    expect(s.find((x) => x.exerciseId === 'ez-curl')?.patch?.rir).toBe(3)
  })

  it('reports exercises without a tag', () => {
    const s = run({ logs: [day('2026-11-25', 'gruen')], items: [ex(0, 'unknown-thing')] })
    expect(s[0]).toMatchObject({ id: 'info:unmapped' })
  })
})
