import { CatalogLoading } from 'cratemind-frontend'

// Quiet Void ground: the card page is white, the app is dark by default.
function Surface({ children, theme = 'dark' }: { children: React.ReactNode; theme?: 'dark' | 'light' }) {
  return (
    <div data-theme={theme} className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      {children}
    </div>
  )
}

/** The Library table's cold load: the turntable, with the title and the default line under it. */
export const Library = () => {
  return (
    <Surface>
      <CatalogLoading title="Φόρτωση βιβλιοθήκης…" />
    </Surface>
  )
}

/** With a description of its own, as after a first scan. */
export const CustomDescription = () => {
  return (
    <Surface>
      <CatalogLoading title="Φόρτωση βιβλιοθήκης…" description="Ανάγνωση 4.526 κομματιών από τους φακέλους μουσικής…" />
    </Surface>
  )
}
