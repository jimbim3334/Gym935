import { liveQuery } from 'dexie'
import { useSyncExternalStore } from 'react'
import { db } from '../db/db.ts'
import { errorText, remote, supabase } from './client.ts'
import { AccountMismatchError, syncOnce } from './engine.ts'

/**
 * Runs the sync in the background: after sign-in, shortly after every local change, when the app
 * comes to the front or back online, and once a minute while it is visible. Never blocks logging.
 */

export interface SyncState {
  /** undefined until the stored sign-in was read. */
  user: { id: string; email: string } | null | undefined
  busy: boolean
  error: string | null
  mismatch: boolean
}

let state: SyncState = { user: undefined, busy: false, error: null, mismatch: false }
const listeners = new Set<() => void>()
const set = (patch: Partial<SyncState>) => {
  state = { ...state, ...patch }
  for (const l of listeners) l()
}

export const useSyncState = () =>
  useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => state,
  )

const CHANGE_DELAY = 3000
const INTERVAL = 60_000

let running: Promise<void> | null = null
let again = false

/** Starts a sync, or repeats the running one once it is done. */
export function syncNow(): Promise<void> {
  if (running) {
    again = true
    return running
  }
  running = run().finally(() => {
    running = null
    if (again) {
      again = false
      void syncNow()
    }
  })
  return running
}

async function run() {
  const user = state.user
  if (!user) return
  if (!navigator.onLine) return set({ error: 'Offline. Änderungen werden nachgeholt, sobald du wieder Verbindung hast.' })
  set({ busy: true })
  try {
    // One tab at a time; the others see the result through IndexedDB.
    const task = () => syncOnce(db, remote, user.id)
    await (navigator.locks ? navigator.locks.request('training-sync', task) : task())
    set({ busy: false, error: null, mismatch: false })
  } catch (e) {
    set({ busy: false, error: errorText(e), mismatch: e instanceof AccountMismatchError })
  }
}

let started = false

export function startAutoSync() {
  if (started) return
  started = true

  supabase.auth.onAuthStateChange((_event, session) => {
    const next = session?.user ? { id: session.user.id, email: session.user.email ?? '' } : null
    const changed = next?.id !== state.user?.id
    if (changed || state.user === undefined) set({ user: next, error: null, mismatch: false })
    // Deferred: Supabase calls inside this callback would deadlock.
    if (changed && next) setTimeout(() => void syncNow(), 0)
  })

  let timer: number | undefined
  liveQuery(() => db.sync_queue.count()).subscribe({
    next: (n) => {
      window.clearTimeout(timer)
      if (n > 0 && state.user) timer = window.setTimeout(() => void syncNow(), CHANGE_DELAY)
    },
  })

  const ifVisible = () => document.visibilityState === 'visible' && void syncNow()
  document.addEventListener('visibilitychange', ifVisible)
  window.addEventListener('online', ifVisible)
  window.setInterval(ifVisible, INTERVAL)
}
