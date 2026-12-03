import { AnimatedNumber } from 'cratemind-frontend'

// Quiet Void ground: the card page is white, the app is dark by default.
function Surface({ children, theme = 'dark' }: { children: React.ReactNode; theme?: 'dark' | 'light' }) {
  return (
    <div data-theme={theme} className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      {children}
    </div>
  )
}

/** A Dashboard stat's number with an `id` (remembered while the app runs): the first visit counts up from 0 in 0.5 s, a return only counts a change. */
export const Stat = () => {
  return (
    <Surface>
      <div className="text-3xl font-semibold tabular-nums text-cm-text">
        <AnimatedNumber value={4526} id="preview:stat:tracks" />
      </div>
      <p className="mt-2 text-ui font-medium text-cm-muted">Tracks</p>
    </Surface>
  )
}

/** A row of stats, as the Dashboard's tiles show them; each lands on its Greek-formatted value. */
export const Row = () => {
  return (
    <Surface>
      <div className="flex items-baseline gap-6">
        {([[4526, 'Tracks'], [1294, 'Χαρακτηρισμένα'], [86, 'Bangers'], [12, 'Crates']] as const).map(([v, l]) => (
          <div key={l}>
            <div className="text-2xl font-semibold tabular-nums"><AnimatedNumber value={v} id={'preview:row:' + l} /></div>
            <div className="mt-1 text-xs text-cm-muted">{l}</div>
          </div>
        ))}
      </div>
    </Surface>
  )
}
