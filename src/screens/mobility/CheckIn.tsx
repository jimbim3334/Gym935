import { useState } from 'react'
import { useLocation, useSearch } from 'wouter'
import { db } from '../../db/db.ts'
import type { RehabPlan } from '../../db/types.ts'
import { logData, patchLog } from '../../rehab/store.ts'
import { computeAmpel } from '../../rehab/ampel.ts'
import type { RehabLogData, Tagestyp } from '../../rehab/schema.ts'
import { addDays } from '../../rehab/today.ts'
import { Button, fieldClass, Notice } from '../../ui/ui.tsx'
import type { RehabData } from './MobilityTab.tsx'
import { AmpelSummary, CheckRow, Chips, Field, ScaleBar, YesNo } from './parts.tsx'
import { formatShort } from './format.ts'

const TAGESTYP_OPTIONS: { value: Tagestyp; label: string }[] = [
  { value: 'dreh', label: 'Drehtag' },
  { value: 'vortag', label: 'Vortag Dreh' },
  { value: 'motorrad', label: 'Motorrad' },
]

const MORGEN_OPTIONS = [
  { value: 'besser', label: 'Besser' },
  { value: 'gleich', label: 'Gleich' },
  { value: 'schlechter', label: 'Schlechter' },
] as const

const RUECKEN_OPTIONS = [
  { value: 'ok', label: 'Ruhig' },
  { value: 'leicht', label: 'Leicht gereizt' },
  { value: 'gereizt', label: 'Gereizt' },
]

const FINGER_OPTIONS = ['Daumen', 'Zeige', 'Mittel', 'Ring', 'Klein'].map((f) => ({ value: f, label: f }))
const SEITE_OPTIONS = [
  { value: 'rechts', label: 'Rechts' },
  { value: 'links', label: 'Links' },
  { value: 'beide', label: 'Beide' },
]

export function CheckInView({ data, plan: row, today }: { data: RehabData; plan: RehabPlan; today: string }) {
  const plan = row.plan
  const search = useSearch()
  const fromUrl = new URLSearchParams(search).get('datum')
  const [datum, setDatum] = useState(fromUrl && /^\d{4}-\d{2}-\d{2}$/.test(fromUrl) && fromUrl <= today ? fromUrl : today)
  const [, navigate] = useLocation()
  const stored = data.logs.find((l) => l.datum === datum)
  const log = logData(stored, datum)
  const live = computeAmpel(log, plan)

  const set = (patch: Partial<RehabLogData>) => patchLog(db, datum, plan, patch)
  const toggle = <T extends string>(list: readonly T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        {[
          { d: today, l: 'Heute' },
          { d: addDays(today, -1), l: 'Gestern' },
        ].map(({ d, l }) => (
          <Button key={d} size="sm" variant={datum === d ? 'primary' : 'secondary'} onClick={() => setDatum(d)}>
            {l}
          </Button>
        ))}
        <input
          type="date"
          value={datum}
          max={today}
          onChange={(e) => e.target.value && setDatum(e.target.value)}
          aria-label="Datum"
          className="ml-auto min-h-9 rounded-full bg-surface px-3 text-sm font-bold"
        />
      </div>

      <div className="sticky top-[calc(env(safe-area-inset-top)+8px)] z-10">
        <div className="shadow-soft rounded-[20px]">
          <AmpelSummary ampel={live.ampel} gruende={live.gruende} empty={`Noch unvollständig · ${formatShort(datum)}`} />
        </div>
      </div>

      {log.warnzeichen.length > 0 && (
        <Notice tone="error" title="Zeitnah ärztlich abklären">
          Du hast ein Warnzeichen eingetragen. Die Ampel ist deshalb rot.
        </Notice>
      )}

      <Field label="Schmerz vorne rechts" hint={log.schmerzRe ?? '–'}>
        <ScaleBar label="Schmerz vorne rechts" value={log.schmerzRe} onChange={(v) => set({ schmerzRe: v })} />
      </Field>
      <Field label="Schmerz vorne links" hint={log.schmerzLi ?? '–'}>
        <ScaleBar label="Schmerz vorne links" value={log.schmerzLi} onChange={(v) => set({ schmerzLi: v })} />
      </Field>

      <Field label="Stechen">
        <YesNo label="Stechen" value={log.stechen} onChange={(v) => set({ stechen: v })} />
        {log.stechen && <LazyText key={`${datum}-st`} value={log.stechenWobei} placeholder="Wobei?" onSave={(v) => set({ stechenWobei: v })} />}
      </Field>

      <Field label="Instabilitätsgefühl">
        <YesNo label="Instabilitätsgefühl" value={log.instabil} onChange={(v) => set({ instabil: v })} />
        {log.instabil && <LazyText key={`${datum}-in`} value={log.instabilWobei} placeholder="Wobei?" onSave={(v) => set({ instabilWobei: v })} />}
      </Field>

      <Field label="Morgen-Check" hint="im Vergleich zum Vortag">
        <Chips
          options={[...MORGEN_OPTIONS]}
          value={log.morgen ? [log.morgen] : []}
          onToggle={(v) => set({ morgen: log.morgen === v ? null : v })}
        />
        <div className="-mx-4 -mb-4 mt-2">
          <CheckRow
            checked={log.morgenNachziehen}
            onChange={(v) => set({ morgenNachziehen: v })}
            title="Leichtes Nachziehen, bis Mittag weg"
          />
        </div>
      </Field>

      <Field label="Tagestyp">
        <Chips options={TAGESTYP_OPTIONS} value={log.tagestyp} onToggle={(v) => set({ tagestyp: toggle(log.tagestyp, v) })} />
      </Field>

      {log.tagestyp.includes('motorrad') && (
        <Field label="Motorrad">
          <div className="space-y-3">
            <NumberRow label="Fahrzeit (Min)" value={log.motorrad.dauerMin} onSave={(v) => set({ motorrad: { ...log.motorrad, dauerMin: v } })} />
            <div>
              <div className="mb-2 text-sm font-bold text-muted">Kribbeln</div>
              <YesNo label="Kribbeln" value={log.motorrad.kribbeln} onChange={(v) => set({ motorrad: { ...log.motorrad, kribbeln: v } })} />
            </div>
            {log.motorrad.kribbeln && (
              <>
                <div>
                  <div className="mb-2 text-sm font-bold text-muted">Finger</div>
                  <Chips
                    options={FINGER_OPTIONS}
                    value={log.motorrad.finger}
                    onToggle={(v) => set({ motorrad: { ...log.motorrad, finger: toggle(log.motorrad.finger, v) } })}
                  />
                </div>
                <div>
                  <div className="mb-2 text-sm font-bold text-muted">Seite</div>
                  <Chips
                    options={SEITE_OPTIONS}
                    value={log.motorrad.seite ? [log.motorrad.seite] : []}
                    onToggle={(v) => set({ motorrad: { ...log.motorrad, seite: log.motorrad.seite === v ? null : v } })}
                  />
                </div>
                <NumberRow label="Kribbeln nach (Min)" value={log.motorrad.nachMin} onSave={(v) => set({ motorrad: { ...log.motorrad, nachMin: v } })} />
                <div>
                  <div className="mb-2 text-sm font-bold text-muted">Nach dem Fahren wieder weg</div>
                  <YesNo label="Wieder weg" value={log.motorrad.weg} onChange={(v) => set({ motorrad: { ...log.motorrad, weg: v } })} />
                </div>
              </>
            )}
          </div>
        </Field>
      )}

      <Field label="Rücken nach BWS">
        <Chips
          options={RUECKEN_OPTIONS}
          value={log.ruecken ? [log.ruecken] : []}
          onToggle={(v) => set({ ruecken: log.ruecken === v ? null : v })}
        />
        {log.ruecken && log.ruecken !== 'ok' && (
          <LazyText key={`${datum}-rue`} value={log.rueckenText} placeholder="Was genau?" onSave={(v) => set({ rueckenText: v })} />
        )}
      </Field>

      {plan.warnzeichen.length > 0 && (
        <Field label="Warnzeichen">
          <div className="-mx-4 -mb-4 divide-y divide-line">
            {plan.warnzeichen.map((w) => (
              <CheckRow
                key={w.id}
                checked={log.warnzeichen.includes(w.id)}
                onChange={() => set({ warnzeichen: toggle(log.warnzeichen, w.id) })}
                title={w.text}
              />
            ))}
          </div>
        </Field>
      )}

      <Field label="Notiz">
        <LazyText key={`${datum}-notiz`} value={log.notiz} placeholder="Auslöser, Besonderheiten …" multiline onSave={(v) => set({ notiz: v })} />
      </Field>

      <Button variant="primary" size="lg" className="w-full" onClick={() => navigate('/mobility')}>
        Fertig
      </Button>
      <p className="px-1 text-center text-sm font-medium text-muted">Alles wird sofort gespeichert.</p>
    </div>
  )
}

/** Text field that saves on blur, so typing does not write a row per keystroke. */
function LazyText({ value, onSave, placeholder, multiline }: { value: string; onSave: (v: string) => void; placeholder: string; multiline?: boolean }) {
  const [text, setText] = useState(value)
  const commit = () => text !== value && onSave(text)
  const cls = `${fieldClass} mt-3 bg-surface-2`
  return multiline ? (
    <textarea value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} placeholder={placeholder} rows={3} className={`${cls} py-3`} />
  ) : (
    <input value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} placeholder={placeholder} className={`${cls} min-h-11`} />
  )
}

function NumberRow({ label, value, onSave }: { label: string; value: number | null | undefined; onSave: (v: number | null) => void }) {
  const [text, setText] = useState(value?.toString() ?? '')
  return (
    <label className="flex items-center gap-3">
      <span className="flex-1 text-sm font-bold text-muted">{label}</span>
      <input
        inputMode="numeric"
        value={text}
        onChange={(e) => setText(e.target.value.replace(/[^\d]/g, ''))}
        onBlur={() => onSave(text ? Number(text) : null)}
        className={`${fieldClass} min-h-11 w-24 bg-surface-2 text-right tabular`}
      />
    </label>
  )
}
