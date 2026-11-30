import { useState } from 'react'
import { Link, useLocation } from 'wouter'
import { EQUIPMENT_LABELS, MUSCLE_LABELS } from '../../catalog/muscles.ts'
import { exerciseHistory, sinceDays, type ExerciseSession } from '../../history/stats.ts'
import { num } from '../../plan/format.ts'
import { isoDate } from '../../rehab/today.ts'
import { LineChart, type ChartPoint } from '../../ui/charts.tsx'
import { shortDate } from '../../ui/style.ts'
import { IconChevron } from '../../ui/icons.tsx'
import { Card, Notice, Page, Pill, SectionTitle, Segmented } from '../../ui/ui.tsx'
import { formatKg, RANGES, rangeDays, useHistoryData, type RangeKey } from './data.ts'
import { StatTile } from './parts.tsx'

type Metric = 'e1rm' | 'gewicht' | 'volumen' | 'wdh'

const kg = (v: number) => `${num(Math.round(v * 2) / 2)} kg`
const setText = (s: { weight_kg?: number | null; reps?: number | null; hold_seconds?: number | null }) => {
  const amount = s.reps ?? (s.hold_seconds != null ? `${s.hold_seconds} s` : '–')
  return s.weight_kg ? `${num(s.weight_kg)} × ${amount}` : `${amount}`
}

export function ExerciseDetail({ id }: { id: string }) {
  const data = useHistoryData()
  const [, navigate] = useLocation()
  const [metric, setMetric] = useState<Metric | null>(null)
  const [range, setRange] = useState<RangeKey>('alle')

  if (data === undefined) return <Page title="" back="/verlauf/strength">{null}</Page>
  const ex = data.exercises.get(id)
  const { sessions, records } = exerciseHistory(data.entries, ex, id)
  const loaded = sessions.some((s) => s.bestE1rm !== null)

  const metrics: { value: Metric; label: string; get: (s: ExerciseSession) => number | null; format: (v: number) => string }[] = loaded
    ? [
        { value: 'e1rm', label: 'e1RM', get: (s) => s.bestE1rm, format: kg },
        { value: 'gewicht', label: 'Gewicht', get: (s) => s.topWeight, format: kg },
        { value: 'volumen', label: 'Volumen', get: (s) => s.volume || null, format: formatKg },
      ]
    : [{ value: 'wdh', label: 'Wiederholungen', get: (s) => s.maxReps, format: (v) => `${num(v)} Wdh.` }]
  const m = metrics.find((x) => x.value === metric) ?? metrics[0]
  const points: ChartPoint[] = sinceDays(sessions, isoDate(), rangeDays(range)).flatMap((s) => {
    const v = m.get(s)
    return v === null ? [] : [{ date: s.date, value: v, sessionId: s.sessionId }]
  })

  return (
    <Page
      title={ex?.name ?? 'Übung'}
      eyebrow={ex ? EQUIPMENT_LABELS[ex.equipment] : undefined}
      subtitle={ex?.primary_muscles.map((x) => MUSCLE_LABELS[x]).join(', ')}
      back="/verlauf/strength"
    >
      {sessions.length === 0 ? (
        <Notice tone="info" title="Noch nicht trainiert">
          Für diese Übung gibt es noch keine abgeschlossenen Sätze.
        </Notice>
      ) : (
        <>
          <Card className="p-4">
            {metrics.length > 1 && (
              <div className="mb-4">
                <Segmented value={m.value} options={metrics.map(({ value, label }) => ({ value, label }))} onChange={setMetric} />
              </div>
            )}
            <LineChart
              points={points}
              format={m.format}
              color="var(--strength-ring)"
              onOpen={(p) => navigate(`/verlauf/einheit/${p.sessionId}`)}
              empty="Keine Einheiten in diesem Zeitraum"
            />
            {sessions.length > 4 && (
              <div className="mt-3">
                <Segmented value={range} options={RANGES} onChange={setRange} />
              </div>
            )}
            {m.value === 'e1rm' && (
              <p className="mt-3 px-1 text-xs font-medium text-muted">
                Geschätztes 1RM aus dem besten Satz der Einheit (Epley, Reserve-Wiederholungen eingerechnet).
              </p>
            )}
          </Card>

          <SectionTitle>Rekorde</SectionTitle>
          <div className="grid grid-cols-2 gap-2">
            {records.bestE1rm && (
              <StatTile label="Bestes e1RM" value={kg(records.bestE1rm.value)} sub={`${setText(records.bestE1rm.set)} · ${shortDate(records.bestE1rm.date)}`} />
            )}
            {records.heaviest && (
              <StatTile label="Schwerster Satz" value={kg(records.heaviest.set.weight_kg!)} sub={`${setText(records.heaviest.set)} · ${shortDate(records.heaviest.date)}`} />
            )}
            {records.mostReps && (
              <StatTile label="Meiste Wdh." value={`${records.mostReps.set.reps}`} sub={`${setText(records.mostReps.set)} · ${shortDate(records.mostReps.date)}`} />
            )}
            {records.mostVolume && (
              <StatTile label="Meistes Volumen" value={formatKg(records.mostVolume.value)} sub={shortDate(records.mostVolume.date)} />
            )}
          </div>

          <SectionTitle>Einheiten</SectionTitle>
          <div className="flex flex-col gap-2">
            {[...sessions].reverse().map((s) => (
              <Link
                key={s.sessionId}
                href={`/verlauf/einheit/${s.sessionId}`}
                className="flex items-center gap-3 rounded-[20px] bg-surface px-4 py-3 transition active:scale-[0.99]"
              >
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className="font-bold">{shortDate(s.date)}</span>
                    {s.record && <Pill className="bg-ampel-gruen-soft text-ampel-gruen">Rekord</Pill>}
                  </span>
                  <span className="mt-0.5 block text-sm font-semibold text-muted tabular">{s.sets.map(setText).join(' · ')}</span>
                </span>
                {s.bestE1rm !== null && <span className="text-sm font-bold text-muted tabular">{kg(s.bestE1rm)}</span>}
                <IconChevron size={18} className="text-muted" />
              </Link>
            ))}
          </div>
        </>
      )}
    </Page>
  )
}
