import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { Link, Redirect, useLocation } from 'wouter'
import { db } from '../../db/db.ts'
import { dayMeta, type DayData } from '../../plan/days.ts'
import { addWeek, editPlan, MAX_DAYS, MAX_WEEKS, moveDay, removeLastWeek, setWeekInfo } from '../../plan/edit.ts'
import { PLAN_TYPE_LABELS } from '../../plan/prompt.ts'
import type { PlanData } from '../../plan/schema.ts'
import { IconMinus, IconPlus } from '../../ui/icons.tsx'
import { WeekPicker } from '../../ui/PlanView.tsx'
import { TYPE_STYLES } from '../../ui/style.ts'
import { Badge, Button, Card, Page, SectionTitle } from '../../ui/ui.tsx'
import { MoveButtons } from './DayEditor.tsx'
import { Field, TextInput, Toggle } from './fields.tsx'
import { EditErrors } from './parts.tsx'

/** Overview of a plan for editing: name, weeks and their days. Changes here are saved right away. */
export function PlanScreen({ planId, week }: { planId: string; week: number | null }) {
  const [, navigate] = useLocation()
  const plan = useLiveQuery(async () => (await db.plans.get(planId)) ?? null, [planId])
  const [error, setError] = useState<unknown>(null)
  // Text fields are saved on blur; null = not being edited.
  const [name, setName] = useState<string | null>(null)
  const [label, setLabel] = useState<string | null>(null)

  if (plan === undefined) return null
  if (!plan || plan.deleted_at) return <Redirect to="/mehr/plaene" replace />

  const { data } = plan
  const shown = data.weeks.find((w) => w.week === (week ?? plan.current_week)) ?? data.weeks[0]
  const count = data.weeks.length
  const url = (w: number) => `/plan/${plan.id}/woche/${w}`
  const goTo = (w: number) => navigate(url(w), { replace: true })
  const save = async (change: (d: PlanData) => PlanData) => {
    setError(null)
    try {
      await editPlan(db, plan.id, change)
      return true
    } catch (e) {
      setError(e)
      return false
    }
  }

  return (
    <Page title="Plan bearbeiten" eyebrow={PLAN_TYPE_LABELS[plan.type]} back={plan.is_active ? TYPE_STYLES[plan.type].path : '/mehr/plaene'}>
      <Card className="p-4">
        <Field label="Name des Plans">
          <div
            onBlur={async () => {
              if (name?.trim() && name.trim() !== plan.name) await save((d) => ({ ...d, name: name.trim() }))
              setName(null)
            }}
          >
            <TextInput value={name ?? plan.name} maxLength={80} onChange={(v) => setName(v ?? '')} />
          </div>
        </Field>
      </Card>
      <EditErrors error={error} />

      <SectionTitle action={<span className="text-sm font-semibold text-muted">{count === 1 ? '1 Woche' : `${count} Wochen`}</span>}>Wochen</SectionTitle>
      <WeekPicker plan={data} value={shown.week} current={plan.current_week} onChange={goTo} />
      <Card className="mt-3 p-4">
        <Field label={`Bezeichnung von Woche ${shown.week} (optional)`}>
          <div
            key={shown.week}
            onBlur={async () => {
              if (label !== null && label.trim() !== (shown.label ?? '')) await save((d) => setWeekInfo(d, shown.week, { label, deload: shown.deload }))
              setLabel(null)
            }}
          >
            <TextInput value={label ?? shown.label} placeholder="z. B. Intensität hoch" onChange={(v) => setLabel(v ?? '')} />
          </div>
        </Field>
        <div className="mt-2">
          <Toggle checked={shown.deload} onChange={(deload) => save((d) => setWeekInfo(d, shown.week, { label: shown.label, deload }))}>
            Deload (App schlägt keine Steigerung vor)
          </Toggle>
        </div>
      </Card>

      <SectionTitle>Tage in Woche {shown.week}</SectionTitle>
      <div className="flex flex-col gap-2">
        {(shown.days as DayData[]).map((d, i) => (
          <div key={d.key} className="flex items-center gap-1 rounded-[20px] bg-surface py-2 pr-2 pl-3.5">
            <Link href={`${url(shown.week)}/tag/${encodeURIComponent(d.key)}`} className="flex min-w-0 flex-1 items-center gap-3 py-1">
              <Badge>{i + 1}</Badge>
              <span className="min-w-0">
                <span className="block truncate font-bold">{d.name}</span>
                <span className="block truncate text-sm font-medium text-muted">{dayMeta(data, d)}</span>
              </span>
            </Link>
            <MoveButtons name={d.name} first={i === 0} last={i === shown.days.length - 1} onMove={(by) => save((p) => moveDay(p, shown.week, d.key, by))} />
          </div>
        ))}
        {shown.days.length < MAX_DAYS && (
          <Link href={`${url(shown.week)}/neu`}>
            <Button className="w-full">
              <IconPlus size={18} /> Tag hinzufügen
            </Button>
          </Link>
        )}
      </div>
      {shown.days.length > 1 && <p className="mt-2 px-1 text-sm text-muted">Die Reihenfolge gilt ab Woche {shown.week}.</p>}

      <SectionTitle>Länge des Plans</SectionTitle>
      <div className="flex gap-2">
        <Button
          className="flex-1"
          disabled={count <= 1}
          onClick={async () => {
            if (!window.confirm(`Woche ${count} aus dem Plan entfernen? Geloggte Trainings bleiben erhalten.`)) return
            if ((await save(removeLastWeek)) && shown.week === count) goTo(count - 1)
          }}
        >
          <IconMinus size={18} /> Woche {count}
        </Button>
        <Button className="flex-1" disabled={count >= MAX_WEEKS} onClick={async () => (await save(addWeek)) && goTo(count + 1)}>
          <IconPlus size={18} /> Woche {count + 1}
        </Button>
      </div>
      <p className="mt-2 px-1 text-sm text-muted">Eine neue Woche übernimmt die Tage der letzten normalen Woche.</p>
    </Page>
  )
}
