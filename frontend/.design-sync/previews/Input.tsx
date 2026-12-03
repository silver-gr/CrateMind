import { Input } from 'cratemind-frontend'

function Surface({ children, theme = 'dark' }: { children: React.ReactNode; theme?: 'dark' | 'light' }) {
  return (
    <div data-theme={theme} className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      <div className="flex max-w-sm flex-col gap-4">{children}</div>
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="micro-caption text-cm-faint">{label}</span>
      {children}
    </label>
  )
}

/** A labelled field: empty with a placeholder, and filled (a filled text field shows its 24 px clear X). */
export const Default = () => {
  return (
    <Surface>
      <Field label="Όνομα crate"><Input placeholder="π.χ. Πρωινό Ozora" /></Field>
      <Field label="Νέο όνομα"><Input defaultValue="Ozora 2026 · πρωινό" /></Field>
    </Surface>
  )
}

/** Static states: disabled, read-only, and invalid (rose border and ring). */
export const States = () => {
  return (
    <Surface>
      <Field label="Φάκελος εξαγωγής"><Input disabled defaultValue="~/Music/CrateMind/exports" /></Field>
      <Field label="Μοντέλο"><Input readOnly defaultValue="claude-opus-5-5" /></Field>
      <div className="space-y-1.5">
        <span className="micro-caption text-cm-faint">BPM</span>
        <Input aria-invalid defaultValue="1450" />
        <p className="text-2xs text-cm-rose">Γράψε BPM από 40 έως 300, π.χ. 145 ή 145,5.</p>
      </div>
    </Surface>
  )
}

/** The light theme («Solar Void»). */
export const LightTheme = () => {
  return (
    <Surface theme="light">
      <Field label="Όνομα set"><Input defaultValue="Boom 2026 · Dragon Nest" /></Field>
      <Field label="Σημείωση"><Input placeholder="Μία γραμμή για το επόμενο set…" /></Field>
    </Surface>
  )
}
