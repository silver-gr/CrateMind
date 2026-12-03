import { HoldButton, Button, Icons } from 'cratemind-frontend'

function Surface({ children }: { children: React.ReactNode }) {
  return (
    <div data-theme="dark" className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">{children}</div>
  )
}

/** Icon deletes at rest: a crate card's 32 px trash, a vocabulary value's outline 24 px, a cue row's 24 px ghost. Held 1 s, they delete. */
export const IconDeletes = () => {
  return (
    <Surface>
      <div className="flex max-w-md flex-col gap-3">
        <div className="flex items-center gap-3 rounded-lg border border-cm-border px-3 py-2">
          <div className="min-w-0">
            <div className="text-ui leading-5 font-semibold text-cm-text">Peak time · 145+</div>
            <div className="text-xs text-cm-muted">38 κομμάτια</div>
          </div>
          <HoldButton size="icon-sm" className="ml-auto rounded-lg text-cm-faint" hint="Κράτα πατημένο για διαγραφή του crate"
            armedText="Πάτησε ξανά για διαγραφή του crate" aria-label="Διαγραφή crate Peak time · 145+" onConfirm={() => {}}>
            <Icons.Trash2 className="size-4" />
          </HoldButton>
        </div>
        <div className="flex items-center gap-2 text-ui">
          <span className="flex-1">μεγάλο break</span>
          <Button size="icon-xs" variant="outline" aria-label="Μετονομασία τιμής"><Icons.Pencil /></Button>
          <HoldButton variant="outline" size="icon-xs" hint="Κράτα πατημένο για διαγραφή της τιμής" armedText="Πάτησε ξανά για διαγραφή της τιμής"
            aria-label="Διαγραφή τιμής: μεγάλο break" onConfirm={() => {}}><Icons.Trash2 /></HoldButton>
        </div>
        <div className="flex items-center gap-2 text-xs text-cm-muted">
          <span className="flex-1 font-mono tabular-nums">2 · Είσοδος 1:02.350</span>
          <Button variant="ghost" size="xs">Αλλαγή</Button>
          <HoldButton size="icon-xs" className="text-cm-muted" hint="Κράτα πατημένο για διαγραφή του cue" armedText="Πάτησε ξανά για διαγραφή του cue"
            aria-label="Διαγραφή cue 2" onConfirm={() => {}}><Icons.Trash2 className="size-3" /></HoldButton>
        </div>
      </div>
    </Surface>
  )
}

/** Labelled holds: the destructive confirm in a dialog footer, and the AI key's outline «Διαγραφή». */
export const Labelled = () => {
  return (
    <Surface>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline">Ακύρωση</Button>
        <HoldButton variant="destructive" hint="Κράτα πατημένο για διαγραφή" armedText="Πάτησε ξανά για διαγραφή" onConfirm={() => {}}>
          <Icons.Trash2 className="size-3.5" />Διαγραφή
        </HoldButton>
        <span className="h-6 w-px" style={{ margin: "0 8px", background: "var(--cm-border)" }} />
        <Button variant="outline" size="sm">Αλλαγή</Button>
        <HoldButton variant="outline" size="sm" aria-label="Διαγραφή του κλειδιού API" hint="Κράτα πατημένο για διαγραφή του κλειδιού"
          armedText="Πάτησε ξανά για διαγραφή του κλειδιού" onConfirm={() => {}}>Διαγραφή</HoldButton>
      </div>
    </Surface>
  )
}

/** Busy (the spinner over the kept label, the fill full) and disabled. */
export const BusyAndDisabled = () => {
  return (
    <Surface>
      <div className="flex flex-wrap items-center gap-2">
        <HoldButton variant="outline" size="sm" busy hint="Κράτα πατημένο για διαγραφή του κλειδιού" armedText="Πάτησε ξανά" onConfirm={() => {}}>Διαγραφή</HoldButton>
        <HoldButton variant="outline" size="sm" disabled hint="Κράτα πατημένο για διαγραφή" armedText="Πάτησε ξανά" onConfirm={() => {}}>Διαγραφή session</HoldButton>
      </div>
    </Surface>
  )
}
