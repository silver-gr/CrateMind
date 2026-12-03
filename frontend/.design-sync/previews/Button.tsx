import { Button, Icons } from 'cratemind-frontend'

// Quiet Void ground: the card page is white, the app is dark by default.
function Surface({ children, theme = 'dark' }: { children: React.ReactNode; theme?: 'dark' | 'light' }) {
  return (
    <div data-theme={theme} className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  )
}

/** The variants: the primary action, the soft «new» action, outline and ghost for the rest, rose for a delete. */
export const Variants = () => {
  return (
    <Surface>
      <Button>Εξαγωγή</Button>
      <Button variant="soft"><Icons.Plus />Νέο set</Button>
      <Button variant="outline">Ακύρωση</Button>
      <Button variant="secondary">Ανανέωση λίστας</Button>
      <Button variant="ghost">Αλλαγή</Button>
      <Button variant="destructive">Αφαίρεση 70 κομματιών</Button>
      <Button variant="link">Λεξικό όρων</Button>
    </Surface>
  )
}

/** Sizes: xs (24 px) for a row action, sm (32 px) for a group action, default 36 px, lg 40 px. */
export const Sizes = () => {
  return (
    <Surface>
      <Button size="xs" variant="outline">Χρήση</Button>
      <Button size="sm" variant="outline">Σάρωση για νέα μουσική</Button>
      <Button size="default">Αποθήκευση προφίλ</Button>
      <Button size="lg">Σάρωση τώρα</Button>
    </Surface>
  )
}

/** With a leading icon, and the square icon-only sizes (icon-xs 24, icon-sm 32, icon 36, icon-lg 40). */
export const WithIcons = () => {
  return (
    <Surface>
      <Button size="sm"><Icons.Download />Εξαγωγή M3U8</Button>
      <Button size="sm" variant="outline"><Icons.Play />Φόρτωση στο Deck A</Button>
      <Button size="icon-xs" variant="ghost" aria-label="Κλείσιμο"><Icons.X /></Button>
      <Button size="icon-sm" variant="outline" aria-label="Επεξεργασία"><Icons.Pencil /></Button>
      <Button size="icon" variant="soft" aria-label="Προσθήκη στο set"><Icons.Plus /></Button>
      <Button size="icon-lg" variant="ghost" aria-label="Ρυθμίσεις"><Icons.SettingsIcon /></Button>
    </Surface>
  )
}

/** Disabled (half opacity, no pointer) beside its enabled twin, and a busy button with a spinner. */
export const States = () => {
  return (
    <Surface>
      <Button size="sm">Μετονομασία</Button>
      <Button size="sm" disabled>Μετονομασία</Button>
      <Button size="sm" variant="outline" disabled>Επαναφορά BPM</Button>
      <Button size="sm" disabled><Icons.Loader2 className="animate-spin" />Ανάλυση…</Button>
    </Surface>
  )
}

/** The light theme («Solar Void»). */
export const LightTheme = () => {
  return (
    <Surface theme="light">
      <Button size="sm">Εξαγωγή</Button>
      <Button size="sm" variant="soft"><Icons.Plus />Νέο crate</Button>
      <Button size="sm" variant="outline">Ακύρωση</Button>
      <Button size="sm" variant="ghost">Αλλαγή</Button>
      <Button size="sm" variant="destructive">Διαγραφή</Button>
    </Surface>
  )
}
