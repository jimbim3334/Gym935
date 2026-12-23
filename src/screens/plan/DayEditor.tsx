import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../../db/db.ts'
import type { Exercise } from '../../db/types.ts'
import { fromItemDraft, itemDraft, move, tidySupersets, toggleSuperset, type DayDraft, type ItemDraft, type PlanItem } from '../../plan/edit.ts'
import { CARDIO_LABELS, formatCardio, summarizeSets } from '../../plan/format.ts'
import type { CardioItemData, ExerciseItemData, PlanType } from '../../plan/schema.ts'
import { IconChevronDown, IconPlus } from '../../ui/icons.tsx'
import { cx, TYPE_STYLES } from '../../ui/style.ts'
import { Button, Card, Pill, SectionTitle } from '../../ui/ui.tsx'
import { SwapSheet } from '../SwapSheet.tsx'
import { Field, TextInput } from './fields.tsx'
import { CardioSheet, ExerciseSheet } from './ItemSheet.tsx'

const newExercise = (e: Exercise): ExerciseItemData => ({
  exercise: e.name,
  exercise_id: e.id,
  rest_seconds: e.mechanic === 'compound' ? 150 : 90,
  sets: [{ count: 3, type: 'working', reps: '8-12', rir: 2 }],
})

const newCardio = (): CardioItemData => ({ modality: 'run', duration_min: 30, intensity: { hr_zone: 2 } })

/** Name, notes and exercises of one training day. Holds no data itself, the caller saves the draft. */
export function DayEditor({ type, draft, onChange }: { type: PlanType; draft: DayDraft; onChange: (d: DayDraft) => void }) {
  const [open, setOpen] = useState<string | null>(null)
  /** Exercise picker: for a new entry or to replace one. */
  const [picking, setPicking] = useState<'new' | string | null>(null)
  const items = draft.items
  const index = items.findIndex((i) => i.uid === open)
  const current = items[index]
  const cardio = type === 'cardio'
  const setItems = (next: ItemDraft[]) => onChange({ ...draft, items: cardio ? next : tidySupersets(next) })
  const setItem = (item: ItemDraft) => onChange({ ...draft, items: items.map((i) => (i.uid === item.uid ? item : i)) })
  const nameOf = (i: ItemDraft) => {
    if (cardio) return (i.value as CardioItemData).name ?? CARDIO_LABELS[(i.value as CardioItemData).modality]
    return (i.value as ExerciseItemData).exercise ?? (i.value as ExerciseItemData).exercise_id ?? 'Übung'
  }
  const replaceId = picking && picking !== 'new' ? ((items.find((i) => i.uid === picking)?.value as ExerciseItemData | undefined)?.exercise_id ?? null) : null
  const replacing = useLiveQuery(async () => (replaceId ? ((await db.exercises.get(replaceId)) ?? null) : null), [replaceId])

  function pick(e: Exercise) {
    if (picking === 'new') {
      const added = itemDraft(newExercise(e), null)
      setItems([...items, added])
      setOpen(added.uid)
    } else {
      const item = items.find((i) => i.uid === picking)
      if (item) setItem({ ...item, value: { ...item.value, exercise: e.name, exercise_id: e.id } as PlanItem })
    }
    setPicking(null)
  }

  const supersetOf = (i: number) => {
    if (cardio || i + 1 >= items.length) return null
    const label = (n: number) => (items[n].value as ExerciseItemData).superset
    return { linked: !!label(i) && label(i) === label(i + 1), next: nameOf(items[i + 1]), toggle: () => onChange({ ...draft, items: toggleSuperset(items, i) }) }
  }

  return (
    <>
      <Card className="flex flex-col gap-3 p-4">
        <Field label="Name des Tages">
          <TextInput value={draft.name} maxLength={60} placeholder={cardio ? 'z. B. Lockerer Lauf' : 'z. B. Oberkörper A'} onChange={(name) => onChange({ ...draft, name: name ?? '' })} />
        </Field>
        <Field label="Notiz (optional)">
          <TextInput value={draft.notes} onChange={(notes) => onChange({ ...draft, notes })} />
        </Field>
      </Card>

      <SectionTitle>{cardio ? 'Einheiten' : 'Übungen'}</SectionTitle>
      <div className="flex flex-col gap-2">
        {items.map((item, i) => {
          const full = fromItemDraft(item, type)
          const superset = (item.value as ExerciseItemData).superset
          return (
            <div key={item.uid} className="flex items-center gap-1 rounded-[20px] bg-surface py-2 pr-2 pl-4">
              <button onClick={() => setOpen(item.uid)} className="min-w-0 flex-1 py-1 text-left">
                <span className="flex items-center gap-2">
                  <span className="truncate font-bold">{nameOf(item)}</span>
                  {!cardio && superset && <Pill className={cx('shrink-0', TYPE_STYLES[type].soft, TYPE_STYLES[type].text)}>Supersatz {superset}</Pill>}
                </span>
                <span className="block truncate text-sm font-medium text-muted tabular">
                  {cardio ? formatCardio(full as CardioItemData).join(' · ') : summarizeSets(full as ExerciseItemData)}
                </span>
              </button>
              <MoveButtons name={nameOf(item)} first={i === 0} last={i === items.length - 1} onMove={(by) => setItems(move(items, i, by))} />
            </div>
          )
        })}
        {items.length === 0 && <p className="py-3 text-center text-[15px] text-muted">Noch nichts geplant.</p>}
        <Button
          onClick={() => {
            if (!cardio) return setPicking('new')
            const added = itemDraft(newCardio(), null)
            setItems([...items, added])
            setOpen(added.uid)
          }}
        >
          <IconPlus size={18} /> {cardio ? 'Einheit hinzufügen' : 'Übung hinzufügen'}
        </Button>
      </div>

      {picking && (picking === 'new' || replacing !== undefined) && (
        <SwapSheet
          key={replaceId ?? 'new'}
          title={picking === 'new' ? 'Übung hinzufügen' : 'Übung tauschen'}
          current={picking === 'new' ? null : (replacing ?? null)}
          plannedId={null}
          createKind={type === 'rehab' ? 'rehab' : 'strength'}
          onPick={pick}
          onClose={() => setPicking(null)}
        />
      )}
      {!picking && current && cardio && (
        <CardioSheet
          item={current}
          onChange={setItem}
          onClose={() => setOpen(null)}
          onRemove={() => {
            setOpen(null)
            setItems(items.filter((i) => i.uid !== current.uid))
          }}
        />
      )}
      {!picking && current && !cardio && (
        <ExerciseSheet
          item={current}
          superset={supersetOf(index)}
          onChange={setItem}
          onSwap={() => setPicking(current.uid)}
          onClose={() => setOpen(null)}
          onRemove={() => {
            setOpen(null)
            setItems(items.filter((i) => i.uid !== current.uid))
          }}
        />
      )}
    </>
  )
}

export function MoveButtons({ name, first, last, onMove }: { name: string; first: boolean; last: boolean; onMove: (by: -1 | 1) => void }) {
  const button = 'grid size-10 shrink-0 place-items-center rounded-full text-muted disabled:opacity-25'
  return (
    <>
      <button aria-label={`${name} nach oben`} disabled={first} onClick={() => onMove(-1)} className={button}>
        <IconChevronDown size={18} className="rotate-180" />
      </button>
      <button aria-label={`${name} nach unten`} disabled={last} onClick={() => onMove(1)} className={button}>
        <IconChevronDown size={18} />
      </button>
    </>
  )
}
