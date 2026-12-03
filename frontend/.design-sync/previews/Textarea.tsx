import { Textarea } from 'cratemind-frontend'

function Surface({ children }: { children: React.ReactNode }) {
  return (
    <div data-theme="dark" className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      <div className="max-w-md">{children}</div>
    </div>
  )
}

/** «Προσωπικές σημειώσεις» in the inspector, empty with its placeholder. */
export const Empty = () => {
  return (
    <Surface>
      <p className="micro-caption mb-1.5 text-cm-faint">Προσωπικές σημειώσεις</p>
      <Textarea rows={3} aria-label="Προσωπικές σημειώσεις" className="resize-none text-sm leading-relaxed"
        placeholder="Ιδέες για το set, cue points, σημεία προσοχής…" />
    </Surface>
  )
}

/** Filled: the field grows with its text and the clear X sits at its top right. */
export const WithNotes = () => {
  return (
    <Surface>
      <p className="micro-caption mb-1.5 text-cm-faint">Προσωπικές σημειώσεις</p>
      <Textarea rows={3} aria-label="Προσωπικές σημειώσεις" className="resize-none text-sm leading-relaxed"
        defaultValue={'Μπαίνει πάνω στο break του Astrix στα 16 bars. Κόψε τα low του προηγούμενου, φέρε το σιγά σιγά.\nΚαλό για 2η ώρα, μετά το ζέσταμα.'} />
    </Surface>
  )
}

/** Disabled, as while a save runs. */
export const Disabled = () => {
  return (
    <Surface>
      <p className="micro-caption mb-1.5 text-cm-faint">Τεκμηρίωση σύνδεσης</p>
      <Textarea disabled rows={2} defaultValue="Ίδια ηχογράφηση, άλλο ISRC από το label." />
    </Surface>
  )
}
