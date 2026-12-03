import { Shiny } from 'cratemind-frontend'

function Surface({ children, theme = 'dark' }: { children: React.ReactNode; theme?: 'dark' | 'light' }) {
  return (
    <div data-theme={theme} className="rounded-lg bg-cm-bg p-5 font-sans text-cm-text">
      {children}
    </div>
  )
}

/**
 * The Dashboard hero's label and crate name, its only use in the app: `once`, so the sheen crosses the text one time
 * on arrival and the text then rests as plain coloured text. The still frame may catch the sheen mid-sweep.
 */
export const HeroCrate = () => {
  return (
    <Surface>
      <Shiny once text="Κύριο crate" className="micro-label" color="var(--color-cm-chartreuse)" shineColor="var(--color-cm-text)" />
      <h2 className="mt-1 truncate text-xl font-bold leading-tight">
        <Shiny once text="Ozora · πρωινό peak" shineColor="var(--color-cm-cyan)" />
      </h2>
    </Surface>
  )
}

/**
 * The light theme. Passed as `var(--cm-text)` / `var(--cm-cyan)`: the defaults (`--color-cm-*`) resolve at the page
 * root, which this card keeps dark, while the app sets the theme on the root itself.
 */
export const LightTheme = () => {
  return (
    <Surface theme="light">
      <h2 className="text-xl font-bold leading-tight">
        <Shiny once text="Dark progressive · 142 BPM" color="var(--cm-text)" shineColor="var(--cm-cyan)" />
      </h2>
    </Surface>
  )
}
