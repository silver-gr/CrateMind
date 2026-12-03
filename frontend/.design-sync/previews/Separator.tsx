import { Separator, GlassPanel, Button, Icons } from 'cratemind-frontend'

// Quiet Void ground: the card page is white, the app is dark by default.
function Surface({ children, theme = 'dark' }: { children: React.ReactNode; theme?: 'dark' | 'light' }) {
  return (
    <div data-theme={theme} className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      {children}
    </div>
  )
}

/** A horizontal hairline between two parts of a panel (the Dashboard's library card). */
export const Horizontal = () => {
  return (
    <Surface>
      <GlassPanel className="p-4" style={{ maxWidth: 380 }}>
        <p className="micro-label text-cm-faint">Bangers / σύνολο</p>
        <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-cm-amber">18%</p>
        <Separator className="my-3" />
        <p className="mb-1 micro-label text-cm-faint">Ισορροπία ενέργειας</p>
        <p className="text-sm text-cm-muted">ζέσταμα 412 · ροή 1.380 · ώθηση 960 · κορύφωση 310</p>
      </GlassPanel>
    </Surface>
  )
}

/** A vertical hairline between groups of a toolbar. */
export const Vertical = () => {
  return (
    <Surface>
      <div className="flex h-8 items-center gap-3">
        <Button variant="ghost" size="sm"><Icons.Play />Ακρόαση</Button>
        <Button variant="ghost" size="sm"><Icons.Disc3 />Deck A</Button>
        <Separator orientation="vertical" className="h-5" />
        <Button variant="ghost" size="sm"><Icons.Plus />Στο set</Button>
        <Separator orientation="vertical" className="h-5" />
        <span className="font-mono text-xs tabular-nums text-cm-muted">142 BPM · 8A</span>
      </div>
    </Surface>
  )
}
