import { EQUIPMENT, EQUIPMENT_LABELS, MUSCLE_LABELS, MUSCLES, type Muscle } from '../catalog/muscles.ts'
import type { ExerciseDefinitionData } from '../plan/schema.ts'
import { cx } from './style.ts'
import { Segmented } from './ui.tsx'

function MuscleChips({ value, onChange }: { value: Muscle[]; onChange: (v: Muscle[]) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {MUSCLES.map((m) => {
        const on = value.includes(m)
        return (
          <button
            key={m}
            onClick={() => onChange(on ? value.filter((x) => x !== m) : [...value, m])}
            className={cx('min-h-9 rounded-full px-3.5 text-sm font-bold', on ? 'bg-accent text-accent-fg' : 'bg-surface text-fg')}
          >
            {MUSCLE_LABELS[m]}
          </button>
        )
      })}
    </div>
  )
}

/** Name, equipment and muscles of a new exercise. */
export function DefinitionForm({ value, onChange }: { value: ExerciseDefinitionData; onChange: (v: ExerciseDefinitionData) => void }) {
  return (
    <div className="space-y-4 rounded-[18px] bg-surface-2 p-3.5">
      <label className="block">
        <span className="mb-1 block text-sm text-muted">Name</span>
        <input
          value={value.name}
          onChange={(e) => onChange({ ...value, name: e.target.value })}
          className="min-h-11 w-full rounded-[14px] bg-surface px-3 font-medium"
        />
      </label>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-sm text-muted">Equipment</span>
          <select
            value={value.equipment}
            onChange={(e) => onChange({ ...value, equipment: e.target.value as ExerciseDefinitionData['equipment'] })}
            className="min-h-11 w-full rounded-[14px] bg-surface px-3 font-medium"
          >
            {EQUIPMENT.map((e) => (
              <option key={e} value={e}>
                {EQUIPMENT_LABELS[e]}
              </option>
            ))}
          </select>
        </label>
        <div>
          <span className="mb-1 block text-sm text-muted">Art</span>
          <Segmented
            value={value.mechanic}
            onChange={(mechanic) => onChange({ ...value, mechanic })}
            options={[
              { value: 'compound', label: 'Grundübung' },
              { value: 'isolation', label: 'Isolation' },
            ]}
          />
        </div>
      </div>
      <div>
        <span className="mb-1.5 block text-sm text-muted">Hauptmuskeln (mindestens einer)</span>
        <MuscleChips value={value.primary_muscles} onChange={(primary_muscles) => onChange({ ...value, primary_muscles })} />
      </div>
      <details>
        <summary className="cursor-pointer text-sm text-muted">Nebenmuskeln ({value.secondary_muscles.length})</summary>
        <div className="mt-2">
          <MuscleChips value={value.secondary_muscles} onChange={(secondary_muscles) => onChange({ ...value, secondary_muscles })} />
        </div>
      </details>
    </div>
  )
}
