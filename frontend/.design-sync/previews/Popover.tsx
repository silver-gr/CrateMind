import { Popover, PopoverTrigger, PopoverContent, PopoverHeader, PopoverTitle, PopoverDescription, Button, SmartChip, Icons } from 'cratemind-frontend'

// A popover portals to <body> and hangs off its trigger, so the cell paints the
// app's ground with the toolbar that holds the trigger (a plain block: the
// card's cell is transformed, so a fixed one would collapse).
function Ground({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ minHeight: '100vh', background: 'var(--cm-bg)' }} className="font-sans text-cm-text">
      <div className="flex items-center gap-2 border-b border-cm-border px-6 py-3">
        <span className="text-sm text-cm-muted">3 επιλεγμένα κομμάτια</span>
        {children}
      </div>
    </div>
  )
}

const TAGS = ['ζέσταμα', 'πρωινό', 'φωνητικό', 'tribal', 'acid', 'για γέφυρα']

/** The bulk editor's «Ετικέτες» popover: a title, a line of help and the tag chips, chosen ones lit. */
export const Open = () => {
  return (
    <Popover open>
      <Ground>
        <PopoverTrigger asChild>
          <Button variant="outline" size="sm" aria-expanded="true"><Icons.Tags />Ετικέτες</Button>
        </PopoverTrigger>
      </Ground>
      <PopoverContent align="start" className="w-80 space-y-3 p-3">
        <PopoverHeader>
          <PopoverTitle>Ετικέτες για 3 κομμάτια</PopoverTitle>
          <PopoverDescription className="text-xs">Πάτα μια ετικέτα για να την προσθέσεις ή να την αφαιρέσεις από όλα.</PopoverDescription>
        </PopoverHeader>
        <div className="flex flex-wrap gap-1.5">
          {TAGS.map((t, i) => (
            <SmartChip key={t} tone="muted" active={i === 1 || i === 4}>{t}</SmartChip>
          ))}
        </div>
        <div className="flex justify-end gap-2 border-t border-cm-border pt-3">
          <Button variant="outline" size="xs">Ακύρωση</Button>
          <Button size="xs">Εφαρμογή</Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
