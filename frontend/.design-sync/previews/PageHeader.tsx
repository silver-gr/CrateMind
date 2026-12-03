import { PageHeader, Button, Icons } from 'cratemind-frontend'

// Quiet Void ground: the card page is white, the app is dark by default.
function Surface({ children, theme = 'dark' }: { children: React.ReactNode; theme?: 'dark' | 'light' }) {
  return (
    <div data-theme={theme} className="overflow-hidden rounded-lg bg-cm-bg font-sans text-cm-text">
      {children}
    </div>
  )
}

/** A page with a count, a subtitle and actions: the title is in the display face (Literata). */
export const WithActions = () => {
  return (
    <Surface>
      <PageHeader
        icon={Icons.LibraryIcon}
        title="Βιβλιοθήκη"
        count={4526}
        subtitle="Όλα τα κομμάτια των φακέλων μουσικής σου, με τα στοιχεία γούστου που τους έχεις δώσει."
        actions={
          <>
            <Button variant="outline" size="sm">Σάρωση για νέα μουσική</Button>
            <Button size="sm">Εξαγωγή</Button>
          </>
        }
      />
      <div className="px-6 py-5 text-sm text-cm-muted">Το σώμα της σελίδας ξεκινά στη γραμμή του εικονιδίου.</div>
    </Surface>
  )
}

/** The plainest header: icon and title only. */
export const TitleOnly = () => {
  return (
    <Surface>
      <PageHeader icon={Icons.BookOpen} title="Λεξικό όρων" />
    </Surface>
  )
}

/** A long subtitle wraps under the title; the count is a tabular mono chip. */
export const LongSubtitle = () => {
  return (
    <Surface>
      <PageHeader
        icon={Icons.Tags}
        title="Tag Cloud"
        count={128}
        subtitle="Κάνε κλικ σε ένα tag για να δεις τα tracks του στη βιβλιοθήκη. Τα chips έχουν ομοιόμορφο μέγεθος — το χρώμα δείχνει κατηγορία (αισθητική μόνο)."
      />
    </Surface>
  )
}

/** The light theme («Solar Void»). */
export const LightTheme = () => {
  return (
    <Surface theme="light">
      <PageHeader
        icon={Icons.ListMusic}
        title="Set Builder"
        count={14}
        subtitle="Χτίσε ένα set κομμάτι κομμάτι, με προτάσεις που λένε γιατί ταιριάζουν."
        actions={<Button variant="outline" size="sm">Νέο set</Button>}
      />
    </Surface>
  )
}
