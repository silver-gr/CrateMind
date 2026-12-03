import { SearchField } from 'cratemind-frontend'

function Surface({ children }: { children: React.ReactNode }) {
  return (
    <div data-theme="dark" className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">{children}</div>
  )
}

/** The default 36 px field of a page (Glossary, Phrase Finder): a faint magnifier in front, a placeholder. */
export const Default = () => {
  return (
    <Surface>
      <div className="max-w-sm">
        <SearchField type="search" placeholder="Αναζήτηση όρου…" aria-label="Αναζήτηση όρου" />
      </div>
    </Surface>
  )
}

/** The 32 px side-panel size (Set Builder's candidates), empty and with a typed filter and its clear X. */
export const Small = () => {
  return (
    <Surface>
      <div className="flex max-w-xs flex-col gap-3">
        <p className="micro-label text-cm-muted">Υποψήφια tracks</p>
        <SearchField size="sm" placeholder="φίλτρο υποψηφίων…" aria-label="Φίλτρο υποψηφίων" />
        <SearchField size="sm" defaultValue="vini vici" aria-label="Αναζήτηση καλλιτέχνη" />
      </div>
    </Surface>
  )
}

/** Disabled, while the list loads. */
export const Disabled = () => {
  return (
    <Surface>
      <div className="max-w-xs">
        <SearchField size="sm" disabled placeholder="Αναζήτηση καλλιτέχνη…" aria-label="Αναζήτηση καλλιτέχνη" />
      </div>
    </Surface>
  )
}
