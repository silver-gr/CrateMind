import { Tabs, TabsList, TabsTrigger, TabsContent, GlassPanel } from 'cratemind-frontend'

// Quiet Void ground: the card page is white, the app is dark by default.
function Surface({ children, theme = 'dark' }: { children: React.ReactNode; theme?: 'dark' | 'light' }) {
  return (
    <div data-theme={theme} className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      {children}
    </div>
  )
}

/** The default pill row: a page's view switch, the chosen tab on the selected surface. */
export const Default = () => {
  return (
    <Surface>
      <Tabs defaultValue="recordings">
        <TabsList aria-label="Προβολή">
          <TabsTrigger value="recordings">Ηχογραφήσεις</TabsTrigger>
          <TabsTrigger value="sources">Πηγές/ιστορικό</TabsTrigger>
          <TabsTrigger value="automatic">Αυτόματες συνδέσεις</TabsTrigger>
        </TabsList>
        <TabsContent value="recordings" className="pt-1 text-sm text-cm-muted">
          4.212 ηχογραφήσεις · 322 συνδέθηκαν αυτόματα με αρχείο.
        </TabsContent>
      </Tabs>
    </Surface>
  )
}

/** Tabs with counts that wrap in a panel («Καθαρισμός ονομάτων»): the count is a faint mono number. */
export const WithCounts = () => {
  const tabs = [
    ['questions', 'Ερωτήσεις', 12],
    ['patterns', 'Μοτίβα', 4],
    ['changed', 'Άλλαξαν', 1386],
    ['answers', 'Οι απαντήσεις σου', 57],
  ] as const
  return (
    <Surface>
      <GlassPanel className="p-4" style={{ maxWidth: 560 }}>
        <Tabs defaultValue="questions">
          <TabsList aria-label="Ενότητες" className="h-auto w-full flex-wrap justify-start">
            {tabs.map(([id, label, n]) => (
              <TabsTrigger key={id} value={id} className="flex-none">
                {label}
                <span className="font-mono text-xs tabular-nums text-cm-faint">{n.toLocaleString('el-GR')}</span>
              </TabsTrigger>
            ))}
          </TabsList>
          <TabsContent value="questions" className="pt-3 text-sm text-cm-muted">
            Όπου οι πηγές διαφωνούν, το CrateMind δεν μαντεύει: ρωτά.
          </TabsContent>
        </Tabs>
      </GlassPanel>
    </Surface>
  )
}

/** The `line` variant: no field behind the row, an underline under the chosen tab; one tab disabled. */
export const Line = () => {
  return (
    <Surface>
      <Tabs defaultValue="link">
        <TabsList variant="line" aria-label="Είδος αυτόματης απόφασης">
          <TabsTrigger value="link">Σύνδεση με αρχείο · 322</TabsTrigger>
          <TabsTrigger value="fold">Ένωση διπλότυπων · 1.067</TabsTrigger>
          <TabsTrigger value="undo" disabled>Αναιρέσεις · 0</TabsTrigger>
        </TabsList>
      </Tabs>
    </Surface>
  )
}

/** The pill row on the light theme («Solar Void»). */
export const LightTheme = () => {
  return (
    <Surface theme="light">
      <Tabs defaultValue="crates">
        <TabsList aria-label="Στοιχεία κομματιού">
          <TabsTrigger value="track">Κομμάτι</TabsTrigger>
          <TabsTrigger value="crates">Crates</TabsTrigger>
          <TabsTrigger value="sets">Sets</TabsTrigger>
        </TabsList>
      </Tabs>
    </Surface>
  )
}
