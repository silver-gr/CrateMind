import { Slider } from 'cratemind-frontend'

function Surface({ children }: { children: React.ReactNode }) {
  return (
    <div data-theme="dark" className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">{children}</div>
  )
}

/** One thumb, as the Maximizer's controls: a caption, the value in mono, the slider under them. */
export const Single = () => {
  return (
    <Surface>
      <div className="max-w-xs">
        <div className="flex items-center justify-between">
          <span className="micro-caption text-cm-faint">Στόχος έντασης</span>
          <span className="font-mono text-2xs tabular-nums text-cm-muted">−9,0 LUFS</span>
        </div>
        <Slider className="mt-2" min={-14} max={-6} step={0.5} defaultValue={[-9]} aria-label="Στόχος έντασης" />
      </div>
    </Surface>
  )
}

/** A range with two thumbs, as the «Φίλτρα» panel's BPM range. */
export const Range = () => {
  return (
    <Surface>
      <div className="max-w-xs">
        <p className="micro-label mb-1 text-cm-muted">BPM</p>
        <div className="mb-2 flex justify-end font-mono text-2xs tabular-nums text-cm-muted">138–148</div>
        <Slider min={120} max={160} step={1} defaultValue={[138, 148]} thumbLabels={['Ελάχιστο BPM', 'Μέγιστο BPM']} />
      </div>
    </Surface>
  )
}

/** Disabled (half opacity), as the crossfader when Settings › Decks sets it «Ανενεργό». */
export const Disabled = () => {
  return (
    <Surface>
      <div className="max-w-xs">
        <p className="micro-caption mb-2 text-cm-faint">Crossfader · ανενεργός</p>
        <Slider min={-1} max={1} step={0.01} defaultValue={[0]} disabled aria-label="Crossfader" />
      </div>
    </Surface>
  )
}
