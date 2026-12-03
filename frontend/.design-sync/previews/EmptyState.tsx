import { EmptyState, Button, Icons } from 'cratemind-frontend'

// Quiet Void ground: the card page is white, the app is dark by default.
function Surface({ children, theme = 'dark' }: { children: React.ReactNode; theme?: 'dark' | 'light' }) {
  return (
    <div data-theme={theme} className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      {children}
    </div>
  )
}

/** The commonest empty state: a filter that matched nothing, as in the Library table. */
export const NoResults = () => {
  return (
    <Surface>
      <EmptyState icon={Icons.ListFilter} title="Δεν βρέθηκαν tracks">
        Κανένα track δεν ταιριάζει εδώ. Χαλάρωσε το φίλτρο ή άλλαξε την αναζήτηση.
      </EmptyState>
    </Surface>
  )
}

/** With its one next step: an empty library offers to add the music folder. */
export const WithAction = () => {
  return (
    <Surface>
      <EmptyState
        icon={Icons.Music2}
        title="Η βιβλιοθήκη σου είναι άδεια"
        action={<Button variant="soft" size="sm">Πρόσθεσε τη μουσική σου</Button>}
      >
        Δείξε στο CrateMind τον φάκελο με τη μουσική σου και η σάρωση ξεκινά μόνη της. Τα αρχεία σου μένουν στη θέση
        τους και δεν αλλάζουν.
      </EmptyState>
    </Surface>
  )
}

/** An error page: the glyph is the warning, and the actions sit in one centred row. */
export const PageError = () => {
  return (
    <Surface>
      <EmptyState
        icon={Icons.TriangleAlert}
        title="Αυτή η σελίδα σταμάτησε από σφάλμα"
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <Button variant="soft" size="sm"><Icons.RotateCcw />Δοκίμασε ξανά</Button>
            <Button variant="outline" size="sm">Αντιγραφή αναφοράς</Button>
          </div>
        }
      >
        Τα decks και η βιβλιοθήκη δεν επηρεάστηκαν. Δοκίμασε ξανά, ή αντέγραψε την αναφορά για να τη στείλεις.
      </EmptyState>
    </Surface>
  )
}

/** A queue confirmed empty after a write: the one success moment, in chartreuse. */
export const Celebrate = () => {
  return (
    <Surface>
      <EmptyState icon={Icons.CheckCircle2} title="Άδεια ουρά" celebrate>
        Δεν μένει track για χαρακτηρισμό εδώ.
      </EmptyState>
    </Surface>
  )
}

/** The light theme («Solar Void»). */
export const LightTheme = () => {
  return (
    <Surface theme="light">
      <EmptyState icon={Icons.Tags} title="Δεν υπάρχουν tags">
        Πρόσθεσε tags στα tracks σου μέσα από τη Βιβλιοθήκη ή τον «Χαρακτηρισμό tracks».
      </EmptyState>
    </Surface>
  )
}
