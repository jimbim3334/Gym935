import { useState } from 'react'
import { useLocation } from 'wouter'
import { db } from '../../db/db.ts'
import { createPlan, type DayDraft } from '../../plan/edit.ts'
import { PLAN_TYPE_LABELS } from '../../plan/prompt.ts'
import type { PlanType } from '../../plan/schema.ts'
import { Card, Page, SectionTitle } from '../../ui/ui.tsx'
import { DayEditor } from './DayEditor.tsx'
import { Field, Stepper, TextInput, Toggle } from './fields.tsx'
import { EditErrors, SaveBar } from './parts.tsx'

/** A new plan starts with one day, repeated in every week. More days and weeks follow on the plan screen. */
export function NewPlanScreen({ type }: { type: PlanType }) {
  const [, navigate] = useLocation()
  const [name, setName] = useState('')
  const [weeks, setWeeks] = useState(8)
  const [activate, setActivate] = useState(true)
  const [day, setDay] = useState<DayDraft>({ name: '', items: [] })
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const dirty = name.trim() !== '' || day.name.trim() !== '' || day.items.length > 0
  const ready = name.trim() !== '' && day.name.trim() !== '' && day.items.length > 0

  return (
    <Page
      title={`Neuer ${PLAN_TYPE_LABELS[type]}-Plan`}
      back="/mehr/plaene"
      onBack={(e) => {
        if (dirty && !window.confirm('Änderungen verwerfen?')) e.preventDefault()
      }}
    >
      <Card className="flex flex-col gap-3 p-4">
        <Field label="Name des Plans">
          <TextInput value={name} maxLength={80} onChange={(v) => setName(v ?? '')} />
        </Field>
        <div className="flex items-center justify-between gap-3">
          <span className="px-1 text-[15px] font-semibold">Wochen</span>
          <div className="w-40">
            <Stepper label="Wochen" value={weeks} max={52} onChange={setWeeks} />
          </div>
        </div>
        <Toggle checked={activate} onChange={setActivate}>
          Als aktiven {PLAN_TYPE_LABELS[type]}-Plan übernehmen
        </Toggle>
      </Card>
      <SectionTitle>Erster Tag</SectionTitle>
      <DayEditor type={type} draft={day} onChange={setDay} />
      <p className="mt-3 px-1 text-sm text-muted">Weitere Tage fügst du danach hinzu.</p>
      <EditErrors error={error} />
      <SaveBar
        label="Plan erstellen"
        disabled={!ready || busy}
        onSave={async () => {
          setBusy(true)
          setError(null)
          try {
            const plan = await createPlan(db, { type, name, weeks, day, activate })
            navigate(`/plan/${plan.id}/woche/1`, { replace: true })
          } catch (e) {
            setError(e)
            setBusy(false)
          }
        }}
      />
    </Page>
  )
}
