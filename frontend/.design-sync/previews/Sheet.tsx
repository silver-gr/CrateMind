import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription, SheetFooter, Button, Icons } from 'cratemind-frontend'

// A sheet portals to <body> and slides in from the window's edge, so the cell
// paints the app's ground first (a plain block: the card's cell is transformed,
// so a fixed one would collapse); the sheet's own overlay then dims it.
function Ground() {
  return (
    <div style={{ minHeight: '100vh', background: 'var(--cm-bg)' }} className="font-sans text-cm-text">
      <div className="px-6 py-5">
        <p className="title-display text-xl">Ανάλυση</p>
        <p className="mt-1 text-sm text-cm-muted">BPM και key από τα αρχεία της βιβλιοθήκης.</p>
      </div>
    </div>
  )
}

const ROWS = [
  { title: 'Deep Jungle Walk', artist: 'Astrix', tag: 142, found: 71 },
  { title: 'Kick Bong', artist: 'Ace Ventura', tag: 140, found: 140 },
  { title: 'Monster Machine', artist: 'Ritmo', tag: 72.5, found: 145 },
]

/** «Έλεγχος διαφωνιών BPM»: a right-side sheet with a header, a toolbar line and a list of rows to decide on. */
export const Open = () => {
  return (
    <>
      <Ground />
      <Sheet open>
        <SheetContent className="p-0">
          <SheetHeader className="border-b border-cm-border px-5 py-4">
            <SheetTitle className="text-cm-text">Έλεγχος διαφωνιών BPM</SheetTitle>
            <SheetDescription className="text-xs text-cm-faint">
              Διάλεξε ανακαλυφθέν BPM. Η επιλογή αποθηκεύεται ως χειροκίνητη τιμή, χωρίς αλλαγή στο αρχείο ήχου ή
              στα tags του.
            </SheetDescription>
          </SheetHeader>
          <div className="flex items-center justify-between border-b border-cm-border px-5 py-2 text-2xs">
            <span className="text-cm-muted">23 ανοιχτές διαφορές</span>
            <Button variant="ghost" size="xs" className="text-cm-faint"><Icons.RefreshCw />Ανανέωση</Button>
          </div>
          <div className="divide-y divide-cm-border">
            {ROWS.map(r => (
              <article key={r.title} className="space-y-2 px-5 py-3">
                <div className="min-w-0">
                  <h3 className="truncate text-sm font-medium text-cm-text">{r.title}</h3>
                  <p className="truncate text-xs text-cm-muted">{r.artist}</p>
                </div>
                <div className="flex gap-2">
                  <Button variant="outline" size="xs" className="font-mono">Tag · {r.tag}</Button>
                  <Button variant="outline" size="xs" className="font-mono">Ανάλυση · {r.found}</Button>
                </div>
              </article>
            ))}
          </div>
          <SheetFooter className="border-t border-cm-border px-5 py-3">
            <Button variant="outline" size="sm">Κλείσιμο</Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </>
  )
}
