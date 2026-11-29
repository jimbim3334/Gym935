import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Redirect, useLocation } from 'wouter'
import { db } from '../db/db.ts'
import { alive } from '../db/mutate.ts'
import type { SessionItem, SetLog } from '../db/types.ts'
import { CARDIO_LABELS, formatIntensity, num } from '../plan/format.ts'
import type { CardioItemData } from '../plan/schema.ts'
import {
  cardioRowTarget,
  EMPTY_RESULT,
  expandCardio,
  finalResult,
  formatResult,
  hasResult,
  recoverText,
  resultGhost,
  timerPosition,
  timerSegments,
  type CardioResult,
  type CardioRow,
  type TimerState,
} from '../session/cardio.ts'
import { cardioTimer, useCardioTimer } from '../session/cardioTimer.ts'
import { formatClock, useNow } from '../session/restTimer.ts'
import {
  discardSession,
  finishCardioSession,
  lastCardio,
  localDate,
  logCardioRow,
  saveCardioResult,
  unlogSet,
  type FinishResult,
  type PastCardio,
} from '../session/session.ts'
import { IconCheck, IconChevronDown, IconPlay } from '../ui/icons.tsx'
import { cx, TYPE_STYLES } from '../ui/style.ts'
import { Button, fieldClass, Sheet } from '../ui/ui.tsx'

const style = TYPE_STYLES.cardio

const parseNum = (s: string | undefined) => {
  if (s === undefined || s.trim() === '') return null
  const n = Number(s.replace(',', '.').trim())
  return Number.isFinite(n) && n >= 0 ? n : null
}

const show = (n: number | null | undefined) => (n === null || n === undefined ? '' : num(n))

const shortDate = (ymd: string) =>
  new Date(`${ymd}T12:00:00`).toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'numeric' })

interface ItemView {
  item: SessionItem
  planned: CardioItemData
  rows: CardioRow[]
  logs: Map<number, SetLog>
}

/** Logging screen for a cardio session: checklist, interval timer, result. */
export function CardioScreen({ id }: { id: string }) {
  const [, navigate] = useLocation()
  const data = useLiveQuery(async () => {
    const session = await db.sessions.get(id)
    if (!session || session.deleted_at) return null
    const [items, logs] = await Promise.all([
      db.session_items.where('session_id').equals(id).toArray(),
      db.set_logs.where('session_id').equals(id).toArray(),
    ])
    return { session, items: alive(items).sort((a, b) => a.position - b.position), logs: alive(logs) }
  }, [id])
  const last = useLiveQuery(async () => {
    if (!data) return undefined
    const out = new Map<string, PastCardio | null>()
    for (const i of data.items) out.set(i.id, await lastCardio(db, i.planned as CardioItemData, id))
    return out
  }, [data?.items.map((i) => i.id).join(','), id])

  const timer = useCardioTimer()
  const now = useNow(true, 500)
  const [finishing, setFinishing] = useState(false)
  const [result, setResult] = useState<FinishResult | null>(null)
  // Set before saving, so the live query seeing `finished_at` does not redirect before the summary shows.
  const [saving, setSaving] = useState(false)
  const pending = useRef(new Set<string>())

  const views = useMemo<ItemView[]>(() => {
    if (!data) return []
    return data.items.map((item) => {
      const planned = item.planned as CardioItemData
      return {
        item,
        planned,
        rows: expandCardio(planned),
        logs: new Map(data.logs.filter((l) => l.session_item_id === item.id).map((l) => [l.set_index, l])),
      }
    })
  }, [data])

  const ownTimer = timer && timer.sessionId === id ? timer : null

  // Rows whose timer segment has run out get checked off (also after the phone was asleep).
  useEffect(() => {
    if (!ownTimer) return
    const view = views.find((v) => v.item.id === ownTimer.itemId)
    if (!view) return cardioTimer.stop()
    const pos = timerPosition(ownTimer, now)
    for (const f of pos.finishedRows) {
      const key = `${view.item.id}:${f.row}`
      if (view.logs.has(f.row) || pending.current.has(key)) continue
      pending.current.add(key)
      void logCardioRow(db, { item: view.item, row: view.rows[f.row], seconds: f.seconds }).finally(() => pending.current.delete(key))
    }
    if (pos.index >= ownTimer.segments.length) cardioTimer.stop()
  }, [ownTimer, now, views])

  if (data === null) return <Redirect to={style.path} replace />
  if (!data) return null
  const { session } = data
  if (session.finished_at && !result && !saving) return <Redirect to={style.path} replace />

  const totalRows = views.reduce((n, v) => n + v.rows.length, 0)
  const doneRows = views.reduce((n, v) => n + v.logs.size, 0)
  const anyResult = views.some((v) => hasResult(v.item.result))
  const elapsed = formatClock(now - new Date(session.started_at).getTime())

  async function toggle(view: ItemView, row: CardioRow) {
    const log = view.logs.get(row.index)
    if (log) return unlogSet(db, log)
    await logCardioRow(db, { item: view.item, row })
  }

  function startTimer(view: ItemView) {
    const first = view.rows.find((r) => !view.logs.has(r.index))
    if (!first) return
    cardioTimer.start(id, view.item.id, timerSegments(view.rows, first.index))
  }

  async function next(view: ItemView) {
    const done = cardioTimer.next()
    if (!done || done.segment.row === null) return
    const row = view.rows[done.segment.row]
    if (row && !view.logs.has(row.index)) {
      // Open-ended segments log the time actually spent; timed ones the planned time.
      await logCardioRow(db, { item: view.item, row, seconds: row.seconds === null ? done.seconds : row.seconds })
    }
  }

  const timerView = ownTimer ? views.find((v) => v.item.id === ownTimer.itemId) : undefined

  return (
    <div className={cx('mx-auto w-full max-w-2xl', ownTimer ? 'pb-72' : 'pb-48')}>
      <header className="pt-safe sticky top-0 z-20 bg-bg/85 px-4 backdrop-blur-xl">
        <div className="flex items-center gap-2 pt-3 pb-2">
          <button
            onClick={() => navigate(style.path)}
            aria-label="Minimieren"
            className="grid size-11 shrink-0 place-items-center rounded-full bg-surface"
          >
            <IconChevronDown size={20} />
          </button>
          <p className={cx('min-w-0 flex-1 truncate text-center text-[13px] font-bold tabular', style.text)}>
            {session.day_name} · {elapsed}
          </p>
          <Button size="md" variant="plain" className="shrink-0 bg-surface text-fg" onClick={() => setFinishing(true)}>
            Beenden
          </Button>
        </div>
      </header>

      {views.map((v) => (
        <CardioItemBlock
          key={v.item.id}
          view={v}
          last={last?.get(v.item.id) ?? null}
          timerActive={ownTimer?.itemId === v.item.id}
          otherTimer={!!ownTimer && ownTimer.itemId !== v.item.id}
          onToggle={(row) => toggle(v, row)}
          onStartTimer={() => startTimer(v)}
        />
      ))}

      <div className="mt-6 px-4">
        <Button variant="primary" size="lg" className="w-full" onClick={() => setFinishing(true)}>
          Einheit beenden
        </Button>
      </div>

      {ownTimer && timerView && (
        <TimerBar timer={ownTimer} view={timerView} now={now} onNext={() => next(timerView)} onStop={() => cardioTimer.stop()} />
      )}

      {finishing && (
        <CardioFinishSheet
          views={views}
          date={session.date}
          minutes={Math.round((now - new Date(session.started_at).getTime()) / 60000)}
          canSave={doneRows > 0 || anyResult}
          doneRows={doneRows}
          totalRows={totalRows}
          result={result}
          onSave={async (notes, date) => {
            cardioTimer.stop()
            setSaving(true)
            setResult(await finishCardioSession(db, session.id, notes, { date }))
          }}
          onDiscard={async () => {
            cardioTimer.stop()
            await discardSession(db, session.id)
            navigate(style.path)
          }}
          onDone={() => navigate(style.path)}
          onClose={() => (result ? navigate(style.path) : setFinishing(false))}
        />
      )}
    </div>
  )
}

function CardioItemBlock({
  view,
  last,
  timerActive,
  otherTimer,
  onToggle,
  onStartTimer,
}: {
  view: ItemView
  last: PastCardio | null
  timerActive: boolean
  otherTimer: boolean
  onToggle: (row: CardioRow) => void
  onStartTimer: () => void
}) {
  const { planned, rows, logs } = view
  const title = planned.name ?? CARDIO_LABELS[planned.modality]
  const intensity = planned.intensity ? formatIntensity({ ...planned.intensity, description: undefined }) : ''
  const nextRow = rows.find((r) => !logs.has(r.index)) ?? null
  const allDone = rows.length > 0 && !nextRow

  return (
    <section className="mt-3">
      <div className="px-5">
        <p className={cx('text-[13px] font-bold', style.text)}>{CARDIO_LABELS[planned.modality]}</p>
        <h1 className="text-[26px] leading-tight font-extrabold tracking-tight">{title}</h1>
        {intensity && <p className="mt-0.5 text-[15px] font-bold tabular">{intensity}</p>}
        {planned.intensity?.description && <p className="mt-0.5 text-[13px] font-medium text-muted">{planned.intensity.description}</p>}
        {planned.notes && <p className="mt-1 text-[13px] font-medium text-muted">{planned.notes}</p>}
      </div>

      {rows.length > 0 && !timerActive && !allDone && (
        <div className="mx-4 mt-3">
          <Button
            variant="plain"
            size="lg"
            className={cx('w-full', style.hero)}
            disabled={otherTimer}
            onClick={onStartTimer}
          >
            <IconPlay /> {logs.size > 0 ? 'Timer ab hier starten' : 'Timer starten'}
          </Button>
        </div>
      )}

      <div className="mx-4 mt-3 flex flex-col gap-1.5">
        {rows.map((row) => {
          const done = logs.has(row.index)
          const isNext = row.index === nextRow?.index
          return (
            <div
              key={row.index}
              className={cx(
                'grid grid-cols-[28px_minmax(0,1fr)_44px] items-center gap-x-2.5 rounded-[20px] bg-surface py-1.5 pr-1.5 pl-2',
                isNext && 'ring-[1.5px] ring-accent',
              )}
            >
              <span
                className={cx(
                  'grid size-7 place-items-center rounded-[10px] text-xs font-extrabold',
                  done ? 'bg-accent-soft text-fg' : isNext ? 'bg-fg text-bg' : 'bg-surface-2 text-muted',
                )}
              >
                {row.short}
              </span>
              <div className="min-w-0 py-1">
                <div className="text-[15px] leading-tight font-extrabold">{row.label}</div>
                <div className="text-xs leading-tight font-semibold text-muted tabular">
                  {cardioRowTarget(row) || 'frei'}
                  {row.recover && <span> · {recoverText(row.recover)}</span>}
                </div>
              </div>
              <button
                onClick={() => onToggle(row)}
                aria-label={done ? `${row.label} wieder öffnen` : `${row.label} abhaken`}
                aria-pressed={done}
                className={cx(
                  'grid size-11 place-items-center rounded-full transition active:scale-95',
                  done ? 'bg-accent text-accent-fg' : isNext ? 'bg-surface-2 text-fg' : 'bg-surface-2 text-muted',
                )}
              >
                <IconCheck size={20} strokeWidth={2.8} />
              </button>
            </div>
          )
        })}
      </div>

      <ResultCard view={view} last={last} />
    </section>
  )
}

type Draft = Partial<Record<keyof CardioResult, string>>

const RESULT_FIELDS: { key: keyof CardioResult; label: string; unit: string; mode: 'decimal' | 'numeric' }[] = [
  { key: 'duration_min', label: 'Dauer', unit: 'min', mode: 'numeric' },
  { key: 'distance_km', label: 'Distanz', unit: 'km', mode: 'decimal' },
  { key: 'avg_hr', label: 'Ø Puls', unit: 'bpm', mode: 'numeric' },
  { key: 'rpe', label: 'RPE', unit: '1–10', mode: 'decimal' },
]

function ResultCard({ view, last }: { view: ItemView; last: PastCardio | null }) {
  const [draft, setDraft] = useState<Draft>({})
  const saved = view.item.result ?? EMPTY_RESULT
  const ghost = resultGhost(view.planned, [...view.logs.values()])

  async function commit(key: keyof CardioResult) {
    const raw = draft[key]
    if (raw === undefined) return
    let value = parseNum(raw)
    if (key === 'rpe' && value !== null && (value < 1 || value > 10)) value = null
    setDraft((d) => {
      const next = { ...d }
      delete next[key]
      return next
    })
    if (value === saved[key]) return
    await saveCardioResult(db, view.item, { ...saved, [key]: value })
  }

  return (
    <div className="mx-4 mt-4 rounded-[22px] bg-surface p-4">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-[17px] font-extrabold">Ergebnis</h2>
        <span className="text-xs font-semibold text-muted">Werte von der Uhr oder dem Gerät</span>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {RESULT_FIELDS.map((f) => (
          <label key={f.key} className="block">
            <span className="mb-1 block px-1 text-xs font-bold text-muted">
              {f.label} <span className="font-semibold">({f.unit})</span>
            </span>
            <input
              inputMode={f.mode}
              enterKeyHint="done"
              autoComplete="off"
              value={draft[f.key] ?? show(saved[f.key])}
              placeholder={show(ghost[f.key])}
              onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))}
              onFocus={(e) => e.target.select()}
              onBlur={() => commit(f.key)}
              onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
              className="set-input h-12 w-full min-w-0 rounded-[14px] bg-surface-2 text-center text-lg font-extrabold tabular outline-none focus:ring-2 focus:ring-accent/60"
            />
          </label>
        ))}
      </div>
      {last && (
        <p className="mt-3 px-1 text-xs font-semibold text-muted tabular">
          Zuletzt {shortDate(last.date)}: {formatResult(last.result) || `${last.done} Abschnitte abgehakt`}
        </p>
      )}
    </div>
  )
}

function TimerBar({
  timer,
  view,
  now,
  onNext,
  onStop,
}: {
  timer: TimerState
  view: ItemView
  now: number
  onNext: () => void
  onStop: () => void
}) {
  const pos = timerPosition(timer, now)
  const seg = timer.segments[pos.index]
  if (!seg) return null
  const upcoming = timer.segments[pos.index + 1]
  const row = seg.row !== null ? view.rows[seg.row] : null
  const left = pos.endsAt !== null ? pos.endsAt - now : null
  const total = seg.seconds !== null ? seg.seconds * 1000 : null
  const share = left !== null && total ? Math.min(1, Math.max(0, left / total)) : 1
  const intensity = row?.intensity ? formatIntensity({ ...row.intensity, description: undefined }) : seg.recover ? 'locker' : ''
  const r = 34
  const c = 2 * Math.PI * r

  return (
    <div className="pb-safe fixed inset-x-0 bottom-0 z-30 flex justify-center px-3">
      <div role="timer" aria-live="off" className={cx('mb-3 w-full max-w-md rounded-[28px] p-4 shadow-soft', style.hero)}>
        <div className="flex items-center gap-4">
          <div className="relative size-20 shrink-0">
            <svg width="80" height="80" viewBox="0 0 80 80" aria-hidden>
              <circle cx="40" cy="40" r={r} fill="none" stroke="currentColor" strokeOpacity="0.2" strokeWidth="7" />
              <circle
                cx="40"
                cy="40"
                r={r}
                fill="none"
                stroke="currentColor"
                strokeWidth="7"
                strokeLinecap="round"
                strokeDasharray={`${c * share} ${c}`}
                transform="rotate(-90 40 40)"
              />
            </svg>
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[15px] font-extrabold">{seg.label}</div>
            <div className="text-[40px] leading-none font-extrabold tracking-tight tabular">
              {left !== null ? formatClock(left) : formatClock(now - pos.segmentStart)}
            </div>
            {intensity && <div className={cx('mt-1 truncate text-xs font-bold tabular', style.heroMuted)}>{intensity}</div>}
          </div>
        </div>
        <div className={cx('mt-2 truncate text-xs font-semibold', style.heroMuted)}>
          {upcoming ? `Danach: ${upcoming.label}${upcoming.seconds !== null ? ` · ${formatClock(upcoming.seconds * 1000)}` : ''}` : 'Danach: fertig'}
          {left === null && ' · läuft, bis du „Weiter“ tippst'}
        </div>
        <div className="mt-3 flex gap-2">
          <button onClick={onStop} className={cx('h-11 flex-1 rounded-full text-[15px] font-bold', style.heroChip)}>
            Stopp
          </button>
          <button onClick={onNext} className={cx('h-11 flex-[2] rounded-full text-[15px] font-bold', style.heroButton)}>
            {seg.row !== null ? 'Fertig, weiter' : 'Weiter'}
          </button>
        </div>
      </div>
    </div>
  )
}

function CardioFinishSheet({
  views,
  date,
  minutes,
  canSave,
  doneRows,
  totalRows,
  result,
  onSave,
  onDiscard,
  onDone,
  onClose,
}: {
  views: ItemView[]
  date: string
  minutes: number
  canSave: boolean
  doneRows: number
  totalRows: number
  result: FinishResult | null
  onSave: (notes: string, date: string) => Promise<void>
  onDiscard: () => Promise<void>
  onDone: () => void
  onClose: () => void
}) {
  const [notes, setNotes] = useState('')
  const [day, setDay] = useState(date)
  const [busy, setBusy] = useState(false)
  const results = views.map((v) => finalResult(v.planned, [...v.logs.values()], v.item.result))
  const duration = results.reduce((n, r) => n + (r.duration_min ?? 0), 0)
  const distance = results.reduce((n, r) => n + (r.distance_km ?? 0), 0)
  const cells = [
    { label: 'Dauer', value: `${duration || minutes} min` },
    { label: 'Distanz', value: distance ? `${num(Math.round(distance * 100) / 100)} km` : '–' },
    { label: 'Abschnitte', value: `${doneRows} / ${totalRows}` },
  ]
  const stats = (
    <div className="mt-3 grid grid-cols-3 gap-2">
      {cells.map((c) => (
        <div key={c.label} className="rounded-[20px] bg-surface px-3 py-3">
          <div className="text-xs font-bold text-muted">{c.label}</div>
          <div className="mt-0.5 text-lg font-extrabold tabular">{c.value}</div>
        </div>
      ))}
    </div>
  )

  if (result) {
    return (
      <Sheet title="Einheit gespeichert" onClose={onClose}>
        <div className="rounded-[22px] bg-surface p-5">
          <p className="text-2xl font-extrabold tracking-tight">Gut gemacht.</p>
          <p className="mt-1 text-[15px] font-medium text-muted">
            {result.planComplete
              ? 'Das war die letzte Einheit des Plans. Zeit für den nächsten Block.'
              : result.advancedTo
                ? `Woche geschafft. Weiter geht es mit Woche ${result.advancedTo}.`
                : 'Die nächste Einheit wartet schon im Plan.'}
          </p>
        </div>
        {stats}
        <Button variant="primary" size="lg" className="mt-4 w-full" onClick={onDone}>
          Fertig
        </Button>
      </Sheet>
    )
  }

  return (
    <Sheet title="Einheit beenden" onClose={onClose}>
      {stats}
      {!canSave ? (
        <p className="mt-4 px-1 text-[15px] font-medium text-muted">
          Noch nichts abgehakt und kein Ergebnis eingetragen. Für eine Einheit, die du schon gemacht hast: Abschnitte abhaken
          oder Dauer eintragen, dann hier das Datum setzen.
        </p>
      ) : (
        <>
          <label className="mt-4 flex items-center justify-between gap-3 rounded-[18px] bg-surface py-2 pr-2 pl-4">
            <span className="text-[15px] font-bold">Datum</span>
            <input
              type="date"
              value={day}
              max={localDate()}
              onChange={(e) => setDay(e.target.value || date)}
              className="h-10 rounded-[14px] bg-surface-2 px-3 text-[15px] font-bold tabular outline-none focus:ring-2 focus:ring-accent/60"
            />
          </label>
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Notiz zur Einheit (optional)"
            rows={3}
            className={`${fieldClass} mt-2 py-3`}
          />
          <Button
            variant="primary"
            size="lg"
            className="mt-3 w-full"
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              await onSave(notes, day)
              setBusy(false)
            }}
          >
            Einheit speichern
          </Button>
        </>
      )}
      <Button size="lg" variant="plain" className="mt-2 w-full bg-surface text-fg" onClick={onClose}>
        Weitermachen
      </Button>
      <Button
        variant="plain"
        className="mt-2 w-full text-danger"
        disabled={busy}
        onClick={async () => {
          if (canSave && !window.confirm('Einheit mit allem Geloggten löschen?')) return
          setBusy(true)
          await onDiscard()
        }}
      >
        Einheit verwerfen
      </Button>
    </Sheet>
  )
}
