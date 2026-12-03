import { Skeleton } from 'cratemind-frontend'

// Quiet Void ground: the card page is white, the app is dark by default.
function Surface({ children, theme = 'dark' }: { children: React.ReactNode; theme?: 'dark' | 'light' }) {
  return (
    <div data-theme={theme} className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      {children}
    </div>
  )
}

/** Rows of the Library side panel's artists while they load: a name and a count per row. */
export const ArtistRows = () => {
  return (
    <Surface>
      <div className="flex flex-col gap-3" style={{ maxWidth: 320 }}>
        {[72, 56, 64, 48, 60].map((w, i) => (
          <div key={i} className="flex items-center justify-between gap-3">
            <Skeleton className="h-4" style={{ width: w + '%' }} />
            <Skeleton className="h-4 w-8" />
          </div>
        ))}
      </div>
    </Surface>
  )
}

/** The Dashboard's stat tiles while the numbers load: the shape is known, so a skeleton keeps it. */
export const StatTiles = () => {
  return (
    <Surface>
      <div className="grid grid-cols-3 gap-3">
        {[0, 1, 2].map(i => (
          <div key={i} className="rounded-2xl border border-cm-border bg-cm-panel p-4">
            <Skeleton className="h-9 w-24" />
            <Skeleton className="mt-3 h-3 w-20" />
          </div>
        ))}
      </div>
    </Surface>
  )
}

/** A history row: cover, two text lines and a key chip. */
export const TrackRow = () => {
  return (
    <Surface>
      <div className="flex flex-col gap-3" style={{ maxWidth: 420 }}>
        {[0, 1, 2].map(i => (
          <div key={i} className="flex items-center gap-3">
            <Skeleton className="size-9 shrink-0" />
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <Skeleton className="h-3.5 w-3/4" />
              <Skeleton className="h-3 w-1/2" />
            </div>
            <Skeleton className="h-5 w-9" />
          </div>
        ))}
      </div>
    </Surface>
  )
}
