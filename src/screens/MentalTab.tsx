import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useRef, useState } from 'react'
import { db } from '../db/db.ts'
import type { Meditation } from '../db/types.ts'
import {
  addMeditation,
  deleteMeditation,
  doneMinutes,
  DURATIONS,
  listMeditations,
  loadTimer,
  minutesByDay,
  pauseTimer,
  remainingMs,
  resumeTimer,
  saveTimer,
  startTimer,
  type TimerState,
} from '../mental/meditation.ts'
import { meditationStreak } from '../progress/character.ts'
import { num } from '../plan/format.ts'
import { addDays, isoDate } from '../rehab/today.ts'
import { scheduleGongs, unlockAudio } from '../session/sound.ts'
import { BarChart } from '../ui/charts.tsx'
import { IconMental, IconPause, IconPlay, IconPlus } from '../ui/icons.tsx'
import { cx, formatToday, MENTAL_STYLE as style, shortDate } from '../ui/style.ts'
import { Button, Card, fieldClass, Notice, Page, ProgressRing, SectionTitle, Sheet } from '../ui/ui.tsx'
import { StatTile } from './history/parts.tsx'

const CHANNEL = 'meditation'
const WEEKDAY = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa']
const weekday = (date: string) => {
  const [y, m, d] = date.split('-').map(Number)
  return WEEKDAY[new Date(y, m - 1, d).getDay()]
}
const clock = (ms: number) => {
  const s = Math.ceil(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export function MentalTab() {
  const rows = useLiveQuery(() => listMeditations(db), [])
  const [adding, setAdding] = useState(false)
  const [open, setOpen] = useState<Meditation | null>(null)
  const today = isoDate()

  const streak = meditationStreak(rows?.map((r) => r.date) ?? [], today)
  const week = minutesByDay(rows ?? [], today, 7)
  const weekMinutes = week.reduce((n, d) => n + d.value, 0)
  const weekDays = week.filter((d) => d.value > 0).length
  const total = (rows ?? []).reduce((n, r) => n + r.minutes, 0)

  return (
    <Page
      title={style.label}
      eyebrow={formatToday()}
      actions={<ProgressRing value={weekDays} max={7} className={style.stroke} label={`${weekDays} von 7 Tagen meditiert`} />}
    >
      <TimerCard />

      <div className="mt-3 grid grid-cols-3 gap-2">
        <StatTile label="In Folge" value={`${streak} ${streak === 1 ? 'Tag' : 'Tage'}`} />
        <StatTile label="Letzte 7 Tage" value={`${num(weekMinutes)} min`} />
        <StatTile label="Gesamt" value={total >= 600 ? `${num(Math.round(total / 6) / 10)} h` : `${num(total)} min`} />
      </div>

      <Card className="mt-3 p-4">
        <BarChart points={week} label={(p) => weekday(p.date)} format={(v) => num(v)} color="var(--mental-ring)" />
      </Card>

      <SectionTitle
        action={
          <button onClick={() => setAdding(true)} className={cx('flex items-center gap-1 text-sm font-bold', style.text)}>
            <IconPlus size={16} /> Nachtragen
          </button>
        }
      >
        Einheiten
      </SectionTitle>
      {rows !== undefined && rows.length === 0 && (
        <Notice tone="info" title="Noch keine Meditation">
          Starte den Timer oben oder trag eine Meditation nach, die du ohne App gemacht hast.
        </Notice>
      )}
      <div className="flex flex-col gap-2">
        {rows?.slice(0, 30).map((r) => (
          <button
            key={r.id}
            onClick={() => setOpen(r)}
            className="flex items-center gap-3 rounded-[20px] bg-surface px-3.5 py-3 text-left transition active:scale-[0.99]"
          >
            <span className={cx('grid size-10 shrink-0 place-items-center rounded-[14px]', style.soft, style.text)}>
              <IconMental size={22} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-bold">
                {num(r.minutes)} min<span className="font-semibold text-muted"> · {r.date === today ? 'Heute' : shortDate(r.date)}</span>
              </span>
              <span className="block truncate text-sm font-medium text-muted">
                {r.source === 'timer' ? 'Mit Timer' : 'Nachgetragen'}
                {r.note ? ` · ${r.note}` : ''}
              </span>
            </span>
          </button>
        ))}
      </div>

      {adding && <AddSheet today={today} onClose={() => setAdding(false)} />}
      {open && (
        <Sheet title={`${num(open.minutes)} min · ${shortDate(open.date)}`} onClose={() => setOpen(null)}>
          <p className="px-1 text-sm font-medium text-muted">
            {open.source === 'timer' ? 'Mit dem Timer gemacht.' : 'Nachgetragen.'}
            {open.note ? ` ${open.note}` : ''}
          </p>
          <Button
            variant="danger"
            size="lg"
            className="mt-4 w-full"
            onClick={async () => {
              await deleteMeditation(db, open.id)
              setOpen(null)
            }}
          >
            Meditation löschen
          </Button>
        </Sheet>
      )}
    </Page>
  )
}

/** Countdown with a gong at start and end. Saves itself when the time is up. */
function TimerCard() {
  const [timer, setTimer] = useState<TimerState | null>(() => loadTimer())
  const [minutes, setMinutes] = useState(10)
  const [now, setNow] = useState(() => Date.now())
  const [saved, setSaved] = useState<string | null>(null)
  const saving = useRef(false)

  const update = (t: TimerState | null) => {
    saveTimer(t)
    setTimer(t)
  }

  const finish = async (t: TimerState, at: number) => {
    if (saving.current) return
    saving.current = true
    update(null)
    scheduleGongs(CHANNEL, [])
    const done = Math.min(doneMinutes(t, at), t.minutes)
    if (done >= 1) {
      await addMeditation(db, {
        date: isoDate(new Date(t.startedAt)),
        minutes: done,
        started_at: new Date(t.startedAt).toISOString(),
        source: 'timer',
      })
      setSaved(`${done} min gespeichert`)
    } else {
      setSaved('Unter einer Minute, nicht gespeichert')
    }
    saving.current = false
  }

  // Tick while running; also catches a timer that ran out while the app was closed.
  useEffect(() => {
    if (!timer) return
    const tick = () => {
      const t = Date.now()
      setNow(t)
      if (timer.endsAt !== null && t >= timer.endsAt) void finish(timer, timer.endsAt)
    }
    tick()
    const id = window.setInterval(tick, 250)
    return () => window.clearInterval(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timer])

  useEffect(() => {
    if (!saved) return
    const id = window.setTimeout(() => setSaved(null), 4000)
    return () => window.clearTimeout(id)
  }, [saved])

  const start = () => {
    unlockAudio()
    const t = startTimer(minutes, Date.now())
    update(t)
    scheduleGongs(CHANNEL, [t.startedAt + 80, t.endsAt!])
  }

  const left = timer ? remainingMs(timer, now) : minutes * 60_000
  const share = timer ? 1 - left / (timer.minutes * 60_000) : 0
  const paused = timer?.endsAt === null

  return (
    <section className={cx('relative overflow-hidden rounded-[28px] p-5', style.hero)}>
      <IconMental size={132} className="pointer-events-none absolute -top-5 -right-7 opacity-15" />
      <p className={cx('relative text-sm font-bold', style.heroMuted)}>
        {timer ? (paused ? 'Pausiert' : 'Atme ruhig weiter') : 'Meditation'}
      </p>
      <div className="relative mt-3 grid place-items-center">
        <Ring share={share} />
        <div className="absolute text-center">
          <p className="text-[44px] leading-none font-extrabold tracking-tight tabular">{clock(left)}</p>
          <p className={cx('mt-1 text-sm font-bold', style.heroMuted)}>{timer ? `von ${timer.minutes} min` : 'Minuten'}</p>
        </div>
      </div>

      {!timer ? (
        <>
          <div className="relative mt-4 flex justify-center gap-1.5">
            {DURATIONS.map((d) => (
              <button
                key={d}
                onClick={() => setMinutes(d)}
                aria-pressed={d === minutes}
                className={cx(
                  'h-10 min-w-12 rounded-full px-3 text-[15px] font-extrabold tabular transition',
                  d === minutes ? 'bg-mental-btn text-mental-btn-fg' : style.heroChip,
                )}
              >
                {d}
              </button>
            ))}
          </div>
          <Button variant="plain" size="lg" className={cx('relative mt-4 w-full', style.heroButton)} onClick={start}>
            <IconPlay /> Starten
          </Button>
        </>
      ) : (
        <div className="relative mt-5 flex gap-2">
          <Button
            variant="plain"
            size="lg"
            className={cx('flex-1', style.heroChip)}
            onClick={() => {
              const t = Date.now()
              if (paused) {
                unlockAudio()
                const next = resumeTimer(timer, t)
                update(next)
                scheduleGongs(CHANNEL, [next.endsAt!])
              } else {
                update(pauseTimer(timer, t))
                scheduleGongs(CHANNEL, [])
              }
            }}
          >
            {paused ? (
              <>
                <IconPlay /> Weiter
              </>
            ) : (
              <>
                <IconPause /> Pause
              </>
            )}
          </Button>
          <Button variant="plain" size="lg" className={cx('flex-1', style.heroButton)} onClick={() => void finish(timer, Date.now())}>
            Beenden
          </Button>
        </div>
      )}
      {saved && <p className={cx('relative mt-3 text-center text-sm font-bold', style.heroMuted)}>{saved}</p>}
    </section>
  )
}

function Ring({ share }: { share: number }) {
  const size = 200
  const stroke = 10
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="currentColor" strokeOpacity={0.2} strokeWidth={stroke} />
      {share > 0 && (
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="currentColor"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${c * Math.min(share, 1)} ${c}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          style={{ transition: 'stroke-dasharray 0.25s linear' }}
        />
      )}
    </svg>
  )
}

function AddSheet({ today, onClose }: { today: string; onClose: () => void }) {
  const [date, setDate] = useState(today)
  const [minutes, setMinutes] = useState('10')
  const [note, setNote] = useState('')
  const value = Number(minutes.replace(',', '.'))
  const valid = Number.isFinite(value) && value >= 1 && value <= 600 && date <= today && date >= addDays(today, -365)

  return (
    <Sheet title="Meditation nachtragen" onClose={onClose}>
      <div className="flex flex-col gap-3">
        <label className="block">
          <span className="mb-1.5 block px-1 text-sm font-bold text-muted">Tag</span>
          <input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} className={cx(fieldClass, 'h-12')} />
        </label>
        <label className="block">
          <span className="mb-1.5 block px-1 text-sm font-bold text-muted">Minuten</span>
          <input
            inputMode="numeric"
            value={minutes}
            onChange={(e) => setMinutes(e.target.value)}
            className={cx(fieldClass, 'h-12 tabular')}
          />
        </label>
        <div className="flex flex-wrap gap-1.5">
          {DURATIONS.map((d) => (
            <button
              key={d}
              onClick={() => setMinutes(String(d))}
              className={cx('h-9 rounded-full px-3.5 text-sm font-bold', String(d) === minutes ? 'bg-mental-hero text-mental-hero-fg' : 'bg-surface')}
            >
              {d} min
            </button>
          ))}
        </div>
        <label className="block">
          <span className="mb-1.5 block px-1 text-sm font-bold text-muted">Notiz (optional)</span>
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="z. B. Body-Scan, Atemübung" className={cx(fieldClass, 'h-12')} />
        </label>
        <Button
          variant="plain"
          size="lg"
          disabled={!valid}
          className="mt-1 w-full bg-mental-hero text-mental-hero-fg"
          onClick={async () => {
            await addMeditation(db, { date, minutes: Math.round(value), started_at: null, source: 'manual', note: note.trim() || undefined })
            onClose()
          }}
        >
          Speichern
        </Button>
      </div>
    </Sheet>
  )
}
