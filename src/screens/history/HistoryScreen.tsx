import { useState } from 'react'
import { Link, useLocation } from 'wouter'
import { MUSCLE_LABELS, type Muscle } from '../../catalog/muscles.ts'
import {
  cardioMinutesByWeek,
  cardioUnits,
  exerciseHistory,
  formatPace,
  isoWeek,
  monthGrid,
  muscleSetsByWeek,
  PACE_MODALITIES,
  paceMinPerKm,
  sinceDays,
  speedKmh,
  trainedExercises,
  trainedMuscles,
  trainingDays,
  volumeSeries,
  weekSummary,
  type CardioUnit,
} from '../../history/stats.ts'
import { CARDIO_LABELS, exerciseInitials, num } from '../../plan/format.ts'
import type { PlanType } from '../../plan/schema.ts'
import { addDays, isoDate } from '../../rehab/today.ts'
import { BarChart, LineChart, type ChartPoint } from '../../ui/charts.tsx'
import { IconBack, IconChevron } from '../../ui/icons.tsx'
import { cx, shortDate, TYPE_STYLES } from '../../ui/style.ts'
import { Badge, Button, Card, Notice, Page, Pill, SectionTitle, Segmented, Sheet } from '../../ui/ui.tsx'
import { formatKg, longDate, RANGES, rangeDays, TYPE_COLOR, useHistoryData, type HistoryData, type RangeKey } from './data.ts'
import { CharacterCard } from './Character.tsx'
import { EntryRow, StatTile } from './parts.tsx'

type View = 'uebersicht' | 'strength' | 'cardio'

const VIEWS: { value: View; label: string }[] = [
  { value: 'uebersicht', label: 'Übersicht' },
  { value: 'strength', label: 'Strength' },
  { value: 'cardio', label: 'Cardio' },
]

export function HistoryScreen({ view }: { view?: string }) {
  const data = useHistoryData()
  const [, navigate] = useLocation()
  const current: View = VIEWS.some((v) => v.value === view) ? (view as View) : 'uebersicht'
  const today = isoDate()

  return (
    <Page title="Verlauf">
      <div className="mb-4">
        <Segmented value={current} options={VIEWS} onChange={(v) => navigate(v === 'uebersicht' ? '/verlauf' : `/verlauf/${v}`)} />
      </div>
      {data === undefined ? null : current === 'uebersicht' ? (
        <>
          <CharacterCard entries={data.entries} today={today} />
          <div className="mt-6">
            {data.entries.length === 0 && data.mobilityDates.length === 0 ? <EmptyNotice /> : <Overview data={data} today={today} />}
          </div>
        </>
      ) : data.entries.length === 0 && data.mobilityDates.length === 0 ? (
        <EmptyNotice />
      ) : (
        <>
          {current === 'strength' && <StrengthView data={data} today={today} />}
          {current === 'cardio' && <CardioView data={data} today={today} />}
        </>
      )}
    </Page>
  )
}

function EmptyNotice() {
  return (
    <Notice tone="info" title="Noch keine Einheiten">
      Sobald du ein Training oder eine Cardio-Einheit abschließt, erscheint sie hier mit Kalender, Volumen und Rekorden.
    </Notice>
  )
}

/* ---- Übersicht ---- */

function Overview({ data, today }: { data: HistoryData; today: string }) {
  const [shown, setShown] = useState(15)
  const week = weekSummary(data.entries, today)
  const prev = weekSummary(data.entries, addDays(today, -7))
  const vs = (a: number, f: (n: number) => string) => `Vorwoche ${f(a)}`
  return (
    <>
      <Card className="p-4">
        <div className="mb-3 flex items-baseline justify-between px-1">
          <h2 className="text-base font-extrabold">Diese Woche</h2>
          <span className="text-sm font-semibold text-muted">KW {isoWeek(today)}</span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <StatTile label="Einheiten" value={String(week.sessions)} sub={vs(prev.sessions, String)} />
          <StatTile label="Sätze" value={num(week.strengthSets)} sub={vs(prev.strengthSets, num)} />
          <StatTile label="Volumen" value={formatKg(week.volume)} sub={vs(prev.volume, formatKg)} />
          <StatTile
            label="Cardio"
            value={`${num(week.cardioMinutes)} min`}
            sub={week.cardioKm ? `${num(Math.round(week.cardioKm * 10) / 10)} km · ${vs(prev.cardioMinutes, (n) => `${num(n)} min`)}` : vs(prev.cardioMinutes, (n) => `${num(n)} min`)}
          />
        </div>
      </Card>

      <SectionTitle>Kalender</SectionTitle>
      <Calendar data={data} today={today} />

      <SectionTitle>Letzte Einheiten</SectionTitle>
      {data.entries.length === 0 ? (
        <p className="px-1 text-sm text-muted">Noch keine abgeschlossenen Einheiten.</p>
      ) : (
        <div className="flex flex-col gap-2">
          {data.entries.slice(0, shown).map((e) => (
            <EntryRow key={e.session.id} entry={e} />
          ))}
          {data.entries.length > shown && (
            <Button variant="ghost" onClick={() => setShown((n) => n + 30)}>
              Mehr anzeigen
            </Button>
          )}
        </div>
      )}
    </>
  )
}

const WEEKDAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So']
const TYPE_ORDER: PlanType[] = ['strength', 'cardio', 'rehab']

function Calendar({ data, today }: { data: HistoryData; today: string }) {
  const [month, setMonth] = useState(() => ({ y: Number(today.slice(0, 4)), m: Number(today.slice(5, 7)) }))
  const [open, setOpen] = useState<string | null>(null)
  const days = trainingDays(data.entries, data.mobilityDates)
  const grid = monthGrid(month.y, month.m)
  const shift = (d: number) => setMonth(({ y, m }) => ({ y: m + d > 12 ? y + 1 : m + d < 1 ? y - 1 : y, m: ((m + d + 11) % 12) + 1 }))
  const title = new Date(month.y, month.m - 1, 1).toLocaleDateString('de-DE', { month: 'long', year: 'numeric' })
  const isCurrent = `${month.y}-${String(month.m).padStart(2, '0')}` === today.slice(0, 7)
  const inMonth = [...days].filter(([d]) => d.startsWith(`${month.y}-${String(month.m).padStart(2, '0')}`))
  const trainedDays = inMonth.filter(([, t]) => t.has('strength') || t.has('cardio')).length

  return (
    <Card className="p-4">
      <div className="mb-3 flex items-center gap-2">
        <button onClick={() => shift(-1)} aria-label="Vorheriger Monat" className="grid size-9 place-items-center rounded-full bg-surface-2">
          <IconBack size={16} />
        </button>
        <div className="min-w-0 flex-1 text-center">
          <p className="font-extrabold capitalize">{title}</p>
          <p className="text-xs font-semibold text-muted">
            {trainedDays} {trainedDays === 1 ? 'Trainingstag' : 'Trainingstage'}
          </p>
        </div>
        <button
          onClick={() => shift(1)}
          disabled={isCurrent}
          aria-label="Nächster Monat"
          className="grid size-9 place-items-center rounded-full bg-surface-2 disabled:opacity-30"
        >
          <IconChevron size={16} />
        </button>
      </div>
      <div className="mb-1.5 grid grid-cols-7 gap-1 text-center text-xs font-bold text-muted">
        {WEEKDAYS.map((d) => (
          <span key={d}>{d}</span>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {grid.flat().map((date, i) => {
          if (!date) return <span key={i} />
          const types = TYPE_ORDER.filter((t) => days.get(date)?.has(t))
          const main = types.find((t) => t !== 'rehab')
          const future = date > today
          return (
            <button
              key={date}
              disabled={future || types.length === 0}
              onClick={() => setOpen(date)}
              aria-label={`${shortDate(date)}: ${types.length ? types.map((t) => TYPE_STYLES[t].label).join(', ') : 'kein Training'}`}
              className={cx(
                'relative flex aspect-square flex-col items-center justify-center gap-1 rounded-[12px] text-[13px] font-bold tabular transition active:scale-95',
                main ? TYPE_STYLES[main].soft : 'bg-transparent',
                future ? 'text-muted/40' : types.length ? 'text-fg' : 'text-muted',
                date === today && 'ring-2 ring-fg',
              )}
            >
              {Number(date.slice(8))}
              <span className="flex h-1.5 gap-0.5">
                {types.map((t) => (
                  <span key={t} className="size-1.5 rounded-full" style={{ background: TYPE_COLOR[t] }} />
                ))}
              </span>
            </button>
          )
        })}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 px-1 text-xs font-semibold text-muted">
        {TYPE_ORDER.map((t) => (
          <span key={t} className="flex items-center gap-1.5">
            <span className="size-2 rounded-full" style={{ background: TYPE_COLOR[t] }} />
            {TYPE_STYLES[t].label}
          </span>
        ))}
      </div>
      {open && (
        <Sheet title={longDate(open)} onClose={() => setOpen(null)}>
          <div className="flex flex-col gap-2">
            {data.entries
              .filter((e) => e.session.date === open)
              .map((e) => (
                <EntryRow key={e.session.id} entry={e} showDate={false} />
              ))}
            {days.get(open)?.has('rehab') && (
              <Link
                href="/mobility/verlauf"
                className="flex min-h-14 items-center gap-3 rounded-[20px] bg-surface px-3.5 py-3 font-bold"
              >
                <span className="size-2.5 rounded-full" style={{ background: TYPE_COLOR.rehab }} />
                <span className="flex-1">Mobility-Check-in mit Routine</span>
                <IconChevron size={18} className="text-muted" />
              </Link>
            )}
          </div>
        </Sheet>
      )}
    </Card>
  )
}

/* ---- Strength ---- */

function StrengthView({ data, today }: { data: HistoryData; today: string }) {
  const [, navigate] = useLocation()
  const [range, setRange] = useState<RangeKey>('3m')
  const [muscle, setMuscle] = useState<Muscle | null>(null)
  const strength = data.entries.filter((e) => e.session.plan_type === 'strength')
  if (strength.length === 0) {
    return (
      <Notice tone="info" title="Noch keine Strength-Einheiten">
        Schließ ein Training im Strength-Tab ab, dann siehst du hier Volumen, Sätze pro Muskel und deine Rekorde.
      </Notice>
    )
  }
  const muscles = trainedMuscles(strength, data.exercises)
  const series = sinceDays(volumeSeries(strength, data.exercises, muscle ?? undefined), today, rangeDays(range))
  const exercises = trainedExercises(strength)

  return (
    <>
      <Card className="p-4">
        <div className="mb-3 flex items-baseline justify-between px-1">
          <h2 className="text-base font-extrabold">Volumen pro Training</h2>
          <span className="text-xs font-semibold text-muted">kg × Wdh.</span>
        </div>
        <div className="no-scrollbar -mx-4 mb-4 flex gap-1.5 overflow-x-auto px-4">
          {[null, ...muscles].map((m) => (
            <button
              key={m ?? 'alle'}
              onClick={() => setMuscle(m)}
              className={cx(
                'min-h-9 shrink-0 rounded-full px-3.5 text-sm font-bold whitespace-nowrap transition',
                m === muscle ? 'bg-accent text-accent-fg' : 'bg-surface-2 text-muted',
              )}
            >
              {m ? MUSCLE_LABELS[m] : 'Alle'}
            </button>
          ))}
        </div>
        <LineChart
          points={series}
          format={formatKg}
          color="var(--strength-ring)"
          onOpen={(p) => navigate(`/verlauf/einheit/${p.sessionId}`)}
          empty="Keine Einheiten in diesem Zeitraum"
        />
        <div className="mt-3">
          <Segmented value={range} options={RANGES} onChange={setRange} />
        </div>
        {muscle && (
          <p className="mt-3 px-1 text-xs font-medium text-muted">
            Übungen, bei denen {MUSCLE_LABELS[muscle]} nur mitarbeitet, zählen zur Hälfte.
          </p>
        )}
      </Card>

      <SectionTitle>Sätze pro Muskel und Woche</SectionTitle>
      <MuscleHeatmap data={data} today={today} />

      <SectionTitle>Übungen</SectionTitle>
      <div className="flex flex-col gap-2">
        {exercises.map((x) => {
          const ex = data.exercises.get(x.exerciseId)
          const best = exerciseHistory(strength, ex, x.exerciseId).records.bestE1rm
          return (
            <Link
              key={x.exerciseId}
              href={`/verlauf/uebung/${x.exerciseId}`}
              className="flex min-h-16 items-center gap-3 rounded-[20px] bg-surface px-3.5 py-3 transition active:scale-[0.99]"
            >
              <Badge>{exerciseInitials(ex?.name ?? '?')}</Badge>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-bold">{ex?.name ?? 'Unbekannte Übung'}</span>
                <span className="block truncate text-sm font-medium text-muted tabular">
                  {[best && `e1RM ${num(Math.round(best.value * 2) / 2)} kg`, `${x.sessions}×`, shortDate(x.lastDate)]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </span>
              <IconChevron size={18} className="text-muted" />
            </Link>
          )
        })}
      </div>
    </>
  )
}

const HEAT_WEEKS = 8

/** 1.5 → "1½", 0.5 → "½", 0 → "". */
const halves = (v: number) => {
  const r = Math.round(v * 2) / 2
  if (!r) return ''
  const whole = Math.floor(r)
  return r % 1 ? `${whole || ''}½` : String(whole)
}

function MuscleHeatmap({ data, today }: { data: HistoryData; today: string }) {
  const { weeks, rows } = muscleSetsByWeek(data.entries, data.exercises, today, HEAT_WEEKS)
  if (rows.length === 0) {
    return <Card className="p-4 text-sm font-semibold text-muted">In den letzten {HEAT_WEEKS} Wochen kein Strength-Training.</Card>
  }
  const cell = (sets: number) => {
    if (!sets) return { background: 'var(--surface-2)' }
    const pct = Math.round(18 + Math.min(sets / 20, 1) * 72)
    return {
      background: `color-mix(in srgb, var(--strength-ring) ${pct}%, var(--surface-2))`,
      color: pct > 50 ? 'var(--surface)' : 'var(--fg)',
    }
  }
  return (
    <Card className="p-4">
      <div className="grid items-center gap-1" style={{ gridTemplateColumns: `minmax(0, 7.5rem) repeat(${HEAT_WEEKS}, minmax(0, 1fr))` }}>
        <span />
        {weeks.map((w) => (
          <span key={w} className="text-center text-[10px] font-bold text-muted tabular">
            {isoWeek(w)}
          </span>
        ))}
        {rows.map((r) => (
          <div key={r.muscle} className="contents">
            <span className="truncate pr-1 text-xs font-bold">{MUSCLE_LABELS[r.muscle]}</span>
            {r.sets.map((s, i) => (
              <span
                key={i}
                className="grid h-7 place-items-center rounded-[7px] text-[11px] font-extrabold tabular"
                style={cell(s)}
                title={`KW ${isoWeek(weeks[i])}: ${num(s)} Sätze`}
              >
                {halves(s)}
              </span>
            ))}
          </div>
        ))}
      </div>
      <p className="mt-3 px-1 text-xs font-medium text-muted">
        Kalenderwochen, Arbeitssätze ohne Aufwärmen. Mitarbeitende Muskeln zählen halb.
      </p>
    </Card>
  )
}

/* ---- Cardio ---- */

function CardioView({ data, today }: { data: HistoryData; today: string }) {
  const cardio = data.entries.filter((e) => e.session.plan_type === 'cardio')
  if (cardio.length === 0) {
    return (
      <Notice tone="info" title="Noch keine Cardio-Einheiten">
        Schließ eine Einheit im Cardio-Tab ab, dann siehst du hier Minuten pro Woche und den Verlauf je Einheit.
      </Notice>
    )
  }
  const weekly = cardioMinutesByWeek(cardio, today, 8)
  const units = cardioUnits(cardio)
  return (
    <>
      <Card className="p-4">
        <div className="mb-3 flex items-baseline justify-between px-1">
          <h2 className="text-base font-extrabold">Minuten pro Woche</h2>
          <span className="text-xs font-semibold text-muted">KW</span>
        </div>
        <BarChart points={weekly} label={(p) => String(isoWeek(p.date))} format={(v) => (v ? num(v) : '')} color="var(--cardio-ring)" />
      </Card>
      <SectionTitle>Einheiten</SectionTitle>
      <div className="flex flex-col gap-3">
        {units.map((u) => (
          <CardioUnitCard key={u.key} unit={u} today={today} />
        ))}
      </div>
    </>
  )
}

type CardioMetric = 'dauer' | 'distanz' | 'puls' | 'tempo' | 'rpe'

function CardioUnitCard({ unit, today }: { unit: CardioUnit; today: string }) {
  const [, navigate] = useLocation()
  const pace = PACE_MODALITIES.has(unit.modality)
  const metrics: { value: CardioMetric; label: string; get: (p: CardioUnit['points'][number]) => number | null; format: (v: number) => string; lower?: boolean }[] = [
    { value: 'dauer', label: 'Dauer', get: (p) => p.result.duration_min, format: (v) => `${num(Math.round(v))} min` },
    { value: 'distanz', label: 'Distanz', get: (p) => p.result.distance_km, format: (v) => `${num(Math.round(v * 100) / 100)} km` },
    { value: 'puls', label: 'Ø Puls', get: (p) => p.result.avg_hr, format: (v) => `${num(Math.round(v))} bpm`, lower: true },
    pace
      ? { value: 'tempo', label: 'Pace', get: (p) => paceMinPerKm(p.result), format: formatPace, lower: true }
      : { value: 'tempo', label: 'km/h', get: (p) => speedKmh(p.result), format: (v) => `${num(Math.round(v * 10) / 10)} km/h` },
    { value: 'rpe', label: 'RPE', get: (p) => p.result.rpe, format: (v) => num(Math.round(v * 10) / 10), lower: true },
  ]
  const available = metrics.filter((m) => unit.points.some((p) => m.get(p) !== null))
  const [metric, setMetric] = useState<CardioMetric>(available.find((m) => m.value === 'puls') ? 'puls' : (available[0]?.value ?? 'dauer'))
  const [range, setRange] = useState<RangeKey>('alle')
  const m = available.find((x) => x.value === metric) ?? available[0]
  const points: ChartPoint[] = m
    ? sinceDays(unit.points, today, rangeDays(range)).flatMap((p) => {
        const v = m.get(p)
        return v === null ? [] : [{ date: p.date, value: v, sessionId: p.sessionId }]
      })
    : []

  return (
    <Card className="p-4">
      <div className="mb-3 flex items-center gap-2 px-1">
        <h3 className="min-w-0 flex-1 truncate text-base font-extrabold">{unit.label}</h3>
        <Pill className={cx(TYPE_STYLES.cardio.soft, TYPE_STYLES.cardio.text)}>{CARDIO_LABELS[unit.modality]}</Pill>
        <span className="text-sm font-semibold text-muted">{unit.points.length}×</span>
      </div>
      {available.length === 0 ? (
        <p className="px-1 text-sm font-semibold text-muted">
          Noch keine Werte eingetragen. Dauer, Distanz, Puls und RPE trägst du beim Beenden der Einheit ein.
        </p>
      ) : (
        <>
          {available.length > 1 && (
            <div className="mb-4">
              <Segmented value={m.value} options={available.map(({ value, label }) => ({ value, label }))} onChange={setMetric} />
            </div>
          )}
          <LineChart
            points={points}
            format={m.format}
            lowerIsBetter={m.lower}
            color="var(--cardio-ring)"
            onOpen={(p) => navigate(`/verlauf/einheit/${p.sessionId}`)}
            empty="Keine Werte in diesem Zeitraum"
          />
          {unit.points.length > 4 && (
            <div className="mt-3">
              <Segmented value={range} options={RANGES} onChange={setRange} />
            </div>
          )}
        </>
      )}
    </Card>
  )
}
