import type { ReactNode } from 'react'
import { Link } from 'wouter'
import type { SessionEntry } from '../../history/stats.ts'
import type { PlanType } from '../../plan/schema.ts'
import { IconBottle, IconChevron, IconKettlebell, IconMobility } from '../../ui/icons.tsx'
import { cx, shortDate, TYPE_STYLES } from '../../ui/style.ts'
import { entryStats } from './data.ts'

const TYPE_ICON: Record<PlanType, (p: { size?: number; className?: string }) => ReactNode> = {
  strength: IconKettlebell,
  cardio: IconBottle,
  rehab: IconMobility,
}

export function TypeBadge({ type, size = 40 }: { type: PlanType; size?: number }) {
  const Icon = TYPE_ICON[type]
  return (
    <span
      className={cx('grid shrink-0 place-items-center rounded-[14px]', TYPE_STYLES[type].soft, TYPE_STYLES[type].text)}
      style={{ width: size, height: size }}
    >
      <Icon size={Math.round(size * 0.55)} />
    </span>
  )
}

export function EntryRow({ entry, showDate = true }: { entry: SessionEntry; showDate?: boolean }) {
  const s = entry.session
  return (
    <Link
      href={`/verlauf/einheit/${s.id}`}
      className="flex min-h-16 items-center gap-3 rounded-[20px] bg-surface px-3.5 py-3 transition active:scale-[0.99]"
    >
      <TypeBadge type={s.plan_type} />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-bold">
          {s.day_name}
          {showDate && <span className="font-semibold text-muted"> · {shortDate(s.date)}</span>}
        </span>
        <span className="block truncate text-sm font-medium text-muted tabular">{entryStats(entry)}</span>
      </span>
      <IconChevron size={18} className="text-muted" />
    </Link>
  )
}

/** Small number tile used in the week summary and detail headers. */
export function StatTile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="min-w-0 rounded-[18px] bg-surface-2 px-3.5 py-3">
      <p className="truncate text-xs font-bold text-muted">{label}</p>
      <p className="mt-0.5 truncate text-xl font-extrabold tracking-tight tabular">{value}</p>
      {sub && <p className="truncate text-xs font-semibold text-muted tabular">{sub}</p>}
    </div>
  )
}
