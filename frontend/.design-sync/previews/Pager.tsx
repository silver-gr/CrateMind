import { useState } from 'react'
import { Pager, SectionHeader } from 'cratemind-frontend'

// Quiet Void ground: the card page is white, the app is dark by default.
function Surface({ children, theme = 'dark' }: { children: React.ReactNode; theme?: 'dark' | 'light' }) {
  return (
    <div data-theme={theme} className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      {children}
    </div>
  )
}

const PER_PAGE = 12

/** Under a list of recommendations: 96 cards, 12 a page; the current page is the cyan one. */
export const Recommendations = () => {
  const [page, setPage] = useState(2)
  const total = 96
  const start = (page - 1) * PER_PAGE
  return (
    <Surface>
      <div className="max-w-xl">
        <SectionHeader right={<span className="tabular-nums text-xs text-cm-faint">{start + 1}–{Math.min(total, start + PER_PAGE)} από {total}</span>}>
          Προτάσεις μετάβασης
        </SectionHeader>
        <Pager page={page} pageCount={8} onPage={setPage} className="mt-4 justify-center" />
      </div>
    </Surface>
  )
}

/** First page: ‹ is disabled. Three pages only, so three numbers. */
export const FirstPage = () => {
  const [page, setPage] = useState(1)
  return (
    <Surface>
      <div className="max-w-xs">
        <Pager page={page} pageCount={3} onPage={setPage} className="justify-center" />
      </div>
    </Surface>
  )
}

/** A narrow side panel (Set Builder's candidates): the buttons shrink to fit, at most eight numbers, no ellipsis. */
export const NarrowPanel = () => {
  const [page, setPage] = useState(9)
  return (
    <Surface>
      <div style={{ width: 260 }}>
        <Pager page={page} pageCount={12} onPage={setPage} className="mt-2 w-full justify-center" />
      </div>
    </Surface>
  )
}
