import { useLiveQuery } from 'dexie-react-hooks'
import { useState, type ReactNode } from 'react'
import { Link, useLocation } from 'wouter'
import { db } from '../db/db.ts'
import { alive, putRows } from '../db/mutate.ts'
import type { Plan } from '../db/types.ts'
import { PLAN_TYPE_LABELS } from '../plan/prompt.ts'
import type { PlanType } from '../plan/schema.ts'
import { IconBottle, IconImport, IconKettlebell, IconMobility, IconPlay, IconSparkle } from '../ui/icons.tsx'
import { dayMeta, type DayData } from '../plan/days.ts'
import { computeShoulder, linkDecisions, prepareRehabStart } from '../rehab/strength.ts'
import { startSession, weekProgress } from '../session/session.ts'
import { ShoulderCard } from './ShoulderCard.tsx'
import { DayCard, ExerciseCards, WeekHeader, WeekPicker } from '../ui/PlanView.tsx'
import { cx, formatToday, TYPE_STYLES } from '../ui/style.ts'
import { Button, Page, ProgressRing, SectionTitle } from '../ui/ui.tsx'

const EMPTY_TEXT: Record<PlanType, string> = {
  strength: 'Noch kein Strength-Plan',
  cardio: 'Noch kein Cardio-Plan',
  rehab: 'Noch kein Mobility-Plan',
}

const TYPE_ICON: Record<PlanType, (p: { size?: number; className?: string }) => ReactNode> = {
  strength: IconKettlebell,
  cardio: IconBottle,
  rehab: IconMobility,
}

/** Strength and cardio log here; rehab plans have their own Mobility tab. */
const CAN_LOG: Record<PlanType, boolean> = { strength: true, cardio: true, rehab: false }

export function ProgramTab({ type }: { type: PlanType }) {
  const plan = useLiveQuery(
    async () => (await db.plans.where('type').equals(type).toArray()).find((p) => p.is_active && !p.deleted_at) ?? null,
    [type],
  )
  const sessions = useLiveQuery(
    async () => (plan ? alive(await db.sessions.where('plan_id').equals(plan.id).toArray()) : []),
    [plan?.id],
  )
  const running = useLiveQuery(
    async () => (await db.sessions.filter((s) => !s.finished_at && !s.deleted_at && s.plan_type === type).toArray())[0] ?? null,
    [type],
  )
  // Shoulder rehab suggestions for the next strength day.
  const shoulder = useLiveQuery(async () => {
    if (type !== 'strength' || !plan) return null
    const day = weekProgress(plan, await db.sessions.where('plan_id').equals(plan.id).toArray()).nextDay
    if (!day) return null
    const ctx = await computeShoulder(db, plan, day)
    return ctx ? { day, ctx } : null
  }, [type, plan])
  const [selected, setSelected] = useState<{ planId: string; week: number } | null>(null)
  const [, navigate] = useLocation()
  const style = TYPE_STYLES[type]
  const TypeIcon = TYPE_ICON[type]

  if (plan === undefined) return <Page title={style.label}>{null}</Page>

  if (plan === null) {
    return (
      <Page title={style.label} eyebrow={formatToday()}>
        <div className={cx('relative overflow-hidden rounded-[28px] p-6', style.hero)}>
          <TypeIcon size={120} className="pointer-events-none absolute -top-4 -right-6 opacity-15" />
          <p className="relative text-2xl font-extrabold tracking-tight">{EMPTY_TEXT[type]}</p>
          <p className={cx('relative mt-1 max-w-sm text-[15px] font-semibold', style.heroMuted)}>
            Lass dir von einer KI einen {PLAN_TYPE_LABELS[type]}-Plan erstellen und füge ihn hier ein.
          </p>
          <div className="relative mt-6 flex flex-col gap-2 sm:flex-row">
            <Link href="/mehr/import" className="flex-1">
              <Button variant="plain" size="lg" className={cx('w-full', style.heroButton)}>
                <IconImport size={20} /> Plan importieren
              </Button>
            </Link>
            <Link href={`/mehr/prompt?type=${type}`} className="flex-1">
              <Button variant="plain" size="lg" className={cx('w-full', style.heroChip)}>
                <IconSparkle size={20} /> KI-Prompt kopieren
              </Button>
            </Link>
          </div>
          {type !== 'rehab' && (
            <Link href={`/plan/neu/${type}`} className={cx('relative mt-4 block text-center text-[15px] font-bold underline underline-offset-2', style.heroMuted)}>
              Oder selbst zusammenstellen
            </Link>
          )}
        </div>
      </Page>
    )
  }

  const weeks = plan.data.weeks
  const progress = weekProgress(plan, sessions ?? [])
  const currentWeek = progress.week
  const shownNumber = selected?.planId === plan.id ? selected.week : currentWeek.week
  const shownWeek = weeks.find((w) => w.week === shownNumber) ?? currentWeek
  const doneDays = progress.done.size
  const nextDay = progress.nextDay ?? currentWeek.days[currentWeek.days.length - 1]
  const canLog = CAN_LOG[type]
  const nextWeek = weeks.map((w) => w.week).sort((a, b) => a - b).find((w) => w > currentWeek.week)

  const start = async (day: DayData, week = currentWeek.week) => {
    if (running) return navigate(`/training/${running.id}`)
    const prep = type === 'strength' ? await prepareRehabStart(db, plan as Plan, day) : null
    const id = await startSession(db, plan as Plan, week, day, prep ?? undefined)
    if (prep) await linkDecisions(db, prep.ctx, id)
    navigate(`/training/${id}`)
  }

  return (
    <Page
      title={style.label}
      eyebrow={formatToday()}
      actions={
        <ProgressRing
          value={doneDays}
          max={currentWeek.days.length}
          className={style.stroke}
          label={`Woche ${currentWeek.week}: ${doneDays} von ${currentWeek.days.length} Tagen erledigt`}
        />
      }
    >
      <section className={cx('relative overflow-hidden rounded-[28px] p-5', style.hero)}>
        <TypeIcon size={132} className="pointer-events-none absolute -top-5 -right-7 opacity-15" />
        <div className="relative flex flex-wrap gap-1.5">
          <span className={cx('rounded-full px-3 py-1 text-xs font-bold', style.heroChip)}>
            Woche {currentWeek.week} von {plan.data.duration_weeks}
          </span>
          {currentWeek.label && (
            <span className={cx('rounded-full px-3 py-1 text-xs font-bold', style.heroChip)}>{currentWeek.label}</span>
          )}
          {currentWeek.deload && !currentWeek.label?.toLowerCase().includes('deload') && (
            <span className={cx('rounded-full px-3 py-1 text-xs font-bold', style.heroChip)}>Deload</span>
          )}
        </div>
        {running ? (
          <>
            <h2 className="relative mt-4 text-[28px] leading-tight font-extrabold tracking-tight">{running.day_name}</h2>
            <p className={cx('relative mt-0.5 text-sm font-bold', style.heroMuted)}>
              Läuft seit {new Date(running.started_at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr
            </p>
            <Link href={`/training/${running.id}`}>
              <Button variant="plain" size="lg" className={cx('relative mt-5 w-full', style.heroButton)}>
                <IconPlay /> {type === 'cardio' ? 'Einheit fortsetzen' : 'Training fortsetzen'}
              </Button>
            </Link>
          </>
        ) : progress.planComplete ? (
          <>
            <h2 className="relative mt-4 text-[28px] leading-tight font-extrabold tracking-tight">Plan abgeschlossen</h2>
            <p className={cx('relative mt-0.5 text-sm font-bold', style.heroMuted)}>
              Alle {plan.data.duration_weeks} Wochen erledigt. Zeit für den nächsten Block.
            </p>
            <Link href="/mehr/import">
              <Button variant="plain" size="lg" className={cx('relative mt-5 w-full', style.heroButton)}>
                <IconImport size={20} /> Neuen Plan importieren
              </Button>
            </Link>
          </>
        ) : progress.weekComplete ? (
          <>
            <h2 className="relative mt-4 text-[28px] leading-tight font-extrabold tracking-tight">Woche erledigt</h2>
            <p className={cx('relative mt-0.5 text-sm font-bold', style.heroMuted)}>Alle Tage von Woche {currentWeek.week} sind geloggt.</p>
            {nextWeek !== undefined && (
              <Button
                variant="plain"
                size="lg"
                className={cx('relative mt-5 w-full', style.heroButton)}
                onClick={() => putRows(db, 'plans', [{ ...plan, current_week: nextWeek }])}
              >
                Weiter zu Woche {nextWeek}
              </Button>
            )}
          </>
        ) : (
          <>
            <h2 className="relative mt-4 text-[28px] leading-tight font-extrabold tracking-tight">{nextDay.name}</h2>
            <p className={cx('relative mt-0.5 text-sm font-bold', style.heroMuted)}>{dayMeta(plan.data, nextDay)}</p>
            <Button
              variant="plain"
              size="lg"
              disabled={!canLog}
              onClick={() => start(nextDay)}
              className={cx('relative mt-5 w-full disabled:opacity-60', style.heroButton)}
            >
              <IconPlay /> {type === 'cardio' ? 'Einheit starten' : 'Training starten'}
            </Button>
          </>
        )}
      </section>

      {shoulder && !running && !progress.weekComplete && shoulder.day.key === nextDay.key && (
        <ShoulderCard ctx={shoulder.ctx} plan={plan} day={shoulder.day} />
      )}

      <SectionTitle>{type === 'cardio' ? 'Einheiten' : 'Übungen'}</SectionTitle>
      <ExerciseCards plan={plan.data} day={nextDay} />

      <SectionTitle
        action={
          <Link href={`/plan/${plan.id}/woche/${shownWeek.week}`} className="text-sm font-bold underline underline-offset-2">
            Plan bearbeiten
          </Link>
        }
      >
        Wochenplan
      </SectionTitle>
      <p className="-mt-2 mb-3 truncate px-1 text-sm font-semibold text-muted">
        {plan.name} · v{plan.version}
      </p>
      <WeekPicker
        plan={plan.data}
        value={shownWeek.week}
        current={plan.current_week}
        onChange={(w) => setSelected({ planId: plan.id, week: w })}
      />
      <div className="mt-3 mb-2 flex min-h-9 items-center justify-between gap-2 px-1 text-sm font-semibold">
        <span className="text-muted">
          {shownWeek.label ?? `Woche ${shownWeek.week}`}
          {shownWeek.week === plan.current_week && ' · aktuell'}
        </span>
        {shownWeek.week !== plan.current_week && (
          <Button size="sm" variant="ghost" onClick={() => putRows(db, 'plans', [{ ...plan, current_week: shownWeek.week }])}>
            Als aktuelle Woche setzen
          </Button>
        )}
      </div>
      <WeekHeader week={shownWeek} />
      {shownWeek.days.map((d, i) => {
        const isCurrent = shownWeek.week === currentWeek.week
        return (
          <DayCard
            key={`${shownWeek.week}-${d.key}`}
            plan={plan.data}
            day={d}
            index={i}
            done={isCurrent && progress.done.has(d.key)}
            editHref={`/plan/${plan.id}/woche/${shownWeek.week}/tag/${encodeURIComponent(d.key)}`}
            onStart={canLog && !running && isCurrent ? () => start(d) : undefined}
          />
        )
      })}
    </Page>
  )
}
