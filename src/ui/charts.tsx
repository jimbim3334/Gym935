import { useId, useRef, useState, type PointerEvent } from 'react'
import { num } from '../plan/format.ts'
import { daysBetween } from '../rehab/today.ts'
import { cx, shortDate } from './style.ts'

export interface ChartPoint {
  date: string
  value: number
  sessionId?: string
}

const W = 340
const H = 160
const PAD = { l: 6, r: 6, t: 10, b: 20 }

/**
 * Stock-style line chart: the big number is the latest value (or the one under the finger),
 * with the change since the first point of the range. Drag across to scrub.
 */
export function LineChart({
  points,
  format,
  color,
  lowerIsBetter = false,
  onOpen,
  empty = 'Noch keine Daten',
}: {
  points: ChartPoint[]
  format: (v: number) => string
  /** CSS color, e.g. var(--cardio-ring). */
  color: string
  /** Pace or heart rate: a drop is the good direction. */
  lowerIsBetter?: boolean
  /** Shown as "Einheit ansehen" for the active point. */
  onOpen?: (p: ChartPoint) => void
  empty?: string
}) {
  const gradient = useId()
  const svgRef = useRef<SVGSVGElement>(null)
  const [picked, setActive] = useState<number | null>(null)

  if (points.length === 0) {
    return <div className="grid h-[200px] place-items-center text-sm font-semibold text-muted">{empty}</div>
  }

  const first = points[0]
  const last = points[points.length - 1]
  const span = Math.max(daysBetween(first.date, last.date), 0)
  const values = points.map((p) => p.value)
  let lo = Math.min(...values)
  let hi = Math.max(...values)
  const range = hi - lo || Math.max(Math.abs(hi) * 0.2, 1)
  lo = Math.max(lo - range * 0.15, Math.min(...values) >= 0 ? 0 : -Infinity)
  hi = hi + range * 0.15
  const x = (p: ChartPoint) =>
    span === 0 ? W / 2 : PAD.l + (daysBetween(first.date, p.date) / span) * (W - PAD.l - PAD.r)
  const y = (v: number) => PAD.t + (1 - (v - lo) / (hi - lo)) * (H - PAD.t - PAD.b)
  const xy = points.map((p) => [x(p), y(p.value)] as const)
  const line = xy.map(([a, b]) => `${a},${b}`).join(' ')
  const area = `M${xy[0][0]},${H - PAD.b} L${line.replaceAll(' ', ' L')} L${xy[xy.length - 1][0]},${H - PAD.b} Z`

  // The range or filter may have changed under a picked point.
  const active = picked !== null && picked < points.length ? picked : null
  const shown = active !== null ? points[active] : last
  const delta = shown.value - first.value
  const pct = first.value ? (delta / Math.abs(first.value)) * 100 : null
  const good = delta === 0 ? null : lowerIsBetter ? delta < 0 : delta > 0
  const showDelta = points.length > 1 && shown !== first

  const nearest = (e: PointerEvent<SVGSVGElement>) => {
    const rect = svgRef.current!.getBoundingClientRect()
    const px = ((e.clientX - rect.left) / rect.width) * W
    let best = 0
    for (let i = 1; i < xy.length; i++) if (Math.abs(xy[i][0] - px) < Math.abs(xy[best][0] - px)) best = i
    return best
  }

  return (
    <div>
      <div className="flex items-end gap-3 px-1">
        <div className="min-w-0 flex-1">
          <p className="text-[28px] leading-none font-extrabold tracking-tight tabular">{format(shown.value)}</p>
          <p className="mt-1.5 text-sm font-semibold text-muted">
            {showDelta ? (
              <>
                <span className={cx('tabular', good === true && 'text-ampel-gruen', good === false && 'text-ampel-rot')}>
                  {delta > 0 ? '+' : delta < 0 ? '−' : '±'}
                  {format(Math.abs(delta))}
                  {pct !== null && Math.abs(pct) >= 0.5 && ` (${delta > 0 ? '+' : '−'}${num(Math.round(Math.abs(pct)))} %)`}
                </span>{' '}
                seit {shortDate(first.date)}
              </>
            ) : (
              shortDate(shown.date)
            )}
          </p>
        </div>
        {active !== null && (
          <div className="text-right">
            <p className="text-sm font-bold">{shortDate(shown.date)}</p>
            {onOpen && shown.sessionId && (
              <button onClick={() => onOpen(shown)} className="text-sm font-bold text-muted underline underline-offset-2">
                Einheit ansehen
              </button>
            )}
          </div>
        )}
      </div>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        className="mt-3 w-full touch-pan-y select-none"
        role="img"
        aria-label={`Verlauf von ${shortDate(first.date)} bis ${shortDate(last.date)}, zuletzt ${format(last.value)}`}
        // Tap picks a point, tapping it again clears; dragging scrubs. The pick stays so "Einheit ansehen" can be tapped.
        onPointerDown={(e) => {
          const i = nearest(e)
          setActive(i === active ? null : i)
        }}
        onPointerMove={(e) => e.buttons > 0 && setActive(nearest(e))}
      >
        <defs>
          <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={0.28} />
            <stop offset="100%" stopColor={color} stopOpacity={0} />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75].map((f) => (
          <line key={f} x1={PAD.l} x2={W - PAD.r} y1={PAD.t + f * (H - PAD.t - PAD.b)} y2={PAD.t + f * (H - PAD.t - PAD.b)} stroke="var(--line)" strokeDasharray="2 4" />
        ))}
        <line x1={PAD.l} x2={W - PAD.r} y1={H - PAD.b} y2={H - PAD.b} stroke="var(--line)" />
        {points.length > 1 && <path d={area} fill={`url(#${gradient})`} />}
        {points.length > 1 && <polyline points={line} fill="none" stroke={color} strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />}
        {points.length <= 40 &&
          xy.map(([a, b], i) => <circle key={i} cx={a} cy={b} r={i === xy.length - 1 ? 4 : 2.5} fill={color} />)}
        {active !== null && (
          <g>
            <line x1={xy[active][0]} x2={xy[active][0]} y1={PAD.t} y2={H - PAD.b} stroke="var(--muted)" strokeWidth={1} />
            <circle cx={xy[active][0]} cy={xy[active][1]} r={6} fill="var(--surface)" stroke={color} strokeWidth={3} />
          </g>
        )}
        <text x={PAD.l} y={H - 4} className="fill-muted text-[10px] font-bold">
          {shortDate(first.date)}
        </text>
        {span > 0 && (
          <text x={W - PAD.r} y={H - 4} textAnchor="end" className="fill-muted text-[10px] font-bold">
            {shortDate(last.date)}
          </text>
        )}
      </svg>
    </div>
  )
}

/** Simple vertical bars with a label under each, e.g. cardio minutes per week. */
export function BarChart({
  points,
  label,
  format,
  color,
  highlightLast = true,
}: {
  points: ChartPoint[]
  label: (p: ChartPoint) => string
  format: (v: number) => string
  color: string
  highlightLast?: boolean
}) {
  const max = Math.max(...points.map((p) => p.value), 1)
  return (
    <div className="flex h-[150px] items-end gap-1.5" role="img" aria-label={points.map((p) => `${label(p)}: ${format(p.value)}`).join(', ')}>
      {points.map((p, i) => {
        const last = highlightLast && i === points.length - 1
        return (
          <div key={p.date} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
            <span className={cx('text-[10px] font-bold tabular', p.value ? 'text-fg' : 'text-transparent')}>{format(p.value)}</span>
            <div className="flex w-full flex-1 items-end justify-center">
              <div
                className="w-full max-w-7 rounded-[6px]"
                style={{
                  height: `${Math.max((p.value / max) * 100, p.value ? 4 : 2)}%`,
                  background: p.value ? color : 'var(--track)',
                  opacity: p.value && !last ? 0.55 : 1,
                }}
              />
            </div>
            <span className={cx('text-[10px] font-bold tabular', last ? 'text-fg' : 'text-muted')}>{label(p)}</span>
          </div>
        )
      })}
    </div>
  )
}
