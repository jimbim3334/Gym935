import { useState } from 'react'
import { Link } from 'wouter'
import type { SessionEntry } from '../../history/stats.ts'
import { num } from '../../plan/format.ts'
import {
  ATTR_LABELS,
  ATTRS,
  computeScores,
  formatDelta,
  meditationStreak,
  overallForm,
  type Attr,
  type AttrScore,
  type Form,
  type HrSettings,
  type ScoreInput,
} from '../../progress/character.ts'
import { CharacterStage } from '../../ui/CharacterStage.tsx'
import { cx } from '../../ui/style.ts'
import { Button, Card, fieldClass, Sheet } from '../../ui/ui.tsx'
import { ATTR_COLOR, saveHr, useScoreInput } from './characterData.ts'

const FORM_TEXT: Record<Form, string> = {
  frisch: 'Erholt: du verträgst gerade mehr, als du zuletzt trainiert hast.',
  gut: 'Belastung und Erholung sind im Gleichgewicht.',
  müde: 'Deutlich mehr Last als gewohnt: plan Erholung ein.',
}

const GL_COLORS = Object.fromEntries(ATTRS.map((a) => [a, ATTR_COLOR[a].gl])) as Record<Attr, [number, number, number]>

/** The character with its four attributes, the detail for the tapped one and the tiles. */
export function CharacterCard({ entries, today }: { entries: SessionEntry[]; today: string }) {
  const input = useScoreInput(entries)
  const [selected, setSelected] = useState<Attr | null>(null)
  const [hrOpen, setHrOpen] = useState(false)

  if (!input) return <div className="aspect-[864/1450] w-full rounded-[28px] bg-[#07080b]" />
  const scores = computeScores(input, today)
  const form = overallForm(scores)
  const levels = Object.fromEntries(ATTRS.map((a) => [a, scores[a].level])) as Record<Attr, number>
  const deltas = Object.fromEntries(ATTRS.map((a) => [a, scores[a].weekDelta])) as Record<Attr, number>
  const empty = ATTRS.every((a) => scores[a].level === 0)

  return (
    <section>
      <div className="mb-2 flex items-baseline justify-between px-1">
        <h2 className="text-base font-extrabold">Dein Körper</h2>
        <span className="text-sm font-semibold text-muted">{form ? `Form: ${form}` : 'Schätzung'}</span>
      </div>
      <div className="relative overflow-hidden rounded-[28px]">
        <CharacterStage levels={levels} deltas={deltas} colors={GL_COLORS} selected={selected} onSelect={setSelected} />
        {empty && (
          <p className="pointer-events-none absolute inset-x-6 bottom-6 text-center text-sm font-semibold text-white/75">
            Noch leer: jede Einheit, jeder Check-in und jede Meditation lädt deinen Charakter auf.
          </p>
        )}
      </div>

      <Card className="mt-2 p-4">
        {selected ? (
          <AttrDetail attr={selected} score={scores[selected]} input={input} today={today} onEditHr={() => setHrOpen(true)} />
        ) : (
          <>
            <p className="text-[15px] font-bold">{form ? FORM_TEXT[form] : 'Tippe auf einen Bereich am Körper.'}</p>
            <p className="mt-1.5 text-[13px] leading-relaxed font-medium text-muted">
              Geschätzt mit einem Fitness-Ermüdungs-Modell: Training der letzten Wochen zählt, frisches stärker, Pausen senken den
              Wert langsam. 100 ist das Plateau einer sehr konsequenten Routine.{form && ' Tippe auf einen Bereich für Details.'}
            </p>
          </>
        )}
      </Card>

      <div className="mt-2 grid grid-cols-4 gap-1.5">
        {ATTRS.map((a) => (
          <button
            key={a}
            onClick={() => setSelected(selected === a ? null : a)}
            aria-pressed={selected === a}
            className="min-w-0 rounded-[16px] bg-surface px-2 py-2 text-left transition active:scale-[0.98]"
            style={{ boxShadow: selected === a ? `0 0 0 2px ${ATTR_COLOR[a].css}` : undefined }}
          >
            <span className="block truncate text-[10px] font-bold tracking-[0.04em] text-muted uppercase">{ATTR_LABELS[a]}</span>
            <span className="block text-lg leading-tight font-extrabold tabular">{Math.round(scores[a].level)}</span>
            <span className="mt-1 block h-1 overflow-hidden rounded-full bg-track">
              <span className="block h-full rounded-full" style={{ width: `${scores[a].level}%`, background: ATTR_COLOR[a].css }} />
            </span>
          </button>
        ))}
      </div>

      {hrOpen && <HrSheet hr={input.hr} onClose={() => setHrOpen(false)} />}
    </section>
  )
}

function source(attr: Attr, s: AttrScore, input: ScoreInput, today: string): string {
  const { days, amount } = s.week
  if (days === 0) {
    return {
      strength: 'Keine Krafteinheit in den letzten 7 Tagen.',
      cardio: 'Keine Cardio-Einheit in den letzten 7 Tagen.',
      mobility: 'Keine Routine und kein Stabi-Block in den letzten 7 Tagen.',
      mental: 'Keine Meditation in den letzten 7 Tagen.',
    }[attr]
  }
  const times = days === 1 ? '1 Tag' : `${days} Tage`
  switch (attr) {
    case 'strength':
      return `${times} mit Krafttraining, ${num(amount)} harte Sätze in 7 Tagen. Zählt Sätze nahe am Muskelversagen (bis 4 Wdh. in Reserve).`
    case 'cardio':
      return `${times} Cardio, ${num(Math.round(amount))} min in 7 Tagen. Last aus Dauer × Puls (TRIMP), ohne Puls aus der Anstrengung.`
    case 'mobility':
      return `${times} mit Routine oder Stabi-Block in 7 Tagen. Schmerz an einem Tag senkt dessen Beitrag.`
    case 'mental': {
      const streak = meditationStreak(
        input.meditations.map((m) => m.date),
        today,
      )
      return `${num(amount)} min an ${times} in 7 Tagen${streak > 1 ? `, ${streak} Tage in Folge` : ''}.`
    }
  }
}

function AttrDetail({
  attr,
  score,
  input,
  today,
  onEditHr,
}: {
  attr: Attr
  score: AttrScore
  input: ScoreInput
  today: string
  onEditHr: () => void
}) {
  const d = score.weekDelta
  return (
    <>
      <div className="flex items-center gap-2.5">
        <span className="size-2.5 shrink-0 rounded-full" style={{ background: ATTR_COLOR[attr].css }} />
        <span className="min-w-0 flex-1 text-base font-extrabold">
          {ATTR_LABELS[attr]} {num(Math.round(score.level))}
          <span className="font-semibold text-muted"> / 100</span>
        </span>
        <span className={cx('text-sm font-bold tabular', d >= 0.05 ? 'text-ampel-gruen' : d <= -0.05 ? 'text-ampel-rot' : 'text-muted')}>
          {formatDelta(d)} in 7 Tagen
        </span>
      </div>
      <Sparkline points={score.series} color={ATTR_COLOR[attr].css} />
      <p className="mt-2 text-[13px] leading-relaxed font-medium text-muted">
        {source(attr, score, input, today)}
        {score.form && ` Form: ${score.form}.`}
      </p>
      {attr === 'cardio' && (
        <button onClick={onEditHr} className="mt-2 text-sm font-bold text-muted underline underline-offset-2">
          Pulswerte: Ruhe {input.hr.rest} · Max {input.hr.max}
        </button>
      )}
      {attr === 'mental' && (
        <Link href="/mental" className="mt-2 inline-block text-sm font-bold text-muted underline underline-offset-2">
          Zur Meditation
        </Link>
      )}
    </>
  )
}

function Sparkline({ points, color }: { points: { date: string; level: number }[]; color: string }) {
  const W = 300
  const H = 48
  if (points.length < 2) return null
  const max = Math.max(...points.map((p) => p.level), 1)
  const min = Math.min(...points.map((p) => p.level))
  const span = Math.max(max - min, 4)
  const lo = Math.max(min - span * 0.2, 0)
  const hi = lo + span * 1.4
  const xy = points.map((p, i) => [(i / (points.length - 1)) * W, H - 3 - ((p.level - lo) / (hi - lo)) * (H - 6)] as const)
  const line = xy.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="mt-3 h-12 w-full" preserveAspectRatio="none" role="img" aria-label="Verlauf der letzten 30 Tage">
      <polyline points={line} fill="none" stroke={color} strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

function HrSheet({ hr, onClose }: { hr: HrSettings; onClose: () => void }) {
  const [rest, setRest] = useState(String(hr.rest))
  const [max, setMax] = useState(String(hr.max))
  const r = Number(rest)
  const m = Number(max)
  const valid = Number.isInteger(r) && Number.isInteger(m) && r >= 30 && r <= 110 && m >= 120 && m <= 230 && m - r >= 40
  return (
    <Sheet title="Pulswerte" onClose={onClose}>
      <p className="px-1 text-sm font-medium text-muted">
        Damit wird aus dem Ø Puls einer Einheit die Belastung berechnet. Ruhepuls morgens im Liegen messen; Maximalpuls aus einem Test oder
        grob 220 minus Alter.
      </p>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <label className="block">
          <span className="mb-1.5 block px-1 text-sm font-bold text-muted">Ruhepuls</span>
          <input inputMode="numeric" value={rest} onChange={(e) => setRest(e.target.value)} className={cx(fieldClass, 'h-12 tabular')} />
        </label>
        <label className="block">
          <span className="mb-1.5 block px-1 text-sm font-bold text-muted">Maximalpuls</span>
          <input inputMode="numeric" value={max} onChange={(e) => setMax(e.target.value)} className={cx(fieldClass, 'h-12 tabular')} />
        </label>
      </div>
      <Button
        variant="primary"
        size="lg"
        disabled={!valid}
        className="mt-4 w-full"
        onClick={async () => {
          await saveHr({ rest: r, max: m })
          onClose()
        }}
      >
        Speichern
      </Button>
    </Sheet>
  )
}
