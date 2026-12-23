import { PlanEditError } from '../../plan/edit.ts'
import { Button, Notice } from '../../ui/ui.tsx'

export function EditErrors({ error }: { error: unknown }) {
  if (!error) return null
  const messages = error instanceof PlanEditError ? error.messages : [{ where: '', message: error instanceof Error ? error.message : String(error) }]
  return (
    <div className="mt-4" role="alert">
      <Notice tone="error" title="Nicht gespeichert">
        <ul className="space-y-1.5">
          {messages.slice(0, 5).map((m, i) => (
            <li key={i}>
              {m.where && <span className="block text-xs font-medium text-muted">{m.where}</span>}
              {m.message}
            </li>
          ))}
        </ul>
      </Notice>
    </div>
  )
}

export function SaveBar({ label = 'Speichern', disabled, onSave }: { label?: string; disabled: boolean; onSave: () => void }) {
  return (
    <div className="pb-safe fixed inset-x-0 bottom-0 z-30 bg-bg/85 px-4 pt-3 backdrop-blur-xl">
      <div className="mx-auto max-w-2xl pb-3">
        <Button variant="primary" size="lg" className="w-full" disabled={disabled} onClick={onSave}>
          {label}
        </Button>
      </div>
    </div>
  )
}
