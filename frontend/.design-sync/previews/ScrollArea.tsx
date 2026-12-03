import { ScrollArea } from 'cratemind-frontend'

const TRACKS = [
  ['Astrix', 'Deep Jungle Walk', '145', '8A'],
  ['Vini Vici', 'The Tribe', '138', '9A'],
  ['Ace Ventura', 'Presence', '140', '5A'],
  ['Liquid Soul', 'Global Illumination', '142', '11A'],
  ['Neelix', 'Leaving the Planet', '144', '4A'],
  ['Captain Hook', 'Dopamine', '140', '2A'],
  ['Ritmo', 'Inside the Fractal', '142', '7A'],
  ['Atmos', 'Klein Aber Doctor', '144', '10A'],
  ['Ozric Tentacles', 'Sploosh!', '146', '6A'],
  ['Infected Mushroom', 'Becoming Insane', '145', '12A'],
] as const

/**
 * Radix scroll area with the thin overlay bar. Not used in the app (lists scroll natively, with `scroll-fade-y`);
 * kept in the kit. A short track list in a 220 px box, bar always shown (`type="always"`; by default it shows on hover).
 */
export const TrackList = () => {
  return (
    <div data-theme="dark" className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      <div className="max-w-sm overflow-hidden rounded-lg border border-cm-border">
        <ScrollArea type="always" style={{ height: 220 }}>
          <ul className="divide-y divide-cm-border">
            {TRACKS.map(([artist, title, bpm, key]) => (
              <li key={title} className="flex items-center justify-between gap-3 px-3 py-2">
                <span className="min-w-0 truncate text-ui">
                  <span className="text-cm-text">{title}</span>
                  <span className="text-cm-muted"> · {artist}</span>
                </span>
                <span className="shrink-0 font-mono text-xs tabular-nums text-cm-faint">{bpm} · {key}</span>
              </li>
            ))}
          </ul>
        </ScrollArea>
      </div>
    </div>
  )
}
