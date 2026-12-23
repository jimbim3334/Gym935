import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { Redirect, useLocation } from 'wouter'
import { db } from '../../db/db.ts'
import type { Plan } from '../../db/types.ts'
import type { DayData } from '../../plan/days.ts'
import { applyDay, changedWeeks, editPlan, fromDraft, removeDay, sameDay, toDraft, type DayDraft, type Scope } from '../../plan/edit.ts'
import type { PlanData } from '../../plan/schema.ts'
import { cx } from '../../ui/style.ts'
import { Button, Notice, Page, Sheet } from '../../ui/ui.tsx'
import { DayEditor } from './DayEditor.tsx'
import { EditErrors, SaveBar } from './parts.tsx'

/** Edits one day of a plan (or adds one, without `dayKey`). */
export function DayScreen({ planId, week, dayKey }: { planId: string; week: number; dayKey: string | null }) {
  const plan = useLiveQuery(async () => (await db.plans.get(planId)) ?? null, [planId])
  if (plan === undefined) return null
  const day = plan?.data.weeks.find((w) => w.week === week)?.days.find((d) => d.key === dayKey) as DayData | undefined
  if (!plan || plan.deleted_at) return <Redirect to="/mehr/plaene" replace />
  if (dayKey !== null && !day) return <Redirect to={`/plan/${planId}/woche/${week}`} replace />
  return <DayForm plan={plan} week={week} day={day ?? null} />
}

function DayForm({ plan, week, day }: { plan: Plan; week: number; day: DayData | null }) {
  const [, navigate] = useLocation()
  // Fixed when opening: later changes to the plan (sync) are merged on save.
  const [before] = useState(day)
  const [draft, setDraft] = useState<DayDraft>(() => (day ? toDraft(day) : { name: '', items: [] }))
  const [asking, setAsking] = useState<'save' | 'delete' | null>(null)
  const [error, setError] = useState<unknown>(null)
  const back = `/plan/${plan.id}/woche/${week}`
  const type = plan.data.type
  const dirty = before ? !sameDay(fromDraft(draft, before.key, type), before) : draft.items.length > 0 || draft.name.trim() !== ''
  const ready = dirty && draft.items.length > 0 && draft.name.trim() !== ''
  const canDelete = before && plan.data.weeks.find((w) => w.week === week)!.days.length > 1

  const change = (mode: 'save' | 'delete', scope: Scope) => (data: PlanData) =>
    mode === 'delete' ? removeDay(data, week, before!.key, scope) : applyDay(data, { week, key: before?.key ?? null, before, draft, scope })

  async function run(mode: 'save' | 'delete', scope: Scope) {
    try {
      await editPlan(db, plan.id, change(mode, scope))
      navigate(back)
    } catch (e) {
      setAsking(null)
      setError(e)
    }
  }
  const start = (mode: 'save' | 'delete') => {
    setError(null)
    if (mode === 'save' && plan.data.weeks.length === 1) void run('save', 'week')
    else setAsking(mode)
  }

  return (
    <Page
      title={before ? 'Tag bearbeiten' : 'Neuer Tag'}
      eyebrow={`${plan.name} · Woche ${week}`}
      back={back}
      onBack={(e) => {
        if (dirty && !window.confirm('Änderungen verwerfen?')) e.preventDefault()
      }}
    >
      <DayEditor type={type} draft={draft} onChange={setDraft} />
      {canDelete && (
        <Button variant="plain" className="mt-6 w-full text-danger" onClick={() => start('delete')}>
          Tag löschen
        </Button>
      )}
      <EditErrors error={error} />
      <SaveBar disabled={!ready} onSave={() => start('save')} />
      {asking && (
        <ScopeSheet
          title={asking === 'delete' ? 'Tag löschen' : 'Wo soll das gelten?'}
          week={week}
          data={plan.data}
          hint={
            asking === 'delete'
              ? 'Geloggte Trainings bleiben erhalten.'
              : before
                ? 'In den anderen Wochen ändert sich nur, was dort gleich geplant war. Abweichungen wie mehr Sätze oder ein Deload bleiben.'
                : undefined
          }
          action={asking === 'delete' ? 'Löschen' : 'Speichern'}
          danger={asking === 'delete'}
          preview={(scope) => change(asking, scope)(plan.data)}
          onConfirm={(scope) => run(asking, scope)}
          onClose={() => setAsking(null)}
        />
      )}
    </Page>
  )
}

function weeksText(weeks: number[]) {
  const runs: [number, number][] = []
  for (const w of weeks) {
    const last = runs.at(-1)
    if (last && last[1] === w - 1) last[1] = w
    else runs.push([w, w])
  }
  return `${weeks.length === 1 ? 'Woche' : 'Wochen'} ${runs.map(([a, b]) => (a === b ? a : `${a}–${b}`)).join(', ')}`
}

function ScopeSheet({
  title,
  week,
  data,
  hint,
  action,
  danger,
  preview,
  onConfirm,
  onClose,
}: {
  title: string
  week: number
  data: PlanData
  hint?: string
  action: string
  danger?: boolean
  /** The plan as it would be with this scope, to show which weeks change. */
  preview: (scope: Scope) => PlanData
  onConfirm: (scope: Scope) => Promise<void>
  onClose: () => void
}) {
  const lastWeek = data.weeks.length
  const options: { value: Scope; label: string }[] = [
    ...(week < lastWeek && week > 1 ? [{ value: 'following' as const, label: `Ab Woche ${week}` }] : []),
    ...(week > 1 || lastWeek > 1 ? [{ value: 'all' as const, label: 'Alle Wochen' }] : []),
    { value: 'week', label: `Nur Woche ${week}` },
  ]
  // The last week has nothing after it, there "only this week" is the careful default.
  const [scope, setScope] = useState<Scope>(week === lastWeek ? 'week' : options[0].value)
  const [busy, setBusy] = useState(false)
  const affected = (s: Scope) => changedWeeks(data, preview(s))

  return (
    <Sheet title={title} onClose={onClose}>
      <div className="flex flex-col gap-2" role="radiogroup" aria-label={title}>
        {options.map((o) => {
          const weeks = affected(o.value)
          return (
            <button
              key={o.value}
              role="radio"
              aria-checked={scope === o.value}
              onClick={() => setScope(o.value)}
              className={cx('min-h-16 rounded-[20px] bg-surface px-4 py-3 text-left', scope === o.value && 'ring-2 ring-accent')}
            >
              <span className="block font-bold">{o.label}</span>
              <span className="block text-sm font-medium text-muted tabular">{weeks.length ? `Ändert ${weeksText(weeks)}` : 'Ändert nichts'}</span>
            </button>
          )
        })}
      </div>
      {hint && (
        <div className="mt-3">
          <Notice tone="info">{hint}</Notice>
        </div>
      )}
      <Button
        variant={danger ? 'danger' : 'primary'}
        size="lg"
        className="mt-3 w-full"
        disabled={busy || affected(scope).length === 0}
        onClick={async () => {
          setBusy(true)
          await onConfirm(scope)
          setBusy(false)
        }}
      >
        {action}
      </Button>
    </Sheet>
  )
}
