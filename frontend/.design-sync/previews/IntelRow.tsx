import { IntelRow, GlassPanel, SectionHeader } from 'cratemind-frontend'

// Quiet Void ground: the card page is white, the app is dark by default.
function Surface({ children, theme = 'dark' }: { children: React.ReactNode; theme?: 'dark' | 'light' }) {
  return (
    <div data-theme={theme} className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      {children}
    </div>
  )
}

/** A ratio with its thin bar, as the Dashboard's «Bangers / σύνολο». */
export const WithProgress = () => {
  return (
    <Surface>
      <GlassPanel className="max-w-sm p-4">
        <SectionHeader>Κατάσταση Νοημοσύνης</SectionHeader>
        <IntelRow label="Bangers / σύνολο" value="18%" tone="amber" pct={0.18} />
        <IntelRow label="Με key" value="94%" tone="cyan" pct={0.94} />
        <IntelRow label="Εγκεκριμένα" value="41%" tone="violet" pct={0.41} />
      </GlassPanel>
    </Surface>
  )
}

/** Settings › «Κατάσταση»: the tools and the library, each with a status dot (rose when missing). */
export const SystemStatus = () => {
  return (
    <Surface>
      <div className="grid max-w-md grid-cols-2 gap-x-6">
        <IntelRow className="py-1" label="ffprobe" value="OK" tone="cyan" />
        <IntelRow className="py-1" label="fpcalc" value="—" tone="muted" />
        <IntelRow className="py-1" label="Βάση Δεδομένων" value="OK" tone="cyan" />
        <IntelRow className="py-1" label="Βιβλιοθήκη" value="2" tone="chartreuse" />
      </div>
    </Surface>
  )
}

/** «Στοιχεία κομματιού» on the tagging page: BPM and key take their own colours. */
export const TrackFacts = () => {
  return (
    <Surface>
      <div className="max-w-xs">
        <IntelRow label="BPM" value="143" tone="blue" />
        <IntelRow label="Key" value="8A" tone="violet" />
        <IntelRow label="Είδος" value="Psytrance" tone="cyan" />
        <IntelRow label="Διάρκεια" value="7:24" tone="cyan" />
        <IntelRow label="Παίχτηκε" value="3×" tone="amber" />
        <IntelRow label="Κατάσταση" value="Εγκεκριμένο" tone="chartreuse" />
      </div>
    </Surface>
  )
}
