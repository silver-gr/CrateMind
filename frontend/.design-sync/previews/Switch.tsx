import { Switch } from 'cratemind-frontend'

function Surface({ children, theme = 'dark' }: { children: React.ReactNode; theme?: 'dark' | 'light' }) {
  return (
    <div data-theme={theme} className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">{children}</div>
  )
}

/** A Settings row: the small switch first, then its name and a line of help (SettingToggle). */
function Row({ label, help, checked, disabled }: { label: string; help: string; checked?: boolean; disabled?: boolean }) {
  return (
    <div className="flex items-start gap-2.5 py-2">
      <Switch size="sm" defaultChecked={checked} disabled={disabled} aria-label={label} style={{ marginTop: 3 }} />
      <div className="min-w-0">
        <div className="text-ui leading-5 font-medium text-cm-text">{label}</div>
        <div className="text-xs text-cm-muted">{help}</div>
      </div>
    </div>
  )
}

/** Settings › Decks rows: on, off, and disabled. */
export const SettingRows = () => {
  return (
    <Surface>
      <div className="max-w-md">
        <Row checked label="Η κυματομορφή ακολουθεί το EQ" help="Τα LOW, MID, HIGH σβήνουν το χρώμα της ζώνης τους στις μεγάλες κυματομορφές." />
        <Row label="Quantize" help="Τα loop και τα hot cue πέφτουν πάνω στα beats, όπου το track έχει αξιόπιστο beatgrid." />
        <Row disabled label="Jog nudge όταν παίζει το deck" help="Χρειάζεται συνδεδεμένο controller." />
      </div>
    </Surface>
  )
}

/** The two sizes, default and sm, off and on, with the label first as in the playback options. */
export const Sizes = () => {
  return (
    <Surface>
      <div className="grid max-w-sm grid-cols-2 gap-5">
        <label className="flex items-center justify-between gap-3 text-ui text-cm-text">Auto Gain<Switch size="sm" defaultChecked /></label>
        <label className="flex items-center justify-between gap-3 text-ui text-cm-text">Audio Limiter<Switch size="sm" /></label>
        <label className="flex items-center justify-between gap-3 text-ui text-cm-text">Καθαρά ονόματα<Switch defaultChecked /></label>
        <label className="flex items-center justify-between gap-3 text-ui text-cm-text">Μειωμένη κίνηση<Switch /></label>
      </div>
    </Surface>
  )
}

/** The light theme («Solar Void»). */
export const LightTheme = () => {
  return (
    <Surface theme="light">
      <div className="max-w-md">
        <Row checked label="Προτεινόμενα cues από τη δομή" help="Κενά pads 5–8 δείχνουν cues από τα μέρη του track." />
        <Row label="Χρονισμός από τη δομή" help="Τα μεταβατικά παράθυρα πέφτουν στις γραμμές φράσης." />
      </div>
    </Surface>
  )
}
