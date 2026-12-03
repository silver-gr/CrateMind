import { AudioWaveform } from 'cratemind-frontend'

// Quiet Void ground: the card page is white, the app is dark by default.
function Surface({ children, theme = 'dark' }: { children: React.ReactNode; theme?: 'dark' | 'light' }) {
  return (
    <div data-theme={theme} className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      {children}
    </div>
  )
}

// A synthetic 7:30 psytrance envelope (no network): kick intro, bass in, first drop, a long pad break,
// a build-up that climbs, the second drop, then the outro.
const DURATION = 450
function level(t: number): number {
  if (t < 30) return 0.42
  if (t < 90) return 0.68
  if (t < 180) return 0.9
  if (t < 240) return 0.26 - 0.08 * ((t - 180) / 60)
  if (t < 270) return 0.3 + 0.5 * ((t - 240) / 30)
  if (t < 390) return 0.95
  return 0.62 - 0.3 * ((t - 390) / 60)
}
function envelope(samples: number) {
  const rms: number[] = []
  const peaks: number[] = []
  for (let i = 0; i < samples; i++) {
    const t = (i / samples) * DURATION
    const wobble = 0.06 * Math.sin(i * 1.7) + 0.04 * Math.sin(i * 0.31)
    const r = Math.max(0.02, Math.min(1, level(t) + wobble))
    rms.push(r)
    peaks.push(Math.min(1, r * 1.3))
  }
  return { rms, peaks, duration: DURATION }
}
const TRACK = envelope(900)

/** The tagging page's overview, before playback: the whole silhouette in the dim colour sequence. */
export const Overview = () => {
  return (
    <Surface>
      <div className="h-12 w-full">
        <AudioWaveform data={TRACK} />
      </div>
    </Surface>
  )
}

/** While playing: the played part is bright (cyan → chartreuse → violet), with the playhead drawn by the host. */
export const Playing = () => {
  const progress = 0.47
  return (
    <Surface>
      <div className="relative h-16 w-full">
        <AudioWaveform data={TRACK} progress={progress} />
        <div className="absolute inset-y-1 w-0.5 bg-cm-cyan" style={{ left: `${progress * 100}%` }} />
      </div>
      <div className="mt-2 flex justify-between font-mono text-2xs tabular-nums text-cm-faint">
        <span>3:31</span><span>−3:59</span>
      </div>
    </Surface>
  )
}

/** With a flat idle colour in place of the dimmed sequence (`idle`), at a compact height. */
export const IdleColour = () => {
  return (
    <Surface>
      <div className="h-10 w-full">
        <AudioWaveform data={TRACK} progress={0.2} idle="var(--color-cm-faint)" />
      </div>
    </Surface>
  )
}
