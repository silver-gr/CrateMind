import { PageTransition, PageHeader, Button, Icons } from 'cratemind-frontend'

/**
 * Every routed page enters through it (App.tsx, keyed by profile and path): a 160 ms fade and 8 px lift, off under
 * reduced motion. Shown settled: the wrapper itself adds nothing visible once the entrance is over. The capture runs
 * on a frozen clock, so the entrance never finishes there; the inline rule below shows the end state it reaches.
 */
export const SettledPage = () => {
  return (
    <div data-theme="dark" className="ds-settled overflow-hidden rounded-lg bg-cm-bg font-sans text-cm-text">
      <style>{'.ds-settled > div { opacity: 1 !important; transform: none !important; }'}</style>
      <PageTransition>
        <PageHeader
          icon={Icons.ListMusic}
          title="Set Builder"
          count={17}
          subtitle="Χτίσε ένα set κομμάτι κομμάτι, με προτάσεις που λένε γιατί ταιριάζουν."
          actions={<Button variant="outline" size="sm">Νέο set</Button>}
        />
        <div className="px-6 py-5 text-sm text-cm-muted">
          Ozora 2026 · πρωινό — 14 κομμάτια, 1:52:30, 140–146 BPM.
        </div>
      </PageTransition>
    </div>
  )
}
