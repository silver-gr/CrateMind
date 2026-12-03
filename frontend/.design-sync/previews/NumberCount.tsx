import { NumberCount } from 'cratemind-frontend'

// Quiet Void ground: the card page is white, the app is dark by default.
function Surface({ children, theme = 'dark' }: { children: React.ReactNode; theme?: 'dark' | 'light' }) {
  return (
    <div data-theme={theme} className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      {children}
    </div>
  )
}

/** Greek-formatted, tabular counts: the dot groups thousands. */
export const Values = () => {
  return (
    <Surface>
      <div className="flex flex-col gap-1 text-sm">
        <span><NumberCount value={4526} /> κομμάτια</span>
        <span><NumberCount value={20000} /> από <NumberCount value={60000} /> κομμάτια</span>
        <span><NumberCount value={7} /> sets</span>
      </div>
    </Surface>
  )
}

/** The Library's count line, which changes as a search narrows: tabular figures keep the width steady. */
export const CountLine = () => {
  return (
    <Surface>
      <div className="flex flex-col gap-1 text-xs text-cm-muted">
        <span><NumberCount value={4526} className="font-medium text-cm-text" /> κομμάτια</span>
        <span><NumberCount value={1188} className="font-medium text-cm-text" /> κομμάτια</span>
        <span><NumberCount value={311} className="font-medium text-cm-text" /> κομμάτια</span>
      </div>
    </Surface>
  )
}
