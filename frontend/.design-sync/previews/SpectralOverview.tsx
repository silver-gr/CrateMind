import { SpectralOverview } from 'cratemind-frontend'

// Quiet Void ground: the card page is white, the app is dark by default.
function Surface({ children, theme = 'dark' }: { children: React.ReactNode; theme?: 'dark' | 'light' }) {
  return (
    <div data-theme={theme} className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      {children}
    </div>
  )
}

// A synthetic CMWD v2 detail waveform (no network): RMS and peak bytes, and the frequency colour
// (red = lows, green = mids, blue = highs) for a 7:30 psytrance track. Kick and bass sections lead in
// the lows; the pad break leads in mids and highs; the build-up's hats push the highs.
const DURATION = 450
type Section = { until: number; level: (u: number) => number; rgb: [number, number, number] }
const SECTIONS: Section[] = [
  { until: 30, level: () => 0.45, rgb: [210, 70, 120] },
  { until: 90, level: () => 0.7, rgb: [235, 90, 130] },
  { until: 180, level: () => 0.92, rgb: [240, 110, 170] },
  { until: 240, level: u => 0.28 - 0.1 * u, rgb: [50, 170, 225] },
  { until: 270, level: u => 0.3 + 0.5 * u, rgb: [110, 140, 240] },
  { until: 390, level: () => 0.96, rgb: [240, 115, 175] },
  { until: 450, level: u => 0.62 - 0.32 * u, rgb: [215, 80, 125] },
]
function track(seed: number, sections: Section[] = SECTIONS) {
  const frames = 4000
  const rms = new Uint8Array(frames), peak = new Uint8Array(frames)
  const red = new Uint8Array(frames), green = new Uint8Array(frames), blue = new Uint8Array(frames)
  for (let i = 0; i < frames; i++) {
    const t = (i / frames) * DURATION
    let s = 0
    while (t >= sections[s].until) s++
    const from = s === 0 ? 0 : sections[s - 1].until
    const u = (t - from) / (sections[s].until - from)
    const wobble = 0.05 * Math.sin(i * 0.9 + seed) + 0.03 * Math.sin(i * 0.13)
    const lv = Math.max(0.03, Math.min(1, sections[s].level(u) + wobble))
    rms[i] = Math.round(lv * 205)
    peak[i] = Math.min(255, Math.round(lv * 255 * 1.25))
    const [r, g, b] = sections[s].rgb
    red[i] = r; green[i] = g; blue[i] = b
  }
  return {
    version: 2, sampleRate: 44100, hop: 4961, win: 4961, frames, duration: DURATION,
    digestHex: '00000000000000000000000000000000', rms, peak, red, green, blue,
  }
}
const OUTGOING = track(0)
// The incoming track: a shorter intro, an earlier break, a longer second drop.
const INCOMING = track(2, SECTIONS.map((x, i) => ({ ...x, until: [16, 60, 150, 200, 225, 400, 450][i] })))

/** The deck's seek overview in the facts row: the full track, the played part dimmed and the playhead on top. */
export const DeckOverview = () => {
  const progress = 0.62
  return (
    <Surface>
      <div className="relative h-10 w-full overflow-hidden rounded bg-cm-contrast/6">
        <SpectralOverview data={OUTGOING} progress={progress} className="absolute inset-0" />
        <div className="pointer-events-none absolute inset-0" style={{ transform: `translateX(${progress * 100}%)` }}>
          <div className="absolute inset-y-0 right-full w-full bg-cm-bg/55" />
          <div className="absolute inset-y-0 w-0.5" style={{ left: -1, background: 'var(--cm-playhead)' }} />
        </div>
      </div>
      <div className="mt-2 flex justify-between font-mono text-2xs tabular-nums text-cm-faint">
        <span>4:39</span><span>142.0 BPM · 8A</span><span>−2:51</span>
      </div>
    </Surface>
  )
}

/** The transition editor's pair: outgoing and incoming tracks, one overview each. */
export const TransitionPair = () => {
  return (
    <Surface>
      <div className="flex flex-col gap-2">
        <div>
          <p className="micro-caption mb-1 text-cm-faint">Deck A · Astrix — Deep Jungle Walk</p>
          <div className="h-12 w-full overflow-hidden rounded bg-cm-contrast/6"><SpectralOverview data={OUTGOING} className="h-full w-full" /></div>
        </div>
        <div>
          <p className="micro-caption mb-1 text-cm-faint">Deck B · Vini Vici — The Tribe</p>
          <div className="h-12 w-full overflow-hidden rounded bg-cm-contrast/6"><SpectralOverview data={INCOMING} className="h-full w-full" /></div>
        </div>
      </div>
    </Surface>
  )
}
