import { ScrollFade } from 'cratemind-frontend'

const ARTISTS = [
  ['Astrix', 'Full-on', 38], ['Ace Ventura', 'Progressive psytrance', 31], ['Vini Vici', 'Full-on', 24],
  ['Liquid Soul', 'Progressive psytrance', 22], ['Neelix', 'Progressive psytrance', 19], ['Captain Hook', 'Full-on', 17],
  ['Ritmo', 'Progressive psytrance', 15], ['Atmos', 'Dark progressive', 12], ['Ozric Tentacles', 'Psybient', 9],
] as const

/**
 * A list whose edges fade where there is more to scroll (here the bottom: `data-at-bottom="false"`). The app puts the
 * `scroll-fade-y` class on its side-panel lists directly (lib/scrollFades sets the edge state); this wrapper is unused.
 */
export const ArtistList = () => {
  return (
    <div data-theme="dark" className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      <div className="max-w-xs overflow-hidden rounded-lg border border-cm-border">
        <ScrollFade data-at-bottom="false" className="overflow-y-auto" style={{ height: 200 }}>
          <ul className="divide-y divide-cm-border">
            {ARTISTS.map(([name, genre, count]) => (
              <li key={name} className="flex items-center justify-between gap-3 px-3 py-2 text-ui">
                <span className="min-w-0 truncate text-cm-text">{name}</span>
                <span className="flex shrink-0 items-center gap-2 text-xs text-cm-faint">
                  {genre}<span className="font-mono tabular-nums">{count}</span>
                </span>
              </li>
            ))}
          </ul>
        </ScrollFade>
      </div>
    </div>
  )
}
