import { MetricCard, Icons } from 'cratemind-frontend'

// Quiet Void ground: the card page is white, the app is dark by default.
function Surface({ children, theme = 'dark' }: { children: React.ReactNode; theme?: 'dark' | 'light' }) {
  return (
    <div data-theme={theme} className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      {children}
    </div>
  )
}

/** The Dashboard's stat strip: a Greek-formatted number (counted up once, remembered by `countId`), a label and a toned icon. */
export const DashboardTiles = () => {
  return (
    <Surface>
      <div className="grid grid-cols-3 gap-3">
        <MetricCard value={4526} countId="preview:Tracks" label="Tracks" icon={Icons.Music2} tone="cyan" />
        <MetricCard value={1294} countId="preview:Χαρακτηρισμένα" label="Χαρακτηρισμένα" icon={Icons.CheckCircle2} tone="chartreuse" />
        <MetricCard value={3232} countId="preview:Χωρίς χαρακτηρισμό" label="Χωρίς χαρακτηρισμό" icon={Icons.Tags} tone="blue" />
        <MetricCard value={86} countId="preview:Bangers" label="Bangers" icon={Icons.Trophy} tone="amber" />
        <MetricCard value={642} countId="preview:Εγκεκριμένα" label="Εγκεκριμένα" icon={Icons.CheckCircle2} tone="chartreuse" />
        <MetricCard value={12} countId="preview:Crates" label="Crates" icon={Icons.Boxes} tone="violet" />
      </div>
    </Surface>
  )
}

/** With a hint line, and clickable (a button that lifts on hover). */
export const HintAndClickable = () => {
  return (
    <Surface>
      <div className="grid grid-cols-2 gap-3">
        <MetricCard value={4211} countId="preview:Διαθέσιμα τοπικά" label="Διαθέσιμα τοπικά" hint="στον δίσκο μουσικής" tone="chartreuse" />
        <MetricCard value={37} countId="preview:Προς απόκτηση" label="Προς απόκτηση" hint="Πάτα για τη λίστα" tone="violet" icon={Icons.ListMusic} onClick={() => {}} />
      </div>
    </Surface>
  )
}

/** Loading: a skeleton holds the number's place. */
export const Loading = () => {
  return (
    <Surface>
      <div className="grid grid-cols-2 gap-3">
        <MetricCard loading value="…" label="Tracks" icon={Icons.Music2} tone="cyan" />
        <MetricCard loading value="…" label="Bangers" icon={Icons.Trophy} tone="amber" />
      </div>
    </Surface>
  )
}

/** The light theme («Solar Void»). */
export const LightTheme = () => {
  return (
    <Surface theme="light">
      <div className="grid grid-cols-2 gap-3">
        <MetricCard value={4526} countId="preview:Tracks" label="Tracks" icon={Icons.Music2} tone="cyan" />
        <MetricCard value={86} countId="preview:Bangers" label="Bangers" icon={Icons.Trophy} tone="amber" />
      </div>
    </Surface>
  )
}
