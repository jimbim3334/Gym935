import type { Ampel } from '../../rehab/schema.ts'

export const AMPEL_BG: Record<Ampel, string> = {
  gruen: 'bg-ampel-gruen',
  gelb: 'bg-ampel-gelb',
  rot: 'bg-ampel-rot',
}

export const AMPEL_SOFT: Record<Ampel, string> = {
  gruen: 'bg-ampel-gruen-soft',
  gelb: 'bg-ampel-gelb-soft',
  rot: 'bg-ampel-rot-soft',
}

export const formatShort = (datum: string) => {
  const [y, m, d] = datum.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('de-DE', { day: 'numeric', month: 'short' })
}
