import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { diffPlans } from './diff.ts'
import { rehabPlanSchema } from './schema.ts'
import { cycleOf, greenStreak, nextAktivWechsel, stabiDaysThisWeek, stabiSets, weekStart } from './today.ts'

const plan = rehabPlanSchema.parse(JSON.parse(readFileSync(new URL('./fixtures/rehab-plan.json', import.meta.url), 'utf8')))
const log = (datum: string, ampel: 'gruen' | 'gelb' | 'rot' | null, extra: object = {}) => ({ datum, ampel, mini: 0, stabi: {}, tagestyp: [], ...extra })

describe('today helpers', () => {
  it('counts green days back from today, or from yesterday while today is open', () => {
    const logs = [log('2026-11-10', 'gelb'), log('2026-11-11', 'gruen'), log('2026-11-12', 'gruen')]
    expect(greenStreak(logs, '2026-11-13')).toBe(2)
    expect(greenStreak([...logs, log('2026-11-13', 'gruen')], '2026-11-13')).toBe(3)
    expect(greenStreak([...logs, log('2026-11-13', 'rot')], '2026-11-13')).toBe(0)
    // A missing day ends the streak.
    expect(greenStreak([log('2026-11-10', 'gruen'), log('2026-11-12', 'gruen')], '2026-11-13')).toBe(1)
  })

  it('numbers cycles from the program start (Mon 16.11.)', () => {
    expect(cycleOf(plan, '2026-11-13')).toBe(0)
    expect(cycleOf(plan, '2026-11-16')).toBe(1)
    expect(cycleOf(plan, '2026-11-22')).toBe(1)
    expect(cycleOf(plan, '2026-11-23')).toBe(2)
  })

  it('takes one stabi set off on yellow days, never below one', () => {
    const [three, two, one] = plan.stabiBlock.uebungen
    expect(stabiSets(three, 'gruen')).toBe(3)
    expect(stabiSets(three, 'gelb')).toBe(2)
    expect(stabiSets(two, 'gelb')).toBe(1)
    expect(stabiSets(one, 'gelb')).toBe(1)
  })

  it('alternates the active exercise with every mini routine', () => {
    expect(nextAktivWechsel(plan, [log('2026-11-12', null, { mini: 2 })])?.name).toBe('Übung B')
    expect(nextAktivWechsel(plan, [log('2026-11-12', null, { mini: 3 })])?.name).toBe('Übung C')
  })

  it('counts stabi days in the current Monday-based week', () => {
    expect(weekStart('2026-11-15')).toBe('2026-11-09')
    const logs = [log('2026-11-08', null, { stabi: { a: true } }), log('2026-11-10', null, { stabi: { a: true } }), log('2026-11-11', null, { stabi: { a: false } })]
    expect(stabiDaysThisWeek(logs, '2026-11-13')).toBe(1)
  })
})

describe('plan diff', () => {
  it('describes ladder, threshold and list changes', () => {
    const next = structuredClone(plan)
    next.version = 2
    next.ampel.gelbMaxSchmerz = 3
    next.wiedereinfuehrung.uebungen[0].status = 'aktiv'
    next.wiedereinfuehrung.uebungen[0].stufe = 1
    next.pausiert = next.pausiert.filter((p) => p.name !== 'Bankdrücken')
    const texts = diffPlans(plan, next).map((c) => `${c.bereich}: ${c.text}`)
    expect(texts).toContain('Version: 1 → 2')
    expect(texts).toContain('Ampel: Schwellen grün ≤ 2, gelb ≤ 4 → grün ≤ 2, gelb ≤ 3')
    expect(texts).toContain('Wiedereinführung: EZ-Curls: gesperrt → aktiv, Stufe 0 → 1')
    expect(texts).toContain('Pausiert: entfernt: Bankdrücken')
    expect(diffPlans(plan, structuredClone(plan))).toEqual([])
  })
})
