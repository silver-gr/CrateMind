import { StatusBadge } from 'cratemind-frontend'

// Quiet Void ground: the card page is white, the app is dark by default.
function Surface({ children, theme = 'dark' }: { children: React.ReactNode; theme?: 'dark' | 'light' }) {
  return (
    <div data-theme={theme} className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      {children}
    </div>
  )
}

/** Every DJ status, as in the track table's status column; «άγνωστο» stays quiet (renders nothing) by default. */
export const Statuses = () => {
  return (
    <Surface>
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge status="approved" />
        <StatusBadge status="weapon" />
        <StatusBadge status="testing" />
        <StatusBadge status="retired" />
        <StatusBadge status="avoid" />
        <StatusBadge status="unknown" quietUnknown={false} />
      </div>
    </Surface>
  )
}

/** In context: a few track rows with their status pill on the right. */
export const InRows = () => {
  const rows: [string, string, string | null][] = [
    ['Vini Vici — The Tribe', '138', 'weapon'],
    ['Ace Ventura — Presence', '134', 'approved'],
    ['Liquid Soul — Anahata', '140', 'testing'],
    ['Infected Mushroom — Becoming Insane', '145', null],
    ['GMS — Emptiness', '146', 'avoid'],
  ]
  return (
    <Surface>
      <div className="divide-y divide-cm-border rounded-lg border border-cm-border">
        {rows.map(([t, bpm, s]) => (
          <div key={t} className="flex items-center justify-between gap-3 px-3 py-2 text-ui">
            <span className="truncate">{t}</span>
            <span className="flex items-center gap-3">
              <span className="font-mono text-xs text-cm-muted">{bpm}</span>
              <span style={{ minWidth: 84, display: 'inline-flex', justifyContent: 'flex-end' }}><StatusBadge status={s} /></span>
            </span>
          </div>
        ))}
      </div>
    </Surface>
  )
}

/** The light theme («Solar Void»). */
export const LightTheme = () => {
  return (
    <Surface theme="light">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge status="approved" />
        <StatusBadge status="weapon" />
        <StatusBadge status="testing" />
        <StatusBadge status="retired" />
        <StatusBadge status="avoid" />
      </div>
    </Surface>
  )
}
