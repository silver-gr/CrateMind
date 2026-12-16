/** The pinned crates as chips in the Library's «Έτοιμα φίλτρα» bar, after its other ready filters and drawn the same way:
 *  a click runs the crate's search. Read when the bar opens and again after a pin, an edit or a delete in the «Crates»
 *  tab (`revision`); nothing is fetched while the bar is closed, and a failed read shows nothing. */
import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { Pin } from "../../lib/icons";
import type { SavedSearch } from "../../lib/types";
import { SmartChip } from "../ui/SmartChip";

type PinnedCrate = Omit<SavedSearch, "count">;

/** The pinned crates, by sort_order then name (the server's own order, kept stable). */
export function pinnedCrates(list: readonly PinnedCrate[]): PinnedCrate[] {
  return list.filter(crate => crate.pinned)
    .map((crate, index) => ({ crate, index }))
    .sort((a, b) => a.crate.sort_order - b.crate.sort_order || a.crate.name.localeCompare(b.crate.name) || a.index - b.index)
    .map(({ crate }) => crate);
}

export function PinnedCrateChipsView({ crates, query, onApply }: { crates: readonly PinnedCrate[]; query: string; onApply: (q: string) => void }) {
  if (crates.length === 0) return null;
  return (
    <>
      <span aria-hidden data-pinned-divider className="mx-0.5 h-5 w-px bg-cm-border" />
      {crates.map(crate => (
        <SmartChip key={crate.id} tone="muted" icon={Pin} title={crate.query} active={query.trim() === crate.query.trim()} onClick={() => onApply(crate.query)}>
          {crate.name}
        </SmartChip>
      ))}
    </>
  );
}

export function PinnedCrateChips({ query, onApply, revision }: { query: string; onApply: (q: string) => void; revision: number }) {
  const [crates, setCrates] = useState<PinnedCrate[]>([]);
  useEffect(() => {
    let live = true;
    api.listPinnedSearches().then(list => { if (live) setCrates(pinnedCrates(list)); }, () => { if (live) setCrates([]); });
    return () => { live = false; };
  }, [revision]);
  return <PinnedCrateChipsView crates={crates} query={query} onApply={onApply} />;
}
