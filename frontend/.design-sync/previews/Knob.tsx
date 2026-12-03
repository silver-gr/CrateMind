import { useState } from 'react'
import { Knob } from 'cratemind-frontend'

function Surface({ children }: { children: React.ReactNode }) {
  return (
    <div data-theme="dark" className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">{children}</div>
  )
}

const eqDb = (v: number) => (v >= 0 ? v * 6 : v * 26)
const eqText = (v: number) => `${eqDb(v) > 0 ? '+' : ''}${eqDb(v).toFixed(1)} dB`
const lowText = (v: number) => (v <= -1 ? 'Κομμένο' : eqText(v))
const filterText = (v: number) => (Math.abs(v) < 0.03 ? 'Κλειστό' : `${v < 0 ? 'LP' : 'HP'} ${Math.round(Math.abs(v) * 100)}%`)

/** One deck's knob column at the mixer's edge, as in the dock: TRIM, HIGH, MID, LOW, FILTER, arcs in the deck's colour. */
function Column({ deck, initial }: { deck: 'A' | 'B'; initial: [number, number, number, number, number] }) {
  const [v, setV] = useState(initial)
  const set = (i: number) => (x: number) => setV(prev => prev.map((p, j) => (j === i ? x : p)) as typeof initial)
  const label = 'text-legend'
  return (
    <div role="group" aria-label={`Mixer Deck ${deck}`}
      className="flex flex-col items-center justify-between rounded-md bg-cm-panel/40 py-1"
      style={{ width: 46, height: 216, gap: 2, ['--deck' as string]: deck === 'A' ? 'var(--cm-deck-a)' : 'var(--cm-deck-b)', ['--cm-knob' as string]: '32px' }}>
      <Knob label="TRIM" value={v[0]} valueText={eqText} labelClassName={label} onChange={set(0)} />
      <Knob label="HIGH" value={v[1]} valueText={eqText} labelClassName={label} onChange={set(1)} />
      <Knob label="MID" value={v[2]} valueText={eqText} labelClassName={label} onChange={set(2)} />
      <Knob label="LOW" value={v[3]} valueText={lowText} labelClassName={label} onChange={set(3)} />
      <Knob label="FILTER" value={v[4]} valueText={filterText} labelClassName={label} onChange={set(4)} />
    </div>
  )
}

/** Both decks' columns: Deck A (cyan) with MID cut and a high-pass filter, Deck B (lime) with the LOW killed (rose dot). */
export const MixerColumns = () => {
  return (
    <Surface>
      <div className="flex items-start gap-6">
        <Column deck="A" initial={[0, 0, -0.35, 0, 0.4]} />
        <Column deck="B" initial={[0.2, 0.15, 0, -1, 0]} />
      </div>
    </Surface>
  )
}

/** A row at rest and off rest: centre (no arc, no dot), boosted, cut, and the unipolar FX «WET» from the left end. */
export const Positions = () => {
  const [wet, setWet] = useState(0.1)
  return (
    <Surface>
      <div className="flex items-start gap-5" style={{ ['--deck' as string]: 'var(--cm-deck-a)', ['--cm-knob' as string]: '36px' }}>
        <Knob label="HIGH" value={0} valueText={eqText} onChange={() => {}} />
        <Knob label="MID" value={0.6} valueText={eqText} onChange={() => {}} />
        <Knob label="LOW" value={-0.5} valueText={lowText} onChange={() => {}} />
        <Knob label="LOW" value={-1} valueText={lowText} onChange={() => {}} />
        <Knob unipolar label="WET" ariaLabel="Ποσότητα εφέ, Deck A" value={wet} onChange={setWet} valueText={x => `${Math.round((x + 1) * 50)}%`} />
      </div>
    </Surface>
  )
}
