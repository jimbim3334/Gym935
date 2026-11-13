import { useState } from 'react'
import { Link } from 'wouter'
import type { RehabLog } from '../../db/types.ts'
import { AMPEL_LABEL } from '../../rehab/ampel.ts'
import { addDays, weekStart } from '../../rehab/today.ts'
import { cx } from '../../ui/style.ts'
import { Button, Card, SectionTitle, Sheet } from '../../ui/ui.tsx'
import type { RehabData } from './MobilityTab.tsx'
import { AMPEL_BG, formatShort } from './format.ts'
import { AmpelDot, AmpelSummary } from './parts.tsx'

const WEEKDAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So']
const WEEKS = 8

export function HistoryView({ data, today }: { data: RehabData; today: string }) {
  const [open, setOpen] = useState<string | null>(null)
  const byDate = new Map(data.logs.map((l) => [l.datum, l]))
  const first = addDays(weekStart(today), -7 * (WEEKS - 1))
  const weeks = Array.from({ length: WEEKS }, (_, w) => Array.from({ length: 7 }, (_, d) => addDays(first, w * 7 + d)))
  const counts = { gruen: 0, gelb: 0, rot: 0 }
  for (const l of data.logs) if (l.ampel && l.datum >= addDays(today, -29)) counts[l.ampel]++
  const opened = open ? byDate.get(open) : undefined

  return (
    <>
      <Card className="p-4">
        <div className="mb-2 grid grid-cols-7 gap-1.5 text-center text-xs font-bold text-muted">
          {WEEKDAYS.map((d) => (
            <span key={d}>{d}</span>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-1.5">
          {weeks.flat().map((datum) => {
            const l = byDate.get(datum)
            const future = datum > today
            return (
              <button
                key={datum}
                disabled={future}
                onClick={() => setOpen(datum)}
                aria-label={`${formatShort(datum)}: ${l?.ampel ? AMPEL_LABEL[l.ampel] : 'kein Check-in'}`}
                className={cx(
                  'grid aspect-square place-items-center rounded-[10px] text-xs font-bold tabular transition active:scale-95',
                  future ? 'opacity-0' : l?.ampel ? cx(AMPEL_BG[l.ampel], 'text-white') : l ? 'bg-ampel-none text-fg' : 'bg-surface-2 text-muted',
                  datum === today && 'ring-2 ring-fg ring-offset-2 ring-offset-surface',
                )}
              >
                {Number(datum.slice(8))}
              </button>
            )
          })}
        </div>
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm font-semibold text-muted">
          <span className="flex items-center gap-1.5"><AmpelDot ampel="gruen" size={10} /> {counts.gruen}</span>
          <span className="flex items-center gap-1.5"><AmpelDot ampel="gelb" size={10} /> {counts.gelb}</span>
          <span className="flex items-center gap-1.5"><AmpelDot ampel="rot" size={10} /> {counts.rot}</span>
          <span>in den letzten 30 Tagen</span>
        </div>
      </Card>

      <SectionTitle>Schmerz vorne, 30 Tage</SectionTitle>
      <Card className="p-4">
        <PainChart logs={data.logs} today={today} green={data.plan?.plan.ampel.gruenMaxSchmerz ?? 2} yellow={data.plan?.plan.ampel.gelbMaxSchmerz ?? 4} />
      </Card>

      {open && (
        <Sheet title={formatShort(open)} onClose={() => setOpen(null)}>
          <DayDetail log={opened} datum={open} />
        </Sheet>
      )}
    </>
  )
}

function DayDetail({ log, datum }: { log: RehabLog | undefined; datum: string }) {
  const rows: [string, string][] = []
  if (log) {
    rows.push(['Schmerz re / li', `${log.schmerzRe ?? '–'} / ${log.schmerzLi ?? '–'}`])
    if (log.stechen !== null && log.stechen !== undefined) rows.push(['Stechen', log.stechen ? `ja${log.stechenWobei ? `, ${log.stechenWobei}` : ''}` : 'nein'])
    if (log.instabil !== null && log.instabil !== undefined) rows.push(['Instabil', log.instabil ? `ja${log.instabilWobei ? `, ${log.instabilWobei}` : ''}` : 'nein'])
    if (log.morgen) rows.push(['Morgen', `${log.morgen}${log.morgenNachziehen ? ', Nachziehen' : ''}`])
    rows.push(['Mini-Routine', String(log.mini ?? 0)])
    const stabi = Object.entries(log.stabi ?? {}).filter(([, v]) => v).length
    if (stabi) rows.push(['Stabi-Übungen', String(stabi)])
    if (log.tagestyp.length) rows.push(['Tagestyp', log.tagestyp.join(', ')])
    if (log.ruecken) rows.push(['Rücken', `${log.ruecken}${log.rueckenText ? `, ${log.rueckenText}` : ''}`])
    if (log.motorrad?.dauerMin) rows.push(['Motorrad', `${log.motorrad.dauerMin} Min${log.motorrad.kribbeln ? ', Kribbeln' : ''}`])
  }
  return (
    <div className="space-y-3">
      <AmpelSummary ampel={log?.ampel} gruende={log?.ampelGruende ?? []} empty={log ? 'Unvollständig' : 'Kein Check-in'} />
      {rows.length > 0 && (
        <Card className="divide-y divide-line">
          {rows.map(([k, v]) => (
            <div key={k} className="flex gap-3 px-4 py-2.5 text-[15px]">
              <span className="flex-1 font-semibold text-muted">{k}</span>
              <span className="text-right font-bold">{v}</span>
            </div>
          ))}
        </Card>
      )}
      {log?.notiz && <Card className="p-4 text-[15px]">{log.notiz}</Card>}
      <Link href={`/mobility/checkin?datum=${datum}`}>
        <Button variant="primary" className="w-full">
          {log ? 'Check-in bearbeiten' : 'Check-in nachtragen'}
        </Button>
      </Link>
    </div>
  )
}

/** Two lines (right solid, left dashed) on 0–10 with the green/yellow bands behind. */
function PainChart({ logs, today, green, yellow }: { logs: RehabLog[]; today: string; green: number; yellow: number }) {
  const W = 320
  const H = 150
  const pad = { l: 22, r: 6, t: 6, b: 18 }
  const days = Array.from({ length: 30 }, (_, i) => addDays(today, i - 29))
  const byDate = new Map(logs.map((l) => [l.datum, l]))
  const x = (i: number) => pad.l + (i / 29) * (W - pad.l - pad.r)
  const y = (v: number) => pad.t + (1 - v / 10) * (H - pad.t - pad.b)

  const series = (key: 'schmerzRe' | 'schmerzLi') => {
    const pts = days.map((d, i) => {
      const v = byDate.get(d)?.[key]
      return typeof v === 'number' ? { x: x(i), y: y(v) } : null
    })
    // Gaps where a day is missing, so the line never pretends to know.
    const segments: { x: number; y: number }[][] = []
    let cur: { x: number; y: number }[] = []
    for (const p of pts) {
      if (p) cur.push(p)
      else if (cur.length) {
        segments.push(cur)
        cur = []
      }
    }
    if (cur.length) segments.push(cur)
    return { segments, points: pts.filter((p): p is { x: number; y: number } => !!p) }
  }
  const re = series('schmerzRe')
  const li = series('schmerzLi')
  const empty = re.points.length === 0 && li.points.length === 0

  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Schmerzverlauf rechts und links der letzten 30 Tage">
        <rect x={pad.l} y={y(green)} width={W - pad.l - pad.r} height={y(0) - y(green)} className="fill-ampel-gruen-soft" />
        <rect x={pad.l} y={y(yellow)} width={W - pad.l - pad.r} height={y(green) - y(yellow)} className="fill-ampel-gelb-soft" />
        {[0, 5, 10].map((v) => (
          <g key={v}>
            <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} stroke="var(--line)" strokeWidth={1} />
            <text x={pad.l - 6} y={y(v) + 4} textAnchor="end" className="fill-muted text-[10px] font-bold">
              {v}
            </text>
          </g>
        ))}
        {[0, 14, 29].map((i) => (
          <text key={i} x={x(i)} y={H - 4} textAnchor={i === 0 ? 'start' : i === 29 ? 'end' : 'middle'} className="fill-muted text-[10px] font-bold">
            {formatShort(days[i])}
          </text>
        ))}
        {li.segments.map((s, i) => (
          <polyline key={`l${i}`} points={s.map((p) => `${p.x},${p.y}`).join(' ')} fill="none" stroke="var(--muted)" strokeWidth={2} strokeDasharray="4 3" strokeLinejoin="round" />
        ))}
        {re.segments.map((s, i) => (
          <polyline key={`r${i}`} points={s.map((p) => `${p.x},${p.y}`).join(' ')} fill="none" stroke="var(--fg)" strokeWidth={2.5} strokeLinejoin="round" />
        ))}
        {li.points.map((p, i) => (
          <circle key={`lp${i}`} cx={p.x} cy={p.y} r={2.5} fill="var(--surface)" stroke="var(--muted)" strokeWidth={1.5} />
        ))}
        {re.points.map((p, i) => (
          <circle key={`rp${i}`} cx={p.x} cy={p.y} r={3} fill="var(--fg)" />
        ))}
      </svg>
      <div className="mt-2 flex gap-4 text-sm font-semibold text-muted">
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-[3px] w-4 rounded bg-fg" /> Rechts
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-0 w-4 border-t-2 border-dashed border-muted" /> Links
        </span>
        {empty && <span>Noch keine Werte</span>}
      </div>
    </div>
  )
}
