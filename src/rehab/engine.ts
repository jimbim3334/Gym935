/**
 * Shoulder rule engine for the Strength tab. Pure: no UI, no database.
 * Everything (thresholds, ladder, alternatives, texts) comes from the rehab plan.
 * Suggestions never change the plan: taking one only changes today's session,
 * ladder steps are stored when the session is finished.
 */
import type { Ampel, LadderStatus, RehabLogData, RehabPlanData, ShoulderTag } from './schema.ts'
import { addDays, cycleOf, daysBetween, isRestrictedDay } from './today.ts'
import type { TagInfo } from './zuordnung.ts'

export type SuggestionType =
  | 'skip'
  | 'swap'
  | 'reduce_sets'
  | 'raise_rir'
  | 'hold'
  | 'progress'
  | 'unlock'
  | 'rollback'
  | 'replace_session'
  | 'info'

export type LadderAction = 'unlock' | 'progress' | 'complete' | 'hold' | 'rollback'

/** What taking a suggestion does to one exercise of today's session. */
export interface ItemPatch {
  skip?: boolean
  swapTo?: string
  /** Working sets per group. */
  sets?: number
  /** Working-set RIR. */
  rir?: number
  /** One set less per group (min 1). */
  minusOneSet?: boolean
  loadKg?: number
  /** Recommendation must not go above last time's weight. */
  noIncrease?: boolean
  /** Short label for the badge in the session, e.g. "Reha: 2 × RIR 4". */
  badge?: string
}

export interface Suggestion {
  id: string
  exerciseId?: string
  /** Position of the exercise in today's planned session. */
  itemIndex?: number
  type: SuggestionType
  from?: string
  to?: string
  reason: string
  patch?: ItemPatch
  /** Ladder change that is stored when the session is finished. */
  ladder?: { id: string; action: LadderAction; status: LadderStatus; stufe: number }
  /** Suggestions that are taken together with this one (session-wide ones). */
  related?: string[]
}

export interface PlannedSet {
  count: number
  type: string
  rir?: number | string
}

export interface PlannedExercise {
  index: number
  exerciseId: string | null
  name: string
  sets: PlannedSet[]
}

export interface LadderState {
  id: string
  status: LadderStatus
  stufe: number
  freigeschaltet_am: string | null
  zuletzt_trainiert: string | null
  zurueckgestuft_am?: string | null
}

export type EngineLog = Pick<RehabLogData, 'datum' | 'ampel' | 'warnzeichen' | 'tagestyp' | 'instabil'>

export interface EngineInput {
  plan: RehabPlanData
  logs: EngineLog[]
  ladder: LadderState[]
  today: string
  plannedSession: { items: PlannedExercise[] }
  /** exercise id → tag, from resolveZuordnung. */
  tags: Map<string, TagInfo>
  /** Last working weight and load step per exercise id (from logged sessions). */
  exerciseHistory: Record<string, { lastWorkingWeightKg: number | null; incrementKg?: number }>
  names?: Record<string, string>
}

export interface ShoulderStatus {
  ampel: Ampel | null
  /** Where the light comes from. */
  source: 'heute' | 'gestern' | 'keiner'
  /** Level the rules work with (no check-in counts as yellow). */
  level: 'warn' | 'dreh' | 'rot' | 'gelb' | 'gruen'
  restrictedReason: string | null
  lastRed: string | null
  greenStreak: number
  last3: (Ampel | null)[]
  instabil: boolean
  cycle: number
}

const UPPER_TAGS: ShoulderTag[] = ['stabi', 'sicher', 'wiedereinfuehrung', 'pausiert']
export const isUpper = (tag: ShoulderTag | undefined) => !!tag && UPPER_TAGS.includes(tag)

/** "2 × RIR 4" → { sets: 2, rir: 4 } */
export function parseDose(text: string | undefined): { sets: number; rir: number } | null {
  const m = text?.match(/(\d+)\s*[×x*]\s*RIR\s*(\d+)/i)
  return m ? { sets: Number(m[1]), rir: Number(m[2]) } : null
}

const rirMin = (v: number | string | undefined) => {
  if (v === undefined) return null
  if (typeof v === 'number') return v
  const n = Number(String(v).split(/[-–]/)[0])
  return Number.isFinite(n) ? n : null
}

export function shoulderStatus(input: Pick<EngineInput, 'plan' | 'logs' | 'today'>): ShoulderStatus {
  const { plan, logs, today } = input
  const byDate = new Map(logs.map((l) => [l.datum, l]))
  const todayLog = byDate.get(today)
  const yesterday = byDate.get(addDays(today, -1))
  const eff = todayLog?.ampel ? todayLog : yesterday?.ampel ? yesterday : null
  const ampel = eff?.ampel ?? null
  const source = todayLog?.ampel ? 'heute' : yesterday?.ampel ? 'gestern' : 'keiner'

  const lastRed = logs.filter((l) => l.ampel === 'rot' && l.datum <= today).map((l) => l.datum).sort().at(-1) ?? null
  const greenSinceRed = lastRed ? logs.filter((l) => l.datum > lastRed && l.datum <= today && l.ampel === 'gruen').length : 0
  // Red today, or a red day less than 48 h ago without two green days since.
  const redMode = ampel === 'rot' || (!!lastRed && daysBetween(lastRed, today) < 2 && greenSinceRed < 2)

  let streak = 0
  for (let d = todayLog?.ampel ? today : addDays(today, -1); byDate.get(d)?.ampel === 'gruen'; d = addDays(d, -1)) streak++

  const warn = (todayLog?.warnzeichen?.length ?? 0) > 0 || (!todayLog && (yesterday?.warnzeichen?.length ?? 0) > 0)
  // The day before a shoot ticked yesterday means today is the shoot.
  const dreh = isRestrictedDay(todayLog?.tagestyp) || (!todayLog && !!yesterday?.tagestyp?.includes('vortag'))
  const drehText = todayLog?.tagestyp?.includes('vortag') ? 'Morgen ist Dreh' : 'Drehtag'

  const level: ShoulderStatus['level'] = warn ? 'warn' : dreh ? 'dreh' : redMode ? 'rot' : ampel === 'gruen' ? 'gruen' : 'gelb'
  return {
    ampel,
    source,
    level,
    restrictedReason: dreh ? drehText : null,
    lastRed,
    greenStreak: streak,
    last3: [0, 1, 2].map((i) => byDate.get(addDays(today, -i))?.ampel ?? null),
    instabil: !!eff?.instabil,
    cycle: cycleOf(plan, today),
  }
}

/** All days from `from` (exclusive) to `to` (inclusive) have a green check-in. */
function allGreenBetween(logs: EngineLog[], from: string, to: string) {
  const byDate = new Map(logs.map((l) => [l.datum, l.ampel]))
  const n = daysBetween(from, to)
  if (n < 1) return false
  for (let i = 1; i <= n; i++) if (byDate.get(addDays(from, i)) !== 'gruen') return false
  return true
}

/** Most recently unlocked ladder exercise that is still in use. */
function lastIntroduced(ladder: LadderState[]) {
  return ladder
    .filter((l) => l.freigeschaltet_am && l.status !== 'gesperrt')
    .sort((a, b) => (a.freigeschaltet_am! < b.freigeschaltet_am! ? 1 : -1))[0]
}

const roundTo = (v: number, step: number) => Math.max(step, Math.round(v / step) * step)

export function suggestAdjustments(input: EngineInput): Suggestion[] {
  const { plan, logs, ladder, today, plannedSession, tags, exerciseHistory } = input
  const status = shoulderStatus(input)
  const leiter = plan.wiedereinfuehrung.dosierungsLeiter
  const minRir = plan.wiedereinfuehrung.minRirOberkoerper
  const out: Suggestion[] = []
  const name = (id: string | null | undefined) => (id ? (input.names?.[id] ?? id) : '')
  const inSession = new Set(plannedSession.items.map((i) => i.exerciseId).filter(Boolean))
  const ladderState = (id: string) => ladder.find((l) => l.id === id)
  const doseFor = (stufe: number) => {
    const d = parseDose(leiter[stufe])
    return d ? { sets: d.sets, rir: Math.max(d.rir, minRir) } : null
  }
  const doseLabel = (stufe: number) => {
    const d = doseFor(stufe)
    return d ? `${d.sets} × RIR ${d.rir}` : (leiter[stufe] ?? `Stufe ${stufe + 1}`)
  }
  const recent = lastIntroduced(ladder)

  // ── Session-wide notes ────────────────────────────────────────────────
  if (status.source === 'keiner') {
    out.push({ id: 'info:checkin', type: 'info', reason: 'Noch kein Check-in heute oder gestern → erst Check-in machen. Bis dahin gilt alles wie bei Gelb.' })
  } else if (status.source === 'gestern') {
    out.push({ id: 'info:gestern', type: 'info', reason: 'Heute noch kein Check-in → es zählt die Ampel von gestern.' })
  }
  if (status.level === 'warn') {
    out.push({ id: 'info:warn', type: 'info', reason: 'Warnzeichen eingetragen → zeitnah ärztlich abklären. Oberkörper heute streichen.' })
  }

  // ── Per exercise, strictest rule first ───────────────────────────────
  const upperSkips: string[] = []
  const unmapped: string[] = []

  // Unlock candidate: first locked exercise in ladder order.
  const nextLocked = [...plan.wiedereinfuehrung.uebungen]
    .sort((a, b) => a.geplantZyklus - b.geplantZyklus)
    .find((u) => (ladderState(u.id)?.status ?? u.status) === 'gesperrt')
  const cycleStart = status.cycle > 0 ? addDays(plan.phase.programmStart, (status.cycle - 1) * 7) : null
  const unlockedThisCycle = !!cycleStart && ladder.some((l) => l.freigeschaltet_am && l.freigeschaltet_am >= cycleStart && l.freigeschaltet_am <= today)
  const recentGreen48 = !recent || (daysBetween(recent.freigeschaltet_am!, today) >= 2 && allGreenBetween(logs, recent.freigeschaltet_am!, today))

  for (const item of plannedSession.items) {
    const exId = item.exerciseId
    const info = exId ? tags.get(exId) : undefined
    if (!exId || !info) {
      unmapped.push(item.name)
      continue
    }
    const upper = isUpper(info.tag)
    const base = { exerciseId: exId, itemIndex: item.index, from: item.name }
    const sid = (t: string) => `${t}:${item.index}:${exId}`

    if (upper && status.level === 'warn') {
      const id = sid('skip')
      upperSkips.push(id)
      out.push({ ...base, id, type: 'skip', reason: 'Warnzeichen → Oberkörper heute weglassen, zeitnah ärztlich abklären.', patch: { skip: true } })
      continue
    }
    if (upper && status.level === 'dreh') {
      const id = sid('skip')
      upperSkips.push(id)
      out.push({ ...base, id, type: 'skip', reason: `${status.restrictedReason} → kein Oberkörper, damit die Schulter beim Dreh ruhig ist.`, patch: { skip: true } })
      continue
    }
    if (upper && status.level === 'rot') {
      const id = sid('skip')
      upperSkips.push(id)
      out.push({ ...base, id, type: 'skip', reason: 'Rot → Oberkörper heute durch die Mini-Routine ersetzen, keine Steigerung.', patch: { skip: true } })
      continue
    }

    const swapOrSkip = (why: string) => {
      const alt = info.alternativeId
      if (alt && !inSession.has(alt)) {
        out.push({ ...base, id: sid('swap'), type: 'swap', to: info.alternativeName ?? name(alt), reason: `${why} → stattdessen ${info.alternativeName ?? name(alt)}.`, patch: { swapTo: alt } })
      } else {
        const tail = alt ? ` ${info.alternativeName ?? name(alt)} ist heute schon dabei.` : ''
        out.push({ ...base, id: sid('skip'), type: 'skip', reason: `${why} → heute weglassen.${tail}`, patch: { skip: true } })
      }
    }

    if (info.tag === 'pausiert') {
      swapOrSkip('Aktuell pausiert')
      continue
    }

    const lex = info.rehabId ? plan.wiedereinfuehrung.uebungen.find((u) => u.id === info.rehabId) : undefined
    if (lex) {
      const st = ladderState(lex.id)
      const lstatus = st?.status ?? lex.status
      const stufe = st?.stufe ?? lex.stufe

      if (lstatus === 'gesperrt') {
        const isCandidate = nextLocked?.id === lex.id
        if (status.level === 'gruen' && isCandidate && status.cycle >= lex.geplantZyklus && !unlockedThisCycle && recentGreen48) {
          const dose = doseFor(0)
          const last = exerciseHistory[exId]?.lastWorkingWeightKg ?? null
          const former = last ?? lex.fruehererGewichtKg ?? null
          const step = exerciseHistory[exId]?.incrementKg ?? 1
          const kg = former ? roundTo(former * 0.5, step) : undefined
          out.push({
            ...base,
            id: sid('unlock'),
            type: 'unlock',
            to: `${doseLabel(0)}${kg ? ` · ${kg} kg` : ''}`,
            reason: `Grün, Zyklus ${lex.geplantZyklus} erreicht${recent ? `, ${name(recent.id)} 48 h grün` : ''} → ${lex.name} freischalten. ${kg ? `Start mit ca. 50 % (${kg} kg).` : 'Leicht starten (ca. 50 % von früher).'}`,
            patch: { ...(dose ?? {}), loadKg: kg, badge: `Reha: neu · ${doseLabel(0)}` },
            ladder: { id: lex.id, action: 'unlock', status: 'aktiv', stufe: 0 },
          })
        } else {
          const why =
            status.level !== 'gruen'
              ? `${lex.name} noch gesperrt, ${status.level === 'gelb' ? 'Gelb' : 'heute'} keine Freischaltung`
              : status.cycle < lex.geplantZyklus
                ? `${lex.name} erst ab Zyklus ${lex.geplantZyklus}`
                : !isCandidate
                  ? `${lex.name} noch gesperrt, erst ${nextLocked?.name ?? 'die vorige Übung'}`
                  : unlockedThisCycle
                    ? `${lex.name} noch gesperrt, diese Woche wurde schon eine Übung freigeschaltet`
                    : `${lex.name} noch gesperrt, ${recent ? name(recent.id) : 'die zuletzt eingeführte Übung'} ist noch keine 48 h grün`
          swapOrSkip(why)
        }
        continue
      }

      if (lstatus === 'aktiv') {
        if (status.level === 'gelb' && status.instabil && recent?.id === lex.id) {
          out.push({ ...base, id: sid('skip'), type: 'skip', reason: 'Gelb wegen Instabilität → die zuletzt eingeführte Übung heute weglassen.', patch: { skip: true } })
          continue
        }
        const canProgress =
          status.level === 'gruen' && !!st?.zuletzt_trainiert && allGreenBetween(logs, st.zuletzt_trainiert, today)
        if (canProgress && stufe + 1 < leiter.length) {
          const dose = doseFor(stufe + 1)
          out.push({
            ...base,
            id: sid('progress'),
            type: 'progress',
            from: doseLabel(stufe),
            to: doseLabel(stufe + 1),
            reason: `Seit der letzten Einheit alle Tage grün → eine Stufe höher (${doseLabel(stufe + 1)}).`,
            patch: { ...(dose ?? {}), badge: `Reha: ${doseLabel(stufe + 1)}` },
            ladder: { id: lex.id, action: 'progress', status: 'aktiv', stufe: stufe + 1 },
          })
        } else if (canProgress) {
          out.push({
            ...base,
            id: sid('progress'),
            type: 'progress',
            to: 'Leiter abgeschlossen',
            reason: 'Letzte Stufe und alle Tage grün → Leiter abgeschlossen, ab jetzt nach Plan (Oberkörper nie unter RIR ' + minRir + ').',
            ladder: { id: lex.id, action: 'complete', status: 'abgeschlossen', stufe },
          })
        } else {
          const dose = doseFor(stufe)
          const why =
            status.level === 'gelb'
              ? `Gelb → Stufe halten (${doseLabel(stufe)}), damit ein Aufflammen einer Ursache zugeordnet werden kann.`
              : st?.zuletzt_trainiert
                ? `Nicht alle Tage seit der letzten Einheit grün → Stufe halten (${doseLabel(stufe)}).`
                : `Stufe ${stufe + 1} der Leiter (${doseLabel(stufe)}).`
          out.push({
            ...base,
            id: sid('hold'),
            type: 'hold',
            to: doseLabel(stufe),
            reason: why,
            patch: { ...(dose ?? {}), noIncrease: status.level === 'gelb', badge: `Reha: ${doseLabel(stufe)}` },
            ladder: { id: lex.id, action: 'hold', status: 'aktiv', stufe },
          })
        }
        continue
      }
      // abgeschlossen: like a safe exercise below.
    }

    if (info.tag === 'stabi' && status.level === 'gelb') {
      out.push({ ...base, id: sid('reduce_sets'), type: 'reduce_sets', reason: 'Gelb → im Stabi-Block einen Satz weniger.', patch: { minusOneSet: true, badge: 'Reha: −1 Satz' } })
      continue
    }

    if (upper && status.level === 'gelb') {
      out.push({ ...base, id: sid('hold'), type: 'hold', reason: 'Gelb → heute nichts steigern, Gewicht wie zuletzt.', patch: { noIncrease: true, badge: 'Reha: nicht steigern' } })
    }

    if (upper) {
      const low = item.sets.filter((s) => s.type !== 'warmup').map((s) => rirMin(s.rir)).filter((r): r is number => r !== null && r < minRir)
      if (low.length) {
        out.push({
          ...base,
          id: sid('raise_rir'),
          type: 'raise_rir',
          from: `RIR ${Math.min(...low)}`,
          to: `RIR ${minRir}`,
          reason: `Oberkörper nie unter RIR ${minRir}.`,
          patch: { rir: minRir, badge: `Reha: RIR ${minRir}` },
        })
      }
    }
  }

  // ── Session-wide replacements and ladder rollback ─────────────────────
  const upperCount = plannedSession.items.filter((i) => i.exerciseId && isUpper(tags.get(i.exerciseId)?.tag)).length
  if (upperSkips.length && (status.level === 'dreh' || status.level === 'rot')) {
    const allUpper = upperCount === plannedSession.items.length
    out.unshift({
      id: 'replace_session',
      type: allUpper ? 'replace_session' : 'info',
      reason:
        status.level === 'rot'
          ? `Rot → Oberkörper heute durch die Mini-Routine ersetzen${allUpper ? '' : ', Beine und Rumpf bleiben'}.`
          : `${status.restrictedReason} → ${allUpper ? 'Oberkörper-Einheit auf den nächsten Tag ohne Dreh oder Vortag verschieben' : 'Oberkörper weglassen, Beine und Rumpf normal'}.`,
      related: upperSkips,
    })
  }

  if (status.level === 'rot' && recent && !(recent.zurueckgestuft_am && status.lastRed && recent.zurueckgestuft_am >= status.lastRed)) {
    const stufe = recent.stufe
    const back = stufe > 0 ? { status: 'aktiv' as const, stufe: stufe - 1 } : { status: 'gesperrt' as const, stufe: 0 }
    const lex = plan.wiedereinfuehrung.uebungen.find((u) => u.id === recent.id)
    out.push({
      id: `rollback:${recent.id}`,
      type: 'rollback',
      from: doseLabel(stufe),
      to: back.status === 'gesperrt' ? 'gesperrt' : doseLabel(back.stufe),
      reason: `Rot → ${lex?.name ?? recent.id} eine Stufe zurück${back.status === 'gesperrt' ? ' (wieder gesperrt)' : ` auf ${doseLabel(back.stufe)}`}. Wird beim Abschluss des Trainings gespeichert.`,
      ladder: { id: recent.id, action: 'rollback', ...back },
    })
  }

  if (unmapped.length) {
    out.push({ id: 'info:unmapped', type: 'info', reason: `Ohne Schulter-Tag, bitte im Reha-Plan zuordnen: ${unmapped.join(', ')}.` })
  }
  return out
}

/** Technique rules and ladder/zuordnung cues for an exercise, shown in the session. */
export function exerciseCues(plan: RehabPlanData, info: TagInfo | undefined): string[] {
  if (!info) return []
  const lex = info.rehabId ? plan.wiedereinfuehrung.uebungen.find((u) => u.id === info.rehabId) : undefined
  return [...(lex?.cues ?? []), ...info.cues]
}
