import { GlassCard, SmartChip, Icons } from 'cratemind-frontend'

// Quiet Void ground: the card page is white, the app is dark by default.
function Surface({ children, theme = 'dark' }: { children: React.ReactNode; theme?: 'dark' | 'light' }) {
  return (
    <div data-theme={theme} className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      {children}
    </div>
  )
}

/** A set card in the Library inspector's «Sets» tab: icon, title, date and notes. */
export const SetCard = () => {
  return (
    <Surface>
      <div className="flex max-w-sm flex-col gap-2">
        <GlassCard className="flex flex-col gap-2.5 p-3">
          <div className="flex items-start gap-2.5">
            <Icons.Music4 className="mt-0.5 h-4 w-4 shrink-0 text-cm-violet" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium leading-snug text-cm-text">Ozora 2026 · πρωινό</p>
              <div className="mt-1 flex items-center gap-1.5">
                <Icons.Calendar className="h-3 w-3 text-cm-faint" aria-hidden="true" />
                <span className="text-xs text-cm-muted">14 Αυγ 2026</span>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-cm-faint">Ζέσταμα από 138, ανέβασμα στα 145 μέχρι τις 10:00.</p>
            </div>
          </div>
        </GlassCard>
        <GlassCard className="flex flex-col gap-2.5 p-3">
          <div className="flex items-start gap-2.5">
            <Icons.Music4 className="mt-0.5 h-4 w-4 shrink-0 text-cm-violet" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium leading-snug text-cm-text">Warehouse · techno</p>
              <div className="mt-1 flex items-center gap-1.5">
                <Icons.Calendar className="h-3 w-3 text-cm-faint" aria-hidden="true" />
                <span className="text-xs text-cm-muted">2 Νοε 2026</span>
              </div>
            </div>
          </div>
        </GlassCard>
      </div>
    </Surface>
  )
}

/** `interactive`: the whole card is a target and lifts on hover (a crate card). */
export const Interactive = () => {
  return (
    <Surface>
      <div className="grid grid-cols-2 gap-3" style={{ maxWidth: 512 }}>
        <GlassCard interactive className="space-y-1 p-4">
          <p className="text-ui leading-5 font-semibold text-cm-text">Πρωινά</p>
          <p className="font-mono text-2xs text-cm-faint">darkness:0-2 melody:7+</p>
          <p className="text-xs text-cm-muted">86 κομμάτια</p>
        </GlassCard>
        <GlassCard interactive className="space-y-1 p-4">
          <p className="text-ui leading-5 font-semibold text-cm-text">Κορύφωση</p>
          <p className="font-mono text-2xs text-cm-faint">energy:9+ OR role:peak</p>
          <p className="text-xs text-cm-muted">142 κομμάτια</p>
        </GlassCard>
      </div>
    </Surface>
  )
}

/** `spotlight`: a recommendation card; a pointer over it draws a soft light (none at rest). */
export const Spotlight = () => {
  return (
    <Surface>
      <GlassCard spotlight className="max-w-sm p-3">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium leading-5 text-cm-text">Lost In Translation</div>
            <div className="truncate text-xs text-cm-muted">Infected Mushroom</div>
          </div>
          <div className="shrink-0 text-right">
            <div className="font-mono text-xl font-bold leading-none tabular-nums text-cm-cyan">87%</div>
            <div className="mt-0.5 micro-caption text-cm-faint">ταίριασμα</div>
          </div>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-2xs text-cm-muted">
          <span className="font-mono tabular-nums">143 BPM</span>
          <SmartChip tone="violet" className="px-1.5 py-0 font-mono text-2xs">9A</SmartChip>
          <SmartChip tone="blue" className="px-1.5 py-0 text-2xs">Full-on</SmartChip>
        </div>
      </GlassCard>
    </Surface>
  )
}
