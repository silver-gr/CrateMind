import { useState } from 'react'
import { SmartChip, Icons } from 'cratemind-frontend'

// Quiet Void ground: the card page is white, the app is dark by default.
function Surface({ children, theme = 'dark' }: { children: React.ReactNode; theme?: 'dark' | 'light' }) {
  return (
    <div data-theme={theme} className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      {children}
    </div>
  )
}

/** The tones, as the query chips read a search: each field keeps its colour. */
export const Tones = () => {
  return (
    <Surface>
      <div className="flex flex-wrap items-center gap-2">
        <SmartChip tone="cyan">εγκεκριμένο</SmartChip>
        <SmartChip tone="blue">bpm 140–146</SmartChip>
        <SmartChip tone="violet">key 8A</SmartChip>
        <SmartChip tone="chartreuse">ενέργεια ώθηση</SmartChip>
        <SmartChip tone="magenta">ρόλος γέφυρα</SmartChip>
        <SmartChip tone="amber">Για έλεγχο</SmartChip>
        <SmartChip tone="rose">Ρίσκο για το floor</SmartChip>
        <SmartChip tone="muted">χωρίς ετικέτα</SmartChip>
      </div>
    </Surface>
  )
}

/** A row of choices: a muted chip turns cyan when chosen, a coloured one fills deeper; a ring, never a glow. */
export const Choices = () => {
  const [roles, setRoles] = useState<string[]>(['γέφυρα'])
  const [voice, setVoice] = useState<string | null>('φωνητικό')
  const [risky, setRisky] = useState(true)
  const toggle = (r: string) => setRoles(v => (v.includes(r) ? v.filter(x => x !== r) : [...v, r]))
  return (
    <Surface>
      <div className="flex flex-col gap-3">
        <p className="micro-label text-cm-muted">Ρόλος στο set</p>
        <div className="flex flex-wrap gap-2">
          {['άνοιγμα', 'γέφυρα', 'ανάσα', 'κλείσιμο'].map(r => (
            <SmartChip key={r} tone="muted" active={roles.includes(r)} onClick={() => toggle(r)}>{r}</SmartChip>
          ))}
        </div>
        <p className="micro-label text-cm-muted">Φωνή · Ρίσκο για το floor</p>
        <div className="flex flex-wrap gap-2">
          {['οργανικό', 'φωνητικό', 'ομιλία'].map(v => (
            <SmartChip key={v} tone="muted" active={voice === v} onClick={() => setVoice(voice === v ? null : v)}>{v}</SmartChip>
          ))}
          <SmartChip tone="rose" active={risky} onClick={() => setRisky(v => !v)}>Ρίσκο για το floor</SmartChip>
        </div>
      </div>
    </Surface>
  )
}

/** With an icon, and an unavailable chip (still focusable, dimmed). */
export const IconAndDisabled = () => {
  return (
    <Surface>
      <div className="flex flex-wrap items-center gap-2">
        <SmartChip tone="violet" icon={Icons.Waypoints}>Γέφυρα προς το B</SmartChip>
        <SmartChip tone="chartreuse" icon={Icons.CheckCircle2}>Εντάξει</SmartChip>
        <SmartChip tone="cyan" onClick={() => {}}>Χρήση</SmartChip>
        <SmartChip tone="cyan" onClick={() => {}} ariaDisabled>Χρειάζεται BPM</SmartChip>
      </div>
    </Surface>
  )
}
