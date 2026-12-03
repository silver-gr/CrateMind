import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter, Button, Input } from 'cratemind-frontend'

// A dialog portals to <body> and centres on the window, so each story paints
// the app's ground under it first (a plain block: the card's cell is
// transformed, so a fixed one would collapse); the dialog's own overlay then
// dims it, as in the app.
function Ground() {
  return <div style={{ minHeight: '100vh', background: 'var(--cm-bg)' }} />
}

/** «Μετονομασία set»: a short form in a dialog, the app's most common shape. */
export const Open = () => {
  return (
    <>
      <Ground />
      <Dialog open>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Μετονομασία set</DialogTitle>
          </DialogHeader>
          <label className="block space-y-2 text-sm">
            <span>Νέο όνομα</span>
            <Input defaultValue="Ozora 2026 · πρωινό" />
          </label>
          <DialogFooter>
            <Button variant="outline">Ακύρωση</Button>
            <Button>Μετονομασία</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

/** A confirmation that says what will happen, with the destructive action in rose. */
export const Confirm = () => {
  return (
    <>
      <Ground />
      <Dialog open>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Αφαίρεση από τη βιβλιοθήκη</DialogTitle>
            <DialogDescription>
              Θα αφαιρεθούν 70 κομμάτια που λείπουν από τον δίσκο, μαζί με τις βαθμολογίες τους. Τα αρχεία ήχου δεν
              αγγίζονται· πρώτα κρατιέται αντίγραφο ασφαλείας.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline">Ακύρωση</Button>
            <Button variant="destructive">Αφαίρεση 70 κομματιών</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
