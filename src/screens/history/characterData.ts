import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../../db/db.ts'
import { alive } from '../../db/mutate.ts'
import type { SessionEntry } from '../../history/stats.ts'
import { DEFAULT_HR, type Attr, type HrSettings, type ScoreInput } from '../../progress/character.ts'

export const HR_KEY = 'hr_settings'

/** Rehab logs, meditations and heart-rate settings, live; sessions come from the history data. */
export function useScoreInput(entries: SessionEntry[] | undefined): ScoreInput | undefined {
  const rest = useLiveQuery(async () => {
    const [rehabLogs, meditations, hr] = await Promise.all([db.rehab_logs.toArray(), db.meditations.toArray(), db.meta.get(HR_KEY)])
    return { rehabLogs: alive(rehabLogs), meditations: alive(meditations), hr: { ...DEFAULT_HR, ...(hr?.value as Partial<HrSettings>) } }
  }, [])
  if (!entries || !rest) return undefined
  return { entries, ...rest }
}

export const saveHr = (hr: HrSettings) => db.meta.put({ key: HR_KEY, value: hr })

/** Character-only colors: never used for the tabs themselves. */
export const ATTR_COLOR: Record<Attr, { css: string; gl: [number, number, number] }> = {
  mental: { css: '#7347ff', gl: [0.45, 0.28, 1.0] },
  cardio: { css: '#ff1f61', gl: [1.0, 0.12, 0.38] },
  strength: { css: '#ff7a14', gl: [1.0, 0.48, 0.08] },
  mobility: { css: '#19e6d9', gl: [0.1, 0.9, 0.85] },
}
