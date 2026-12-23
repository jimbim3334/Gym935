import type { ReactNode } from 'react'
import { newId } from '../../db/mutate.ts'
import type { Entry, IntervalData, ItemDraft, PlanItem, PlanPart } from '../../plan/edit.ts'
import { CARDIO_LABELS, formatIntensity, formatLoad, formatRest, SET_TYPE_LABELS } from '../../plan/format.ts'
import { CARDIO_MODALITIES, SET_TYPES, type CardioItemData, type ExerciseItemData, type IntensityData, type SegmentData, type SetGroupData } from '../../plan/schema.ts'
import { DEFAULT_REST_SECONDS } from '../../session/rows.ts'
import { IconClose, IconPlus, IconSwap } from '../../ui/icons.tsx'
import { Button, Card, Sheet } from '../../ui/ui.tsx'
import { DurationInput, Field, NumberInput, RangeInput, Select, Stepper, TextInput, Toggle } from './fields.tsx'

interface Props {
  item: ItemDraft
  onChange: (item: ItemDraft) => void
  onRemove: () => void
  onClose: () => void
}

/** Sets a field, or removes it when the value is undefined. */
function patch<T extends object>(obj: T, change: Partial<T>): T {
  const next = { ...obj, ...change }
  for (const k of Object.keys(next) as (keyof T)[]) if (next[k] === undefined) delete next[k]
  return next
}

const part = (value: PlanPart): Entry<PlanPart> => ({ uid: newId(), origin: null, value })

export function ExerciseSheet({
  item,
  onChange,
  onRemove,
  onClose,
  onSwap,
  superset,
}: Props & { onSwap: () => void; superset: { linked: boolean; next: string; toggle: () => void } | null }) {
  const value = item.value as ExerciseItemData
  const set = (change: Partial<ExerciseItemData>) => onChange({ ...item, value: patch(value, change) as PlanItem })
  const setParts = (parts: Entry<PlanPart>[]) => onChange({ ...item, parts })
  const groups = item.parts as Entry<SetGroupData>[]
  const last = groups[groups.length - 1].value

  return (
    <Sheet title={value.exercise ?? 'Übung'} onClose={onClose}>
      <div className="flex flex-col gap-2">
        {groups.map((g, i) => (
          <SetGroupCard
            key={g.uid}
            group={g.value}
            hasTop={groups.slice(0, i).some((x) => x.value.type === 'top')}
            onChange={(v) => setParts(groups.map((x) => (x.uid === g.uid ? { ...x, value: v } : x)))}
            onRemove={groups.length > 1 ? () => setParts(groups.filter((x) => x.uid !== g.uid)) : undefined}
          />
        ))}
        <Button onClick={() => setParts([...groups, part({ ...last, count: 1 })])}>
          <IconPlus size={18} /> Weitere Sätze
        </Button>
      </div>

      <Card className="mt-4 flex flex-col gap-3 p-4">
        <Field label="Pause nach jedem Satz">
          <RestSelect value={value.rest_seconds} onChange={(rest_seconds) => set({ rest_seconds })} />
        </Field>
        <Field label="Tempo (optional)">
          <TextInput value={value.tempo} placeholder="z. B. 3-1-1-0" onChange={(tempo) => set({ tempo })} />
        </Field>
        <Field label="Notiz (optional)">
          <TextInput value={value.notes} onChange={(notes) => set({ notes })} />
        </Field>
        <div>
          <Toggle checked={!!value.per_side} onChange={(v) => set({ per_side: v || undefined })}>
            Pro Seite (links und rechts)
          </Toggle>
          {superset && (
            <Toggle checked={superset.linked} onChange={superset.toggle}>
              <span>Supersatz mit {superset.next}</span>
            </Toggle>
          )}
        </div>
      </Card>

      <Footer what="Übung" onRemove={onRemove} onClose={onClose}>
        <Button className="flex-1" onClick={onSwap}>
          <IconSwap size={18} /> Tauschen
        </Button>
      </Footer>
    </Sheet>
  )
}

function Footer({ children, what, onRemove, onClose }: { children?: ReactNode; what: string; onRemove: () => void; onClose: () => void }) {
  return (
    <>
      <div className="mt-4 flex gap-2">
        {children}
        <Button variant="danger" className="flex-1" onClick={onRemove}>
          {what} entfernen
        </Button>
      </div>
      <Button variant="primary" size="lg" className="mt-2 w-full" onClick={onClose}>
        Fertig
      </Button>
    </>
  )
}

const REST_OPTIONS = [0, 30, 45, 60, 75, 90, 120, 150, 180, 240, 300]

function RestSelect({ value, onChange }: { value: number | undefined; onChange: (v: number | undefined) => void }) {
  const list = value === undefined || REST_OPTIONS.includes(value) ? REST_OPTIONS : [...REST_OPTIONS, value].sort((a, b) => a - b)
  return (
    <Select
      value={value === undefined ? '' : String(value)}
      onChange={(v) => onChange(v === '' ? undefined : Number(v))}
      options={[
        { value: '', label: `Standard (${formatRest(DEFAULT_REST_SECONDS)})` },
        ...list.map((s) => ({ value: String(s), label: s === 0 ? 'Keine' : formatRest(s) })),
      ]}
    />
  )
}

type Amount = 'reps' | 'amrap' | 'hold'
const isAmrap = (v: SetGroupData['reps']) => typeof v === 'string' && v.toLowerCase() === 'amrap'

function SetGroupCard({ group, hasTop, onChange, onRemove }: { group: SetGroupData; hasTop: boolean; onChange: (v: SetGroupData) => void; onRemove?: () => void }) {
  const set = (change: Partial<SetGroupData>) => onChange(patch(group, change))
  const amount: Amount = group.reps === undefined ? 'hold' : isAmrap(group.reps) ? 'amrap' : 'reps'
  // Plans may use RPE instead of RIR; keep whatever the plan uses.
  const effort = group.rir === undefined && group.rpe !== undefined ? 'rpe' : 'rir'
  const load = group.load

  return (
    <Card className="p-4">
      <div className="flex items-end gap-2">
        <Field label="Art" className="flex-1">
          <Select value={group.type} onChange={(type) => set({ type })} options={SET_TYPES.map((t) => ({ value: t, label: SET_TYPE_LABELS[t] }))} />
        </Field>
        <div className="w-36 shrink-0">
          <span className="mb-1 block px-1 text-center text-xs font-bold text-muted">Sätze</span>
          <Stepper label="Sätze" value={group.count} max={20} onChange={(count) => set({ count })} />
        </div>
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2">
        <Field label="Umfang">
          <Select
            value={amount}
            onChange={(a) => set(a === 'hold' ? { reps: undefined, hold_seconds: 30 } : { reps: a === 'amrap' ? 'AMRAP' : '8-12', hold_seconds: undefined })}
            options={[
              { value: 'reps', label: 'Wdh.' },
              { value: 'hold', label: 'Sek.' },
              { value: 'amrap', label: 'AMRAP' },
            ]}
          />
        </Field>
        <Field label={amount === 'hold' ? 'Sekunden' : 'Wdh.'}>
          {amount === 'hold' ? (
            <NumberInput value={group.hold_seconds} integer min={1} max={900} onChange={(hold_seconds) => set({ hold_seconds })} />
          ) : amount === 'reps' ? (
            <RangeInput value={group.reps} min={1} max={100} onChange={(reps) => set({ reps })} />
          ) : (
            <span className="grid h-12 place-items-center text-sm font-bold text-muted">so viele wie möglich</span>
          )}
        </Field>
        <Field label={effort === 'rpe' ? 'RPE' : 'RIR'}>
          <RangeInput value={group[effort]} min={effort === 'rpe' ? 1 : 0} max={10} optional placeholder="–" onChange={(v) => set({ [effort]: v })} />
        </Field>
      </div>
      <div className="mt-3 flex items-end gap-2">
        <Field label="Gewicht" className="flex-1">
          <Select
            value={load?.type ?? 'auto'}
            onChange={(t) => {
              if (t === load?.type) return
              set({ load: t === 'kg' ? { type: 'kg', kg: 20 } : t === 'percent_top_set' ? { type: 'percent_top_set', percent: 85 } : undefined })
            }}
            options={[
              { value: 'auto', label: 'App schlägt vor' },
              { value: 'kg', label: 'Festes Gewicht' },
              ...(hasTop || load?.type === 'percent_top_set' ? [{ value: 'percent_top_set' as const, label: '% vom Top-Satz' }] : []),
              // Only imports create these; they can be kept or replaced.
              ...(load?.type === 'relative' || load?.type === 'percent_1rm' ? [{ value: load.type, label: formatLoad(load) }] : []),
            ]}
          />
        </Field>
        {load?.type === 'kg' && (
          <Field label="kg" className="w-24">
            <NumberInput value={load.kg} max={1000} onChange={(kg) => kg !== undefined && set({ load: { type: 'kg', kg } })} />
          </Field>
        )}
        {load?.type === 'percent_top_set' && (
          <Field label="%" className="w-24">
            <NumberInput value={load.percent} min={1} max={100} onChange={(percent) => percent !== undefined && set({ load: { type: 'percent_top_set', percent } })} />
          </Field>
        )}
      </div>
      {group.rest_seconds !== undefined && (
        <Field label="Eigene Pause für diese Sätze" className="mt-3">
          <RestSelect value={group.rest_seconds} onChange={(rest_seconds) => set({ rest_seconds })} />
        </Field>
      )}
      {onRemove && (
        <button onClick={onRemove} className="mt-3 flex items-center gap-1.5 px-1 text-sm font-bold text-danger">
          <IconClose size={14} /> Sätze entfernen
        </button>
      )}
    </Card>
  )
}

export function CardioSheet({ item, onChange, onRemove, onClose }: Props) {
  const value = item.value as CardioItemData
  const set = (change: Partial<CardioItemData>) => onChange({ ...item, value: patch(value, change) as PlanItem })
  const blocks = item.parts as Entry<IntervalData>[]
  const setBlocks = (parts: Entry<PlanPart>[]) => onChange({ ...item, parts })
  // One of duration, distance or intervals has to stay.
  const only = (field: 'duration_min' | 'distance_km') =>
    blocks.length === 0 && value[field === 'duration_min' ? 'distance_km' : 'duration_min'] === undefined

  return (
    <Sheet title={value.name ?? CARDIO_LABELS[value.modality]} onClose={onClose}>
      <Card className="flex flex-col gap-3 p-4">
        <div className="grid grid-cols-2 gap-2">
          <Field label="Sportart">
            <Select value={value.modality} onChange={(modality) => set({ modality })} options={CARDIO_MODALITIES.map((m) => ({ value: m, label: CARDIO_LABELS[m] }))} />
          </Field>
          <Field label="Name (optional)">
            <TextInput value={value.name} onChange={(name) => set({ name })} />
          </Field>
          <Field label="Dauer (min)">
            <NumberInput value={value.duration_min} min={1} max={600} optional={!only('duration_min')} placeholder="–" onChange={(duration_min) => set({ duration_min })} />
          </Field>
          <Field label="Distanz (km)">
            <NumberInput value={value.distance_km} min={0.1} max={500} optional={!only('distance_km')} placeholder="–" onChange={(distance_km) => set({ distance_km })} />
          </Field>
        </div>
        <IntensityFields value={value.intensity} onChange={(intensity) => set({ intensity })} />
        <div className="grid grid-cols-2 gap-2">
          <Field label="Einlaufen (min)">
            <NumberInput value={value.warmup_min} max={120} optional placeholder="–" onChange={(warmup_min) => set({ warmup_min })} />
          </Field>
          <Field label="Auslaufen (min)">
            <NumberInput value={value.cooldown_min} max={120} optional placeholder="–" onChange={(cooldown_min) => set({ cooldown_min })} />
          </Field>
        </div>
        <Field label="Notiz (optional)">
          <TextInput value={value.notes} onChange={(notes) => set({ notes })} />
        </Field>
      </Card>

      <div className="mt-3 flex flex-col gap-2">
        {blocks.map((b) => {
          const change = (v: Partial<IntervalData>) => setBlocks(blocks.map((x) => (x.uid === b.uid ? { ...x, value: patch(x.value, v) } : x)))
          const removable = blocks.length > 1 || value.duration_min !== undefined || value.distance_km !== undefined
          return (
            <Card key={b.uid} className="flex flex-col gap-3 p-4">
              <div className="flex items-center justify-between gap-3">
                <span className="font-extrabold">Intervalle</span>
                <div className="w-36">
                  <Stepper label="Wiederholungen" value={b.value.repeats} max={50} onChange={(repeats) => change({ repeats })} />
                </div>
              </div>
              <SegmentFields label="Belastung" value={b.value.work} onChange={(work) => change({ work })} />
              {b.value.recover ? (
                <SegmentFields label="Erholung" value={b.value.recover} onChange={(recover) => change({ recover })} onRemove={() => change({ recover: undefined })} />
              ) : (
                <Button size="sm" onClick={() => change({ recover: { duration_sec: 120 } })}>
                  <IconPlus size={16} /> Erholung
                </Button>
              )}
              {removable && (
                <button onClick={() => setBlocks(blocks.filter((x) => x.uid !== b.uid))} className="flex items-center gap-1.5 px-1 text-sm font-bold text-danger">
                  <IconClose size={14} /> Intervalle entfernen
                </button>
              )}
            </Card>
          )
        })}
        <Button onClick={() => setBlocks([...blocks, part({ repeats: 4, work: { duration_sec: 240, intensity: { hr_zone: 4 } }, recover: { duration_sec: 180 } })])}>
          <IconPlus size={18} /> Intervalle
        </Button>
      </div>
      <Footer what="Einheit" onRemove={onRemove} onClose={onClose} />
    </Sheet>
  )
}

function SegmentFields({ label, value, onChange, onRemove }: { label: string; value: SegmentData; onChange: (v: SegmentData) => void; onRemove?: () => void }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <span className="mb-1 block px-1 text-xs font-bold text-muted">{value.duration_sec === undefined ? `${label} (m)` : label}</span>
          {value.duration_sec === undefined ? (
            <NumberInput value={value.distance_m} min={1} max={100000} onChange={(distance_m) => onChange(patch(value, { distance_m }))} />
          ) : (
            <DurationInput value={value.duration_sec} onChange={(duration_sec) => onChange(patch(value, { duration_sec }))} />
          )}
        </div>
        {onRemove && (
          <button onClick={onRemove} aria-label={`${label} entfernen`} className="grid size-12 shrink-0 place-items-center rounded-[14px] text-danger">
            <IconClose size={16} />
          </button>
        )}
      </div>
      <IntensityFields value={value.intensity} onChange={(intensity) => onChange(patch(value, { intensity }))} />
    </div>
  )
}

function IntensityFields({ value = {}, onChange }: { value: IntensityData | undefined; onChange: (v: IntensityData | undefined) => void }) {
  const set = (change: Partial<IntensityData>) => {
    const next = patch(value, change)
    onChange(Object.keys(next).length ? next : undefined)
  }
  // Pace, watts, RPE and texts come from imports: shown, kept, not editable here.
  const rest = formatIntensity({ ...value, hr_zone: undefined, hr_min: undefined, hr_max: undefined })
  return (
    <div>
      <div className="grid grid-cols-3 gap-2">
        <Field label="Pulszone">
          <Select
            value={value.hr_zone === undefined ? '' : String(value.hr_zone)}
            onChange={(z) => set({ hr_zone: z ? Number(z) : undefined })}
            options={[{ value: '', label: '–' }, ...[1, 2, 3, 4, 5].map((z) => ({ value: String(z), label: `Zone ${z}` }))]}
          />
        </Field>
        <Field label="Puls von">
          <NumberInput value={value.hr_min} integer min={40} max={230} optional placeholder="–" onChange={(hr_min) => set({ hr_min })} />
        </Field>
        <Field label="bis">
          <NumberInput value={value.hr_max} integer min={40} max={230} optional placeholder="–" onChange={(hr_max) => set({ hr_max })} />
        </Field>
      </div>
      {rest && <p className="mt-1 px-1 text-xs font-medium text-muted">Außerdem im Plan: {rest}</p>}
    </div>
  )
}
