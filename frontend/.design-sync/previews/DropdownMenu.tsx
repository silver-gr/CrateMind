import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuEntries, Icons } from 'cratemind-frontend'

// A menu portals to <body> and hangs off its trigger, so the cell paints the
// app's ground with Set Builder's head and its «…» button (a plain block: the
// card's cell is transformed, so a fixed one would collapse).
function Ground({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ minHeight: '100vh', background: 'var(--cm-bg)' }} className="font-sans text-cm-text">
      <div className="flex items-center gap-3 px-6 py-4">
        <div className="min-w-0 flex-1">
          <p className="title-display text-xl">Ozora 2026 · πρωινό</p>
          <p className="text-xs text-cm-muted">18 tracks · 1 ώ 52 λ</p>
        </div>
        {children}
      </div>
    </div>
  )
}

const noop = () => {}

/** Set Builder's «…»: new set and manage, then the open set's menu (a check, a submenu, a destructive item). */
export const Open = () => {
  return (
    <DropdownMenu open>
      <Ground>
        <DropdownMenuTrigger aria-label="Ενέργειες set"
          className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border surface-field text-cm-muted transition hover:bg-cm-cyan/10 hover:text-cm-cyan focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cm-cyan data-[state=open]:bg-cm-cyan/10 data-[state=open]:text-cm-cyan">
          <span aria-hidden="true" className="mb-1 text-xl leading-none">…</span>
        </DropdownMenuTrigger>
      </Ground>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuEntries entries={[
          { type: 'item', icon: Icons.Plus, label: 'Νέο set', onSelect: noop },
          { type: 'item', icon: Icons.Layers, label: 'Διαχείριση sets…', onSelect: noop },
          { type: 'separator' },
          { type: 'check', label: 'Ενεργό set', checked: true, onSelect: noop },
          { type: 'item', icon: Icons.Play, label: 'Αναπαραγωγή ως μίξη', onSelect: noop },
          { type: 'item', icon: Icons.CheckCircle2, label: 'Σήμανση set ως παιγμένο', onSelect: noop },
          { type: 'sub', icon: Icons.Download, label: 'Εξαγωγή', entries: [
            { type: 'item', label: 'M3U', onSelect: noop },
            { type: 'item', label: 'CSV', onSelect: noop },
          ] },
          { type: 'item', icon: Icons.Pencil, label: 'Μετονομασία…', onSelect: noop },
          { type: 'item', icon: Icons.Copy, label: 'Δημιουργία αντιγράφου', onSelect: noop },
          { type: 'separator' },
          { type: 'item', icon: Icons.Trash2, label: 'Διαγραφή set…', danger: true, onSelect: noop },
        ]} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
