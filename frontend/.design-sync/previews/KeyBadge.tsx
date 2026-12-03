import { KeyBadge, KeyLabel, KeyPill } from 'cratemind-frontend'

// Quiet Void ground: the card page is white, the app is dark by default.
function Surface({ children, theme = 'dark' }: { children: React.ReactNode; theme?: 'dark' | 'light' }) {
  return (
    <div data-theme={theme} className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      {children}
    </div>
  )
}

const WHEEL = ['8A', '9A', '10A', '11A', '12A', '1A', '8B', '9B', '10B', '4B', '5A', '6B']

/** KeyPill: a sure key filled with its own colour on the Camelot wheel, as in the track table. */
export const Pills = () => {
  return (
    <Surface>
      <div className="flex flex-wrap items-center gap-2">
        {WHEEL.map(k => <KeyPill key={k} track={{ key_text: k }} />)}
      </div>
    </Surface>
  )
}

/** Sure against uncertain: an uncertain key (the analyses disagree) has a faint fill, a line and a warning icon. */
export const Uncertain = () => {
  return (
    <Surface>
      <div className="flex flex-col gap-2 text-ui">
        <div className="flex items-center gap-3">
          <span className="micro-caption text-cm-faint" style={{ width: '7rem' }}>Σίγουρο</span>
          <KeyPill track={{ key_text: '8A' }} />
          <KeyPill track={{ key_djay: '9B', key_traktor: '9B' }} />
          <KeyPill track={{ key_text: '8A' }} format="musical" />
        </div>
        <div className="flex items-center gap-3">
          <span className="micro-caption text-cm-faint" style={{ width: '7rem' }}>Αβέβαιο</span>
          <KeyPill track={{ key_djay: '8A', key_traktor: '9A' }} />
          <KeyPill track={{ key_analyzed: '11B', key_analyzed_confidence: 0.4 }} />
          <KeyPill track={{ key_djay: '8A', key_traktor: '9A' }} format="musical" />
        </div>
      </div>
    </Surface>
  )
}

/** KeyBadge (outlined chip, the set's key path) and KeyLabel (plain text; uncertain is dimmed with «?»). */
export const BadgeAndLabel = () => {
  return (
    <Surface>
      <div className="flex flex-col gap-3 text-ui">
        <div className="flex flex-wrap items-center gap-1.5">
          {['8A', '9A', '9A', '10A', '10B', '11B'].map((k, i) => <KeyBadge key={i} keyText={k} className="min-w-9" />)}
          <KeyBadge keyText="12A" uncertain className="min-w-9" />
          <KeyBadge keyText={null} className="min-w-9" />
        </div>
        <div className="flex items-center gap-4 font-mono">
          <span><KeyLabel track={{ key_text: '8A' }} /></span>
          <span><KeyLabel track={{ key_text: 'Am' }} format="both" /></span>
          <span><KeyLabel track={{ key_djay: '8A', key_traktor: '9A' }} /></span>
        </div>
      </div>
    </Surface>
  )
}

/** The light theme: deeper key colours take white text. */
export const LightTheme = () => {
  return (
    <Surface theme="light">
      <div className="flex flex-wrap items-center gap-2">
        {['8A', '9A', '10A', '1A', '8B', '5A'].map(k => <KeyPill key={k} track={{ key_text: k }} />)}
        <KeyPill track={{ key_djay: '8A', key_traktor: '9A' }} />
      </div>
    </Surface>
  )
}
