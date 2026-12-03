import { Gauge, Bars, GlassPanel, SectionHeader } from 'cratemind-frontend'

// Quiet Void ground: the card page is white, the app is dark by default.
function Surface({ children, theme = 'dark' }: { children: React.ReactNode; theme?: 'dark' | 'light' }) {
  return (
    <div data-theme={theme} className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      {children}
    </div>
  )
}

/** The Dashboard's coverage rings: share of tracks rated, keyed and approved. `value` is 0..1. */
export const Coverage = () => {
  return (
    <Surface>
      <GlassPanel className="max-w-sm p-4">
        <SectionHeader>Κατάσταση Νοημοσύνης</SectionHeader>
        <div className="mt-3 flex justify-around">
          <Gauge value={0.62} size={80} tone="chartreuse" sub="Χαρακτ." />
          <Gauge value={0.94} size={80} tone="cyan" sub="Key" />
          <Gauge value={0.41} size={80} tone="violet" sub="Εγκεκρ." />
        </div>
      </GlassPanel>
    </Surface>
  )
}

/** A label in place of the percent (Settings › «Σύστημα»), and the empty and full ends. */
export const LabelAndEnds = () => {
  return (
    <Surface>
      <div className="flex items-center gap-6">
        <Gauge value={0.75} size={88} tone="amber" label="3/4" sub="Σύστημα" />
        <Gauge value={0} size={88} tone="rose" sub="Ενέργεια" />
        <Gauge value={1} size={88} tone="chartreuse" sub="Key" />
      </div>
    </Surface>
  )
}

/** Its sibling `Bars`: the Dashboard's «Ισορροπία ενέργειας», tracks per energy band. */
export const EnergyBalanceBars = () => {
  return (
    <Surface>
      <GlassPanel className="max-w-sm p-4">
        <p className="mb-2 micro-label text-cm-faint">Ισορροπία ενέργειας</p>
        <Bars
          height={110}
          data={[
            { label: 'ηρεμία', value: 212, tone: 'blue' },
            { label: 'ζέσταμα', value: 540, tone: 'cyan' },
            { label: 'ροή', value: 1180, tone: 'cyan' },
            { label: 'ώθηση', value: 860, tone: 'chartreuse' },
            { label: 'αιχμή', value: 310, tone: 'chartreuse' },
          ]}
        />
      </GlassPanel>
    </Surface>
  )
}
