import { memo, useEffect, useId, useMemo, useRef, useState, type MouseEvent } from "react";
import { toast } from "sonner";
import { api } from "../../lib/api";
import { useCapabilities } from "../../lib/capabilities";
import { usePref } from "../../lib/prefs";
import { cn } from "../../lib/cn";
import { foldText, tokenizeQuery } from "../../lib/queryGrammar";
import { getLunaGenreResult } from "../../lib/artistGenreResults";
import { artistGenre, awaitingReview, filterArtists, isConfirmedArtist } from "../../lib/libraryArtists";
import { useArtists } from "../../lib/useArtists";
import { isMacPlatform } from "../../lib/settingsWindow";
import { Kbd } from "../ui/KeyboardHint";
import { copyText } from "../../lib/clipboard";
import { artistMenuEntries } from "../../lib/menus/artistMenu";
import { ActionContextMenu } from "../ui/context-menu";
import type { ArtistProfile } from "../../lib/types";
import { canAcceptArtistCandidate } from "../ArtistResearchEvidence";
import { ArtistGenreResultCard } from "../ArtistGenreResultCard";
import { EmptyState } from "../ui/EmptyState";
import { SmartChip } from "../ui/SmartChip";
import { Skeleton } from "../ui/skeleton";
import { Button } from "@/components/ui/button";
import { SearchField } from "@/components/ui/SearchField";
import { ArrowRight, ChevronDown, UserRound, RotateCcw, Search, TriangleAlert, X } from "../../lib/icons";
import { Tip } from "../ui/tooltip";

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cm-cyan/60";

/** «1 καλλιτέχνης», «12 καλλιτέχνες», the number in bold as the chips' counts are (the owner, 2026-12-14). */
const artistsLabel = (n: number) => <><span className="font-bold">{n.toLocaleString("el-GR")}</span> {n === 1 ? "καλλιτέχνης" : "καλλιτέχνες"}</>;

/** Pointer clicks drop focus so Space/J/K keep reaching the player (keyboard activation keeps it). */
function blurAfterPointer(event: MouseEvent<HTMLElement>) {
  if (event.detail > 0) event.currentTarget.blur();
}

/**
 * The Library «Καλλιτέχνες» tab: the artist list (two tracks or more) filtered on the client, by state
 * («Προς επιβεβαίωση», «Επιβεβαιωμένα») or as the artists with one track («1 κομμάτι», never researched).
 * A row runs `artist:"…"` in the Library through `onOpenArtist`; the current artist is marked.
 * With artist research on (and not in therapy), a row whose research finding waits for confirmation
 * opens the full page's review card under it. Rebuild and research are available in the full page.
 */
function LibraryArtists({
  active,
  appliedQuery,
  onOpenArtist,
  onClearArtists,
  onOpenFullPage,
}: {
  active: boolean;
  appliedQuery: string;
  /** `add`: beside the artists the Library already shows (Cmd-click), or out of them when it is one of them. */
  onOpenArtist: (name: string, add?: boolean) => void;
  /** Takes every artist out of the Library's search. */
  onClearArtists: () => void;
  onOpenFullPage: () => void;
}) {
  const capabilities = useCapabilities();
  const [profile] = usePref("libraryProfile");
  const therapy = profile === "therapy";
  const review = capabilities.artist_enrichment && !therapy;
  const main = useArtists({ enabled: active });
  const single = useArtists({ enabled: active, oneTrack: true });
  const [search, setSearch] = useState("");
  const [view, setView] = useState<"all" | "review" | "confirmed" | "one">("all");
  // «1 κομμάτι» reads its own list; the other views read the main one. The header always counts the main list.
  const { rows, loaded, error } = main;
  const list = view === "one" ? single : main;
  const [openId, setOpenId] = useState<number | null>(null);
  const [savingReview, setSavingReview] = useState(false);
  const listId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  // After a confirmed genre the card (and in «Προς επιβεβαίωση» the row) unmounts: focus goes to the row, else the next one.
  const refocus = useRef<number[] | null>(null);

  const waiting = useMemo(() => rows.filter(awaitingReview), [rows]);
  const waitingIds = useMemo(() => new Set(waiting.map(row => row.id)), [waiting]);
  // A one-track artist is never researched: only a confirmed genre is shown, as on the page.
  const genres = useMemo(
    () => new Map([
      ...rows.map(row => [row.id, artistGenre(row)] as const),
      ...single.rows.map(row => [row.id, row.confirmed_genre ?? null] as const),
    ]),
    [rows, single.rows],
  );
  const confirmedRows = useMemo(() => rows.filter(isConfirmedArtist), [rows]);
  const unconfirmedRows = useMemo(() => rows.filter(row => !isConfirmedArtist(row)), [rows]);
  const stateView = review && (view === "review" || view === "confirmed") ? view : null;
  const shown = useMemo(
    () => filterArtists(view === "one" ? single.rows : stateView === "review" ? unconfirmedRows : stateView === "confirmed" ? confirmedRows : rows, search),
    [view, stateView, single.rows, unconfirmedRows, confirmedRows, rows, search],
  );

  // The positive `artist:` values of the applied query, folded as facetTokenActive does (once per query, not per row).
  const currentArtists = useMemo(
    () => new Set(tokenizeQuery(appliedQuery)
      .filter(t => !t.neg && t.field?.toLowerCase() === "artist" && t.value !== "*")
      .map(t => foldText(t.value))),
    [appliedQuery],
  );
  const isCurrent = (name: string) => currentArtists.has(foldText(name));

  // No suggestions under this search (they left on 2026-12-14, the owner's): the field already filters the list under
  // it, and a dropdown over that list covered the rows a Cmd-click is for. The «Καλλιτέχνες» page keeps its own.
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const ids = refocus.current;
    if (!ids) return;
    refocus.current = null;
    const active = document.activeElement;
    if (active && active !== document.body && rootRef.current?.contains(active)) return;
    const target = ids
      .map(id => rootRef.current?.querySelector<HTMLElement>(`[data-artist-row="${id}"]`))
      .find(el => el != null);
    (target ?? inputRef.current)?.focus();
  }, [shown]);

  // A right-click on a row: its click, the review card's toggle while a result waits, and the name.
  const artistMenu = {
    entries: (row: ArtistProfile) => artistMenuEntries(row.canonical_name, {
      filtered: isCurrent(row.canonical_name),
      // One of several shown artists leaves alone; any other row behaves as its click does.
      openTracks: () => onOpenArtist(row.canonical_name, isCurrent(row.canonical_name) && currentArtists.size > 1),
      review: review && waitingIds.has(row.id) && row.review && getLunaGenreResult(row) ? () => setOpenId(row.id) : undefined,
      copy: text => void copyText(text),
    }),
  };

  async function choose(row: ArtistProfile, choice: "candidate" | "current" | "manual", genre?: string) {
    if (row.review?.state === "confirmed" || (choice === "candidate" && !canAcceptArtistCandidate(row.review?.candidate, row.review?.state))) return;
    setSavingReview(true);
    try {
      await api.chooseArtistFinding(row.id, choice, genre);
      const at = shown.findIndex(r => r.id === row.id);
      refocus.current = [row.id, ...shown.slice(at + 1, at + 2).map(r => r.id)];
      setOpenId(null);
      await main.load();
      toast.success("Η επιλογή επιβεβαιώθηκε");
    } finally {
      // A failure is shown inside the card (it catches the rejection).
      setSavingReview(false);
    }
  }

  const trimmed = search.trim();

  return (
    <div ref={rootRef} className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-cm-border/60 px-3">
        <p className="min-w-0 flex-1 truncate font-mono text-2xs tabular-nums text-cm-muted">
          {loaded && !error ? artistsLabel(rows.length) : null}
        </p>
        <Tip text="Άνοιγμα της πλήρους σελίδας στη στήλη του set">
          <button type="button" data-local-space onClick={onOpenFullPage}
            className={cn(
              "inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md px-1.5 text-2xs font-medium text-cm-muted transition-[background-color,color] duration-150 hover:bg-cm-contrast/6 hover:text-cm-text active:bg-cm-contrast/10",
              FOCUS,
            )}
          >
            Πλήρης σελίδα
            <ArrowRight aria-hidden="true" className="size-3" />
          </button>
        </Tip>
      </div>
      <div className="panel-head-edge shrink-0 space-y-2 border-b-0 px-3 pt-2.5 pb-2.5">
        <SearchField
            size="sm"
            ref={inputRef}
            type="search"
            value={search}
            onChange={e => setSearch(e.target.value)}
            onKeyDown={e => {
              if (e.key === "Enter") {
                const first = shown[0];
                if (first && !isCurrent(first.canonical_name)) onOpenArtist(first.canonical_name);
                e.currentTarget.blur();
              } else if (e.key === "Escape") {
                if (search) e.stopPropagation();
                setSearch("");
                e.currentTarget.blur();
              }
            }}
            aria-label="Αναζήτηση καλλιτέχνη"
            aria-controls={list.loaded && shown.length > 0 ? listId : undefined}
            placeholder="Αναζήτηση καλλιτέχνη…"
            className="text-xs md:text-xs"
          />
        {loaded && !error && (
          <div role="group" aria-label="Προβολή" className="flex flex-wrap gap-1.5">
            {/* «Όλοι» has no count: the total is the line above. */}
            {([
              ["all", "Όλοι", null],
              ...(review ? [["review", "Προς επιβεβαίωση", unconfirmedRows.length], ["confirmed", "Επιβεβαιωμένα", confirmedRows.length]] as const : []),
              ["one", "1 κομμάτι", single.loaded && !single.error ? single.rows.length : null],
            ] as const).map(([id, label, count]) => (
              <SmartChip key={id} tone="muted" active={view === id} onClick={() => setView(id)} className="h-6 px-2 py-0 text-2xs">
                {label}{count !== null && <> <span className="font-mono font-bold tabular-nums">({count.toLocaleString("el-GR")})</span></>}
              </SmartChip>
            ))}
          </div>
        )}
        <p role="status" className="sr-only">
          {trimmed && loaded ? artistsLabel(shown.length) : ""}
        </p>
      </div>

      {list.error && (
        <div role="alert" className="mx-3 mt-2 flex shrink-0 items-start gap-2 rounded-lg border border-cm-amber/25 bg-cm-amber/8 px-2.5 py-2 text-xs text-cm-text">
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-cm-amber" />
          <span className="min-w-0 flex-1 text-pretty">Δεν φορτώθηκε η λίστα καλλιτεχνών.</span>
          <Button type="button" variant="outline" size="xs" onClick={() => void list.load()}>
            <RotateCcw aria-hidden="true" />
            Δοκίμασε ξανά
          </Button>
        </div>
      )}

      {/* The list's top edge is a cap that is round at both ends, in place of the head's straight hairline. */}
      <div className="relative flex min-h-0 flex-1 flex-col">
      <span aria-hidden data-list-top className="pointer-events-none absolute inset-x-0 top-0 z-10 h-4 rounded-t-2xl border-x border-t border-cm-border" />
      <div className="scroll-fade-y min-h-0 flex-1 cm-no-scrollbar overflow-y-auto overscroll-contain pt-1.5 pr-2 pl-3 pb-[calc(0.75rem+var(--cm-dock-clearance,0px))]">
        {(!list.loaded || (list.loading && list.rows.length === 0)) && !list.error ? (
          <div role="status" className="space-y-1 px-1 pt-1">
            <span className="sr-only">Φόρτωση καλλιτεχνών…</span>
            {Array.from({ length: 8 }, (_, i) => (
              <div key={i} aria-hidden="true" className="flex items-center gap-2 py-1.5">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <Skeleton className="h-3" style={{ width: `${70 - (i % 3) * 15}%` }} />
                  <Skeleton className="h-2.5 w-1/3" />
                </div>
                <Skeleton className="h-2.5 w-6" />
              </div>
            ))}
          </div>
        ) : list.error && list.rows.length === 0 ? null : rows.length === 0 && view !== "one" ? (
          <EmptyState icon={UserRound} title="Δεν υπάρχει ακόμη λίστα καλλιτεχνών" className="mx-1 mt-1 px-4 py-8">
            Φτιάξε τη λίστα στην{" "}
            <Tip text="Άνοιγμα της πλήρους σελίδας στη στήλη του set">
              <button type="button" data-local-space onClick={onOpenFullPage}
                className={cn("cursor-pointer rounded-sm text-cm-cyan underline-offset-2 hover:underline", FOCUS)}>
                πλήρη σελίδα
              </button>
            </Tip>{" "}
            με «Ανανέωση λίστας».
          </EmptyState>
        ) : shown.length === 0 ? (
          <EmptyState
            icon={trimmed ? Search : UserRound}
            title={trimmed ? `Κανένας καλλιτέχνης για «${trimmed}»`
              : view === "one" ? "Κανένας καλλιτέχνης με ένα κομμάτι"
              : stateView === "confirmed" ? "Κανένας επιβεβαιωμένος καλλιτέχνης" : "Κανένας καλλιτέχνης προς επιβεβαίωση"}
            className="mx-1 mt-1 px-4 py-8 break-words"
            action={trimmed ? (
              <Button type="button" variant="outline" size="xs" onClick={() => setSearch("")}>
                Καθαρισμός
              </Button>
            ) : undefined}
          />
        ) : (
          <ActionContextMenu menu={artistMenu} rowSelector="[data-artist-row]" pick={el => shown.find(row => row.id === Number(el.dataset.artistRow))}>
          <ul id={listId} aria-label="Καλλιτέχνες" className="space-y-px">
            {shown.map(row => {
              const name = row.canonical_name;
              const current = isCurrent(name);
              const genre = therapy ? null : genres.get(row.id) ?? null;
              const pending = review && waitingIds.has(row.id);
              const result = pending && row.review ? getLunaGenreResult(row) : null;
              const open = result !== null && openId === row.id;
              const cardId = `${listId}-review-${row.id}`;
              return (
                <li key={row.id} className="border-b border-cm-contrast/8 transition-[border-color] duration-150 [contain-intrinsic-size:auto_37px] [content-visibility:auto] last:border-b-0 hover:border-transparent has-[[aria-current]]:border-transparent has-[+li:hover]:border-transparent has-[+li_[aria-current]]:border-transparent">
                  <div
                    className={cn(
                      "flex items-stretch rounded-md transition-[background-color] duration-150",
                      current
                        ? "row-current"
                        : "hover:bg-cm-contrast/5",
                    )}
                  >
                    <button
                      type="button"
                      data-artist-row={row.id}
                      aria-current={current || undefined}
                      onClick={e => {
                        blurAfterPointer(e);
                        // Cmd-click (Ctrl off the Mac) shows this artist beside the others, as it selects sets in
                        // «Sets»; a Mac's Control-click belongs to the row's menu.
                        const mac = isMacPlatform();
                        if (mac && e.ctrlKey) return;
                        onOpenArtist(name, mac ? e.metaKey : e.ctrlKey);
                      }}
                      className={cn(
                        "flex min-h-9 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md py-1.5 pr-2 pl-2.5 text-left transition-[background-color] duration-150 active:bg-cm-contrast/8",
                        FOCUS,
                      )}
                    >
                      <span className="min-w-0 flex-1 truncate text-ui leading-5 font-medium text-cm-text">
                        {name}
                      </span>
                      {genre && (
                        <span className={cn("max-w-[45%] shrink-0 truncate text-right text-2xs leading-4", pending ? "text-cm-faint" : "text-cm-muted")}>
                          {genre}
                        </span>
                      )}
                      {pending && (
                        <span title="Προς επιβεβαίωση" className="size-1.5 shrink-0 rounded-full bg-cm-amber">
                          <span className="sr-only">Προς επιβεβαίωση</span>
                        </span>
                      )}
                      <span className="min-w-6 shrink-0 text-right font-mono text-2xs tabular-nums text-cm-faint">
                        {row.track_count.toLocaleString("el-GR")}
                        <span className="sr-only"> κομμάτια</span>
                      </span>
                    </button>
                    {result && (
                      <button
                        type="button"
                        aria-expanded={open}
                        aria-controls={open ? cardId : undefined}
                        aria-label={`Επιβεβαίωση είδους: ${name}`}
                        title="Επιβεβαίωση είδους"
                        onClick={e => {
                          blurAfterPointer(e);
                          setOpenId(open ? null : row.id);
                        }}
                        className={cn(
                          "flex w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-cm-faint transition-[background-color,color] duration-150 hover:bg-cm-contrast/8 hover:text-cm-text active:bg-cm-contrast/12",
                          open && "text-cm-text",
                          FOCUS,
                        )}
                      >
                        <ChevronDown aria-hidden="true" className={cn("size-3.5 motion-safe:transition-[rotate] motion-safe:duration-150", open && "rotate-180")} />
                      </button>
                    )}
                  </div>
                  {open && result && (
                    <div id={cardId} className="px-0.5 pt-1 pb-2">
                      <ArtistGenreResultCard
                        artist={row}
                        result={result}
                        disabled={savingReview}
                        onLibrary={() => {
                          if (!current) onOpenArtist(name);
                        }}
                        onConfirm={(choice, chosen) => choose(row, choice, chosen)}
                      />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          </ActionContextMenu>
        )}
      </div>
      </div>
      {/* Fixed under the list, as the sets' selection bar: how to show several artists, how many the Library shows, and
          one press that takes them all out of its search. */}
      <div data-artist-selection-bar className="flex shrink-0 items-center gap-2 border-t border-cm-contrast/10 px-3 py-2">
        <span className="flex min-w-0 flex-1 items-center gap-1.5 truncate text-2xs text-cm-faint">
          <Kbd>{isMacPlatform() ? "⌘" : "Ctrl"}</Kbd> κλικ για πολλούς
        </span>
        {currentArtists.size > 0 && (
          <span className="flex shrink-0 items-center gap-2">
            <span className="whitespace-nowrap text-xs text-cm-faint" aria-live="polite">Επιλεγμένοι: <strong className="font-bold tabular-nums text-cm-text">{currentArtists.size}</strong></span>
            <Tip text="Καθαρισμός επιλογής" side="top">
              <button type="button" aria-label="Καθαρισμός επιλογής" onClick={onClearArtists}
                className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-md text-cm-muted transition-colors hover:bg-cm-cyan/15 hover:text-cm-cyan focus-visible:outline-2 focus-visible:outline-cm-cyan">
                <X aria-hidden="true" className="size-3.5" />
              </button>
            </Tip>
          </span>
        )}
      </div>
    </div>
  );
}

export default memo(LibraryArtists);
