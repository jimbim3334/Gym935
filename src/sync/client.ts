import { createClient } from '@supabase/supabase-js'
import type { PulledRow, Remote } from './engine.ts'

/**
 * The publishable key is meant for the browser and ends up in every build anyway. Access is
 * controlled by sign-in and the row-level security rules in supabase/schema.sql.
 * Never put a secret or service_role key here.
 */
const URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? 'https://grzghcmekbfijavehnah.supabase.co'
const KEY = (import.meta.env.VITE_SUPABASE_KEY as string | undefined) ?? 'sb_publishable_sIU_0X2q_e3rK00yj2g0ng_n5AP7wj4'

export const supabase = createClient(URL, KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'training-auth' },
})

export const remote: Remote = {
  async pull(after, limit) {
    const { data, error } = await supabase.from('sync_rows').select('tbl,id,data,seq').gt('seq', after).order('seq').limit(limit)
    if (error) throw error
    return data as PulledRow[]
  },
  async push(rows) {
    const { error } = await supabase.rpc('push_rows', { rows })
    if (error) throw error
  },
}

/** Short German message for sign-in and sync errors. */
export function errorText(e: unknown): string {
  const { code, message = String(e), name } = (e ?? {}) as { code?: string; message?: string; name?: string }
  if (code === 'PGRST205' || code === 'PGRST202') return 'Die Datenbank ist noch nicht eingerichtet: supabase/schema.sql im SQL Editor ausführen.'
  if (code === 'invalid_credentials') return 'E-Mail oder Passwort stimmt nicht.'
  if (code === 'email_not_confirmed') return 'Diese E-Mail-Adresse ist noch nicht bestätigt.'
  if (code === 'otp_expired') return 'Der Code ist falsch oder abgelaufen.'
  if (code === 'otp_disabled' || code === 'signup_disabled') return 'Für diese E-Mail-Adresse gibt es kein Konto.'
  if (code?.startsWith('over_')) return 'Zu viele Versuche. Bitte später noch einmal probieren.'
  if (name === 'AuthRetryableFetchError' || /failed to fetch|load failed|networkerror/i.test(message)) return 'Keine Verbindung zum Server.'
  return message
}
