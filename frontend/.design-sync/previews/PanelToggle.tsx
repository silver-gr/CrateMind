import { PanelToggle, TooltipProvider, Icons } from 'cratemind-frontend'

// The panel buttons live in the 40 px top bar: the nav bar's (a compass) first after the
// corner, then the page's left panel; the page's right panel heads the right
// group. Each cell draws that strip of shell.
function Bar({ children, theme = 'dark' }: { children: React.ReactNode; theme?: 'dark' | 'light' }) {
  return (
    <TooltipProvider delayDuration={300}>
      <div data-theme={theme} className="overflow-hidden rounded-lg bg-cm-bg font-sans text-cm-text">
        <div className="flex h-10 items-center gap-1.5 border-b border-cm-border px-4">{children}</div>
        <div className="px-6 py-4 text-sm text-cm-muted">Αρχεία · 4.526 κομμάτια</div>
      </div>
    </TooltipProvider>
  )
}

const noop = () => {}

/** The Library's top bar: nav bar and filters shown (cyan on a cyan tint), the inspector hidden (muted, no fill). */
export const TopBar = () => {
  return (
    <Bar>
      <PanelToggle side="left" icon={Icons.Compass} title="Μπάρα πλοήγησης" label="Απόκρυψη μπάρας πλοήγησης" pressed shortcut="⌘B" onToggle={noop} />
      <PanelToggle side="left" icon={Icons.ListFilter} title="Φίλτρα, καλλιτέχνες και ιστορικό" label="Απόκρυψη φίλτρων" pressed onToggle={noop} />
      <span className="flex-1" />
      <PanelToggle side="right" title="Κομμάτι, crates και sets" label="Εμφάνιση στοιχείων κομματιού" pressed={false} shortcut="⌘." onToggle={noop} />
    </Bar>
  )
}

/** Every panel hidden: the same buttons, all muted, so the way back is always there. */
export const AllHidden = () => {
  return (
    <Bar>
      <PanelToggle side="left" icon={Icons.Compass} title="Μπάρα πλοήγησης" label="Εμφάνιση μπάρας πλοήγησης" pressed={false} shortcut="⌘B" onToggle={noop} />
      <PanelToggle side="left" icon={Icons.LibraryIcon} title="Υποψήφια tracks" label="Εμφάνιση υποψηφίων tracks" pressed={false} onToggle={noop} />
      <span className="flex-1" />
      <PanelToggle side="right" title="Επιλεγμένο set" label="Εμφάνιση επιλεγμένου set" pressed={false} shortcut="⌘." onToggle={noop} />
    </Bar>
  )
}

/** On the light theme («Solar Void»). */
export const LightTheme = () => {
  return (
    <Bar theme="light">
      <PanelToggle side="left" icon={Icons.Compass} title="Μπάρα πλοήγησης" label="Απόκρυψη μπάρας πλοήγησης" pressed shortcut="⌘B" onToggle={noop} />
      <span className="flex-1" />
      <PanelToggle side="right" title="Πληκτρολόγιο και στοιχεία κομματιού" label="Απόκρυψη πλαϊνού panel" pressed shortcut="⌘." onToggle={noop} />
    </Bar>
  )
}
