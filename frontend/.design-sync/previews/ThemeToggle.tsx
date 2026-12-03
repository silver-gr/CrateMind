import { ThemeToggle, TooltipProvider, Icons } from 'cratemind-frontend'

// The theme toggle sits right of the centre in the 40 px top bar, after
// «Επιλογή φόντου» and before the clock. A click switches the whole app's
// theme, so the cells show it at rest.
const barIcon = 'flex size-6 shrink-0 items-center justify-center rounded-md text-cm-muted transition hover:bg-cm-contrast/10 hover:text-cm-text [&_svg]:size-4'

/** In the top bar's right group: the night theme shows the sun (the way to «Solar Void»). */
export const InTopBar = () => {
  return (
    <TooltipProvider delayDuration={300}>
      <div data-theme="dark" className="overflow-hidden rounded-lg bg-cm-bg font-sans text-cm-text">
        <div className="flex h-10 items-center gap-1.5 border-b border-cm-border px-4">
          <span className="flex-1" />
          <button type="button" aria-label="Επιλογή φόντου" className={barIcon}><Icons.Palette /></button>
          <ThemeToggle tooltipSide="bottom" className={barIcon} />
          <span className="ml-2 font-mono text-xs tabular-nums text-cm-muted">23:41</span>
        </div>
        <div className="px-6 py-4 text-sm text-cm-muted">Set Builder · Ozora 2026 · πρωινό</div>
      </div>
    </TooltipProvider>
  )
}

/** Its own size (36 px, the footer icon button) when no class is given. */
export const Default = () => {
  return (
    <TooltipProvider delayDuration={300}>
      <div data-theme="dark" className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
        <div className="flex items-center gap-3">
          <ThemeToggle />
          <span className="text-sm text-cm-muted">Θέμα: Νυχτερινό Κενό</span>
        </div>
      </div>
    </TooltipProvider>
  )
}
