import { useEffect, useLayoutEffect, useMemo } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { DialogTitle } from "../components/ui/dialog";
import { EmptyState } from "../components/ui/EmptyState";
import { GlassPanel } from "../components/ui/GlassPanel";
import { SearchField } from "../components/ui/SearchField";
import { ReadingContents } from "../components/ReadingContents";
import { cn } from "../lib/cn";
import { MAXIMIZER_BUILT } from "../lib/audio/maximizer";
import { filterGlossary, glossaryFor, openGlossary } from "../lib/glossary";
import { BookOpen, Search } from "../lib/icons";
import { usePref } from "../lib/prefs";
import { useReadingContents } from "../lib/useReadingContents";

const PARTS = [
  { key: "what", label: "Τι είναι" },
  { key: "hear", label: "Τι ακούς ή βλέπεις" },
  { key: "act", label: "Τι κάνεις στο CrateMind" },
] as const;

/** Text with `search syntax` between backticks shown as code. */
function Prose({ text }: { text: string }) {
  return <>{text.split("`").map((part, i) => i % 2 ? <code key={i} className="rounded bg-cm-contrast/8 px-1 font-mono text-[0.92em] text-cm-text">{part}</code> : part)}</>;
}

export interface GlossaryRequest {
  termId?: string;
  smooth?: boolean;
}

export function GlossaryBody({ request, query, onQuery, onHiddenTerm }: {
  request: GlossaryRequest;
  query: string;
  onQuery: (query: string) => void;
  onHiddenTerm: (id: string) => void;
}) {
  const [profile] = usePref("libraryProfile");
  const glossary = useMemo(() => glossaryFor(MAXIMIZER_BUILT, profile), [profile]);
  const terms = filterGlossary(glossary, query);
  const termName = (id: string) => glossary.find(term => term.id === id)?.term ?? id;
  const { current, scroller, showSection } = useReadingContents(terms.map(term => term.id));
  const pickTerm = (id: string) => {
    if (terms.some(term => term.id === id)) showSection(id);
    else onHiddenTerm(id);
  };
  useLayoutEffect(() => {
    if (request.termId) showSection(request.termId, !request.smooth);
  }, [request, showSection]);

  return (
    <>
      <header className="shrink-0 space-y-3 border-b border-cm-border px-6 pt-5 pb-4">
        <div className="flex items-start gap-3 pr-7">
          <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-lg bg-cm-cyan/10 text-cm-cyan ring-1 ring-inset ring-cm-cyan/20">
            <BookOpen className="size-5" />
          </span>
          <div className="min-w-0">
            <DialogTitle className="title-display text-xl leading-7 text-cm-text">Λεξικό όρων</DialogTitle>
            <p className="text-xs text-cm-muted">Οι όροι που χρησιμοποιεί η εφαρμογή, με απλά λόγια: τι είναι, τι ακούς και τι κάνεις γι' αυτό εδώ.</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <SearchField type="search" value={query} onChange={event => onQuery(event.target.value)}
            placeholder="Αναζήτηση όρου (π.χ. LUFS, μπάσα, Sync)" aria-label="Αναζήτηση όρου" wrapperClassName="w-full sm:max-w-sm" />
          {query && <span role="status" className="text-xs text-cm-muted">{terms.length} από {glossary.length}</span>}
        </div>
      </header>
      <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
        {terms.length > 0 && (
          <ReadingContents label="Περιεχόμενα λεξικού" items={terms.map(({ id, term }) => ({ id, label: term }))}
            current={current} onSelect={pickTerm} compactOnMobile />
        )}
        <div ref={scroller} tabIndex={0} role="region" aria-label="Όροι"
          className="scroll-fade-y relative min-h-0 min-w-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-5 outline-none sm:px-6">
          {terms.length === 0 ? (
            <EmptyState icon={Search} title="Κανένας όρος δεν ταιριάζει">Δοκίμασε μια άλλη λέξη ή σβήσε την αναζήτηση.</EmptyState>
          ) : terms.map(t => (
            <GlassPanel key={t.id} data-reading-section={t.id} aria-labelledby={`${t.id}-title`}
              className={cn("p-4 sm:p-5",
                t.id === current && "ring-1 ring-cm-cyan/50")}>
              <h2 id={`${t.id}-title`} className="text-base font-semibold text-balance text-cm-text">{t.term}</h2>
              <dl className="mt-3 max-w-[78ch] space-y-3 text-sm leading-relaxed">
                {PARTS.map(p => (
                  <div key={p.key}>
                    <dt className="text-xs font-medium text-cm-cyan">{p.label}</dt>
                    <dd className="mt-0.5 whitespace-pre-line text-pretty text-cm-text/90"><Prose text={t[p.key]} /></dd>
                  </div>
                ))}
              </dl>
              {t.see && t.see.length > 0 && (
                <p className="mt-3 text-xs text-cm-muted">
                  Δες επίσης:{" "}
                  {t.see.map((id, i) => (
                    <span key={id}>{i > 0 && " · "}<button type="button" onClick={() => pickTerm(id)} className="text-left text-cm-cyan underline-offset-2 hover:underline">{termName(id)}</button></span>
                  ))}
                </p>
              )}
            </GlassPanel>
          ))}
        </div>
      </div>
    </>
  );
}

export function glossaryTermFromHash(hash: string): string | undefined {
  try {
    return decodeURIComponent(hash.slice(1)) || undefined;
  } catch {
    return undefined;
  }
}

/** Old bookmarks and the native menu open the window over the Library. */
export default function GlossaryRoute() {
  const term = glossaryTermFromHash(useLocation().hash);
  useEffect(() => { openGlossary(term); }, [term]);
  return <Navigate to="/library" replace />;
}
