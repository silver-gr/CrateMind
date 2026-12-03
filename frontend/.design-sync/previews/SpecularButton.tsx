import { SpecularButton, Icons } from 'cratemind-frontend'

function Surface({ children, theme = 'dark' }: { children: React.ReactNode; theme?: 'dark' | 'light' }) {
  return (
    <div data-theme={theme} className="rounded-lg bg-cm-bg p-5 font-sans text-cm-text">
      {children}
    </div>
  )
}

/**
 * The Settings «Σάρωση» row: the long-running library actions (scan, analysis, JSON export, the djay and Traktor
 * imports) are `size="sm"` specular buttons; the light runs round the rim.
 */
export const SettingsScan = () => {
  return (
    <Surface>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="flex items-center gap-1.5 text-xs text-cm-muted">
          <Icons.ShieldCheck aria-hidden className="h-3.5 w-3.5 shrink-0 text-cm-chartreuse" />
          Τα αρχεία ήχου δεν τροποποιούνται.
        </p>
        <SpecularButton size="sm">
          <Icons.Scan className="h-3.5 w-3.5" />
          Έλεγχος αλλαγών
        </SpecularButton>
      </div>
    </Surface>
  )
}

/** The three sizes (the app uses `sm` only). */
export const Sizes = () => {
  return (
    <Surface>
      <div className="flex flex-wrap items-center gap-4">
        <SpecularButton size="sm"><Icons.AudioWaveform className="h-3.5 w-3.5" />BPM + Key · μόνο νέα</SpecularButton>
        <SpecularButton size="md"><Icons.Download className="h-4 w-4" />Εξαγωγή JSON</SpecularButton>
        <SpecularButton size="lg"><Icons.Download className="h-4 w-4" />Εισαγωγή key</SpecularButton>
      </div>
    </Surface>
  )
}

/** Busy and disabled: dimmed, no orbiting light (as while a job runs or with no music folder). */
export const Disabled = () => {
  return (
    <Surface>
      <div className="flex flex-wrap items-center gap-4">
        <SpecularButton size="sm" disabled>
          <Icons.Loader2 className="h-3.5 w-3.5 animate-spin" />
          Εργασία…
        </SpecularButton>
        <SpecularButton size="sm" disabled>
          <Icons.Download className="h-3 w-3" />Εισαγωγή beatgrid &amp; key
        </SpecularButton>
      </div>
    </Surface>
  )
}

/** The light theme: a darker cyan light over the violet rim. */
export const LightTheme = () => {
  return (
    <Surface theme="light">
      <SpecularButton size="sm"><Icons.Download className="h-3.5 w-3.5" />Εξαγωγή JSON</SpecularButton>
    </Surface>
  )
}
