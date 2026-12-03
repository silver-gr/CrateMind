import { ShinyText } from 'cratemind-frontend'

function Surface({ children }: { children: React.ReactNode }) {
  return (
    <div data-theme="dark" className="rounded-lg bg-cm-bg p-5 font-sans text-cm-text">
      {children}
    </div>
  )
}

/**
 * The raw sheen behind `Shiny`; the app never mounts it directly (`Shiny` adds the theme colours, the reduced-motion
 * stop and `once`). Here with the colours `Shiny` passes: `--cm-text` under a `--cm-cyan` sheen, which loops.
 */
export const Default = () => {
  return (
    <Surface>
      <h2 className="text-xl font-bold leading-tight">
        <ShinyText text="Ozora · πρωινό peak" color="var(--color-cm-text)" shineColor="var(--color-cm-cyan)" />
      </h2>
    </Surface>
  )
}

/** `disabled`: the sheen holds still, so the text reads in its base colour (as under reduced motion). */
export const Disabled = () => {
  return (
    <Surface>
      <span className="micro-label">
        <ShinyText disabled text="Κύριο crate" color="var(--color-cm-chartreuse)" shineColor="var(--color-cm-text)" />
      </span>
    </Surface>
  )
}
