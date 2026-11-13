import type { Ampel, RehabLogData, RehabPlanData } from './schema.ts'

export type AmpelInput = Pick<
  RehabLogData,
  'schmerzRe' | 'schmerzLi' | 'stechen' | 'stechenWobei' | 'instabil' | 'instabilWobei' | 'morgen' | 'morgenNachziehen' | 'warnzeichen'
>

export interface AmpelResult {
  ampel: Ampel | null
  gruende: string[]
}

const wobei = (text: string | undefined) => (text?.trim() ? ` (${text.trim()})` : '')

/**
 * Daily traffic light, exactly as specified:
 * red   – stabbing pain, S ≥ gelbMax + 1, morning worse than the day before, or any warning sign
 * yellow – S > gruenMax, feeling of instability, or a morning pull that is gone by noon
 * green – at least one pain value entered
 * null  – incomplete
 * with S = max(right, left), ignoring missing values. Every matching condition becomes a reason.
 */
export function computeAmpel(log: AmpelInput, plan: Pick<RehabPlanData, 'ampel' | 'warnzeichen'>): AmpelResult {
  const { gruenMaxSchmerz, gelbMaxSchmerz } = plan.ampel
  const values = [log.schmerzRe, log.schmerzLi].filter((v): v is number => typeof v === 'number')
  const S = values.length ? Math.max(...values) : null
  const warn = log.warnzeichen ?? []

  const rot: string[] = []
  if (log.stechen) rot.push(`Stechen${wobei(log.stechenWobei)}`)
  if (S !== null && S >= gelbMaxSchmerz + 1) rot.push(`Schmerz ${S}/10 (ab ${gelbMaxSchmerz + 1} rot)`)
  if (log.morgen === 'schlechter') rot.push('Morgens schlechter als am Vortag')
  for (const id of warn) {
    const text = plan.warnzeichen.find((w) => w.id === id)?.text ?? id
    rot.push(`Warnzeichen: ${text}`)
  }

  const gelb: string[] = []
  if (S !== null && S > gruenMaxSchmerz && S < gelbMaxSchmerz + 1) gelb.push(`Schmerz ${S}/10 (über ${gruenMaxSchmerz})`)
  if (log.instabil) gelb.push(`Instabilitätsgefühl${wobei(log.instabilWobei)}`)
  if (log.morgenNachziehen) gelb.push('Morgens leichtes Nachziehen')

  if (rot.length) return { ampel: 'rot', gruende: [...rot, ...gelb] }
  if (gelb.length) return { ampel: 'gelb', gruende: gelb }
  if (S !== null) {
    const parts = [`Schmerz max. ${S}/10`]
    if (log.stechen === false) parts.push('kein Stechen')
    if (log.instabil === false) parts.push('kein Instabilitätsgefühl')
    return { ampel: 'gruen', gruende: [parts.join(', ')] }
  }
  return { ampel: null, gruende: [] }
}

export const AMPEL_LABEL: Record<Ampel, string> = { gruen: 'Grün', gelb: 'Gelb', rot: 'Rot' }
