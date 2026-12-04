/**
 * Short beeps scheduled ahead of time in Web Audio, so they fire on time without a running JS timer.
 * iOS mutes them while the phone is locked, which was accepted. Each channel ("rest", "cardio")
 * keeps its own schedule; scheduling a channel again replaces its earlier beeps.
 */

type Kind = 'beep' | 'gong'

let ctx: AudioContext | null = null
const planned = new Map<string, { at: number[]; kind: Kind }>()
const scheduled = new Map<string, OscillatorNode[]>()

/** Audio may only start from a user gesture on iOS; call this from every tap that starts a timer. */
export function unlockAudio() {
  try {
    ctx ??= new AudioContext()
    if (ctx.state === 'suspended') void ctx.resume()
  } catch {
    ctx = null
  }
}

/** Beeps at the given epoch timestamps (ms). Past ones are skipped. */
export function scheduleBeeps(channel: string, at: number[]) {
  planned.set(channel, { at, kind: 'beep' })
  render(channel)
}

/** Singing-bowl gongs at the given epoch timestamps (ms), e.g. start and end of a meditation. */
export function scheduleGongs(channel: string, at: number[]) {
  planned.set(channel, { at, kind: 'gong' })
  render(channel)
}

function render(channel: string) {
  for (const osc of scheduled.get(channel) ?? []) {
    try {
      osc.stop()
    } catch {
      // Already stopped.
    }
  }
  scheduled.set(channel, [])
  if (!ctx) return
  const now = Date.now()
  const plan = planned.get(channel)
  for (const ts of plan?.at ?? []) {
    const delay = (ts - now) / 1000
    if (delay <= 0) continue
    const start = ctx.currentTime + delay
    if (plan!.kind === 'gong') {
      gong(start, scheduled.get(channel)!)
      continue
    }
    // Three short rising beeps.
    ;[0, 0.22, 0.44].forEach((offset, i) => {
      const osc = ctx!.createOscillator()
      const gain = ctx!.createGain()
      osc.type = 'sine'
      osc.frequency.value = 880 + i * 220
      const t = start + offset
      gain.gain.setValueAtTime(0.0001, t)
      gain.gain.exponentialRampToValueAtTime(0.35, t + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.18)
      osc.connect(gain).connect(ctx!.destination)
      osc.start(t)
      osc.stop(t + 0.2)
      scheduled.get(channel)!.push(osc)
    })
  }
}

/** Bowl-like partials with long, staggered decays; a slightly detuned twin gives the slow beating. */
function gong(start: number, nodes: OscillatorNode[]) {
  const c = ctx!
  const f = 196
  const partials: [number, number, number][] = [
    // ratio, peak gain, decay seconds
    [1, 0.32, 7],
    [1.006, 0.18, 7],
    [2.76, 0.12, 4],
    [5.4, 0.05, 2.2],
    [8.93, 0.025, 1.2],
  ]
  for (const [ratio, peak, decay] of partials) {
    const osc = c.createOscillator()
    const gain = c.createGain()
    osc.type = 'sine'
    osc.frequency.value = f * ratio
    gain.gain.setValueAtTime(0.0001, start)
    gain.gain.exponentialRampToValueAtTime(peak, start + 0.015)
    gain.gain.exponentialRampToValueAtTime(0.0001, start + decay)
    osc.connect(gain).connect(c.destination)
    osc.start(start)
    osc.stop(start + decay + 0.05)
    nodes.push(osc)
  }
}

// When the app comes back to the foreground the audio clock may have been paused; re-schedule.
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && ctx) {
      void ctx.resume().then(() => {
        for (const channel of planned.keys()) render(channel)
      })
    }
  })
}
