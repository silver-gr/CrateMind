import { StatusMark } from 'cratemind-frontend'

// Quiet Void ground: the card page is white, the app is dark by default.
function Surface({ children, theme = 'dark' }: { children: React.ReactNode; theme?: 'dark' | 'light' }) {
  return (
    <div data-theme={theme} className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      {children}
    </div>
  )
}

/** Every state of a job, at the default 14 px: waiting dashes, a running arc with its share, then check, cross or bar. */
export const States = () => {
  return (
    <Surface>
      <div className="flex flex-col gap-2 text-ui">
        <StatusMark status="pending" srText="" label="Σε αναμονή" />
        <StatusMark status="running" progress={0.41} srText="" label="Τρέχει · 41%" />
        <StatusMark status="running" progress={null} srText="" label="Τρέχει" />
        <StatusMark status="done" srText="" label="Ολοκληρώθηκε" />
        <StatusMark status="failed" srText="" label="Απέτυχε" />
        <StatusMark status="cancelled" srText="" label="Διακόπηκε" />
      </div>
    </Surface>
  )
}

/** A running job's share swept: the arc grows clockwise from the top. */
export const Progress = () => {
  return (
    <Surface>
      <div className="flex items-center gap-5 text-xs text-cm-muted">
        {[0.05, 0.25, 0.5, 0.75, 0.95].map(p => (
          <span key={p} className="flex flex-col items-center gap-1">
            <StatusMark status="running" progress={p} size={16} srText={'Ανάλυση: ' + Math.round(p * 100) + '%'} />
            <span className="font-mono">{Math.round(p * 100)}%</span>
          </span>
        ))}
      </div>
    </Surface>
  )
}

/** The four sizes (12, 14, 15, 16 px), as in Settings, the top bar's chip and the first-run step. */
export const Sizes = () => {
  return (
    <Surface>
      <div className="flex items-center gap-4">
        {([12, 14, 15, 16] as const).map(s => (
          <span key={s} className="flex items-center gap-2 text-xs text-cm-muted">
            <StatusMark status="running" progress={0.6} size={s} srText="" />
            <StatusMark status="done" size={s} srText="" />
            <span className="font-mono">{s}px</span>
          </span>
        ))}
      </div>
    </Surface>
  )
}

/** In context: the top bar's analysis chip and Settings' «Τελευταία εργασία» row. */
export const InContext = () => {
  return (
    <Surface>
      <div className="flex flex-col gap-3">
        <span className="inline-flex w-fit items-center gap-1.5 rounded-md border border-cm-border bg-cm-panel px-2 py-1 text-xs">
          <StatusMark status="running" progress={0.63} size={12} srText="" />
          <span className="text-cm-muted">Ανάλυση</span>
          <span className="font-mono tabular-nums">63%</span>
        </span>
        <div className="flex items-center justify-between gap-4 rounded-lg border border-cm-border px-3 py-2 text-ui">
          <span className="micro-caption text-cm-faint">Τελευταία εργασία</span>
          <StatusMark status="done" srText="" label="Ολοκληρώθηκε · Σάρωση" />
        </div>
      </div>
    </Surface>
  )
}
