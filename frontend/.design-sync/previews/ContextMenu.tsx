import { useEffect, useRef } from 'react'
import { ContextMenu, ContextMenuTrigger, ContextMenuContent, MenuEntries, Icons } from 'cratemind-frontend'

// A right-click menu portals to <body> and opens at the pointer. Radix has no
// `open` prop for it, so the cell sends the trigger row one contextmenu event
// once it is laid out; the ground is a plain block (the card's cell is
// transformed, so a fixed one would collapse).
const ROWS = [
  ['Deep Jungle Walk', 'Astrix', '142', '8A'],
  ['Lost In Translation', 'Infected Mushroom', '143', '9A'],
  ['The Tribe', 'Vini Vici', '138', '9B'],
  ['Presence', 'Ace Ventura', '140', '11A'],
]

const noop = () => {}

/** A Library row's right-click menu: deck loads (one disabled with its reason), submenus, a shortcut and the rose removal. */
export const Open = () => {
  const row = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = row.current
    if (!el) return
    const r = el.getBoundingClientRect()
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 220, clientY: r.top + r.height / 2, button: 2 }))
  }, [])
  return (
    <div style={{ minHeight: '100vh', background: 'var(--cm-bg)' }} className="font-sans text-cm-text">
      <div className="px-6 pt-4">
        <div className="divide-y divide-cm-border rounded-lg border border-cm-border">
          {ROWS.map(([title, artist, bpm, key], i) => {
            const cells = (
              <div ref={i === 1 ? row : undefined} data-menu-target={i === 1 || undefined}
                className={i === 1 ? 'row-current flex items-center gap-3 px-3 py-2 text-sm' : 'flex items-center gap-3 px-3 py-2 text-sm'}>
                <span className="min-w-0 flex-1 truncate">
                  <span className="text-cm-text">{title}</span>
                  <span className="text-cm-muted"> · {artist}</span>
                </span>
                <span className="font-mono text-xs tabular-nums text-cm-muted">{bpm}</span>
                <span className="font-mono text-xs text-cm-violet">{key}</span>
              </div>
            )
            return i === 1 ? (
              <ContextMenu key={title}>
                <ContextMenuTrigger asChild>{cells}</ContextMenuTrigger>
                <ContextMenuContent>
                  <MenuEntries entries={[
                    { type: 'item', icon: Icons.Play, label: 'Ακρόαση', shortcut: 'Space', onSelect: noop },
                    { type: 'item', icon: Icons.Disc3, label: 'Φόρτωση στο Deck A', onSelect: noop },
                    { type: 'item', icon: Icons.Disc3, label: 'Φόρτωση στο Deck B', disabled: true, reason: 'παίζει', onSelect: noop },
                    { type: 'separator' },
                    { type: 'item', icon: Icons.Plus, label: 'Προσθήκη στο ενεργό set', onSelect: noop },
                    { type: 'sub', icon: Icons.ListMusic, label: 'Προσθήκη σε set', entries: [] },
                    { type: 'separator' },
                    { type: 'item', icon: Icons.SlidersHorizontal, label: 'Επεξεργασία προφίλ', onSelect: noop },
                    { type: 'sub', icon: Icons.CircleDot, label: 'Κατάσταση', entries: [] },
                    { type: 'sub', icon: Icons.Gauge, label: 'BPM', entries: [] },
                    { type: 'separator' },
                    { type: 'item', icon: Icons.Workflow, label: 'Flow Finder από εδώ', onSelect: noop },
                    { type: 'item', icon: Icons.Folder, label: 'Εμφάνιση στον φάκελο', onSelect: noop },
                    { type: 'separator' },
                    { type: 'item', icon: Icons.Trash2, label: 'Αφαίρεση από τη βιβλιοθήκη…', danger: true, onSelect: noop },
                  ]} />
                </ContextMenuContent>
              </ContextMenu>
            ) : <div key={title}>{cells}</div>
          })}
        </div>
      </div>
    </div>
  )
}
