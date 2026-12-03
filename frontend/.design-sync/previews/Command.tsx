import { useState } from 'react'
import { Command, CommandInput, CommandList, CommandEmpty, CommandGroup, CommandItem, CommandSeparator, CommandShortcut, Kbd, Icons } from 'cratemind-frontend'

// Quiet Void ground: the card page is white, the app is dark by default.
function Surface({ children, theme = 'dark' }: { children: React.ReactNode; theme?: 'dark' | 'light' }) {
  return (
    <div data-theme={theme} className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      {children}
    </div>
  )
}

// The palette's box (⌘K), drawn in place: the same surface the dialog gives it.
function Box({ children }: { children: React.ReactNode }) {
  return (
    <div className="overflow-hidden rounded-xl border border-cm-border surface-menu" style={{ maxWidth: 560 }}>
      {children}
    </div>
  )
}

function Footer() {
  return (
    <div className="flex items-center gap-3 border-t border-cm-border px-3 py-2 text-2xs text-cm-faint">
      <span className="inline-flex items-center gap-1"><Kbd>↑↓</Kbd> επιλογή</span>
      <span className="inline-flex items-center gap-1"><Kbd>↵</Kbd> άνοιγμα</span>
      <span className="ml-auto inline-flex items-center gap-1"><Kbd>Esc</Kbd> κλείσιμο</span>
    </div>
  )
}

/** The command palette as it opens: navigation, library actions and quick crates, the first row highlighted. */
export const Palette = () => {
  return (
    <Surface>
      <Box>
        <Command>
          <CommandInput placeholder="Πήγαινε σε… ή ψάξε crate ή κομμάτι" />
          <CommandList>
            <CommandGroup heading="Πλοήγηση">
              <CommandItem value="Βιβλιοθήκη"><Icons.LibraryIcon className="h-4 w-4" /><span>Βιβλιοθήκη</span><CommandShortcut>⌘1</CommandShortcut></CommandItem>
              <CommandItem value="Set Builder"><Icons.ListMusic className="h-4 w-4" /><span>Set Builder</span><CommandShortcut>⌘2</CommandShortcut></CommandItem>
              <CommandItem value="Χαρακτηρισμός tracks"><Icons.Tags className="h-4 w-4" /><span>Χαρακτηρισμός tracks</span></CommandItem>
            </CommandGroup>
            <CommandSeparator />
            <CommandGroup heading="Βιβλιοθήκη">
              <CommandItem value="Σάρωση για νέα μουσική"><Icons.Scan className="h-4 w-4" /><span>Σάρωση για νέα μουσική</span></CommandItem>
            </CommandGroup>
            <CommandSeparator />
            <CommandGroup heading="Γρήγορα crates">
              <CommandItem value="crate Κορύφωση"><Icons.Flame className="h-4 w-4" /><span>Κορύφωση</span></CommandItem>
              <CommandItem value="crate Πρωινά"><Icons.Sun className="h-4 w-4" /><span>Πρωινά</span></CommandItem>
            </CommandGroup>
          </CommandList>
          <Footer />
        </Command>
      </Box>
    </Surface>
  )
}

/** A typed search: the library's tracks, each offered for Deck A and Deck B. */
export const TrackResults = () => {
  const rows = [
    ['Deep Jungle Walk', 'Astrix'],
    ['Antiwar Dub', 'Astrix'],
  ]
  return (
    <Surface>
      <Box>
        <Command shouldFilter={false}>
          <CommandInput value="astrix" onValueChange={() => {}} />
          <CommandList>
            <CommandGroup heading="Κομμάτια">
              {rows.flatMap(([title, artist]) => (['A', 'B'] as const).map(deck => (
                <CommandItem key={title + deck} value={`${title}-${deck}`}>
                  <Icons.Music4 className="h-4 w-4" />
                  <span className="min-w-0 truncate">{title} · {artist}</span>
                  <span className="ml-auto shrink-0 text-2xs text-cm-faint">Φόρτωση στο Deck {deck}</span>
                </CommandItem>
              )))}
            </CommandGroup>
          </CommandList>
          <Footer />
        </Command>
      </Box>
    </Surface>
  )
}

/** Nothing matches: the empty line in place of the list. */
export const Empty = () => {
  const [search, setSearch] = useState('goa gil 1998')
  return (
    <Surface>
      <Box>
        <Command>
          <CommandInput value={search} onValueChange={setSearch} />
          <CommandList>
            <CommandEmpty>Κανένα αποτέλεσμα.</CommandEmpty>
            <CommandGroup heading="Πλοήγηση">
              <CommandItem value="Βιβλιοθήκη"><Icons.LibraryIcon className="h-4 w-4" /><span>Βιβλιοθήκη</span></CommandItem>
              <CommandItem value="Λεξικό όρων"><Icons.BookOpen className="h-4 w-4" /><span>Λεξικό όρων</span></CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>
      </Box>
    </Surface>
  )
}
