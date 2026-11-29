/**
 * Short beeps scheduled ahead of time in Web Audio, so they fire on time without a running JS timer.
 * iOS mutes them while the phone is locked, which was accepted. Each channel ("rest", "cardio")
 * keeps its own schedule; scheduling a channel again replaces its earlier beeps.
 */

let ctx: AudioContext | null = null
const planned = new Map<string, number[]>()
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
  planned.set(channel, at)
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
  for (const ts of planned.get(channel) ?? []) {
    const delay = (ts - now) / 1000
    if (delay <= 0) continue
    const start = ctx.currentTime + delay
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
