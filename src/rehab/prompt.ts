import type { z } from 'zod'
import type { PromptExercise } from '../plan/prompt.ts'
import type { RehabPlanData, rehabPlanSchema } from './schema.ts'

/** Made-up plan that shows every section once. Also written to docs/examples/rehab.json. */
export const MOBILITY_EXAMPLE: z.input<typeof rehabPlanSchema> = {
  version: 1,
  aktualisiert: '2026-01-05',
  start: '2026-01-05',
  phase: { nr: 1, name: 'Grundlage', ziel: 'Schulter im Alltag ruhig, leichte Übungen wieder aufbauen', programmStart: '2026-01-05' },
  hinweis: 'Lieber oft und kurz als selten und lang.',
  ampel: {
    gruenMaxSchmerz: 2,
    gelbMaxSchmerz: 4,
    kriterien: { gruen: 'Schmerz 0–2', gelb: 'Schmerz 3–4', rot: 'Schmerz ab 5 oder Stechen' },
    konsequenz: { gruen: 'Weiter nach Plan', gelb: 'Stufe halten, nichts steigern', rot: 'Oberkörper heute weglassen' },
  },
  miniRoutine: {
    dauer: '2 Min',
    zielProTag: 3,
    bws: { name: 'BWS-Streckung über der Stuhllehne', dosierung: '1 × 10', cues: ['Langsam ausatmen'] },
    aktivWechsel: [
      { name: 'Wall Slides', dosierung: '1 × 10' },
      { name: 'Band Pull-Aparts', dosierung: '1 × 15' },
    ],
    hinweis: 'Über den Tag verteilen',
  },
  stabiBlock: {
    dauer: '8 Min',
    proWoche: 3,
    wann: 'Nach dem Training oder abends',
    uebungen: [
      { id: 'aussenrotation-halten', name: 'Außenrotation halten', saetze: 3, halten: '30 s', intensitaet: 'leicht' },
      { id: 'y-raise', name: 'Y-Raise', saetze: 2, wdh: '10–12', cue: 'Schulterblatt nach hinten unten' },
    ],
  },
  hinweiseNachTagestyp: {
    dreh: 'Nur Mini-Routine',
    vortag: 'Kein Oberkörper, kein Stabi-Block',
    motorrad: 'Alle 45 Min kurz lockern',
  },
  wiedereinfuehrung: {
    dosierungsLeiter: ['2 × RIR 4', '2 × RIR 3', '3 × RIR 3', '3 × RIR 2'],
    minRirOberkoerper: 2,
    startgewicht: 'ca. 50 % von früher',
    regelFreischaltung: 'Pro Woche höchstens eine neue Übung, nur bei Grün.',
    regelSteigerung: 'Eine Stufe höher, wenn alle Tage seit der letzten Einheit grün waren.',
    uebungen: [
      { id: 'pushdowns', name: 'Trizepsdrücken am Kabel', geplantZyklus: 2, status: 'gesperrt', stufe: 0, cues: ['Ellbogen am Körper'] },
      { id: 'seitheben', name: 'Seitheben', geplantZyklus: 3, status: 'gesperrt', stufe: 0, cues: ['Nur bis Schulterhöhe'] },
    ],
    spaeter: ['Bankdrücken'],
  },
  pausiert: [{ name: 'Dips', alternative: 'Trizepsdrücken am Kabel', hinweis: 'Zu viel Zug nach vorn' }],
  technikRegeln: ['Schmerzfrei bleiben, Bewegung vor Gewicht'],
  phasenwechsel: { naechste: 'Phase 2: Kraftaufbau', kriterien: ['14 Tage grün'], abbruch: 'Drei rote Tage in einer Woche' },
  warnzeichen: [{ id: 'nachtschmerz', text: 'Starker Schmerz in der Nacht' }],
  zuordnung: [
    { uebung: 'cable-triceps-pushdown', tag: 'wiedereinfuehrung', rehabId: 'pushdowns' },
    { uebung: 'dumbbell-lateral-raise', tag: 'wiedereinfuehrung', rehabId: 'seitheben' },
    { uebung: 'dip', tag: 'pausiert', alternative: 'cable-triceps-pushdown' },
    { uebung: 'leg-press', tag: 'neutral' },
  ],
}

const FORMAT = `## Ausgabeformat

Der fertige Plan ist genau ein JSON-Objekt, ohne Erklärtext davor oder danach. Es gibt keine Wochen und
Trainingstage: Die App zeigt jeden Tag dieselbe Routine und passt sie an den täglichen Check-in an.

Oberste Ebene (Pflicht: version, phase, ampel, miniRoutine, stabiBlock, wiedereinfuehrung):
- "version": ganze Zahl, bei jeder Änderung um 1 höher
- "aktualisiert", "start": Datum "JJJJ-MM-TT"
- "phase": { "nr", "name", "ziel", "programmStart" }. "programmStart" ist ein Montag, ab dort zählt die App Zyklen (1 Zyklus = 1 Woche).
- "hinweis": Text
- "ampel": "gruenMaxSchmerz" und "gelbMaxSchmerz" (Schmerz 0–10, darüber ist Rot), dazu Texte in "kriterien" und "konsequenz" für "gruen", "gelb", "rot"
- "miniRoutine": kurze Routine für jeden Tag. "dauer" (Text), "zielProTag" (Runden pro Tag), "hinweis" (Text) und dazu die Übungen in einer von zwei Formen:
  - "uebungen": beliebig viele feste Übungen, die App zeigt jede als eigenen Punkt. Liste aus "id", "name", "dosierung" (Text, z. B. "2 × 30 s pro Seite"), "cues" (Liste von Texten) und "beiRot" (true = auch an roten Tagen, false = an roten Tagen ausgeblendet). Pro Übung ein Eintrag, nie mehrere Übungen in einem "name".
    Beispiel: { "id": "wall-slides", "name": "Wall Slides", "dosierung": "1 × 10", "cues": ["Rippen unten lassen"], "beiRot": false }
  - ohne "uebungen": "bws" = feste erste Übung ("name", "dosierung", "cues"), "aktivWechsel" = Liste aus "name" und "dosierung", davon ist jede Runde eine andere dran
  Ist "uebungen" vorhanden und nicht leer, zeigt die App "bws" und "aktivWechsel" nicht an. "bws" ist nur ohne "uebungen" Pflicht.
- "stabiBlock": "proWoche" und "uebungen" mit "id", "name", "saetze" und entweder "wdh" (Text, z. B. "10–12") oder "halten" (z. B. "30 s"), optional "intensitaet" und "cue"
- "hinweiseNachTagestyp": Texte für "dreh" (Drehtag), "vortag" (Tag davor), "motorrad"
- "wiedereinfuehrung": Kraftübungen, die schrittweise zurückkommen
  - "dosierungsLeiter": Stufen, jede genau in der Form "2 × RIR 4"
  - "minRirOberkoerper": Zahl, darunter geht keine Oberkörperübung
  - "uebungen": "id", "name", "geplantZyklus" (frühester Zyklus), "status" ("gesperrt" | "aktiv" | "abgeschlossen"), "stufe" (0 = erste Stufe der Leiter), "cues", optional "fruehererGewichtKg"
  - "spaeter": Namen von Übungen für eine spätere Phase
- "pausiert": Liste aus "name", "alternative", "hinweis"
- "technikRegeln": Liste von Texten
- "phasenwechsel": "naechste", "kriterien" (Liste), "abbruch"
- "warnzeichen": Liste aus "id" und "text"
- "zuordnung": verbindet Kraftübungen aus dem Strength-Plan mit der Reha: "uebung" (ID oder Name aus der Übungsliste), "tag", optional "rehabId" (eine "id" aus "wiedereinfuehrung" oder "stabiBlock"), "alternative" (ID oder Name aus der Übungsliste), "cues"
  - "tag": "neutral" (belastet die Schulter nicht), "stabi", "sicher" (Oberkörper, erlaubt), "wiedereinfuehrung", "pausiert"`

/**
 * Prompt for the Mobility tab. With a current plan the AI edits that plan (pass it with the ladder
 * state written back, see planWithLadder), without one it writes a first plan after the example.
 */
export function buildMobilityPrompt(
  current: RehabPlanData | null,
  exercises: PromptExercise[],
  wishes = '[Hier deine Wünsche eintragen]',
) {
  const rules = current
    ? `- Geh von meinem aktuellen Plan unten aus und ändere nur, was meine Wünsche verlangen.
- Gib immer den kompletten Plan zurück, auch die unveränderten Teile.
- Lass jede "id" unverändert, sonst passen meine bisherigen Einträge nicht mehr dazu.
- "status" und "stufe" sind mein aktueller Stand. Ändere sie nur, wenn ich es wünsche.`
    : `- Frag nach, bevor du den Plan schreibst, wenn dir wichtige Angaben zu Beschwerden oder ärztlichen Vorgaben fehlen.
- "id" ist kurz, klein geschrieben, ohne Leerzeichen und im Plan eindeutig.`
  return `${current ? 'Überarbeite meinen Mobility-Plan' : 'Erstelle mir einen Mobility-Plan'} als JSON für meine Trainings-App.

## Meine Wünsche

${wishes}

## Wichtig

${rules}
- Halte dich exakt an das Format unten, keine Kommentare im JSON.

${FORMAT}

${current ? '## Mein aktueller Plan' : '## Beispiel (erfunden, nur für den Aufbau)'}

${JSON.stringify(current ?? MOBILITY_EXAMPLE, null, 2)}

## Übungsliste (für "zuordnung")

${exercises.map((e) => `- ${e.name} (${e.id})`).join('\n')}
`
}
