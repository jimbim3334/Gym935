import type { RehabPlanData } from './schema.ts'
import { stableStringify } from './store.ts'

export interface PlanChange {
  bereich: string
  text: string
}

const SECTION_LABELS: Record<string, string> = {
  version: 'Version',
  aktualisiert: 'Stand',
  start: 'Start',
  phase: 'Phase',
  hinweis: 'Hinweis',
  ampel: 'Ampel',
  miniRoutine: 'Mini-Routine',
  stabiBlock: 'Stabi-Block',
  hinweiseNachTagestyp: 'Hinweise nach Tagestyp',
  schultertags: 'Schulter-Tags (Erklärung)',
  wiedereinfuehrung: 'Wiedereinführung',
  pausiert: 'Pausiert',
  technikRegeln: 'Technikregeln',
  phasenwechsel: 'Phasenwechsel',
  warnzeichen: 'Warnzeichen',
  zuordnung: 'Übungszuordnung',
}

const same = (a: unknown, b: unknown) => stableStringify(a) === stableStringify(b)

function listDiff<T>(bereich: string, before: T[], after: T[], key: (t: T) => string, label: (t: T) => string): PlanChange[] {
  const out: PlanChange[] = []
  const b = new Map(before.map((x) => [key(x), x]))
  const a = new Map(after.map((x) => [key(x), x]))
  for (const [k, x] of a) {
    if (!b.has(k)) out.push({ bereich, text: `neu: ${label(x)}` })
    else if (!same(b.get(k), x)) out.push({ bereich, text: `geändert: ${label(x)}` })
  }
  for (const [k, x] of b) if (!a.has(k)) out.push({ bereich, text: `entfernt: ${label(x)}` })
  return out
}

/** Readable list of what an imported plan changes, for the confirmation step. */
export function diffPlans(before: RehabPlanData | null, after: RehabPlanData): PlanChange[] {
  if (!before) return [{ bereich: 'Plan', text: 'Erster Reha-Plan' }]
  const changes: PlanChange[] = []
  const keys = new Set([...Object.keys(before), ...Object.keys(after)])
  for (const key of keys) {
    const b = (before as Record<string, unknown>)[key]
    const a = (after as Record<string, unknown>)[key]
    if (same(b, a)) continue
    const bereich = SECTION_LABELS[key] ?? key

    if (key === 'version' || key === 'aktualisiert' || key === 'start') {
      changes.push({ bereich, text: `${b ?? '–'} → ${a ?? '–'}` })
    } else if (key === 'phase') {
      const pb = before.phase
      const pa = after.phase
      if (pb.nr !== pa.nr || pb.name !== pa.name) changes.push({ bereich, text: `${pb.nr} ${pb.name} → ${pa.nr} ${pa.name}` })
      if (pb.programmStart !== pa.programmStart) changes.push({ bereich, text: `Programmstart ${pb.programmStart} → ${pa.programmStart}` })
      if (pb.ziel !== pa.ziel) changes.push({ bereich, text: 'Ziel geändert' })
    } else if (key === 'ampel') {
      const ab = before.ampel
      const aa = after.ampel
      if (ab.gruenMaxSchmerz !== aa.gruenMaxSchmerz || ab.gelbMaxSchmerz !== aa.gelbMaxSchmerz) {
        changes.push({
          bereich,
          text: `Schwellen grün ≤ ${ab.gruenMaxSchmerz}, gelb ≤ ${ab.gelbMaxSchmerz} → grün ≤ ${aa.gruenMaxSchmerz}, gelb ≤ ${aa.gelbMaxSchmerz}`,
        })
      } else changes.push({ bereich, text: 'Texte geändert' })
    } else if (key === 'wiedereinfuehrung') {
      const wb = before.wiedereinfuehrung
      const wa = after.wiedereinfuehrung
      if (!same(wb.dosierungsLeiter, wa.dosierungsLeiter)) changes.push({ bereich, text: `Leiter: ${wa.dosierungsLeiter.join(' → ')}` })
      if (wb.minRirOberkoerper !== wa.minRirOberkoerper) changes.push({ bereich, text: `Min. RIR Oberkörper ${wb.minRirOberkoerper} → ${wa.minRirOberkoerper}` })
      const ub = new Map(wb.uebungen.map((u) => [u.id, u]))
      for (const u of wa.uebungen) {
        const o = ub.get(u.id)
        if (!o) {
          changes.push({ bereich, text: `neu: ${u.name} (Zyklus ${u.geplantZyklus})` })
          continue
        }
        const parts: string[] = []
        if (o.status !== u.status) parts.push(`${o.status} → ${u.status}`)
        if (o.stufe !== u.stufe) parts.push(`Stufe ${o.stufe} → ${u.stufe}`)
        if (o.geplantZyklus !== u.geplantZyklus) parts.push(`Zyklus ${o.geplantZyklus} → ${u.geplantZyklus}`)
        if (!same(o.cues, u.cues)) parts.push('Cues')
        if (parts.length) changes.push({ bereich, text: `${u.name}: ${parts.join(', ')}` })
      }
      for (const o of wb.uebungen) if (!wa.uebungen.some((u) => u.id === o.id)) changes.push({ bereich, text: `entfernt: ${o.name}` })
      if (!same(wb.spaeter, wa.spaeter)) changes.push({ bereich, text: `Später: ${wa.spaeter.join(', ') || '–'}` })
    } else if (key === 'miniRoutine') {
      const { uebungen: ub, ...restB } = before.miniRoutine
      const { uebungen: ua, ...restA } = after.miniRoutine
      changes.push(...listDiff(bereich, ub ?? [], ua ?? [], (u) => u.id, (u) => u.name))
      if (!same(restB, restA)) changes.push({ bereich, text: 'Angaben geändert' })
      else if (!changes.some((c) => c.bereich === bereich)) changes.push({ bereich, text: 'Reihenfolge der Übungen geändert' })
    } else if (key === 'stabiBlock') {
      changes.push(...listDiff(bereich, before.stabiBlock.uebungen, after.stabiBlock.uebungen, (u) => u.id, (u) => u.name))
      if (!changes.some((c) => c.bereich === bereich)) changes.push({ bereich, text: 'Angaben geändert' })
    } else if (key === 'pausiert') {
      changes.push(...listDiff(bereich, before.pausiert, after.pausiert, (p) => p.name, (p) => p.name))
    } else if (key === 'warnzeichen') {
      changes.push(...listDiff(bereich, before.warnzeichen, after.warnzeichen, (w) => w.id, (w) => w.text))
    } else if (key === 'technikRegeln') {
      changes.push(...listDiff(bereich, before.technikRegeln, after.technikRegeln, (t) => t, (t) => t))
    } else if (key === 'zuordnung') {
      changes.push(
        ...listDiff(bereich, before.zuordnung, after.zuordnung, (z) => z.uebung, (z) => `${z.uebung} (${z.tag})`),
      )
    } else {
      changes.push({ bereich, text: a === undefined ? 'entfernt' : b === undefined ? 'neu' : 'geändert' })
    }
  }
  return changes
}
