import { useState } from 'react'
import { Segmented } from 'cratemind-frontend'

function Surface({ children }: { children: React.ReactNode }) {
  return (
    <div data-theme="dark" className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">{children}</div>
  )
}

function Row({ label, value, children }: { label: string; value: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <span className="micro-caption text-cm-faint">{label}</span>
        <span className="font-mono text-xs tabular-nums text-cm-text">{value}</span>
      </div>
      {children}
    </div>
  )
}

/** Read-only ten-step meters with the two ramps (energy cyan→chartreuse, darkness blue→violet) and an empty one. */
export const Ramps = () => {
  return (
    <Surface>
      <div className="flex max-w-xs flex-col gap-4">
        <Row label="Ενέργεια" value="8"><Segmented value={8} max={10} ramp="energy" ariaLabel="Ενέργεια" /></Row>
        <Row label="Σκοτεινότητα" value="6"><Segmented value={6} max={10} ramp="darkness" ariaLabel="Σκοτεινότητα" /></Row>
        <Row label="Ενέργεια" value="—"><Segmented value={null} max={10} ramp="energy" ariaLabel="Ενέργεια" /></Row>
      </div>
    </Surface>
  )
}

/** Flat tones and other lengths: valence in cyan, «Σιγουριά» on five steps in amber. */
export const Tones = () => {
  return (
    <Surface>
      <div className="flex max-w-xs flex-col gap-4">
        <Row label="Θετικότητα" value="7"><Segmented value={7} max={10} tone="cyan" ariaLabel="Θετικότητα" /></Row>
        <Row label="Σιγουριά" value="3"><Segmented value={3} max={5} tone="amber" ariaLabel="Σιγουριά" /></Row>
      </div>
    </Surface>
  )
}

/** A setter (therapy's ten steps): a press anywhere on the row sets the value under the pointer. */
export const Setter = () => {
  const [arousal, setArousal] = useState<number | null>(5)
  return (
    <Surface>
      <div className="max-w-xs">
        <Row label="Διέγερση" value={String(arousal ?? '—')}>
          <Segmented value={arousal} max={10} ramp="energy" className="h-3" ariaLabel="Διέγερση" onChange={setArousal} />
        </Row>
      </div>
    </Surface>
  )
}
