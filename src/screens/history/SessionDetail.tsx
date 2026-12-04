import { useState } from 'react'
import { Link, Redirect, useLocation } from 'wouter'
import { MUSCLE_LABELS } from '../../catalog/muscles.ts'
import { db } from '../../db/db.ts'
import type { SessionItem, SetLog } from '../../db/types.ts'
import { exerciseHistory, isWorkSet, setVolume, type SessionEntry } from '../../history/stats.ts'
import { CARDIO_LABELS, exerciseInitials, formatRest, num } from '../../plan/format.ts'
import type { CardioItemData, ExerciseItemData } from '../../plan/schema.ts'
import { cardioRowTarget, expandCardio, formatResult, hasResult } from '../../session/cardio.ts'
import { ATTR_LABELS, formatDelta, sessionGain, type Attr } from '../../progress/character.ts'
import { describeSet } from '../../session/model.ts'
import { discardSession } from '../../session/session.ts'
import { IconCheck, IconChevron } from '../../ui/icons.tsx'
import { cx, TYPE_STYLES } from '../../ui/style.ts'
import { Badge, Button, Card, Page, Pill, SectionTitle, Sheet } from '../../ui/ui.tsx'
import { formatKg, longDate, useHistoryData, type HistoryData } from './data.ts'
import { ATTR_COLOR, useScoreInput } from './characterData.ts'
import { StatTile, TypeBadge } from './parts.tsx'

export function SessionDetail({ id }: { id: string }) {
  const data = useHistoryData()
  const [, navigate] = useLocation()
  const [confirm, setConfirm] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const scoreInput = useScoreInput(data?.entries)

  if (data === undefined) return <Page title="" back="/verlauf">{null}</Page>
  const entry = data.entries.find((e) => e.session.id === id)
  if (!entry) return deleting ? null : <Redirect to="/verlauf" replace />

  const s = entry.session
  const plan = s.plan_id ? data.plans.get(s.plan_id) : undefined
  const cardio = s.plan_type === 'cardio'

  async function remove() {
    setDeleting(true)
    await discardSession(db, id)
    navigate('/verlauf', { replace: true })
  }

  return (
    <Page
      title={s.day_name}
      eyebrow={longDate(s.date)}
      subtitle={[plan?.name, s.week !== null && `Woche ${s.week}`].filter(Boolean).join(' · ') || undefined}
      back="/verlauf"
      actions={<TypeBadge type={s.plan_type} size={44} />}
    >
      <div className="grid grid-cols-2 gap-2">
        {cardio ? <CardioTiles entry={entry} /> : <StrengthTiles entry={entry} />}
      </div>
      {scoreInput && <Gain gain={sessionGain(scoreInput, s.id)} />}

      {cardio
        ? entry.items.map(({ item, logs }) => <CardioItemCard key={item.id} item={item} logs={logs} />)
        : entry.items.map(({ item, logs }) => <StrengthItemCard key={item.id} item={item} logs={logs} data={data} sessionId={s.id} />)}

      {s.notes && (
        <>
          <SectionTitle>Notizen</SectionTitle>
          <Card className="p-4 text-[15px] whitespace-pre-wrap">{s.notes}</Card>
        </>
      )}

      <div className="mt-8">
        <Button variant="danger" className="w-full" onClick={() => setConfirm(true)}>
          Einheit löschen
        </Button>
      </div>

      {confirm && (
        <Sheet title="Einheit löschen?" onClose={() => setConfirm(false)}>
          <p className="px-1 text-[15px]">
            „{s.day_name}“ vom {longDate(s.date)} wird mit allen geloggten Sätzen aus dem Verlauf entfernt. Die Woche im Plan bleibt,
            wo sie ist.
          </p>
          <div className="mt-5 flex flex-col gap-2">
            <Button variant="danger" size="lg" disabled={deleting} onClick={remove}>
              Endgültig löschen
            </Button>
            <Button variant="ghost" onClick={() => setConfirm(false)}>
              Abbrechen
            </Button>
          </div>
        </Sheet>
      )}
    </Page>
  )
}

function StrengthTiles({ entry }: { entry: SessionEntry }) {
  const exercises = entry.items.filter(({ logs }) => logs.some(isWorkSet)).length
  return (
    <>
      <StatTile label="Dauer" value={entry.minutes !== null ? `${entry.minutes} min` : '–'} />
      <StatTile label="Volumen" value={entry.volume ? formatKg(entry.volume) : '–'} />
      <StatTile label="Sätze" value={String(entry.sets)} />
      <StatTile label="Übungen" value={String(exercises)} />
    </>
  )
}

function CardioTiles({ entry }: { entry: SessionEntry }) {
  const results = entry.items.map((i) => i.item.result).filter(hasResult)
  const hr = results.find((r) => r?.avg_hr !== null)?.avg_hr ?? null
  const rpe = results.find((r) => r?.rpe !== null)?.rpe ?? null
  return (
    <>
      <StatTile label="Dauer" value={entry.minutes !== null ? `${num(entry.minutes)} min` : '–'} />
      <StatTile label="Distanz" value={entry.distance_km !== null ? `${num(entry.distance_km)} km` : '–'} />
      <StatTile label="Ø Puls" value={hr !== null ? `${num(hr)} bpm` : '–'} />
      <StatTile label="RPE" value={rpe !== null ? num(rpe) : '–'} />
    </>
  )
}

function StrengthItemCard({ item, logs, data, sessionId }: { item: SessionItem; logs: SetLog[]; data: HistoryData; sessionId: string }) {
  const ex = item.exercise_id ? data.exercises.get(item.exercise_id) : undefined
  const swappedFrom = item.swapped_from_exercise_id ? data.exercises.get(item.swapped_from_exercise_id) : undefined
  const planned = item.planned as ExerciseItemData | null
  const done = logs.filter((l) => l.completed_at)
  const record = item.exercise_id
    ? exerciseHistory(data.entries, ex, item.exercise_id).sessions.find((x) => x.sessionId === sessionId)?.record
    : false
  const volume = done.reduce((v, l) => v + setVolume(l, item, ex), 0)
  let working = 0
  return (
    <Card className="mt-3 overflow-hidden">
      <Link href={item.exercise_id ? `/verlauf/uebung/${item.exercise_id}` : '#'} className="flex items-center gap-3 px-4 pt-4 pb-2">
        <Badge>{exerciseInitials(ex?.name ?? '?')}</Badge>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-bold">{ex?.name ?? 'Unbekannte Übung'}</span>
          <span className="block truncate text-sm font-medium text-muted">
            {swappedFrom
              ? `statt ${swappedFrom.name}`
              : (ex?.primary_muscles.map((m) => MUSCLE_LABELS[m]).join(', ') ?? '')}
          </span>
        </span>
        {record && <Pill className="bg-ampel-gruen-soft text-ampel-gruen">Rekord</Pill>}
        <IconChevron size={18} className="text-muted" />
      </Link>
      {done.length === 0 ? (
        <p className="px-4 pb-4 text-sm font-semibold text-muted">Keine Sätze geloggt.</p>
      ) : (
        <ul className="px-4 pb-3">
          {done.map((l) => {
            const warm = l.set_type === 'warmup'
            if (!warm) working++
            const hold = l.reps == null && l.hold_seconds != null
            return (
              <li key={l.id} className="flex items-center gap-3 border-t border-line py-2 first:border-t-0">
                <span className={cx('w-6 text-center text-sm font-extrabold tabular', warm ? 'text-muted' : 'text-fg')}>
                  {warm ? 'W' : working}
                </span>
                <span className={cx('flex-1 text-[15px] font-bold tabular', warm && 'text-muted')}>
                  {describeSet({ weight_kg: l.weight_kg ?? null, reps: l.reps ?? l.hold_seconds ?? null, rir: l.rir ?? null }, hold)}
                  {planned?.per_side && <span className="font-semibold text-muted"> je Seite</span>}
                </span>
                {l.set_type === 'top' && <Pill>Top</Pill>}
                {l.set_type === 'backoff' && <Pill>Back-off</Pill>}
              </li>
            )
          })}
        </ul>
      )}
      {volume > 0 && (
        <p className="border-t border-line px-4 py-2.5 text-sm font-semibold text-muted tabular">Volumen {formatKg(volume)}</p>
      )}
      {item.notes && <p className="border-t border-line px-4 py-2.5 text-sm">{item.notes}</p>}
    </Card>
  )
}

function CardioItemCard({ item, logs }: { item: SessionItem; logs: SetLog[] }) {
  const planned = item.planned as CardioItemData | null
  if (!planned) return null
  const rows = expandCardio(planned)
  const byIndex = new Map(logs.map((l) => [l.set_index, l]))
  return (
    <Card className="mt-3 overflow-hidden">
      <div className="flex items-center gap-3 px-4 pt-4 pb-2">
        <span className="min-w-0 flex-1">
          <span className="block truncate font-bold">{planned.name ?? CARDIO_LABELS[planned.modality]}</span>
          <span className="block truncate text-sm font-medium text-muted">
            {hasResult(item.result) ? formatResult(item.result!) : 'Kein Ergebnis eingetragen'}
          </span>
        </span>
        <Pill className={cx(TYPE_STYLES.cardio.soft, TYPE_STYLES.cardio.text)}>{CARDIO_LABELS[planned.modality]}</Pill>
      </div>
      <ul className="px-4 pb-3">
        {rows.map((r) => {
          const log = byIndex.get(r.index)
          return (
            <li key={r.index} className="flex items-center gap-3 border-t border-line py-2 first:border-t-0">
              <span
                className={cx(
                  'grid size-6 place-items-center rounded-full',
                  log ? cx(TYPE_STYLES.cardio.soft, TYPE_STYLES.cardio.text) : 'bg-surface-2 text-transparent',
                )}
              >
                <IconCheck size={14} />
              </span>
              <span className="min-w-0 flex-1">
                <span className={cx('block truncate text-[15px] font-bold', !log && 'text-muted')}>{r.label}</span>
                <span className="block truncate text-xs font-semibold text-muted">{cardioRowTarget(r)}</span>
              </span>
              {log?.duration_sec != null && (
                <span className="text-sm font-bold tabular">{formatRest(log.duration_sec)}</span>
              )}
            </li>
          )
        })}
      </ul>
    </Card>
  )
}

/** What this session added to the character, on its day. */
function Gain({ gain }: { gain: Partial<Record<Attr, number>> }) {
  const parts = (Object.entries(gain) as [Attr, number][]).filter(([, v]) => v >= 0.05)
  if (parts.length === 0) return null
  return (
    <Link href="/verlauf" className="mt-2 flex items-center gap-3 rounded-[18px] bg-surface px-4 py-3">
      <span className="min-w-0 flex-1 text-sm font-semibold text-muted">Charakter durch diese Einheit</span>
      {parts.map(([a, v]) => (
        <span key={a} className="flex items-center gap-1.5 text-sm font-extrabold tabular">
          <span className="size-2 rounded-full" style={{ background: ATTR_COLOR[a].css }} />
          {ATTR_LABELS[a]} {formatDelta(v)}
        </span>
      ))}
    </Link>
  )
}
