import { Link } from 'wouter'
import { db } from '../db/db.ts'
import type { Plan } from '../db/types.ts'
import type { DayData } from '../plan/days.ts'
import { AMPEL_LABEL } from '../rehab/ampel.ts'
import type { Suggestion } from '../rehab/engine.ts'
import { decide, type ShoulderContext } from '../rehab/strength.ts'
import { IconCheck } from '../ui/icons.tsx'
import { cx } from '../ui/style.ts'
import { Button, Card } from '../ui/ui.tsx'
import { AmpelDot } from './mobility/parts.tsx'

const TYPE_LABEL: Record<Suggestion['type'], string> = {
  skip: 'Weglassen',
  swap: 'Tauschen',
  reduce_sets: 'Weniger Sätze',
  raise_rir: 'RIR anheben',
  hold: 'Halten',
  progress: 'Steigern',
  unlock: 'Freischalten',
  rollback: 'Zurückstufen',
  replace_session: 'Einheit ersetzen',
  info: 'Hinweis',
}

const SOURCE_TEXT = { heute: '', gestern: ' (gestern)', keiner: '' }

/** "Schulter heute" card above the next workout: traffic light and the rule engine's suggestions. */
export function ShoulderCard({ ctx, plan, day }: { ctx: ShoulderContext; plan: Plan; day: DayData }) {
  const { status, suggestions, decisions } = ctx
  // Skips that a session-wide suggestion carries are shown inside it.
  const carried = new Set(suggestions.flatMap((s) => s.related ?? []))
  const visible = suggestions.filter((s) => !carried.has(s.id))
  const actionable = visible.filter((s) => s.type !== 'info')
  const infos = visible.filter((s) => s.type === 'info')
  const open = actionable.filter((s) => !decisions.has(s.id))
  const set = (list: Suggestion[], d: 'uebernommen' | 'ignoriert' | null) => decide(db, ctx, plan, day, list, d)

  return (
    <Card className="mt-3 overflow-hidden">
      <div className="flex items-center gap-3 p-4">
        <AmpelDot ampel={status.ampel} size={22} />
        <div className="min-w-0 flex-1">
          <div className="text-xs font-bold text-muted">Schulter heute</div>
          <div className="font-extrabold">
            {status.ampel ? `${AMPEL_LABEL[status.ampel]}${SOURCE_TEXT[status.source]}` : 'Noch kein Check-in'}
            {status.greenStreak > 1 && <span className="font-semibold text-muted"> · {status.greenStreak} Tage grün</span>}
          </div>
        </div>
        {status.source !== 'heute' ? (
          <Link href="/mobility/checkin">
            <Button size="sm" variant="primary">
              Check-in
            </Button>
          </Link>
        ) : (
          open.length > 1 && (
            <Button size="sm" variant="primary" onClick={() => set(open, 'uebernommen')}>
              Alle übernehmen
            </Button>
          )
        )}
      </div>

      {infos.length > 0 && (
        <div className="space-y-1 border-t border-line px-4 py-3 text-[15px] font-medium">
          {infos.map((s) => (
            <p key={s.id}>{s.reason}</p>
          ))}
        </div>
      )}

      {actionable.length > 0 && (
        <ul className="divide-y divide-line border-t border-line">
          {actionable.map((s) => {
            const d = decisions.get(s.id)
            const related = suggestions.filter((r) => s.related?.includes(r.id))
            return (
              <li key={s.id} className={cx('px-4 py-3', d?.decision === 'ignoriert' && 'opacity-55')}>
                <div className="flex items-baseline gap-2">
                  <span className="text-xs font-extrabold tracking-wide text-muted uppercase">{TYPE_LABEL[s.type]}</span>
                  {s.exerciseId && <span className="min-w-0 flex-1 truncate font-bold">{s.from}</span>}
                  {s.to && s.type !== 'swap' && <span className="text-sm font-bold">→ {s.to}</span>}
                </div>
                <p className="mt-0.5 text-[15px] font-medium">{s.reason}</p>
                {related.length > 0 && (
                  <p className="mt-0.5 text-sm font-medium text-muted">Betrifft: {related.map((r) => r.from).join(', ')}</p>
                )}
                <div className="mt-2 flex items-center gap-2">
                  {d ? (
                    <>
                      <span className={cx('flex items-center gap-1 text-sm font-bold', d.decision === 'uebernommen' ? 'text-ampel-gruen' : 'text-muted')}>
                        {d.decision === 'uebernommen' && <IconCheck size={16} />}
                        {d.decision === 'uebernommen' ? 'Übernommen' : 'Ignoriert'}
                      </span>
                      <Button size="sm" variant="ghost" onClick={() => set([s], null)}>
                        Rückgängig
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button size="sm" variant="primary" onClick={() => set([s], 'uebernommen')}>
                        Übernehmen
                      </Button>
                      <Button size="sm" onClick={() => set([s], 'ignoriert')}>
                        Ignorieren
                      </Button>
                    </>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}

      {actionable.length === 0 && infos.length === 0 && (
        <p className="border-t border-line px-4 py-3 text-[15px] font-medium text-muted">Keine Anpassungen nötig. Training wie geplant.</p>
      )}
      {ctx.unresolved.length > 0 && (
        <p className="border-t border-line px-4 py-2 text-xs font-medium text-muted">
          Zuordnung ohne passende Übung: {ctx.unresolved.join(', ')}
        </p>
      )}
    </Card>
  )
}
