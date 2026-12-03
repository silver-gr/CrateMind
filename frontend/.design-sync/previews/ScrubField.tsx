import { useState } from 'react'
import { ScrubField } from 'cratemind-frontend'

function Surface({ children }: { children: React.ReactNode }) {
  return (
    <div data-theme="dark" className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">{children}</div>
  )
}

const formatCueTime = (positionMs: number) => {
  const ms = Math.max(0, Math.round(positionMs))
  return `${Math.floor(ms / 60_000)}:${String(Math.floor((ms % 60_000) / 1000)).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`
}
const parseCueTime = (value: string) => {
  const m = /^(\d+):([0-5]\d)\.(\d{1,3})$/.exec(value)
  return m ? Number(m[1]) * 60_000 + Number(m[2]) * 1000 + Number(m[3].padEnd(3, '0')) : null
}

/** The cue editor's time: drag sideways, type m:ss.SSS, or step with the arrows (milliseconds). */
export const CueTime = () => {
  const [ms, setMs] = useState(62_350)
  return (
    <Surface>
      <div className="space-y-1" style={{ maxWidth: 224 }}>
        <label className="text-xs text-cm-muted" htmlFor="cue-time">Χρόνος m:ss.SSS</label>
        <ScrubField id="cue-time" value={ms} onChange={setMs} min={0} step={100} coarse={10} fine={0.1} pxPerStep={4}
          format={formatCueTime} parse={parseCueTime} className="w-full text-xs"
          hint="Σύρε ή γράψε χρόνο · βέλη ±0,1 s · Shift ±1 s · Option ±10 ms" />
      </div>
    </Surface>
  )
}

/** The transition editor's length between its ±1 bar buttons: whole bars 1–32, a fill for the share of the range. */
export const Bars = () => {
  const [bars, setBars] = useState(16)
  return (
    <Surface>
      <div className="flex max-w-sm items-center gap-1.5">
        <button type="button" className="h-8 rounded-md border border-cm-border px-2 text-xs text-cm-muted">−1 bar</button>
        <ScrubField value={bars} onChange={setBars} min={1} max={32} step={1} coarse={4} fine={null} pxPerStep={8}
          format={(b: number) => String(b)} aria-label="Μήκος μετάβασης" suffix={bars === 1 ? 'bar' : 'bars'}
          className="w-auto min-w-0 flex-[1.4] text-xs" />
        <button type="button" className="h-8 rounded-md border border-cm-border px-2 text-xs text-cm-muted">+1 bar</button>
      </div>
    </Surface>
  )
}

/** The four sizes with an inside label, and the invalid and disabled states. */
export const SizesAndStates = () => {
  return (
    <Surface>
      <div className="flex flex-wrap items-center gap-3">
        <ScrubField size="xs" label="BPM" value={145} onChange={() => {}} step={0.1} />
        <ScrubField size="sm" label="Gain" value={-3} onChange={() => {}} min={-12} max={12} suffix="dB" />
        <ScrubField size="md" label="Bars" value={8} onChange={() => {}} min={1} max={32} fine={null} />
        <ScrubField size="lg" label="BPM" value={142.5} onChange={() => {}} step={0.1} />
        <ScrubField size="md" label="Bars" value={40} onChange={() => {}} invalid />
        <ScrubField size="md" label="BPM" value={138} onChange={() => {}} disabled />
      </div>
    </Surface>
  )
}
