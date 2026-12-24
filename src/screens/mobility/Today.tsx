import { Link } from 'wouter'
import { db } from '../../db/db.ts'
import type { RehabPlan } from '../../db/types.ts'
import type { Ampel, RehabPlanData } from '../../rehab/schema.ts'
import { patchLog } from '../../rehab/store.ts'
import {
  cycleOf,
  describeStabi,
  greenStreak,
  isRestrictedDay,
  miniUebungen,
  nextAktivWechsel,
  stabiDaysThisWeek,
  stabiSets,
} from '../../rehab/today.ts'
import { IconMinus, IconMobility } from '../../ui/icons.tsx'
import { cx, TYPE_STYLES } from '../../ui/style.ts'
import { Button, Card, Notice, SectionTitle } from '../../ui/ui.tsx'
import type { RehabData } from './MobilityTab.tsx'
import { formatShort } from './format.ts'
import { AmpelDot, AmpelSummary, CheckRow } from './parts.tsx'

const TAGESTYP_LABEL = { dreh: 'Drehtag', vortag: 'Morgen ist Dreh', motorrad: 'Motorrad' } as const

export function TodayView({ data, plan: row, today }: { data: RehabData; plan: RehabPlan; today: string }) {
  const plan = row.plan
  const style = TYPE_STYLES.rehab
  const log = data.logs.find((l) => l.datum === today)
  const ampel = log?.ampel ?? null
  const cycle = cycleOf(plan, today)
  const restricted = isRestrictedDay(log?.tagestyp)
  const mini = log?.mini ?? 0
  const ziel = plan.miniRoutine.zielProTag
  const streak = greenStreak(data.logs, today)
  const stabiWeek = stabiDaysThisWeek(data.logs, today)
  const ladder = plan.wiedereinfuehrung.uebungen.map((u) => ({ u, state: data.ladder.find((l) => l.id === u.id) }))
  const done = ladder.filter((l) => l.state?.status === 'abgeschlossen').length
  const active = ladder.filter((l) => l.state?.status === 'aktiv')
  const warn = (log?.warnzeichen ?? []).length > 0

  const setMini = (n: number) => patchLog(db, today, plan, { mini: Math.max(0, n) })
  const toggleStabi = (id: string, v: boolean) => patchLog(db, today, plan, (cur) => ({ stabi: { ...cur.stabi, [id]: v } }))

  return (
    <>
      <section className={cx('relative overflow-hidden rounded-[28px] p-5', style.hero)}>
        <IconMobility size={132} className="pointer-events-none absolute -top-5 -right-7 opacity-15" />
        <div className="relative flex flex-wrap gap-1.5">
          <span className={cx('rounded-full px-3 py-1 text-xs font-bold', style.heroChip)}>Phase {plan.phase.nr}</span>
          <span className={cx('rounded-full px-3 py-1 text-xs font-bold', style.heroChip)}>
            {cycle === 0 ? `Programmstart ${formatShort(plan.phase.programmStart)}` : `Zyklus ${cycle}`}
          </span>
        </div>
        <h2 className="relative mt-4 text-[26px] leading-tight font-extrabold tracking-tight">{plan.phase.name}</h2>
        {plan.phase.ziel && <p className={cx('relative mt-1 text-sm font-semibold', style.heroMuted)}>{plan.phase.ziel}</p>}
        <div className="relative mt-4 flex items-center gap-3 rounded-[18px] bg-white/55 p-3 dark:bg-black/25">
          <AmpelDot ampel={ampel} size={22} />
          <div className="min-w-0 flex-1">
            <div className="text-xs font-bold opacity-70">Schulter heute</div>
            <div className="font-extrabold">{ampel ? { gruen: 'Grün', gelb: 'Gelb', rot: 'Rot' }[ampel] : 'Noch kein Check-in'}</div>
          </div>
          <Link href="/mobility/checkin">
            <Button variant="plain" size="sm" className={style.heroButton}>
              {log ? 'Bearbeiten' : 'Check-in'}
            </Button>
          </Link>
        </div>
      </section>

      {warn && (
        <div className="mt-3">
          <Notice tone="error" title="Warnzeichen eingetragen">
            Zeitnah ärztlich abklären. Bis dahin kein Training für die Schulter.
          </Notice>
        </div>
      )}

      {ampel && (
        <div className="mt-3">
          <AmpelSummary ampel={ampel} gruende={log?.ampelGruende ?? []} />
          {plan.ampel.konsequenz?.[ampel] && (
            <p className="mt-2 px-1 text-[15px] font-medium text-muted">{plan.ampel.konsequenz[ampel]}</p>
          )}
        </div>
      )}

      {(log?.tagestyp ?? []).map((t) =>
        plan.hinweiseNachTagestyp[t] ? (
          <div key={t} className="mt-3">
            <Notice tone={t === 'motorrad' ? 'info' : 'warn'} title={TAGESTYP_LABEL[t]}>
              {plan.hinweiseNachTagestyp[t]}
            </Notice>
          </div>
        ) : null,
      )}

      <SectionTitle action={plan.miniRoutine.dauer && <span className="text-sm font-semibold text-muted">{plan.miniRoutine.dauer}</span>}>
        Mini-Routine
      </SectionTitle>
      <Card className="p-4">
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <div className="text-[34px] leading-none font-extrabold tabular">
              {mini}
              <span className="text-xl text-muted">/{ziel}</span>
            </div>
            <div className="mt-1 text-sm font-semibold text-muted">{mini >= ziel ? 'Tagesziel erreicht' : 'heute erledigt'}</div>
          </div>
          <button
            onClick={() => setMini(mini - 1)}
            disabled={mini === 0}
            aria-label="Eine Runde weniger"
            className="grid size-12 place-items-center rounded-full bg-surface-2 transition active:scale-95 disabled:opacity-30"
          >
            <IconMinus size={20} />
          </button>
          <button
            onClick={() => setMini(mini + 1)}
            aria-label="Eine Runde erledigt"
            className={cx('grid size-[72px] place-items-center rounded-full text-2xl font-extrabold transition active:scale-95', style.heroButton)}
          >
            +1
          </button>
        </div>
        <div className="mt-4 space-y-3 border-t border-line pt-4">
          <MiniRoutineItems plan={plan} ampel={ampel} logs={data.logs} />
          {plan.miniRoutine.hinweis && <p className="text-sm font-medium text-muted">{plan.miniRoutine.hinweis}</p>}
        </div>
      </Card>

      <SectionTitle
        action={
          <span className="text-sm font-semibold text-muted">
            {stabiWeek}
            {plan.stabiBlock.proWoche ? `/${plan.stabiBlock.proWoche}` : ''} diese Woche
          </span>
        }
      >
        Stabi-Block
      </SectionTitle>
      {restricted ? (
        <Notice tone="warn" title="Heute kein Stabi-Block">
          {log?.tagestyp.includes('dreh') ? plan.hinweiseNachTagestyp.dreh : plan.hinweiseNachTagestyp.vortag}
        </Notice>
      ) : (
        ampel === 'gelb' && <p className="mb-2 px-1 text-sm font-semibold text-muted">Gelb: ein Satz weniger pro Übung.</p>
      )}
      <Card className={cx('divide-y divide-line overflow-hidden', restricted && 'mt-3')}>
        {plan.stabiBlock.uebungen.map((ex) => (
          <CheckRow
            key={ex.id}
            strike
            checked={!!log?.stabi?.[ex.id]}
            disabled={restricted}
            onChange={(v) => toggleStabi(ex.id, v)}
            title={ex.name}
            subtitle={describeStabi(ex, stabiSets(ex, ampel))}
            extra={ex.cue ? <span className="mt-0.5 block text-sm font-medium text-muted italic">{ex.cue}</span> : undefined}
          />
        ))}
      </Card>
      {(plan.stabiBlock.wann || plan.stabiBlock.dauer) && (
        <p className="mt-2 px-1 text-sm font-medium text-muted">{[plan.stabiBlock.dauer, plan.stabiBlock.wann].filter(Boolean).join(' · ')}</p>
      )}

      <SectionTitle>Fortschritt</SectionTitle>
      <Card className="divide-y divide-line">
        <div className="flex items-center gap-3 p-4">
          <div className="text-[30px] leading-none font-extrabold tabular">{streak}</div>
          <div className="text-[15px] font-bold">
            {streak === 1 ? 'grüner Tag' : 'grüne Tage'} in Folge
            <div className="text-sm font-medium text-muted">Zählt bis gestern, solange heute noch kein Check-in da ist.</div>
          </div>
        </div>
        <div className="p-4">
          <div className="font-bold">
            Wiedereinführung: {done} von {ladder.length} abgeschlossen
          </div>
          <div className="mt-0.5 text-sm font-medium text-muted">
            {active.length
              ? `Aktiv: ${active.map((a) => `${a.u.name} (${plan.wiedereinfuehrung.dosierungsLeiter[a.state!.stufe] ?? `Stufe ${a.state!.stufe + 1}`})`).join(', ')}`
              : nextLocked(ladder, cycle)}
          </div>
        </div>
        {plan.phasenwechsel && (
          <div className="p-4">
            <div className="font-bold">Weiter zu {plan.phasenwechsel.naechste ?? 'der nächsten Phase'}</div>
            <ul className="mt-1 space-y-0.5 text-sm font-medium text-muted">
              {plan.phasenwechsel.kriterien.map((k) => (
                <li key={k}>· {k}</li>
              ))}
            </ul>
          </div>
        )}
      </Card>
    </>
  )
}

function MiniRoutineItems({ plan, ampel, logs }: { plan: RehabPlanData; ampel: Ampel | null; logs: RehabData['logs'] }) {
  const { bws, aktivWechsel } = plan.miniRoutine
  const uebungen = miniUebungen(plan, ampel)

  if (uebungen) {
    return (
      <>
        {ampel === 'rot' && (
          <p className="text-sm font-semibold text-muted">
            {uebungen.length ? 'Rot: nur Übungen, die auch an roten Tagen gehen.' : 'Rot: heute keine Übung aus der Mini-Routine.'}
          </p>
        )}
        {uebungen.length > 0 && (
          <ol className="space-y-4">
            {uebungen.map((u, i) => (
              <li key={u.id}>
                <div className="font-bold">
                  {i + 1}. {u.name}
                </div>
                {u.dosierung && <div className="text-[15px] font-semibold text-muted">{u.dosierung}</div>}
                <Cues cues={u.cues} />
              </li>
            ))}
          </ol>
        )}
      </>
    )
  }

  const aktiv = nextAktivWechsel(plan, logs)
  return (
    <>
      {bws && (
        <div>
          <div className="font-bold">
            1. {bws.name}
            {bws.dosierung && <span className="font-semibold text-muted"> · {bws.dosierung}</span>}
          </div>
          <Cues cues={bws.cues} />
        </div>
      )}
      {aktiv && (
        <div>
          <div className="font-bold">
            2. {aktiv.name}
            {aktiv.dosierung && <span className="font-semibold text-muted"> · {aktiv.dosierung}</span>}
          </div>
          {aktivWechsel.length > 1 && (
            <div className="mt-0.5 text-sm font-medium text-muted">
              Im Wechsel mit {aktivWechsel.filter((a) => a !== aktiv).map((a) => a.name).join(', ')}
            </div>
          )}
        </div>
      )}
    </>
  )
}

/** Plans stored before a field existed are not re-validated, so cues can be missing. */
function Cues({ cues }: { cues: string[] | undefined }) {
  if (!cues?.length) return null
  return (
    <ul className="mt-1 space-y-0.5 text-sm font-medium text-muted">
      {cues.map((c) => (
        <li key={c}>· {c}</li>
      ))}
    </ul>
  )
}

function nextLocked(ladder: { u: { name: string; geplantZyklus: number }; state?: { status: string } }[], cycle: number) {
  const next = ladder.find((l) => (l.state?.status ?? 'gesperrt') === 'gesperrt')
  if (!next) return 'Alle Übungen der Leiter sind durch.'
  return next.u.geplantZyklus <= cycle
    ? `Als Nächstes: ${next.u.name}, frei ab Zyklus ${next.u.geplantZyklus} (wenn die Bedingungen grün sind).`
    : `Als Nächstes: ${next.u.name} in Zyklus ${next.u.geplantZyklus}.`
}
