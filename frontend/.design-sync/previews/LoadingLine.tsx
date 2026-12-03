import { LoadingLine } from 'cratemind-frontend'

// Quiet Void ground: the card page is white, the app is dark by default.
function Surface({ children, theme = 'dark' }: { children: React.ReactNode; theme?: 'dark' | 'light' }) {
  return (
    <div data-theme={theme} className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      {children}
    </div>
  )
}

/** The default line: a small spinner and «Φόρτωση…», centred (it fades in after 200 ms, so a quick answer never flashes it). */
export const Default = () => {
  return (
    <Surface>
      <LoadingLine />
    </Surface>
  )
}

/** Inside a panel, with the page's own words, as Tag cloud and «Διαχείριση sets» show it. */
export const InPanel = () => {
  return (
    <Surface>
      <div className="rounded-lg border border-cm-border bg-cm-panel">
        <div className="border-b border-cm-border px-4 py-2.5">
          <p className="micro-label text-cm-muted">Διαχείριση sets</p>
        </div>
        <LoadingLine label="Φόρτωση sets…" className="py-6" />
      </div>
    </Surface>
  )
}

/** The compact track table's loading state. */
export const TrackList = () => {
  return (
    <Surface>
      <LoadingLine label="Φόρτωση tracks…" />
    </Surface>
  )
}
