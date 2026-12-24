# Training

Persönliche Workout-App als PWA: Pläne werden von einer KI als JSON erzeugt und importiert. Geloggt wird auf dem
iPhone, ausgewertet am Mac. Die Daten liegen lokal (IndexedDB) und werden nach der Anmeldung
über Supabase zwischen den Geräten abgeglichen.

## Entwicklung

```bash
npm install
npm run dev      # http://localhost:5173
npm test         # Unit-Tests (Plan-Format, Abgleich, Import, Backup)
npm run build    # Typecheck + Produktions-Build inkl. Service Worker
npm run docs     # Schema, Prompt-Vorlagen und Mobility-Beispiel in docs/ neu erzeugen
npm run icons    # PWA-Icons aus public/favicon.svg erzeugen
```

## Plan-Format

- [docs/PLAN_FORMAT.md](docs/PLAN_FORMAT.md): Beschreibung mit vollständigem Beispiel
- [docs/plan-schema.json](docs/plan-schema.json): JSON Schema (generiert aus `src/plan/schema.ts`)
- [docs/PLAN_PROMPT.md](docs/PLAN_PROMPT.md): Prompt-Vorlagen für Kraft, Cardio und Reha
- [docs/examples/](docs/examples): Beispielpläne, die auch in den Tests geprüft werden

## Aufbau

| Ordner | Inhalt |
|---|---|
| `src/plan/` | Format (zod), Validierung mit deutschen Fehlermeldungen, Übungsabgleich, Import, Prompt |
| `src/db/` | Dexie-Schema, Seed, Schreibzugriffe mit `updated_at` und Sync-Queue |
| `src/catalog/` | Muskeln, Equipment, Startkatalog (~125 Übungen, englisch mit deutschen Aliasen) |
| `src/backup/` | Export/Import als JSON, Zusammenführen nach Last-Write-Wins |
| `src/plan/edit.ts`, `src/screens/plan/` | Plan-Editor: Tage und Wochen ändern, Änderungen auf andere Wochen übertragen |
| `src/sync/` | Abgleich mit Supabase: Engine (mit Tests gegen echtes Postgres), Anmeldung, Hintergrund-Sync |
| `src/session/` | Training starten/beenden, Sätze loggen, Wochenfortschritt, Pausentimer |
| `src/progress/` | Gewichtsempfehlung (Hybrid-Progression, e1RM, Anpassung nach RIR) und Schutz vor zu großen Sprüngen (`guard.ts`: ab 5 % pro Woche Hinweis, ab 10 % Warnung) |
| `src/screens/`, `src/ui/` | Oberfläche |

## Datenmodell

Alle synchronisierten Tabellen haben `id` (UUID bzw. stabile Slugs für Katalogübungen), `created_at`, `updated_at`,
`deleted_at` (Soft Delete). Plan und Historie sind getrennt: Trainings speichern Planversion
und Zielwerte als Snapshot.

- `exercises`, `exercise_aliases`: Katalog und gemerkte Namenszuordnungen
- `plans`: importierte Pläne (`type` = strength/cardio/rehab, `version`, `is_active`, `current_week`, `data`)
- `sessions`, `session_items`, `set_logs`: geloggte Trainings. Jede Übung speichert die Planvorgabe als Kopie, damit spätere Re-Importe den Verlauf nicht verändern.
- `sync_queue`: lokale Änderungen, die noch hochgeladen werden müssen

## Sync einrichten (Supabase)

1. SQL Editor: Inhalt von [supabase/schema.sql](supabase/schema.sql) einfügen und ausführen.
2. Authentication → Users → „Add user → Create new user“: E-Mail und Passwort, „Auto Confirm User“ anhaken.
3. Authentication → Sign In / Providers: „Allow new users to sign up“ ausschalten, damit niemand sonst ein Konto anlegt.
4. Optional für „Code per E-Mail“: Authentication → Emails → Vorlage „Magic Link“ muss `{{ .Token }}` enthalten.

URL und öffentlicher Key stehen in `src/sync/client.ts` (für Tests überschreibbar mit `VITE_SUPABASE_URL` und
`VITE_SUPABASE_KEY` in `.env.local`). Der Key darf öffentlich sein: Ohne Anmeldung gibt die Datenbank nichts heraus,
und angemeldet sieht jeder nur eigene Zeilen. Einen `service_role`- oder Secret-Key nie eintragen.

Es gibt nur eine Server-Tabelle (`sync_rows`) mit den lokalen Zeilen als JSON. Bei gleichzeitigen Änderungen gewinnt
die neuere.

## Deployment (Vercel)

1. GitHub-Repo anlegen und diesen Ordner pushen.
2. Auf vercel.com „Add New → Project“ wählen, das Repo importieren. Framework „Vite“ wird erkannt, `vercel.json` ist dabei.
3. Die App auf dem iPhone in Safari öffnen → Teilen → „Zum Home-Bildschirm“.

Bleib bei einer festen Domain (z. B. `dein-projekt.vercel.app`). Die Daten hängen am Origin, und Preview-URLs haben
jeweils eigenen, leeren Speicher.
