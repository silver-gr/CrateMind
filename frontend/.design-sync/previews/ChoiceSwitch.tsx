import { useState } from 'react'
import { ChoiceSwitch } from 'cratemind-frontend'

function Surface({ children, theme = 'dark' }: { children: React.ReactNode; theme?: 'dark' | 'light' }) {
  return (
    <div data-theme={theme} className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">{children}</div>
  )
}

/** Settings' choice (sm, 28 px): the lit box slides to the option picked. */
export const SettingChoice = () => {
  const [profile, setProfile] = useState<'dj' | 'therapy'>('dj')
  const [queue, setQueue] = useState<'untagged' | 'testing' | 'all'>('untagged')
  return (
    <Surface>
      <div className="flex flex-col gap-4">
        <div className="flex flex-col items-start gap-1.5">
          <span className="micro-caption text-cm-faint">Προφίλ χρήσης</span>
          <ChoiceSwitch ariaLabel="Προφίλ χρήσης" value={profile} onChange={setProfile}
            options={[{ value: 'dj', label: 'DJ' }, { value: 'therapy', label: 'Μουσικοθεραπεία' }]} />
        </div>
        <div className="flex flex-col items-start gap-1.5">
          <span className="micro-caption text-cm-faint">Προεπιλεγμένη ουρά</span>
          <ChoiceSwitch ariaLabel="Προεπιλεγμένη ουρά" value={queue} onChange={setQueue}
            options={[{ value: 'untagged', label: 'Χωρίς χαρακτηρισμό' }, { value: 'testing', label: 'Δοκιμή' }, { value: 'all', label: 'Όλα' }]} />
        </div>
      </div>
    </Surface>
  )
}

/** The xs size (24 px) of Set Builder's «Ενέργεια» direction. */
export const EnergyDirection = () => {
  const [dir, setDir] = useState<'free' | 'hold' | 'up' | 'down'>('up')
  return (
    <Surface>
      <div className="flex flex-wrap items-center gap-2">
        <span className="micro-caption text-cm-faint">Ενέργεια</span>
        <ChoiceSwitch size="xs" ariaLabel="Κατεύθυνση ενέργειας" value={dir} onChange={setDir}
          options={[{ value: 'free', label: 'Ελεύθερα' }, { value: 'hold', label: 'Κράτα' }, { value: 'up', label: 'Ανέβα' }, { value: 'down', label: 'Κατέβα' }]} />
      </div>
    </Surface>
  )
}

/** Tones per option and a disabled option, as the bulk editor's bar: violet for add, rose for remove. */
export const TonesAndDisabled = () => {
  const [mode, setMode] = useState<'add' | 'remove'>('remove')
  return (
    <Surface>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <ChoiceSwitch size="xs" ariaLabel="Εύρος αλλαγής" value="all" onChange={() => {}}
          options={[{ value: 'selected', label: 'Επιλεγμένα (0)', disabled: true }, { value: 'all', label: 'Όλα τα αποτελέσματα (412)' }]} />
        <ChoiceSwitch size="xs" ariaLabel="Τύπος αλλαγής" value={mode} onChange={setMode}
          options={[{ value: 'add', label: 'Προσθήκη τιμών', tone: 'violet' }, { value: 'remove', label: 'Αφαίρεση τιμών', tone: 'rose' }]} />
      </div>
    </Surface>
  )
}

/** The whole group disabled, on the light theme («Solar Void»). */
export const DisabledLight = () => {
  return (
    <Surface theme="light">
      <div className="flex flex-col items-start gap-1.5">
        <span className="micro-caption text-cm-faint">Εύρος BPM για τον φάκελο</span>
        <ChoiceSwitch disabled ariaLabel="Εύρος BPM για τον φάκελο" value="psy" onChange={() => {}}
          options={[{ value: 'psy', label: 'Psy / hi-tech (133–286)' }, { value: 'mixed', label: 'Μικτό 4/4 (118–250)' }, { value: 'slow', label: 'Αργά / downtempo (70–125)' }]} />
      </div>
    </Surface>
  )
}
