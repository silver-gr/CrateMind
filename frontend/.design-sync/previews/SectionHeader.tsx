import { SectionHeader, GlassPanel, Icons } from 'cratemind-frontend'

// Quiet Void ground: the card page is white, the app is dark by default.
function Surface({ children, theme = 'dark' }: { children: React.ReactNode; theme?: 'dark' | 'light' }) {
  return (
    <div data-theme={theme} className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      {children}
    </div>
  )
}

/** The plain head of a panel, sentence case, as «Προσωπικές σημειώσεις» in the inspector. */
export const Plain = () => {
  return (
    <Surface>
      <GlassPanel className="max-w-md p-4">
        <SectionHeader>Καμπύλη ενέργειας</SectionHeader>
        <p className="text-xs text-cm-faint">Διάλεξε set για να δεις ανάλυση.</p>
      </GlassPanel>
    </Surface>
  )
}

/** With a range on the right, as Flow Finder's results. */
export const WithRange = () => {
  return (
    <Surface>
      <div className="max-w-xl">
        <SectionHeader right={<span className="tabular-nums text-xs text-cm-faint">13–24 από 96</span>}>
          Προτάσεις μετάβασης
        </SectionHeader>
        <div className="rounded-lg border border-cm-border px-4 py-3 text-sm text-cm-muted">
          Astrix — Deep Jungle Walk · 142 BPM · 8A
        </div>
      </div>
    </Surface>
  )
}

/** With a count chip or an icon on the right (Tag Cloud's category, the Dashboard's status panel). */
export const WithCountOrIcon = () => {
  return (
    <Surface>
      <div className="flex max-w-xl flex-col gap-4">
        <SectionHeader
          right={
            <span className="rounded-full border border-cm-contrast/10 bg-cm-contrast/5 px-1.5 py-0.5 font-mono text-2xs tabular-nums text-cm-faint">
              24
            </span>
          }
        >
          Ατμόσφαιρα
        </SectionHeader>
        <SectionHeader right={<Icons.Activity className="h-3.5 w-3.5 text-cm-faint" />}>
          Κατάσταση Νοημοσύνης
        </SectionHeader>
      </div>
    </Surface>
  )
}
