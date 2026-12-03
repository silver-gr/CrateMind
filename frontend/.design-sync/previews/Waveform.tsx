import { Waveform } from 'cratemind-frontend'

// A hand-made envelope: intro, build, drop, break, second drop, outro.
const PEAKS = Array.from({ length: 160 }, (_, i) => {
  const x = i / 160
  const shape = x < 0.08 ? 0.25 : x < 0.2 ? 0.45 + x : x < 0.45 ? 0.9 : x < 0.55 ? 0.3 : x < 0.85 ? 0.95 : 0.35
  return Math.min(1, shape * (0.75 + 0.25 * Math.abs(Math.sin(i * 1.7))))
})

/**
 * The mirrored bar waveform with its played part in cyan. Not used in the app (the decks draw the spectral
 * waveforms, the lists `AudioWaveform`); only its props type is read.
 */
export const Playing = () => {
  return (
    <div data-theme="dark" className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      <p className="micro-caption mb-2 text-cm-faint">Astrix — Deep Jungle Walk · 145 BPM</p>
      <div style={{ height: 64 }}>
        <Waveform peaks={PEAKS} progress={0.38} />
      </div>
    </div>
  )
}

/** No peaks yet: a seeded placeholder at the same size. At `progress` 0 the first bar still reads as played (`i <= 0`). */
export const Placeholder = () => {
  return (
    <div data-theme="dark" className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      <div style={{ height: 48 }}>
        <Waveform seed="vini-vici-the-tribe" bars={120} />
      </div>
    </div>
  )
}
