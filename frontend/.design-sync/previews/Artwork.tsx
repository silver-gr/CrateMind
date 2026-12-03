import { Artwork } from 'cratemind-frontend'

// Quiet Void ground: the card page is white, the app is dark by default.
function Surface({ children, theme = 'dark' }: { children: React.ReactNode; theme?: 'dark' | 'light' }) {
  return (
    <div data-theme={theme} className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      {children}
    </div>
  )
}

// String seeds and no trackId: the cover is never fetched, so these show the fallback every track has until (or
// unless) its real cover loads: a gradient in the app's hues, keyed on the seed, with a disc glyph.

/** The sizes the app uses: a table row (32), a set row (36), the deck cover, the SoundCloud card (80). */
export const Fallbacks = () => {
  return (
    <Surface>
      <div className="flex items-end gap-4">
        <Artwork seed="astrix-deep-jungle-walk" className="h-8 w-8" glyph={false} />
        <Artwork seed="vini-vici-the-tribe" className="h-9 w-9" />
        <Artwork seed="ace-ventura-presence" className="h-16 w-16" />
        <Artwork seed="neelix-leaving-the-planet" className="h-20 w-20 rounded-xl" />
        <Artwork seed="tristan-moonbeam" className="h-20 w-20" circle />
      </div>
    </Surface>
  )
}

/** In context: the Library table's track cell, artwork beside title and artist. */
export const TrackRows = () => {
  const rows = [
    ['astrix-deep-jungle-walk', 'Deep Jungle Walk', 'Astrix'],
    ['vini-vici-the-tribe', 'The Tribe', 'Vini Vici'],
    ['ace-ventura-presence', 'Presence', 'Ace Ventura'],
  ]
  return (
    <Surface>
      <div className="max-w-sm divide-y divide-cm-border rounded-lg border border-cm-border">
        {rows.map(([seed, title, artist]) => (
          <div key={seed} className="flex items-center gap-3 px-3 py-2">
            <Artwork seed={seed} className="h-8 w-8" glyph={false} />
            <div className="min-w-0">
              <div className="truncate text-sm text-cm-text">{title}</div>
              <div className="truncate text-xs text-cm-muted">{artist}</div>
            </div>
          </div>
        ))}
      </div>
    </Surface>
  )
}
