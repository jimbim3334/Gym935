import { useLiveQuery } from 'dexie-react-hooks'
import { useLocation } from 'wouter'
import { db } from '../../db/db.ts'
import { alive } from '../../db/mutate.ts'
import { getActiveRehabPlan } from '../../rehab/store.ts'
import { isoDate } from '../../rehab/today.ts'
import { IconMobility } from '../../ui/icons.tsx'
import { cx, formatToday, TYPE_STYLES } from '../../ui/style.ts'
import { Page, Segmented } from '../../ui/ui.tsx'
import { CheckInView } from './CheckIn.tsx'
import { HistoryView } from './History.tsx'
import { PlanView } from './Plan.tsx'
import { RehabImport } from './RehabImport.tsx'
import { TodayView } from './Today.tsx'

export type MobilityView = 'heute' | 'checkin' | 'verlauf' | 'plan'

const VIEWS: { value: MobilityView; label: string }[] = [
  { value: 'heute', label: 'Heute' },
  { value: 'checkin', label: 'Check-in' },
  { value: 'verlauf', label: 'Verlauf' },
  { value: 'plan', label: 'Plan' },
]

export function useRehabData() {
  return useLiveQuery(async () => {
    const plan = await getActiveRehabPlan(db)
    const logs = alive(await db.rehab_logs.toArray()).sort((a, b) => (a.datum < b.datum ? -1 : 1))
    const ladder = alive(await db.rehab_ladder.toArray())
    const adjustments = alive(await db.rehab_adjustments.toArray()).sort((a, b) =>
      a.datum === b.datum ? (a.created_at < b.created_at ? 1 : -1) : a.datum < b.datum ? 1 : -1,
    )
    return { plan, logs, ladder, adjustments }
  }, [])
}

export type RehabData = NonNullable<ReturnType<typeof useRehabData>>

export function MobilityTab({ view }: { view?: string }) {
  const data = useRehabData()
  const [, navigate] = useLocation()
  const style = TYPE_STYLES.rehab
  const current: MobilityView = VIEWS.some((v) => v.value === view) ? (view as MobilityView) : 'heute'
  const today = isoDate()

  if (data === undefined) return <Page title={style.label}>{null}</Page>

  if (!data.plan) {
    return (
      <Page title={style.label} eyebrow={formatToday()}>
        <div className={cx('relative overflow-hidden rounded-[28px] p-6', style.hero)}>
          <IconMobility size={120} className="pointer-events-none absolute -top-4 -right-6 opacity-15" />
          <p className="relative text-2xl font-extrabold tracking-tight">Noch kein Reha-Plan</p>
          <p className={cx('relative mt-1 max-w-sm text-[15px] font-semibold', style.heroMuted)}>
            Füge die Seed-Datei (Plan, Check-ins, Anpassungslog) oder einen Reha-Plan als JSON ein.
          </p>
        </div>
        <div className="mt-4">
          <RehabImport current={null} />
        </div>
      </Page>
    )
  }

  const plan = data.plan
  return (
    <Page title={style.label} eyebrow={formatToday()}>
      <div className="mb-4">
        <Segmented value={current} options={VIEWS} onChange={(v) => navigate(v === 'heute' ? '/mobility' : `/mobility/${v}`)} />
      </div>
      {current === 'heute' && <TodayView data={data} plan={plan} today={today} />}
      {current === 'checkin' && <CheckInView data={data} plan={plan} today={today} />}
      {current === 'verlauf' && <HistoryView data={data} today={today} />}
      {current === 'plan' && <PlanView data={data} plan={plan} />}
    </Page>
  )
}
