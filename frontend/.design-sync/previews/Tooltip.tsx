import { TooltipProvider, Tooltip, TooltipTrigger, TooltipContent, TipWithKey, Icons } from 'cratemind-frontend'

// A bubble portals to <body> and sits on its trigger, so the cell paints the
// app's ground first (a plain block: the card's cell is transformed, so a fixed
// one would collapse). In the app a control takes its bubble through `Tip`,
// which opens on hover after 300 ms; here the same bubble is held open.
const barIcon = 'flex size-6 shrink-0 items-center justify-center rounded-md text-cm-muted transition hover:bg-cm-contrast/10 hover:text-cm-text'

/** The app's bubble open on two real controls: a top-bar button (its name and shortcut, under the bar) and a deck's Sync (above it). */
export const Open = () => {
  return (
    <TooltipProvider>
      <div style={{ minHeight: '100vh', background: 'var(--cm-bg)' }} className="font-sans text-cm-text">
        <div className="flex h-10 items-center gap-2 border-b border-cm-border px-4">
          <Tooltip open>
            <TooltipTrigger asChild>
              <button type="button" aria-label="Μπάρα πλοήγησης" aria-pressed="true"
                className="flex size-6 shrink-0 items-center justify-center rounded-md bg-cm-cyan/15 text-cm-cyan [&_svg]:size-4">
                <Icons.Compass aria-hidden />
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom"><TipWithKey shortcut="⌘B">Απόκρυψη μπάρας πλοήγησης</TipWithKey></TooltipContent>
          </Tooltip>
          <span className="flex-1" />
          <button type="button" aria-label="Επιλογή φόντου" className={barIcon}><Icons.Palette className="size-4" /></button>
          <button type="button" aria-label="Εναλλαγή θέματος" className={barIcon}><Icons.Sun className="size-4" /></button>
        </div>
        <div className="flex justify-center" style={{ paddingTop: 220 }}>
          <Tooltip open>
            <TooltipTrigger asChild>
              <button type="button" className="rounded-md border border-cm-border px-3 py-1 font-mono text-xs font-semibold text-cm-muted">SYNC</button>
            </TooltipTrigger>
            <TooltipContent side="top">Sync: κλειδώνει tempo και beats στο άλλο deck. Ξαναπάτα για να το αφήσεις.</TooltipContent>
          </Tooltip>
        </div>
      </div>
    </TooltipProvider>
  )
}
