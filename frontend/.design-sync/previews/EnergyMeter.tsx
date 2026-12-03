import { EnergyMeter } from 'cratemind-frontend'

// Not used in the app (since 2026-12-03): taste ratings are shown in bands with BandMeter. Kept here as it renders.
function Surface({ children }: { children: React.ReactNode }) {
  return (
    <div data-theme="dark" className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      {children}
    </div>
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <span className="micro-caption w-24 shrink-0 text-cm-faint">{label}</span>
      {children}
    </div>
  )
}

/** The old 1–10 meter: energy cyan → chartreuse, darkness blue → violet. Replaced by BandMeter. */
export const Levels = () => {
  return (
    <Surface>
      <div className="flex max-w-xs flex-col gap-2">
        <Row label="Ενέργεια"><EnergyMeter value={8} /></Row>
        <Row label="Ενέργεια"><EnergyMeter value={4} /></Row>
        <Row label="Σκοτεινότητα"><EnergyMeter value={7} metric="darkness" /></Row>
        <Row label="Σκοτεινότητα"><EnergyMeter value={2} metric="darkness" /></Row>
      </div>
    </Surface>
  )
}

/** No rating: a faint dash in place of the bar. */
export const Unrated = () => {
  return (
    <Surface>
      <div className="max-w-xs">
        <Row label="Ενέργεια"><EnergyMeter value={null} /></Row>
      </div>
    </Surface>
  )
}
