import { z } from 'zod'

/**
 * Rehab plan as written by the rehab chat (same structure as `plan` in the seed file).
 * Objects are loose: keys the app does not know yet are kept, so an export → Claude → import
 * round trip never loses information. Only what the app reads is validated.
 */

const text = z.string()
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Datum im Format JJJJ-MM-TT erwartet')
const optText = z.string().nullish()

export const SHOULDER_TAGS = ['neutral', 'stabi', 'sicher', 'wiedereinfuehrung', 'pausiert'] as const
export type ShoulderTag = (typeof SHOULDER_TAGS)[number]

export const LADDER_STATUS = ['gesperrt', 'aktiv', 'abgeschlossen'] as const
export type LadderStatus = (typeof LADDER_STATUS)[number]

const stabiUebung = z.looseObject({
  id: z.string().min(1),
  name: text,
  saetze: z.number().int().min(1),
  wdh: optText,
  halten: optText,
  intensitaet: optText,
  cue: optText,
})

const miniUebung = z.looseObject({
  id: z.string().min(1),
  name: z.string().min(1),
  dosierung: optText,
  cues: z.array(text).default([]),
  /** Also shown on red days. Left out = not shown on red, the careful choice. */
  beiRot: z.boolean().default(false),
})

const miniRoutine = z
  .looseObject({
    dauer: text.optional(),
    zielProTag: z.number().int().min(1),
    /** Fixed exercises, each shown on its own. Replaces bws and aktivWechsel when not empty. */
    uebungen: z.array(miniUebung).optional(),
    bws: z.looseObject({ name: text, dosierung: text.optional(), cues: z.array(text).default([]) }).optional(),
    aktivWechsel: z.array(z.looseObject({ name: text, dosierung: text.optional() })).default([]),
    hinweis: text.optional(),
  })
  .superRefine((m, ctx) => {
    if (!m.uebungen?.length && !m.bws) {
      ctx.addIssue({ code: 'custom', path: ['bws'], message: 'Fehlt. Ohne „uebungen“ braucht die Mini-Routine „bws“.' })
    }
    const seen = new Set<string>()
    m.uebungen?.forEach((u, i) => {
      if (seen.has(u.id)) ctx.addIssue({ code: 'custom', path: ['uebungen', i, 'id'], message: `Die id „${u.id}“ kommt doppelt vor.` })
      seen.add(u.id)
    })
  })

const leiterUebung = z.looseObject({
  id: z.string().min(1),
  name: text,
  geplantZyklus: z.number().int().min(1),
  status: z.enum(LADDER_STATUS),
  stufe: z.number().int().min(0),
  cues: z.array(text).default([]),
  /** Optional: former working weight, base for the 50 % start suggestion. */
  fruehererGewichtKg: z.number().positive().nullish(),
})

const zuordnung = z.looseObject({
  /** Catalog id or exercise name (matched like the plan import does). */
  uebung: z.string().min(1),
  tag: z.enum(SHOULDER_TAGS),
  /** Id in wiedereinfuehrung.uebungen or stabiBlock.uebungen. */
  rehabId: z.string().nullish(),
  /** Catalog id or name of the alternative. */
  alternative: z.string().nullish(),
  cues: z.array(text).optional(),
})

export const rehabPlanSchema = z.looseObject({
  version: z.number().int().min(1),
  aktualisiert: date.optional(),
  start: date.optional(),
  phase: z.looseObject({
    nr: z.number(),
    name: text,
    ziel: text.optional(),
    programmStart: date,
  }),
  hinweis: text.optional(),
  ampel: z.looseObject({
    gruenMaxSchmerz: z.number().min(0).max(10),
    gelbMaxSchmerz: z.number().min(0).max(10),
    kriterien: z.looseObject({ gruen: text, gelb: text, rot: text }).partial().optional(),
    konsequenz: z.looseObject({ gruen: text, gelb: text, rot: text }).partial().optional(),
  }),
  miniRoutine,
  stabiBlock: z.looseObject({
    dauer: text.optional(),
    proWoche: z.number().int().optional(),
    wann: text.optional(),
    uebungen: z.array(stabiUebung),
  }),
  hinweiseNachTagestyp: z.looseObject({ dreh: text, vortag: text, motorrad: text }).partial().default({}),
  schultertags: z.record(z.string(), z.string()).optional(),
  wiedereinfuehrung: z.looseObject({
    dosierungsLeiter: z.array(text).min(1),
    minRirOberkoerper: z.number().min(0),
    startgewicht: text.optional(),
    regelFreischaltung: text.optional(),
    regelSteigerung: text.optional(),
    uebungen: z.array(leiterUebung),
    spaeter: z.array(text).default([]),
  }),
  pausiert: z
    .array(z.looseObject({ name: text, alternative: optText, hinweis: optText }))
    .default([]),
  technikRegeln: z.array(text).default([]),
  phasenwechsel: z
    .looseObject({ naechste: text.optional(), kriterien: z.array(text).default([]), abbruch: text.optional() })
    .optional(),
  warnzeichen: z.array(z.looseObject({ id: z.string().min(1), text })).default([]),
  zuordnung: z.array(zuordnung).default([]),
})

export type RehabPlanData = z.output<typeof rehabPlanSchema>
export type LadderExercise = RehabPlanData['wiedereinfuehrung']['uebungen'][number]
export type MiniExercise = NonNullable<RehabPlanData['miniRoutine']['uebungen']>[number]
export type StabiExercise = RehabPlanData['stabiBlock']['uebungen'][number]
export type ZuordnungEntry = RehabPlanData['zuordnung'][number]

export const TAGESTYPEN = ['dreh', 'vortag', 'motorrad'] as const
export type Tagestyp = (typeof TAGESTYPEN)[number]
export type Ampel = 'gruen' | 'gelb' | 'rot'

const motorrad = z.looseObject({
  dauerMin: z.number().nullish(),
  kribbeln: z.boolean().nullish(),
  finger: z.array(z.string()).default([]),
  nachMin: z.number().nullish(),
  seite: z.string().nullish(),
  weg: z.boolean().nullish(),
})

const pain = z.number().min(0).max(10).nullish()

/** One daily check-in. Everything except the date is optional, so half-filled days are valid. */
export const rehabLogSchema = z.looseObject({
  datum: date,
  schmerzRe: pain,
  schmerzLi: pain,
  stechen: z.boolean().nullish(),
  stechenWobei: z.string().default(''),
  instabil: z.boolean().nullish(),
  instabilWobei: z.string().default(''),
  morgen: z.enum(['besser', 'gleich', 'schlechter']).nullish(),
  morgenNachziehen: z.boolean().default(false),
  mini: z.number().int().min(0).default(0),
  stabi: z.record(z.string(), z.boolean()).default({}),
  /** Array, because a riding day can also be the day before a shoot. A single string is accepted too. */
  tagestyp: z
    .union([z.array(z.enum(TAGESTYPEN)), z.enum(TAGESTYPEN), z.null()])
    .transform((v) => (v === null ? [] : Array.isArray(v) ? v : [v]))
    .default([]),
  motorrad: motorrad.default({ finger: [] }),
  ruecken: z.string().nullish(),
  rueckenText: z.string().default(''),
  warnzeichen: z.array(z.string()).default([]),
  notiz: z.string().default(''),
  ampel: z.enum(['gruen', 'gelb', 'rot']).nullish(),
  ampelGruende: z.array(z.string()).default([]),
})

export type RehabLogData = z.output<typeof rehabLogSchema>

export const adjustmentSchema = z.looseObject({
  datum: date,
  text: z.string().min(1),
  quelle: z.enum(['manuell', 'regel', 'import']).optional(),
})

/** The one-time seed / full export: plan + logs + adjustment log. */
export const rehabBundleSchema = z.looseObject({
  plan: rehabPlanSchema,
  logs: z.array(rehabLogSchema).default([]),
  anpassungslog: z.array(adjustmentSchema).default([]),
})

export type RehabBundle = z.output<typeof rehabBundleSchema>
