import { ResizeHandle, TooltipProvider, Icons } from 'cratemind-frontend'

// The handle belongs to the shell: it sits on the edge between a side column
// and the page. Each cell draws that strip of shell on the dark ground.
function Shell({ children }: { children: React.ReactNode }) {
  return (
    <TooltipProvider delayDuration={300}>
      <div data-theme="dark" className="overflow-hidden rounded-lg bg-cm-bg font-sans text-cm-text" style={{ height: 180 }}>
        {children}
      </div>
    </TooltipProvider>
  )
}

function Nav() {
  const items: [typeof Icons.Search, string, boolean][] = [
    [Icons.LayoutDashboard, 'Αρχική', false],
    [Icons.LibraryIcon, 'Βιβλιοθήκη', true],
    [Icons.ListMusic, 'Set Builder', false],
    [Icons.Tags, 'Χαρακτηρισμός tracks', false],
  ]
  return (
    <ul className="space-y-0.5 p-3">
      {items.map(([Icon, label, current]) => (
        <li key={label} className={current ? 'row-current flex items-center gap-2 rounded-md px-2 py-1.5 text-sm' : 'flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-cm-muted'}>
          <Icon className="size-4" />{label}
        </li>
      ))}
    </ul>
  )
}

function Sidebar({ dragging }: { dragging: boolean }) {
  return (
    <div className="relative flex h-full shrink-0 flex-col border-r border-cm-border bg-cm-bg-2" style={{ width: 224 }}>
      <Nav />
      <ResizeHandle orientation="vertical" isDragging={dragging} ariaLabel="Αλλαγή πλάτους αριστερής μπάρας"
        className="absolute -right-1.5 top-0 bottom-0 z-30" collapse={{ side: 'right', shortcut: '⌘B' }} />
    </div>
  )
}

/** At rest: the sidebar's edge shows only its hairline; the handle draws nothing until hovered or focused. */
export const AtRest = () => {
  return (
    <Shell>
      <div className="flex h-full">
        <Sidebar dragging={false} />
        <div className="flex-1 px-6 py-5 text-sm text-cm-muted">Βιβλιοθήκη · 4.526 κομμάτια</div>
      </div>
    </Shell>
  )
}

/** While dragged: a cyan line down the edge with a grip pip at its centre. */
export const Dragging = () => {
  return (
    <Shell>
      <div className="flex h-full">
        <Sidebar dragging />
        <div className="flex-1 px-6 py-5 text-sm text-cm-muted">Βιβλιοθήκη · 4.526 κομμάτια</div>
      </div>
    </Shell>
  )
}

/** Horizontal, over the dock's top edge: dragging changes the player's height. */
export const DockHeight = () => {
  return (
    <Shell>
      <div className="flex h-full flex-col">
        <div className="flex-1 px-6 py-5 text-sm text-cm-muted">Set Builder · Ozora 2026 · πρωινό</div>
        <div className="relative flex h-20 items-center gap-3 border-t border-cm-border bg-cm-bg-2 px-4">
          <ResizeHandle orientation="horizontal" isDragging ariaLabel="Αλλαγή ύψους player" className="absolute -top-1.5 inset-x-0 z-40" />
          <span className="font-mono text-xs font-semibold text-cm-deck-a">A</span>
          <span className="text-sm text-cm-text">Deep Jungle Walk</span>
          <span className="font-mono text-xs tabular-nums text-cm-muted">142 BPM · 8A</span>
        </div>
      </div>
    </Shell>
  )
}
