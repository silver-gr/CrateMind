import { ElectricFrame, GlassPanel, SmartChip } from 'cratemind-frontend'

// Quiet Void ground: the card page is white, the app is dark by default.
function Surface({ children, theme = 'dark' }: { children: React.ReactNode; theme?: 'dark' | 'light' }) {
  return (
    <div data-theme={theme} className="rounded-lg bg-cm-bg p-8 font-sans text-cm-text">
      {children}
    </div>
  )
}

function HeroCard() {
  return (
    <GlassPanel strong className="relative overflow-hidden p-0">
      <div className="relative flex gap-4 p-5">
        <div className="h-20 w-20 shrink-0 rounded-lg" style={{ background: 'var(--cm-bg-2)', border: '1px solid var(--cm-border)' }} />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="micro-label text-cm-chartreuse">Κύριο crate</span>
          <h2 className="mt-1 truncate text-xl font-bold leading-tight">Ozora · πρωινό peak</h2>
          <div className="mt-1.5 flex flex-wrap gap-1">
            <SmartChip tone="chartreuse" className="text-2xs">ενέργεια ώθηση</SmartChip>
            <SmartChip tone="violet" className="text-2xs">σκοτεινότητα αρκετό</SmartChip>
            <SmartChip tone="cyan" className="text-2xs">bpm:142-146</SmartChip>
          </div>
        </div>
      </div>
    </GlassPanel>
  )
}

/**
 * The Dashboard's «Κύριο crate» hero with its frame lit (chartreuse, 30 fps). In the app the frame draws only while
 * the pointer or the keyboard focus is on the card (`active={hovered || focused}`); at rest it is faded out.
 */
export const HeroHovered = () => {
  return (
    <Surface>
      <ElectricFrame maxFps={30} active>
        <HeroCard />
      </ElectricFrame>
    </Surface>
  )
}

/** The same hero at rest (`active={false}`): the frame is faded out and its loop stopped — the look most of the time. */
export const HeroAtRest = () => {
  return (
    <Surface>
      <ElectricFrame maxFps={30} active={false}>
        <HeroCard />
      </ElectricFrame>
    </Surface>
  )
}

/**
 * The playing deck's edge (`DeckElectricEdge`): the deck's colour token, a thicker 2.5 px line and a 12 px radius,
 * lit only while that deck plays.
 */
export const DeckPlaying = () => {
  return (
    <Surface>
      <ElectricFrame token="--cm-deck-a" fallback={{ dark: '#00e0f5', light: '#00639a' }} borderRadius={12}
        lineWidth={2.5} glow={0.22} octaves={4} sampleSpacing={4} maxFps={30} active>
        <div className="flex items-center justify-between rounded-xl px-4 py-3"
          style={{ background: 'var(--cm-bg-2)', border: '1px solid var(--cm-border)' }}>
          <div className="min-w-0">
            <p className="micro-caption text-cm-faint">Deck A</p>
            <p className="truncate text-sm font-semibold">Astrix — Deep Jungle Walk</p>
          </div>
          <span className="font-mono text-xs tabular-nums text-cm-muted">145.0 BPM · 8A</span>
        </div>
      </ElectricFrame>
    </Surface>
  )
}
