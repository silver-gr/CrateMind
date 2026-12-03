import { GlassPanel, Button, Icons } from 'cratemind-frontend'

// Quiet Void ground: the card page is white, the app is dark by default.
function Surface({ children, theme = 'dark' }: { children: React.ReactNode; theme?: 'dark' | 'light' }) {
  return (
    <div data-theme={theme} className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      {children}
    </div>
  )
}

/** The plain panel, as a Dashboard or Settings block: a section head, then the content. */
export const Default = () => {
  return (
    <Surface>
      <GlassPanel className="max-w-md space-y-3 p-4">
        <p className="micro-label text-cm-muted">Βιβλιοθήκη</p>
        <div className="grid grid-cols-3 gap-3">
          <div>
            <p className="micro-caption text-cm-faint">Κομμάτια</p>
            <p className="font-mono text-xl font-semibold tabular-nums text-cm-text">4.526</p>
          </div>
          <div>
            <p className="micro-caption text-cm-faint">Εγκεκριμένα</p>
            <p className="font-mono text-xl font-semibold tabular-nums text-cm-cyan">1.204</p>
          </div>
          <div>
            <p className="micro-caption text-cm-faint">Χωρίς ενέργεια</p>
            <p className="font-mono text-xl font-semibold tabular-nums text-cm-amber">318</p>
          </div>
        </div>
      </GlassPanel>
    </Surface>
  )
}

/** `strong`: the more opaque surface, for a panel that stands alone (the first-run step). */
export const Strong = () => {
  return (
    <Surface>
      <GlassPanel strong className="max-w-xl space-y-5 p-6">
        <div>
          <h1 className="text-xl font-semibold text-cm-text">Πού είναι η μουσική σου;</h1>
          <p className="mt-1 text-sm leading-relaxed text-cm-muted">
            Τα αρχεία σου μένουν στη θέση τους: το CrateMind δεν τα μετακινεί, δεν τα σβήνει και δεν αλλάζει τα tags τους.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button variant="outline" size="sm">Αργότερα</Button>
          <Button size="sm"><Icons.Folder />Επιλογή φακέλου</Button>
        </div>
      </GlassPanel>
    </Surface>
  )
}

/** The radius rule: a box nested in the panel is rounded-lg, one bordered box with hairlines between its rows. */
export const NestedRows = () => {
  const rows = [
    ['Astrix', 'Deep Jungle Walk', '142 BPM', '8A'],
    ['Vini Vici', 'The Tribe', '138 BPM', '9B'],
    ['Ace Ventura', 'Presence', '140 BPM', '11A'],
  ]
  return (
    <Surface>
      <GlassPanel className="space-y-3 p-4" style={{ maxWidth: 512 }}>
        <p className="micro-label text-cm-muted">Πιθανά διπλότυπα · 3</p>
        <div className="divide-y divide-cm-border rounded-lg border border-cm-border">
          {rows.map(([artist, title, bpm, key]) => (
            <div key={title} className="flex items-center gap-3 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate">
                <span className="text-cm-text">{title}</span>
                <span className="text-cm-muted"> · {artist}</span>
              </span>
              <span className="font-mono text-xs tabular-nums text-cm-muted">{bpm}</span>
              <span className="font-mono text-xs text-cm-violet">{key}</span>
            </div>
          ))}
        </div>
      </GlassPanel>
    </Surface>
  )
}

/** The same panel on the light theme («Solar Void»). */
export const LightTheme = () => {
  return (
    <Surface theme="light">
      <GlassPanel className="max-w-md space-y-2 p-4">
        <p className="micro-label text-cm-muted">Τελευταία εργασία</p>
        <p className="text-sm text-cm-text">Σάρωση για νέα μουσική · ολοκληρώθηκε</p>
        <p className="text-xs text-cm-muted">12 νέα κομμάτια, 0 λείπουν · πριν από 4 λεπτά</p>
      </GlassPanel>
    </Surface>
  )
}
