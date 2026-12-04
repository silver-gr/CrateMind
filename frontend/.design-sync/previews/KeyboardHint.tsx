import { Kbd, KeyboardHint } from 'cratemind-frontend'

// Quiet Void ground: the card page is white, the app is dark by default.
function Surface({ children, theme = 'dark' }: { children: React.ReactNode; theme?: 'dark' | 'light' }) {
  return (
    <div data-theme={theme} className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      {children}
    </div>
  )
}

/** Rows of the «Συντομεύσεις πληκτρολογίου» window: keys on the left, what they do on the right. */
export const ShortcutList = () => {
  return (
    <Surface>
      <div className="grid grid-cols-2 gap-x-8">
        <div>
          <p className="mb-2 micro-label text-cm-faint">Αναζήτηση & πλοήγηση</p>
          <KeyboardHint keys={['⌘', 'K']} label="Παλέτα εντολών" />
          <KeyboardHint keys={['⌘', ',']} label="Ρυθμίσεις" />
          <KeyboardHint keys={['⌘', 'B']} label="Μπάρα πλοήγησης: εμφάνιση / απόκρυψη" />
          <KeyboardHint keys={['J']} label="Επόμενο κομμάτι" />
          <KeyboardHint keys={['Esc']} label="Κλείσιμο διαλόγου" />
        </div>
        <div>
          <p className="mb-2 micro-label text-cm-faint">Αναπαραγωγή</p>
          <KeyboardHint keys={['Space']} label="Αναπαραγωγή / Παύση" />
          <KeyboardHint keys={['←', '→']} label="Seek ∓5 δευτ." />
          <KeyboardHint keys={['1–8']} label="Μετάβαση στο cue του pad" />
          <KeyboardHint keys={['I']} label="Νέο Entry στη θέση αναπαραγωγής" />
          <KeyboardHint keys={['C']} label="Νέο Cue στη θέση αναπαραγωγής" />
        </div>
      </div>
    </Surface>
  )
}

/** Kbd inline: the command palette's footer and the Library toolbar's J/K hint. */
export const InlineKeys = () => {
  return (
    <Surface>
      <div className="flex flex-col gap-3 text-xs text-cm-muted">
        <div className="flex items-center gap-4 border-t border-cm-border pt-2">
          <span className="inline-flex items-center gap-1"><Kbd>↑↓</Kbd> επιλογή</span>
          <span className="inline-flex items-center gap-1"><Kbd>↵</Kbd> άνοιγμα</span>
          <span className="ml-auto inline-flex items-center gap-1"><Kbd>Esc</Kbd> κλείσιμο</span>
        </div>
        <span className="inline-flex items-center gap-1 whitespace-nowrap text-2xs text-cm-muted">
          <Kbd>J ↓</Kbd><Kbd>K ↑</Kbd> πλοήγηση
        </span>
      </div>
    </Surface>
  )
}
