import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from 'cratemind-frontend'

function Surface({ children }: { children: React.ReactNode }) {
  return (
    <div data-theme="dark" className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      <div className="flex flex-wrap items-end gap-4">{children}</div>
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="micro-caption text-cm-faint">{label}</span>
      {children}
    </label>
  )
}

const KINDS = [
  ['entry', 'Είσοδος'],
  ['exit', 'Έξοδος'],
  ['cue', 'Cue'],
] as const

/** The closed trigger at its two sizes: default (36 px) and sm (32 px, the cue editor and the bulk bar). */
export const Triggers = () => {
  return (
    <Surface>
      <Field label="Ολοκλήρωση">
        <Select defaultValue="missing">
          <SelectTrigger className="w-auto min-w-40"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="any">Όλα</SelectItem>
            <SelectItem value="missing">Λείπουν στοιχεία</SelectItem>
          </SelectContent>
        </Select>
      </Field>
      <Field label="Τύπος cue">
        <Select defaultValue="entry">
          <SelectTrigger size="sm" className="w-36 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            {KINDS.map(([v, t]) => <SelectItem key={v} value={v}>{t}</SelectItem>)}
          </SelectContent>
        </Select>
      </Field>
    </Surface>
  )
}

/** A placeholder (muted text) and a disabled trigger. */
export const States = () => {
  return (
    <Surface>
      <Field label="Plugin VST3, θέση 1">
        <Select>
          <SelectTrigger size="sm" className="text-xs" style={{ width: 192 }}><SelectValue placeholder="Διάλεξε plugin…" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="none">Κανένα</SelectItem>
          </SelectContent>
        </Select>
      </Field>
      <Field label="Ενέργεια">
        <Select defaultValue="none" disabled>
          <SelectTrigger size="sm" className="w-40 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="none">Χωρίς αλλαγή</SelectItem>
          </SelectContent>
        </Select>
      </Field>
    </Surface>
  )
}
