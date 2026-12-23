import { useState, type ReactNode } from 'react'
import { num, parseRange } from '../../plan/format.ts'
import { IconMinus, IconPlus } from '../../ui/icons.tsx'
import { cx } from '../../ui/style.ts'

/** Inputs of the plan editor. Text is local while typing; only valid values are passed on, blur shows what was kept. */

const inputClass = 'h-12 w-full min-w-0 rounded-[14px] bg-surface-2 px-3 text-base font-bold text-fg outline-none ring-accent/60 focus:ring-2'

export function Field({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <label className={cx('block min-w-0', className)}>
      <span className="mb-1 block px-1 text-xs font-bold text-muted">{label}</span>
      {children}
    </label>
  )
}

export function TextInput({ value, onChange, placeholder, maxLength }: { value: string | undefined; onChange: (v: string | undefined) => void; placeholder?: string; maxLength?: number }) {
  return (
    <input
      value={value ?? ''}
      maxLength={maxLength}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value || undefined)}
      className={cx(inputClass, 'placeholder:font-medium placeholder:text-muted/70')}
    />
  )
}

/** "8", "8-12" or "1,5-2". Returns a number for single values, "a-b" for ranges, null if it is neither. */
function readRange(text: string, max: number): number | string | null {
  const r = parseRange(text.replaceAll(',', '.').trim())
  if (!r) return null
  const [lo, hi] = [Math.min(r.min, r.max), Math.min(Math.max(r.min, r.max), max)]
  if (lo > max) return null
  return lo === hi ? lo : `${lo}-${hi}`
}

const showRange = (v: number | string | undefined) => {
  if (v === undefined) return ''
  const r = parseRange(v)
  if (!r) return String(v)
  return r.min === r.max ? num(r.min) : `${num(r.min)}–${num(r.max)}`
}

export function RangeInput({
  value,
  onChange,
  min = 0,
  max,
  optional,
  placeholder,
}: {
  value: number | string | undefined
  onChange: (v: number | string | undefined) => void
  min?: number
  max: number
  optional?: boolean
  placeholder?: string
}) {
  const [text, setText] = useState<string | null>(null)
  return (
    <input
      // The number pad has no dash on iPhone; this keyboard does.
      inputMode="text"
      autoComplete="off"
      value={text ?? showRange(value)}
      placeholder={placeholder}
      onFocus={(e) => e.target.select()}
      onChange={(e) => {
        const t = e.target.value.replace(/[^\d.,\-– ]/g, '')
        setText(t)
        const v = readRange(t, max)
        if (v !== null && parseRange(v)!.min >= min) onChange(v)
        else if (!t.trim() && optional) onChange(undefined)
      }}
      onBlur={() => setText(null)}
      className={cx(inputClass, 'text-center tabular')}
    />
  )
}

export function NumberInput({
  value,
  onChange,
  min = 0,
  max,
  integer,
  optional,
  placeholder,
}: {
  value: number | undefined
  onChange: (v: number | undefined) => void
  min?: number
  max: number
  integer?: boolean
  optional?: boolean
  placeholder?: string
}) {
  const [text, setText] = useState<string | null>(null)
  return (
    <input
      inputMode={integer ? 'numeric' : 'decimal'}
      autoComplete="off"
      value={text ?? (value === undefined ? '' : String(value).replace('.', ','))}
      placeholder={placeholder}
      onFocus={(e) => e.target.select()}
      onChange={(e) => {
        const t = e.target.value.replace(integer ? /\D/g : /[^\d.,]/g, '')
        setText(t)
        const n = Number(t.replace(',', '.'))
        if (t && Number.isFinite(n) && n >= min) onChange(Math.min(n, max))
        else if (!t && optional) onChange(undefined)
      }}
      onBlur={() => setText(null)}
      className={cx(inputClass, 'text-center tabular placeholder:font-medium placeholder:text-muted/70')}
    />
  )
}

/** Minutes and seconds side by side. */
export function DurationInput({ value, onChange }: { value: number; onChange: (seconds: number) => void }) {
  const set = (m: number, s: number) => onChange(Math.max(1, m * 60 + s))
  return (
    <div className="flex items-center gap-1.5 text-xs font-bold text-muted">
      <NumberInput value={Math.floor(value / 60)} integer max={600} onChange={(m) => set(m ?? 0, value % 60)} />
      min
      <NumberInput value={value % 60} integer max={59} onChange={(s) => set(Math.floor(value / 60), s ?? 0)} />s
    </div>
  )
}

export function Select<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value as T)} className={inputClass}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  )
}

export function Stepper({ value, onChange, min = 1, max, label }: { value: number; onChange: (v: number) => void; min?: number; max: number; label: string }) {
  const button = 'grid size-12 shrink-0 place-items-center rounded-[14px] bg-surface-2 disabled:opacity-40'
  return (
    <div className="flex items-center gap-1" role="group" aria-label={label}>
      <button type="button" aria-label={`${label}: weniger`} disabled={value <= min} onClick={() => onChange(value - 1)} className={button}>
        <IconMinus size={18} />
      </button>
      <span className="min-w-8 flex-1 text-center text-lg font-extrabold tabular">{value}</span>
      <button type="button" aria-label={`${label}: mehr`} disabled={value >= max} onClick={() => onChange(value + 1)} className={button}>
        <IconPlus size={18} />
      </button>
    </div>
  )
}

export function Toggle({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <label className="flex min-h-11 items-center gap-3 px-1 text-[15px] font-semibold">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="size-5 shrink-0 accent-[var(--accent)]" />
      {children}
    </label>
  )
}
