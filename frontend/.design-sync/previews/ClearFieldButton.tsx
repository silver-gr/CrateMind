import { ClearFieldButton, Input, Textarea } from 'cratemind-frontend'

function Surface({ children }: { children: React.ReactNode }) {
  return (
    <div data-theme="dark" className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">{children}</div>
  )
}

/** In context: the 24 px clear X that every filled text field carries at its right edge (no fill at rest). */
export const InAField = () => {
  return (
    <Surface>
      <div className="flex max-w-sm flex-col gap-3">
        <label className="block space-y-1.5">
          <span className="micro-caption text-cm-faint">Όνομα crate</span>
          <Input defaultValue="Peak time · 145+" aria-label="Όνομα crate" />
        </label>
        <label className="block space-y-1.5">
          <span className="micro-caption text-cm-faint">Σημείωση</span>
          <Textarea rows={2} defaultValue="Κόψε τα low πριν το drop." aria-label="Σημείωση" />
        </label>
      </div>
    </Surface>
  )
}

/** The button on its own, placed over a bare field of the caller's own markup (its parent is `relative`). */
export const OnItsOwn = () => {
  return (
    <Surface>
      <div className="relative max-w-sm">
        <div className="flex h-9 items-center rounded-md border border-cm-border surface-field px-3 text-sm">artist:"Astrix" 8A</div>
        <ClearFieldButton onClear={() => {}} label="Αναζήτηση" />
      </div>
    </Surface>
  )
}
