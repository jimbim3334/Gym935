import type { ReactNode } from 'react'
import { AMPEL_LABEL } from '../../rehab/ampel.ts'
import type { Ampel } from '../../rehab/schema.ts'
import { cx } from '../../ui/style.ts'
import { AMPEL_BG, AMPEL_SOFT } from './format.ts'

export function AmpelDot({ ampel, size = 14, className }: { ampel: Ampel | null | undefined; size?: number; className?: string }) {
  return (
    <span
      aria-label={ampel ? AMPEL_LABEL[ampel] : 'kein Check-in'}
      className={cx('inline-block shrink-0 rounded-full', ampel ? AMPEL_BG[ampel] : 'bg-ampel-none', className)}
      style={{ width: size, height: size }}
    />
  )
}

/** Traffic light with label and reasons, used in Today, Check-in and the Strength card. */
export function AmpelSummary({ ampel, gruende, empty = 'Noch unvollständig' }: { ampel: Ampel | null | undefined; gruende: string[]; empty?: string }) {
  return (
    <div className={cx('rounded-[20px] p-4', ampel ? AMPEL_SOFT[ampel] : 'bg-surface')}>
      <div className="flex items-center gap-2.5">
        <AmpelDot ampel={ampel} size={18} />
        <span className="text-lg font-extrabold">{ampel ? AMPEL_LABEL[ampel] : empty}</span>
      </div>
      {gruende.length > 0 && (
        <ul className="mt-1.5 space-y-0.5 pl-[28px] text-[15px] font-medium">
          {gruende.map((g) => (
            <li key={g}>{g}</li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** Chips for one or many choices. */
export function Chips<T extends string>({
  options,
  value,
  onToggle,
  className,
}: {
  options: { value: T; label: string }[]
  value: readonly T[]
  onToggle: (v: T) => void
  className?: string
}) {
  return (
    <div className={cx('flex flex-wrap gap-2', className)}>
      {options.map((o) => {
        const on = value.includes(o.value)
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={on}
            onClick={() => onToggle(o.value)}
            className={cx(
              'min-h-11 rounded-full px-4 text-[15px] font-bold transition active:scale-[0.97]',
              on ? 'bg-accent text-accent-fg' : 'bg-surface-2 text-fg',
            )}
          >
            {o.label}
          </button>
        )
      })}
    </div>
  )
}

/** 0–10 tap bar: one tap per value, tap again to clear. */
export function ScaleBar({ value, onChange, label }: { value: number | null | undefined; onChange: (v: number | null) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="grid grid-cols-11 gap-1">
      {Array.from({ length: 11 }, (_, i) => {
        const on = value === i
        const tone = i <= 2 ? 'bg-ampel-gruen' : i <= 4 ? 'bg-ampel-gelb' : 'bg-ampel-rot'
        return (
          <button
            key={i}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(on ? null : i)}
            className={cx(
              'relative h-11 rounded-[10px] text-[15px] font-extrabold tabular transition active:scale-95',
              on ? cx(tone, 'text-white') : 'bg-surface-2 text-fg',
            )}
          >
            {i}
          </button>
        )
      })}
    </div>
  )
}

export function YesNo({ value, onChange, label }: { value: boolean | null | undefined; onChange: (v: boolean | null) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex gap-2">
      {[
        { v: false, l: 'Nein' },
        { v: true, l: 'Ja' },
      ].map(({ v, l }) => (
        <button
          key={l}
          type="button"
          role="radio"
          aria-checked={value === v}
          onClick={() => onChange(value === v ? null : v)}
          className={cx(
            'min-h-11 flex-1 rounded-full text-[15px] font-bold transition active:scale-[0.97]',
            value === v ? 'bg-accent text-accent-fg' : 'bg-surface-2 text-fg',
          )}
        >
          {l}
        </button>
      ))}
    </div>
  )
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="rounded-[22px] bg-surface p-4">
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <span className="font-extrabold">{label}</span>
        {hint && <span className="text-sm font-semibold text-muted">{hint}</span>}
      </div>
      {children}
    </div>
  )
}

export function CheckRow({
  checked,
  onChange,
  disabled,
  title,
  subtitle,
  extra,
  strike,
}: {
  strike?: boolean
  checked: boolean
  onChange: (v: boolean) => void
  disabled?: boolean
  title: ReactNode
  subtitle?: ReactNode
  extra?: ReactNode
}) {
  return (
    <label className={cx('flex min-h-14 cursor-pointer items-start gap-3 px-4 py-3', disabled && 'cursor-default opacity-45')}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="peer sr-only"
      />
      <span
        aria-hidden
        className={cx(
          'mt-0.5 grid size-6 shrink-0 place-items-center rounded-[8px] border-2 transition peer-focus-visible:ring-2 peer-focus-visible:ring-accent/60',
          checked ? 'border-accent bg-accent text-accent-fg' : 'border-track',
        )}
      >
        {checked && (
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className={cx('block font-bold', checked && strike && 'text-muted line-through decoration-2')}>{title}</span>
        {subtitle && <span className="block text-sm font-medium text-muted">{subtitle}</span>}
        {extra}
      </span>
    </label>
  )
}
