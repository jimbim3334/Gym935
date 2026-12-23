import { useLiveQuery } from 'dexie-react-hooks'
import { useState, type FormEvent, type ReactNode } from 'react'
import { db } from '../db/db.ts'
import { syncNow, useSyncState } from '../sync/auto.ts'
import { errorText, supabase } from '../sync/client.ts'
import { getLink, linkAccount } from '../sync/engine.ts'
import { cx } from '../ui/style.ts'
import { Button, Card, fieldClass, Notice, Page } from '../ui/ui.tsx'

export function SyncScreen() {
  const { user } = useSyncState()
  return (
    <Page title="Konto & Sync" back="/mehr">
      {user === undefined ? null : user ? <Account email={user.email} userId={user.id} /> : <SignIn />}
    </Page>
  )
}

function SignIn() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [mode, setMode] = useState<'password' | 'code'>('password')
  const [codeSent, setCodeSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const mail = email.trim()
      if (mode === 'password') {
        const res = await supabase.auth.signInWithPassword({ email: mail, password })
        if (res.error) throw res.error
      } else if (!codeSent) {
        const res = await supabase.auth.signInWithOtp({ email: mail, options: { shouldCreateUser: false } })
        if (res.error) throw res.error
        setCodeSent(true)
      } else {
        const res = await supabase.auth.verifyOtp({ email: mail, token: code.trim(), type: 'email' })
        if (res.error) throw res.error
      }
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  const switchMode = () => {
    setMode(mode === 'password' ? 'code' : 'password')
    setCodeSent(false)
    setCode('')
    setError(null)
  }

  const ready = email.includes('@') && (mode === 'password' ? password.length > 0 : !codeSent || code.trim().length >= 6)

  return (
    <>
      <Card className="p-4">
        <h2 className="text-lg font-extrabold">Anmelden</h2>
        <p className="mt-1 text-[15px] text-muted">
          Danach sind deine Daten auf allen Geräten gleich. Was schon auf diesem Gerät liegt, wird übernommen.
        </p>
        <form onSubmit={submit} className="mt-4 flex flex-col gap-3">
          <Field label="E-Mail">
            <input
              type="email"
              name="email"
              autoComplete="username"
              autoCapitalize="none"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value)
                setCodeSent(false)
              }}
              className={cx(fieldClass, 'h-12 bg-surface-2')}
            />
          </Field>
          {mode === 'password' && (
            <Field label="Passwort">
              <input
                type="password"
                name="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={cx(fieldClass, 'h-12 bg-surface-2')}
              />
            </Field>
          )}
          {mode === 'code' && codeSent && (
            <Field label="Code aus der E-Mail">
              <input
                inputMode="numeric"
                autoComplete="one-time-code"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                className={cx(fieldClass, 'h-12 bg-surface-2 tabular')}
              />
            </Field>
          )}
          {error && <Notice tone="error">{error}</Notice>}
          <Button type="submit" variant="primary" size="lg" className="w-full" disabled={!ready || busy}>
            {mode === 'code' && !codeSent ? 'Code senden' : 'Anmelden'}
          </Button>
        </form>
        <button onClick={switchMode} className="mt-3 w-full py-2 text-sm font-bold text-muted underline underline-offset-2">
          {mode === 'password' ? 'Passwort vergessen? Code per E-Mail' : 'Mit Passwort anmelden'}
        </button>
      </Card>
      <p className="mt-4 px-1 text-sm text-muted">Ohne Anmeldung funktioniert alles wie bisher, nur eben auf diesem einen Gerät.</p>
    </>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block px-1 text-sm font-bold text-muted">{label}</span>
      {children}
    </label>
  )
}

const formatWhen = (iso: string) => new Date(iso).toLocaleString('de-DE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

function Account({ email, userId }: { email: string; userId: string }) {
  const { busy, error, mismatch } = useSyncState()
  const info = useLiveQuery(async () => {
    const queue = await db.sync_queue.toArray()
    return { last: (await getLink(db))?.last_sync ?? null, pending: new Set(queue.map((q) => `${q.table}|${q.row_id}`)).size }
  }, [])

  return (
    <Card className="p-4">
      <p className="text-sm font-bold text-muted">Angemeldet als</p>
      <p className="truncate text-lg font-extrabold">{email}</p>
      {info && !mismatch && (
        <p className="mt-2 text-[15px] text-muted" role="status">
          {busy ? 'Synchronisiert …' : info.last ? `Zuletzt synchronisiert: ${formatWhen(info.last)}` : 'Noch nicht synchronisiert'}
          {!busy && info.pending > 0 && ` · ${info.pending} ${info.pending === 1 ? 'Änderung wartet' : 'Änderungen warten'}`}
        </p>
      )}
      {error && (
        <div className="mt-3">
          <Notice tone={mismatch ? 'warn' : 'error'} title={mismatch ? 'Anderes Konto' : undefined}>
            <p>{error}</p>
            {mismatch && (
              <>
                <p className="mt-1">
                  Melde dich ab und mit dem bisherigen Konto an. Oder verbinde das Gerät neu: Dann werden die Daten hier mit denen von {email}{' '}
                  zusammengeführt.
                </p>
                <Button
                  className="mt-3 w-full"
                  onClick={async () => {
                    await linkAccount(db, userId)
                    await syncNow()
                  }}
                >
                  Zusammenführen
                </Button>
              </>
            )}
          </Notice>
        </div>
      )}
      {!mismatch && (
        <Button variant="primary" size="lg" className="mt-4 w-full" disabled={busy} onClick={() => void syncNow()}>
          Jetzt synchronisieren
        </Button>
      )}
      <Button className="mt-2 w-full" onClick={() => void supabase.auth.signOut({ scope: 'local' })}>
        Abmelden
      </Button>
      <p className="mt-3 px-1 text-sm text-muted">
        Läuft automatisch im Hintergrund. Beim Abmelden bleiben die Daten auf diesem Gerät.
      </p>
    </Card>
  )
}
