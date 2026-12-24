import { useState, type ChangeEvent } from 'react'
import { db } from '../../db/db.ts'
import type { PlanMessage } from '../../plan/validate.ts'
import { diffPlans, type PlanChange } from '../../rehab/diff.ts'
import type { RehabPlanData } from '../../rehab/schema.ts'
import { importRehabBundle, importRehabPlan, parseRehabJson, type BundleImportResult, type RehabParseResult } from '../../rehab/store.ts'
import { Button, Card, Notice } from '../../ui/ui.tsx'

type Parsed = Extract<RehabParseResult, { ok: true }>

/**
 * Paste or pick a file. Accepts the seed / an export ({ plan, logs, anpassungslog }) or a bare plan.
 * A plan shows what changes before it is stored as a new version.
 */
export function RehabImport({ current, initialText = '', onDone }: { current: RehabPlanData | null; initialText?: string; onDone?: () => void }) {
  const [initial] = useState(() => (initialText ? parseRehabJson(initialText) : null))
  const [text, setText] = useState(initialText)
  const [errors, setErrors] = useState<PlanMessage[]>(initial && !initial.ok ? initial.errors : [])
  const [parsed, setParsed] = useState<Parsed | null>(initial?.ok ? initial : null)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<string | null>(null)

  function check(input = text) {
    setResult(null)
    const res = parseRehabJson(input)
    if (!res.ok) {
      setErrors(res.errors)
      setParsed(null)
    } else {
      setErrors([])
      setParsed(res)
    }
  }

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const t = await file.text()
    setText(t)
    check(t)
  }

  async function confirm() {
    if (!parsed) return
    setBusy(true)
    try {
      if (parsed.kind === 'bundle') {
        setResult(describeBundle(await importRehabBundle(db, parsed.bundle, current ? 'import' : 'seed')))
      } else {
        const changes = diffPlans(current, parsed.plan)
        const note = `Plan v${parsed.plan.version} importiert${changes.length ? `: ${summarize(changes)}` : ''}`
        const res = await importRehabPlan(db, parsed.plan, { source: 'import', note })
        setResult(res.created ? `Gespeichert als Version ${res.plan.version}.` : 'Dieser Plan ist schon gespeichert, nichts geändert.')
      }
      setParsed(null)
      setText('')
      onDone?.()
    } finally {
      setBusy(false)
    }
  }

  const plan = parsed ? (parsed.kind === 'bundle' ? parsed.bundle.plan : parsed.plan) : null
  const changes = plan ? diffPlans(current, plan) : []

  return (
    <div>
      {!parsed && (
        <>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder='{ "plan": { … }, "logs": [ … ] }  oder nur der Plan'
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            className="h-48 w-full resize-y rounded-[22px] bg-surface p-4 font-mono text-sm outline-none ring-accent/60 placeholder:text-muted/70 focus:ring-2"
          />
          <div className="mt-3 flex gap-2">
            <label className="inline-flex min-h-11 flex-1 cursor-pointer items-center justify-center rounded-full bg-surface px-5 text-[15px] font-bold">
              Datei wählen
              <input type="file" accept=".json,application/json,text/plain" className="hidden" onChange={onFile} />
            </label>
            <Button variant="primary" className="flex-1" disabled={!text.trim()} onClick={() => check()}>
              Prüfen
            </Button>
          </div>
        </>
      )}

      {errors.length > 0 && (
        <div className="mt-4">
          <Notice tone="error" title={errors.length === 1 ? '1 Fehler' : `${errors.length} Fehler`}>
            <ul className="space-y-2">
              {errors.slice(0, 20).map((m, i) => (
                <li key={i}>
                  <div className="text-xs font-medium text-muted">{m.where}</div>
                  <div>{m.message}</div>
                </li>
              ))}
            </ul>
          </Notice>
        </div>
      )}

      {parsed && plan && (
        <Card className="p-4">
          <h3 className="text-lg font-extrabold">
            {parsed.kind === 'bundle' ? 'Plan mit Daten' : 'Plan'} · v{plan.version}
          </h3>
          <p className="mt-0.5 text-sm font-medium text-muted">
            Phase {plan.phase.nr} · {plan.phase.name}
            {parsed.kind === 'bundle' && ` · ${parsed.bundle.logs.length} Check-ins · ${parsed.bundle.anpassungslog.length} Anpassungen`}
          </p>
          <div className="mt-3 text-sm font-bold">{changes.length ? 'Änderungen zum aktuellen Plan' : 'Keine Änderungen am Plan'}</div>
          {changes.length > 0 && (
            <ul className="mt-1 space-y-1 text-[15px]">
              {changes.map((c, i) => (
                <li key={i}>
                  <span className="font-bold">{c.bereich}:</span> {c.text}
                </li>
              ))}
            </ul>
          )}
          {parsed.kind === 'bundle' && (
            <p className="mt-3 text-sm font-medium text-muted">Check-ins für Tage, die schon in der App stehen, werden nicht überschrieben.</p>
          )}
          <div className="mt-4 flex gap-2">
            <Button className="flex-1" onClick={() => setParsed(null)} disabled={busy}>
              Zurück
            </Button>
            <Button variant="primary" className="flex-1" onClick={confirm} disabled={busy}>
              Übernehmen
            </Button>
          </div>
        </Card>
      )}

      {result && (
        <div className="mt-3">
          <Notice tone="info" title="Importiert">
            {result}
          </Notice>
        </div>
      )}
    </div>
  )
}

function describeBundle(r: BundleImportResult) {
  const parts = [
    r.planCreated ? `Plan als Version ${r.planVersion} gespeichert` : 'Plan war schon vorhanden',
    `${r.logsAdded} Check-ins übernommen${r.logsSkipped ? `, ${r.logsSkipped} schon vorhanden` : ''}`,
    `${r.adjustmentsAdded} Einträge im Anpassungslog`,
  ]
  return parts.join(' · ')
}

function summarize(changes: PlanChange[]) {
  const areas = [...new Set(changes.map((c) => c.bereich))]
  return areas.join(', ')
}
