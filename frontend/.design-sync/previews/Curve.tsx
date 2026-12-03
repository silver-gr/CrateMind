import { Curve, GlassPanel, SectionHeader } from 'cratemind-frontend'

// Quiet Void ground: the card page is white, the app is dark by default.
function Surface({ children, theme = 'dark' }: { children: React.ReactNode; theme?: 'dark' | 'light' }) {
  return (
    <div data-theme={theme} className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      {children}
    </div>
  )
}

// A 16-track night set: warm-up, a climb to the peak, a breather, then the second peak. Energy and darkness in
// bands 1–5 (the DJ profile), BPM raw; null where a track is not rated yet.
const ENERGY = [2, 2, 3, 3, 3, 4, null, 4, 5, 5, 3, 4, 4, 5, 5, 4]
const DARKNESS = [1, 1, 2, 2, 3, 3, 3, 4, 4, 5, 3, 3, 4, 4, 5, 5]
const BPM = [138, 138, 139, 140, 140, 141, 142, 142, 143, 143, 141, 142, 143, 144, 145, 145]

/** Set Builder's «Καμπύλη ενέργειας»: the energy line, with BPM and darkness side by side under it. */
export const SetCurves = () => {
  return (
    <Surface>
      <GlassPanel className="max-w-sm p-4">
        <SectionHeader>Καμπύλη ενέργειας</SectionHeader>
        <div className="space-y-3">
          <Curve values={ENERGY} min={1} max={5} color="var(--color-cm-chartreuse)" height={64} />
          <div className="grid grid-cols-2 gap-3">
            <Curve label="BPM" values={BPM} color="var(--color-cm-blue)" height={28} />
            <Curve label="Σκοτεινότητα" values={DARKNESS} min={1} max={5} color="var(--color-cm-violet)" height={28} />
          </div>
        </div>
      </GlassPanel>
    </Surface>
  )
}

/** With `breaks`: the line starts again where the style moves more than one rung (energy is rated within a style). */
export const StyleBreak = () => {
  return (
    <Surface>
      <GlassPanel className="max-w-sm p-4">
        <SectionHeader>Καμπύλη ενέργειας</SectionHeader>
        <div className="space-y-3">
          <Curve values={[2, 3, 3, 4, 4, 5, 2, 2, 3, 4, 4, 5]} min={1} max={5} breaks={[6]} color="var(--color-cm-chartreuse)" height={64} />
          <p className="text-2xs text-cm-faint">
            Η γραμμή σπάει όπου το είδος αλλάζει πάνω από ένα σκαλί: η ενέργεια βαθμολογείται μέσα στο είδος κάθε track.
          </p>
        </div>
      </GlassPanel>
    </Surface>
  )
}

/** No rated track yet: a dashed box with «Χωρίς δεδομένα». */
export const NoData = () => {
  return (
    <Surface>
      <div className="grid max-w-sm grid-cols-2 gap-3">
        <Curve label="BPM" values={BPM.slice(0, 6)} color="var(--color-cm-blue)" height={28} />
        <Curve label="Σκοτεινότητα" values={[null, null, null, null]} min={1} max={5} color="var(--color-cm-violet)" height={28} />
      </div>
    </Surface>
  )
}
