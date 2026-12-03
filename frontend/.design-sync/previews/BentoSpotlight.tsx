import { BentoSpotlight, MetricCard, Icons } from 'cratemind-frontend'

function Surface({ children }: { children: React.ReactNode }) {
  return (
    <div data-theme="dark" className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      {children}
    </div>
  )
}

const TILES = [
  { key: 'tracks', value: '4.526', label: 'Κομμάτια', icon: Icons.LibraryIcon, tone: 'cyan' },
  { key: 'approved', value: '1.318', label: 'Εγκεκριμένα', icon: Icons.CheckCircle2, tone: 'chartreuse' },
  { key: 'crates', value: '42', label: 'Crates', icon: Icons.Archive, tone: 'amber' },
  { key: 'sets', value: '17', label: 'Sets', icon: Icons.ListMusic, tone: 'violet' },
] as const

function Tiles({ lit }: { lit?: string }) {
  return (
    <>
      {TILES.map(t => (
        <div key={t.key} className="bento-card rounded-2xl"
          style={t.key === lit ? ({ '--glow-intensity': 1, '--glow-x': '70%', '--glow-y': '10%' } as React.CSSProperties) : undefined}>
          <MetricCard value={t.value} label={t.label} icon={t.icon} tone={t.tone} animate={false} />
        </div>
      ))}
    </>
  )
}

/** The Dashboard's stat strip at rest: each tile is a `.bento-card`; nothing glows until the pointer comes near. */
export const StatStrip = () => {
  return (
    <Surface>
      <BentoSpotlight className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Tiles />
      </BentoSpotlight>
    </Surface>
  )
}

/**
 * The pointer near one tile: its rim lights in cyan by proximity (set statically here through `--glow-intensity`,
 * `--glow-x`, `--glow-y`, which the spotlight drives from the pointer in the app; off under reduced motion).
 */
export const PointerNear = () => {
  return (
    <Surface>
      <BentoSpotlight className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Tiles lit="approved" />
      </BentoSpotlight>
    </Surface>
  )
}
