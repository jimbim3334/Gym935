import 'fake-indexeddb/auto'
import { expect, it } from 'vitest'
import { TrainingDB } from '../db/db.ts'
import { ensureSeed } from '../db/seed.ts'
import { resolveZuordnung } from './zuordnung.ts'

it('resolves tags by catalog id, name and alias; reports unknown names', async () => {
  const db = new TrainingDB(`test-${Math.random()}`)
  await ensureSeed(db)
  const { tags, unresolved } = resolveZuordnung(
    {
      zuordnung: [
        { uebung: 'EZ-Bar Curl', tag: 'wiedereinfuehrung', rehabId: 'ez-curls', alternative: 'Pin-Loaded Machine Preacher Curl' },
        { uebung: 'reverse-pec-deck', tag: 'sicher' },
        { uebung: 'Hammer Curls', tag: 'pausiert', alternative: 'Scottcurls Maschine' },
        { uebung: 'Gibt es nicht', tag: 'neutral' },
      ],
    },
    await db.exercises.toArray(),
    await db.exercise_aliases.toArray(),
  )
  expect(tags.get('ez-bar-curl')).toMatchObject({ tag: 'wiedereinfuehrung', rehabId: 'ez-curls', alternativeId: 'pin-loaded-machine-preacher-curl' })
  expect(tags.get('reverse-pec-deck')?.tag).toBe('sicher')
  expect(tags.get('standing-dumbbell-hammer-curl')).toMatchObject({ tag: 'pausiert', alternativeId: 'pin-loaded-machine-preacher-curl' })
  expect(unresolved).toEqual(['Gibt es nicht'])
})
