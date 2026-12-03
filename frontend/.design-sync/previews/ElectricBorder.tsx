import { ElectricBorder } from 'cratemind-frontend'

function Surface({ children }: { children: React.ReactNode }) {
  return (
    <div data-theme="dark" className="rounded-lg bg-cm-bg p-8 font-sans text-cm-text">
      {children}
    </div>
  )
}

/**
 * The raw canvas border that `ElectricFrame` wraps; the app never mounts it directly (use `ElectricFrame`, which
 * resolves a `--cm-*` token to the hex this needs). Shown in Deck A's dark hex, the token's own fallback.
 */
export const Default = () => {
  return (
    <Surface>
      <ElectricBorder color="#00e0f5" borderRadius={14} speed={0.7} chaos={0.08} lineWidth={1.5} maxFps={30}>
        <div className="rounded-xl px-5 py-4" style={{ background: 'var(--cm-bg-2)', border: '1px solid var(--cm-border)' }}>
          <p className="micro-label text-cm-muted">Deck A</p>
          <p className="mt-1 text-sm font-semibold">Vini Vici — The Tribe</p>
          <p className="mt-0.5 font-mono text-xs text-cm-faint">138.0 BPM · 9A</p>
        </div>
      </ElectricBorder>
    </Surface>
  )
}
