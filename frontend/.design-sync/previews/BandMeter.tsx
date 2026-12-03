import { useState } from 'react'
import { BandMeter } from 'cratemind-frontend'

// Quiet Void ground: the card page is white, the app is dark by default.
function Surface({ children, theme = 'dark' }: { children: React.ReactNode; theme?: 'dark' | 'light' }) {
  return (
    <div data-theme={theme} className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      {children}
    </div>
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '9rem 1fr', alignItems: 'center', gap: 12 }}>
      <span className="micro-caption text-cm-faint">{label}</span>
      {children}
    </div>
  )
}

/** The compact meter, as in a track row: five bands for energy and darkness, three for melody. */
export const Meters = () => {
  return (
    <Surface>
      <div className="flex max-w-sm flex-col gap-3">
        <Row label="Ενέργεια · ζέσταμα"><BandMeter scale="energy" label="Ενέργεια" value={4} /></Row>
        <Row label="Ενέργεια · κορύφωση"><BandMeter scale="energy" label="Ενέργεια" value={10} /></Row>
        <Row label="Σκοτεινότητα"><BandMeter scale="darkness" label="Σκοτεινότητα" value={8} /></Row>
        <Row label="Μελωδία"><BandMeter scale="melody" label="Μελωδία" value={5} /></Row>
        <Row label="Χωρίς τιμή"><BandMeter scale="energy" label="Ενέργεια" value={null} /></Row>
      </div>
    </Surface>
  )
}

/** The editor's layout: each band named under its pill; a press sets the band, a press on the lit band clears it. */
export const Labelled = () => {
  const [energy, setEnergy] = useState<number | null>(6)
  const [darkness, setDarkness] = useState<number | null>(4)
  const [melody, setMelody] = useState<number | null>(2)
  const toValue = (scale: 'energy' | 'darkness' | 'melody', band: number | null) =>
    band == null ? null : scale === 'melody' ? [2, 5, 8][band - 1] : band * 2
  return (
    <Surface>
      <div className="flex max-w-md flex-col gap-4">
        <div>
          <p className="micro-label mb-1 text-cm-muted">Ενέργεια</p>
          <BandMeter layout="labelled" scale="energy" label="Ενέργεια" value={energy}
            onChange={b => setEnergy(toValue('energy', b))} />
        </div>
        <div>
          <p className="micro-label mb-1 text-cm-muted">Σκοτεινότητα</p>
          <BandMeter layout="labelled" scale="darkness" label="Σκοτεινότητα" value={darkness}
            onChange={b => setDarkness(toValue('darkness', b))} />
        </div>
        <div>
          <p className="micro-label mb-1 text-cm-muted">Μελωδία</p>
          <BandMeter layout="labelled" scale="melody" label="Μελωδία" value={melody}
            onChange={b => setMelody(toValue('melody', b))} />
        </div>
      </div>
    </Surface>
  )
}

/** The same meters on the light theme («Solar Void»): lightness comes from the theme's ramp tokens. */
export const LightTheme = () => {
  return (
    <Surface theme="light">
      <div className="flex max-w-sm flex-col gap-3">
        <Row label="Ενέργεια"><BandMeter scale="energy" label="Ενέργεια" value={8} /></Row>
        <Row label="Σκοτεινότητα"><BandMeter scale="darkness" label="Σκοτεινότητα" value={6} /></Row>
        <Row label="Μελωδία"><BandMeter scale="melody" label="Μελωδία" value={8} /></Row>
      </div>
    </Surface>
  )
}
