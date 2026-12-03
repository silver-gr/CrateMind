import { Badge } from 'cratemind-frontend'

// Quiet Void ground: the card page is white, the app is dark by default.
function Surface({ children, theme = 'dark' }: { children: React.ReactNode; theme?: 'dark' | 'light' }) {
  return (
    <div data-theme={theme} className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      {children}
    </div>
  )
}

/** The four base variants (shadcn Badge): the base under SmartChip and StatusBadge. */
export const Variants = () => {
  return (
    <Surface>
      <div className="flex flex-wrap items-center gap-2">
        <Badge>Νέο</Badge>
        <Badge variant="secondary">FLAC</Badge>
        <Badge variant="outline">Ozora 2026</Badge>
        <Badge variant="destructive">Λείπει το αρχείο</Badge>
      </div>
    </Surface>
  )
}

/** Outline badges as facts on a track row: tempo, key, format, a count. */
export const TrackFacts = () => {
  return (
    <Surface>
      <div className="flex flex-col gap-2">
        <p className="text-sm font-medium">Astrix — Deep Jungle Walk</p>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" className="font-mono">142 BPM</Badge>
          <Badge variant="outline" className="font-mono">8A</Badge>
          <Badge variant="secondary">MP3 320</Badge>
          <Badge variant="outline">3 sets</Badge>
        </div>
      </div>
    </Surface>
  )
}

/** The light theme («Solar Void»). */
export const LightTheme = () => {
  return (
    <Surface theme="light">
      <div className="flex flex-wrap items-center gap-2">
        <Badge>Νέο</Badge>
        <Badge variant="secondary">WAV</Badge>
        <Badge variant="outline">Warm-up crate</Badge>
        <Badge variant="destructive">Διπλότυπο</Badge>
      </div>
    </Surface>
  )
}
