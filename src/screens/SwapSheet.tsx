import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { EQUIPMENT_LABELS, MUSCLE_LABELS } from '../catalog/muscles.ts'
import { db } from '../db/db.ts'
import { alive } from '../db/mutate.ts'
import type { Exercise } from '../db/types.ts'
import { normalizeName } from '../lib/text.ts'
import { createExercise } from '../plan/importPlan.ts'
import type { ExerciseDefinitionData } from '../plan/schema.ts'
import { DefinitionForm } from '../ui/DefinitionForm.tsx'
import { IconPlus } from '../ui/icons.tsx'
import { cx } from '../ui/style.ts'
import { Button, fieldClass, Sheet } from '../ui/ui.tsx'

/** Pick an exercise. With a current one it is a swap: without a query, exercises for the same muscles come first. */
export function SwapSheet({
  current,
  plannedId,
  title = 'Übung tauschen',
  createKind,
  onPick,
  onClose,
}: {
  current: Exercise | null
  plannedId: string | null
  title?: string
  /** Allows adding an exercise that is not in the catalog yet. */
  createKind?: Exercise['kind']
  onPick: (exercise: Exercise) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const [creating, setCreating] = useState<ExerciseDefinitionData | null>(null)
  const data = useLiveQuery(async () => {
    const [exercises, aliases] = await Promise.all([db.exercises.toArray(), db.exercise_aliases.toArray()])
    const names = new Map<string, string[]>()
    for (const a of alive(aliases)) names.set(a.exercise_id, [...(names.get(a.exercise_id) ?? []), a.alias_norm])
    return alive(exercises)
      .filter((e) => e.kind === current?.kind || !current)
      .map((e) => ({ e, aliases: names.get(e.id) ?? [] }))
  }, [current?.kind])

  const q = normalizeName(query)
  const muscles = new Set(current?.primary_muscles ?? [])
  const overlap = (e: Exercise) => e.primary_muscles.filter((m) => muscles.has(m)).length
  const list = (data ?? [])
    .filter(({ e, aliases }) => {
      if (e.id === current?.id) return false
      if (!q) return !current || overlap(e) > 0
      return normalizeName(e.name).includes(q) || aliases.some((a) => a.includes(q))
    })
    .sort((a, b) => overlap(b.e) - overlap(a.e) || a.e.name.localeCompare(b.e.name))
    .slice(0, current ? 60 : 300)
  const planned = plannedId && plannedId !== current?.id ? data?.find((d) => d.e.id === plannedId)?.e : undefined

  if (creating && createKind) {
    const ready = creating.name.trim().length > 0 && creating.primary_muscles.length > 0
    return (
      <Sheet title="Neue Übung" onClose={onClose}>
        <DefinitionForm value={creating} onChange={setCreating} />
        <Button variant="primary" size="lg" className="mt-3 w-full" disabled={!ready} onClick={async () => onPick(await createExercise(db, creating, createKind))}>
          Anlegen und übernehmen
        </Button>
        <Button className="mt-2 w-full" onClick={() => setCreating(null)}>
          Zurück zur Suche
        </Button>
      </Sheet>
    )
  }

  return (
    <Sheet title={title} onClose={onClose}>
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Übung suchen"
        className={`${fieldClass} mb-3 min-h-12`}
      />
      {!q && current && <p className="mb-2 px-1 text-sm font-semibold text-muted">Gleiche Muskeln wie {current.name}</p>}
      <div className="flex flex-col gap-1.5">
        {planned && <Option exercise={planned} hint="Laut Plan" onPick={onPick} />}
        {list.map(({ e }) => (
          <Option key={e.id} exercise={e} onPick={onPick} />
        ))}
        {list.length === 0 && <p className="px-1 py-6 text-center text-muted">Keine Treffer</p>}
      </div>
      {createKind && (
        <Button
          className="mt-3 w-full"
          onClick={() => setCreating({ name: query.trim(), primary_muscles: [], secondary_muscles: [], equipment: 'machine', mechanic: 'isolation' })}
        >
          <IconPlus size={18} /> Neue Übung anlegen
        </Button>
      )}
    </Sheet>
  )
}

function Option({ exercise, hint, onPick }: { exercise: Exercise; hint?: string; onPick: (e: Exercise) => void }) {
  return (
    <button
      onClick={() => onPick(exercise)}
      className={cx('flex min-h-14 w-full flex-col items-start rounded-[18px] bg-surface px-4 py-2.5 text-left transition active:scale-[0.99]')}
    >
      <span className="font-bold">
        {exercise.name}
        {hint && <span className="ml-2 text-xs font-bold text-muted">{hint}</span>}
      </span>
      <span className="text-sm font-medium text-muted">
        {exercise.primary_muscles.map((m) => MUSCLE_LABELS[m]).join(', ')} · {EQUIPMENT_LABELS[exercise.equipment]}
      </span>
    </button>
  )
}
