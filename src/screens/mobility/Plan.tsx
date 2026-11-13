import { useState } from 'react'
import { db } from '../../db/db.ts'
import type { RehabPlan } from '../../db/types.ts'
import { copyText } from '../../lib/files.ts'
import type { LadderStatus } from '../../rehab/schema.ts'
import { addAdjustment, buildClaudeExport } from '../../rehab/store.ts'
import { isoDate } from '../../rehab/today.ts'
import { cx } from '../../ui/style.ts'
import { Button, Card, fieldClass, Pill, SectionTitle, Sheet } from '../../ui/ui.tsx'
import type { RehabData } from './MobilityTab.tsx'
import { AmpelDot } from './parts.tsx'
import { RehabImport } from './RehabImport.tsx'
import { formatShort } from './format.ts'

const STATUS_LABEL: Record<LadderStatus, string> = { gesperrt: 'gesperrt', aktiv: 'aktiv', abgeschlossen: 'abgeschlossen' }
const STATUS_STYLE: Record<LadderStatus, string> = {
  gesperrt: 'bg-surface-2 text-muted',
  aktiv: 'bg-mobility-soft text-mobility-ink',
  abgeschlossen: 'bg-ampel-gruen-soft text-ampel-gruen',
}
const QUELLE_LABEL = { manuell: 'manuell', regel: 'Regel', import: 'Import' } as const

export function PlanView({ data, plan: row }: { data: RehabData; plan: RehabPlan }) {
  const plan = row.plan
  const [importing, setImporting] = useState(false)
  const [copied, setCopied] = useState<'ok' | 'fail' | null>(null)
  const [note, setNote] = useState('')
  const leiter = plan.wiedereinfuehrung.dosierungsLeiter

  async function exportForClaude() {
    const text = buildClaudeExport({ plan, ladder: data.ladder, logs: data.logs, adjustments: data.adjustments, today: isoDate() })
    setCopied((await copyText(text)) ? 'ok' : 'fail')
    setTimeout(() => setCopied(null), 4000)
  }

  async function addNote() {
    if (!note.trim()) return
    await addAdjustment(db, note.trim(), 'manuell')
    setNote('')
  }

  return (
    <>
      <Card className="p-4">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="text-lg font-extrabold">Plan v{plan.version}</h2>
          <span className="text-sm font-semibold text-muted">
            {plan.aktualisiert ? `Stand ${formatShort(plan.aktualisiert)}` : `importiert ${formatShort(row.imported_at.slice(0, 10))}`}
          </span>
        </div>
        {plan.hinweis && <p className="mt-1 text-[15px] font-medium">{plan.hinweis}</p>}
        <div className="mt-4 flex flex-col gap-2 sm:flex-row">
          <Button variant="primary" className="flex-1" onClick={exportForClaude}>
            {copied === 'ok' ? 'Kopiert' : copied === 'fail' ? 'Kopieren fehlgeschlagen' : 'Export für Claude'}
          </Button>
          <Button className="flex-1" onClick={() => setImporting(true)}>
            Plan importieren
          </Button>
        </div>
        <p className="mt-2 text-sm font-medium text-muted">
          Der Export enthält Plan mit Leiterstand, Check-ins der letzten 14 Tage und das Anpassungslog.
        </p>
      </Card>

      <SectionTitle>Wiedereinführung</SectionTitle>
      <p className="-mt-2 mb-3 px-1 text-sm font-semibold text-muted">Leiter: {leiter.join(' → ')}</p>
      <Card className="divide-y divide-line">
        {plan.wiedereinfuehrung.uebungen.map((u) => {
          const state = data.ladder.find((l) => l.id === u.id)
          const status = state?.status ?? u.status
          const stufe = state?.stufe ?? u.stufe
          return (
            <details key={u.id} className="group px-4 py-3">
              <summary className="flex cursor-pointer list-none items-center gap-3">
                <div className="min-w-0 flex-1">
                  <div className="font-bold">{u.name}</div>
                  <div className="text-sm font-medium text-muted">
                    Zyklus {u.geplantZyklus}
                    {status !== 'gesperrt' && ` · Stufe ${stufe + 1}/${leiter.length}: ${leiter[stufe] ?? '–'}`}
                    {state?.zuletzt_trainiert && ` · zuletzt ${formatShort(state.zuletzt_trainiert)}`}
                  </div>
                </div>
                <Pill className={STATUS_STYLE[status]}>{STATUS_LABEL[status]}</Pill>
              </summary>
              {u.cues.length > 0 && (
                <ul className="mt-2 space-y-0.5 text-sm font-medium text-muted">
                  {u.cues.map((c) => (
                    <li key={c}>· {c}</li>
                  ))}
                </ul>
              )}
            </details>
          )
        })}
      </Card>
      <div className="mt-2 space-y-1 px-1 text-sm font-medium text-muted">
        {plan.wiedereinfuehrung.regelFreischaltung && <p>{plan.wiedereinfuehrung.regelFreischaltung}</p>}
        {plan.wiedereinfuehrung.regelSteigerung && <p>{plan.wiedereinfuehrung.regelSteigerung}</p>}
        {plan.wiedereinfuehrung.startgewicht && <p>Startgewicht: {plan.wiedereinfuehrung.startgewicht}</p>}
        {plan.wiedereinfuehrung.spaeter.length > 0 && <p>Später: {plan.wiedereinfuehrung.spaeter.join(', ')}</p>}
      </div>

      {plan.pausiert.length > 0 && (
        <>
          <SectionTitle>Pausiert</SectionTitle>
          <Card className="divide-y divide-line">
            {plan.pausiert.map((p) => (
              <div key={p.name} className="px-4 py-3">
                <div className="font-bold">{p.name}</div>
                <div className="text-sm font-medium text-muted">
                  {p.alternative ? `Stattdessen: ${p.alternative}` : 'Keine Alternative'}
                  {p.hinweis && ` · ${p.hinweis}`}
                </div>
              </div>
            ))}
          </Card>
        </>
      )}

      {plan.technikRegeln.length > 0 && (
        <>
          <SectionTitle>Technikregeln</SectionTitle>
          <Card className="p-4">
            <ul className="space-y-1.5 text-[15px] font-medium">
              {plan.technikRegeln.map((t) => (
                <li key={t}>· {t}</li>
              ))}
            </ul>
          </Card>
        </>
      )}

      <SectionTitle>Ampel</SectionTitle>
      <Card className="divide-y divide-line">
        {(['gruen', 'gelb', 'rot'] as const).map((a) => (
          <div key={a} className="flex gap-3 px-4 py-3">
            <AmpelDot ampel={a} size={14} className="mt-1" />
            <div className="min-w-0 flex-1 text-[15px]">
              {plan.ampel.kriterien?.[a] && <div className="font-bold">{plan.ampel.kriterien[a]}</div>}
              {plan.ampel.konsequenz?.[a] && <div className="font-medium text-muted">{plan.ampel.konsequenz[a]}</div>}
            </div>
          </div>
        ))}
      </Card>

      {plan.phasenwechsel && (
        <>
          <SectionTitle>Phasenwechsel</SectionTitle>
          <Card className="p-4 text-[15px]">
            {plan.phasenwechsel.naechste && <div className="font-bold">{plan.phasenwechsel.naechste}</div>}
            <ul className="mt-1 space-y-1 font-medium">
              {plan.phasenwechsel.kriterien.map((k) => (
                <li key={k}>· {k}</li>
              ))}
            </ul>
            {plan.phasenwechsel.abbruch && (
              <div className="mt-3 rounded-[16px] bg-warn-soft p-3">
                <div className="font-bold text-warn">Abbruchkriterium</div>
                <div className="font-medium">{plan.phasenwechsel.abbruch}</div>
              </div>
            )}
          </Card>
        </>
      )}

      {plan.warnzeichen.length > 0 && (
        <>
          <SectionTitle>Warnzeichen</SectionTitle>
          <Card className="p-4">
            <p className="mb-2 text-sm font-bold text-danger">Bei einem davon: zeitnah ärztlich abklären.</p>
            <ul className="space-y-1.5 text-[15px] font-medium">
              {plan.warnzeichen.map((w) => (
                <li key={w.id}>· {w.text}</li>
              ))}
            </ul>
          </Card>
        </>
      )}

      <SectionTitle>Anpassungslog</SectionTitle>
      <div className="mb-3 flex gap-2">
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && addNote()}
          placeholder="Eintrag hinzufügen"
          className={`${fieldClass} min-h-11 flex-1`}
        />
        <Button onClick={addNote} disabled={!note.trim()}>
          Speichern
        </Button>
      </div>
      <Card className="divide-y divide-line">
        {data.adjustments.map((a) => (
          <div key={a.id} className="px-4 py-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-muted">
              <span>{formatShort(a.datum)}</span>
              <Pill className={cx(a.quelle === 'regel' ? 'bg-mobility-soft text-mobility-ink' : 'bg-surface-2 text-muted')}>{QUELLE_LABEL[a.quelle]}</Pill>
            </div>
            <div className="mt-0.5 text-[15px] font-medium">{a.text}</div>
          </div>
        ))}
        {data.adjustments.length === 0 && <div className="px-4 py-6 text-center text-muted">Noch keine Einträge</div>}
      </Card>

      {importing && (
        <Sheet title="Plan importieren" onClose={() => setImporting(false)}>
          <p className="mb-3 text-[15px] text-muted">
            Füge den Plan aus deinem Reha-Chat ein. Vor dem Speichern siehst du, was sich ändert. Der alte Plan bleibt als Version erhalten.
          </p>
          <RehabImport current={plan} />
        </Sheet>
      )}
    </>
  )
}
