import { CountText, CountCell } from 'cratemind-frontend'

// Quiet Void ground: the card page is white, the app is dark by default.
function Surface({ children, theme = 'dark' }: { children: React.ReactNode; theme?: 'dark' | 'light' }) {
  return (
    <div data-theme={theme} className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      {children}
    </div>
  )
}

/** A line of counts, as the djay import's end toast: every number bold, tabular and cyan. */
export const Sentence = () => {
  return (
    <Surface>
      <div className="flex flex-col gap-2 text-ui">
        <CountText text="Αντιστοιχίστηκαν: 3.442, νέα beatgrid: 118, χωρίς ανάλυση: 27" />
        <CountText text="Ολοκληρώθηκε η σάρωση · 12 νέα, 3 μετακινημένα, 0 λείπουν" />
      </div>
    </Surface>
  )
}

/** Inside a toast-like card. */
export const InToast = () => {
  return (
    <Surface>
      <div className="rounded-lg border border-cm-border bg-cm-panel px-4 py-3 text-ui" style={{ maxWidth: 380 }}>
        <p className="font-medium">Εισαγωγή από djay</p>
        <p className="mt-1 text-cm-muted"><CountText text="Ταίριαξαν 4.211 κομμάτια, 96 χωρίς beatgrid στο djay." /></p>
      </div>
    </Surface>
  )
}

/** CountCell: a card's grid of counts (the Traktor key import); a 0 cell is faint. */
export const CountGrid = () => {
  const counts: [string, number][] = [
    ['Ταίριαξαν', 4198],
    ['Νέα key', 312],
    ['Αλλαγμένα', 47],
    ['Ίδια', 3839],
    ['Χωρίς key στο Traktor', 0],
    ['Δεν είναι στη συλλογή του Traktor', 328],
  ]
  return (
    <Surface>
      <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs" style={{ maxWidth: 520 }}>
        {counts.map(([label, v]) => (
          <div key={label} className="flex items-baseline justify-between gap-2">
            <span className="whitespace-nowrap text-cm-muted">{label}</span>
            <CountCell value={v} />
          </div>
        ))}
      </div>
    </Surface>
  )
}
