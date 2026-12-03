import { useState } from 'react'
import { KeyWheel } from 'cratemind-frontend'

// Quiet Void ground: the card page is white, the app is dark by default.
function Surface({ children, theme = 'dark' }: { children: React.ReactNode; theme?: 'dark' | 'light' }) {
  return (
    <div data-theme={theme} className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      {children}
    </div>
  )
}

// Tracks per Camelot key in a psytrance library: minor keys (A, inner ring) dominate.
const COUNTS: Record<string, number> = {
  '1A': 210, '2A': 168, '3A': 142, '4A': 238, '5A': 296, '6A': 344, '7A': 312, '8A': 402, '9A': 288, '10A': 226,
  '11A': 251, '12A': 187, '1B': 38, '2B': 22, '3B': 31, '4B': 45, '5B': 52, '6B': 41, '7B': 29, '8B': 66,
  '9B': 48, '10B': 35, '11B': 27, '12B': 33,
}

/** «Αρμονία τονικοτήτων»: slice brightness is the track count; a pick lights the key and its harmonic neighbours. */
export const Harmony = () => {
  const [selected, setSelected] = useState<string | null>('8A')
  return (
    <Surface>
      <div className="flex flex-col items-center gap-3">
        <KeyWheel counts={COUNTS} selected={selected} onSelect={setSelected} size={340} />
        <div className="flex flex-wrap justify-center gap-x-5 gap-y-1 text-xs text-cm-muted">
          <span>A · Minor (εσωτερικά)</span><span>B · Major (εξωτερικά)</span>
        </div>
      </div>
    </Surface>
  )
}

/** As a filter in the Library's «Φίλτρα»: 8A wanted, 5A kept out, the keys that mix with 8A dashed. */
export const Filter = () => {
  return (
    <Surface>
      <div style={{ width: 260 }}>
        <p className="micro-label mb-2 text-cm-faint">Key</p>
        <KeyWheel
          size={236}
          className="mx-auto h-auto"
          marks={{ '8A': 'in', '5A': 'out' }}
          toned={new Set(['7A', '9A', '8B'])}
          onSelect={() => {}}
        />
        <p className="mt-1.5 text-center text-2xs leading-4 text-cm-faint">1 key μέσα, 1 εκτός.</p>
      </div>
    </Surface>
  )
}

/** Set Builder's compact wheel: read-only, showing the deck track's key against the set. */
export const Compact = () => {
  return (
    <Surface>
      <div className="flex flex-col items-center gap-2" style={{ width: 260 }}>
        <KeyWheel counts={COUNTS} selected="6A" size={236} />
        <div className="w-full text-center text-2xs text-cm-muted">
          <div className="truncate">Vini Vici — The Tribe</div>
          <div className="text-cm-faint">6A · ταιριάζει με 5A, 7A, 6B</div>
        </div>
      </div>
    </Surface>
  )
}
