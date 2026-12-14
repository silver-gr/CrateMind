import { useEffect, useMemo, useRef, useState, type Ref } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { useCapabilities } from "../lib/capabilities";
import { getPref } from "../lib/prefs";
import { api } from "../lib/api";
import { TASK_RESULT_TOAST, translateJobError } from "../lib/labels";
import { pollJob, type JobConnection } from "../lib/jobPolling";
import { announceArtistsChanged, useArtists } from "../lib/useArtists";
import type { ArtistStats, Job } from "../lib/types";
import { researchAgainDialog } from "../lib/researchAgain";
import { parseQueryChips } from "../lib/queryChips";
import { useMediaQuery } from "../lib/useMediaQuery";
import { dealColumns } from "../lib/masonry";
import { copyText } from "../lib/clipboard";
import { artistMenuEntries } from "../lib/menus/artistMenu";
import { ActionContextMenu } from "../components/ui/context-menu";
import { GlassPanel } from "../components/ui/GlassPanel";
import { SmartChip } from "../components/ui/SmartChip";
import { EmptyState } from "../components/ui/EmptyState";
import { EmptyLibraryGate } from "../components/EmptyLibrary";
import { canAcceptArtistCandidate } from "../components/ArtistResearchEvidence";
import { ArtistGenreResultCard } from "../components/ArtistGenreResultCard";
import { ArtistEnrichmentProgress } from "../components/ArtistEnrichmentProgress";
import { canCorrectGenre, canSetGenreByHand, getLunaGenreResult, isPlaceholderArtist } from "../lib/artistGenreResults";
import { ArtistGenreByHand } from "../components/ArtistGenreByHand";
import { OneTrackArtists } from "../components/OneTrackArtists";
import { isConfirmedArtist } from "../lib/libraryArtists";
import type { ArtistProfile } from "../lib/types";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { PageHeader } from "../components/ui/PageHeader";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../components/ui/dialog";
import { Loader2, RotateCcw, UserRound, Search, Tags, Wrench } from "../lib/icons";
import { LoadingLine } from "../components/ui/LoadingLine";
import { artistSuggestions } from "../lib/searchSuggest";
import { useArtistNames, useSearchSuggest } from "../lib/useSearchSuggest";
import { SuggestionsAnchor } from "../components/SearchSuggestions";

const PRESETS = [
  { label: "Όλα", view: "" },
  { label: "Προς επιβεβαίωση", view: "needs_review" },
  { label: "Επιβεβαιωμένα", view: "confirmed" },
  // The artists with one track: listed only, never researched or counted in the other pills.
  { label: "1 κομμάτι", view: "one_track" },
] as const;

export default function Artists() {
  // Same breakpoints as the old columns-1 / md:2 / xl:3 / 2xl:4.
  const md = useMediaQuery("(min-width: 768px)");
  const xl = useMediaQuery("(min-width: 1280px)");
  const xxl = useMediaQuery("(min-width: 1536px)");
  const columnCount = xxl ? 4 : xl ? 3 : md ? 2 : 1;
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState(params.get("q") ?? "");
  const navigate = useNavigate();
  const view = params.get("view") ?? "";

  useEffect(() => {
    setQuery(params.get("q") ?? "");
  }, [params]);

  const runQuery = (nextQ: string, nextView = view) => {
    const next: Record<string, string> = {};
    if (nextQ) next.q = nextQ;
    if (nextView) next.view = nextView;
    setParams(next);
  };

  const openLibrary = (name: string) => navigate("/library?q=" + encodeURIComponent(`artist:"${name}"`));

  return <ArtistsContent query={query} setQuery={setQuery} view={view} runQuery={runQuery} columnCount={columnCount}
    openLibrary={openLibrary} />;
}

type ArtistsBodyProps = { embedded: true; onOpenArtist: (name: string) => void } | { embedded?: false; onOpenArtist?: never };

export function ArtistsBody(props: ArtistsBodyProps) {
  return props.embedded ? <EmbeddedArtists onOpenArtist={props.onOpenArtist} /> : <Artists />;
}

function EmbeddedArtists({ onOpenArtist }: { onOpenArtist: (name: string) => void }) {
  const [query, setQuery] = useState("");
  const [view, setView] = useState("");
  const [columnCount, setColumnCount] = useState(1);
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width } = entry.contentRect;
      setColumnCount(width < 700 ? 1 : width < 1100 ? 2 : width < 1500 ? 3 : 4);
    });
    observer.observe(body);
    return () => observer.disconnect();
  }, []);

  const runQuery = (nextQ: string, nextView = view) => {
    setQuery(nextQ);
    setView(nextView);
  };

  return <ArtistsContent embedded bodyRef={bodyRef} query={query} setQuery={setQuery} view={view} runQuery={runQuery}
    columnCount={columnCount} openLibrary={onOpenArtist} />;
}

function ArtistsContent({ embedded, bodyRef, query, setQuery, view, runQuery, columnCount, openLibrary }: {
  embedded?: boolean;
  bodyRef?: Ref<HTMLDivElement>;
  query: string;
  setQuery: (query: string) => void;
  view: string;
  runQuery: (query: string, view?: string) => void;
  columnCount: number;
  openLibrary: (name: string) => void;
}) {
  const capabilities = useCapabilities();
  // Therapy hides the genre research (DJ-genre taxonomy); the page remounts on a profile switch.
  const therapy = getPref("libraryProfile") === "therapy";
  const [savingReview, setSavingReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [enrichmentJob, setEnrichmentJob] = useState<Job | null>(null);
  const [connection, setConnection] = useState<JobConnection>("connecting");
  const [stopping, setStopping] = useState<number | null>(null);
  // «Νέα έρευνα για όλους»: the dialog shows the backend's count; null while it loads.
  const [againOpen, setAgainOpen] = useState(false);
  const [againStats, setAgainStats] = useState<ArtistStats | null>(null);
  const polling = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; polling.current?.abort(); };
  }, []);

  const { rows, loading, load } = useArtists({ enabled: true, q: query, toastOnError: true });
  const single = useArtists({ enabled: true, q: query, oneTrack: true });
  const loadArtists = useRef(load);
  loadArtists.current = load;

  async function poll(initial: Job) {
    polling.current?.abort();
    const controller = new AbortController();
    polling.current = controller;
    setEnrichmentJob(initial);
    let lastProcessed = initial.processed;
    const terminal = await pollJob({
      jobId: initial.id,
      signal: controller.signal,
      read: api.scanStatus,
      onJob: job => {
        setEnrichmentJob(job);
        if ((job.status === "pending" || job.status === "running") && job.processed !== lastProcessed) {
          lastProcessed = job.processed;
          void loadArtists.current();
        }
      },
      onConnection: setConnection,
    });
    if (controller.signal.aborted || !mounted.current) return;
    setStopping(null);
    if (terminal?.status === "error") toast.error(translateJobError(terminal.error, "Αποτυχία έρευνας ειδών"), TASK_RESULT_TOAST);
    else toast.success(terminal?.message || "Ο εμπλουτισμός ολοκληρώθηκε", TASK_RESULT_TOAST);
    setBusy(false);
    await announceArtistsChanged(false);
  }

  async function runRebuild() {
    setBusy(true);
    setEnrichmentJob(null);
    try {
      await api.rebuildArtists();
      toast.success("Η λίστα καλλιτεχνών ενημερώθηκε");
      await announceArtistsChanged();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function runEnrich(again = false) {
    if (!capabilities.artist_enrichment) return;
    setAgainOpen(false);
    setBusy(true);
    setEnrichmentJob(null);
    try {
      const job = await api.enrichArtists(again ? { again: true } : {});
      if (mounted.current) await poll(job);
    } catch (e) {
      toast.error((e as Error).message);
      setBusy(false);
    }
  }

  async function openAgain() {
    if (!capabilities.artist_enrichment) return;
    setAgainStats(null);
    setAgainOpen(true);
    try {
      const stats = await api.artistStats();
      if (mounted.current) setAgainStats(stats);
    } catch (e) {
      setAgainOpen(false);
      toast.error((e as Error).message);
    }
  }

  async function stopEnrich(job: Job) {
    setStopping(job.id);
    try {
      await api.stopArtistEnrich(job.id);
      toast.info("Η έρευνα σταματά μόλις τελειώσουν οι κλήσεις που τρέχουν· τα ευρήματά τους κρατιούνται.");
    } catch (e) {
      setStopping(null);
      toast.error((e as Error).message);
    }
  }

  const running = enrichmentJob && ["pending", "running"].includes(enrichmentJob.status) ? enrichmentJob : null;
  const againText = againStats ? researchAgainDialog(againStats.research_again_artists, againStats.research_model) : null;

  async function choose(id: number, choice: "candidate" | "current" | "manual", genre?: string) {
    if (!capabilities.artist_enrichment) return;
    const row = rows.find(row => row.id === id);
    // A confirmed artist takes only the hand choice again («Διόρθωση»).
    if ((row?.review?.state === "confirmed" && choice !== "manual") || (choice === "candidate" && !canAcceptArtistCandidate(row?.review?.candidate, row?.review?.state))) return;
    setSavingReview(true);
    try {
      await api.chooseArtistFinding(id, choice, genre);
      // Reload the list that holds the artist in each mounted reader, including «1 κομμάτι» for a one-track artist.
      await announceArtistsChanged(!row);
      toast.success("Η επιλογή επιβεβαιώθηκε");
    } catch (e) {
      toast.error((e as Error).message);
      throw e;
    } finally { setSavingReview(false); }
  }

  useEffect(() => {
    if (!capabilities.artist_enrichment) return;
    api.artistComparisonStatus().then(job => {
      if (mounted.current && job && ["pending", "running"].includes(job.status)) {
        setBusy(true);
        void poll(job);
      }
    }).catch(() => {});
  }, [capabilities.artist_enrichment]);

  // Every artist with two tracks or more is under exactly one state: confirmed or not. An artist without a research
  // card (no finding yet, an error, a placeholder credit, or a genre confirmed before findings had sources) gets a plain one.
  const entries = useMemo(() => rows.map(artist => ({
    artist, confirmed: isConfirmedArtist(artist), result: getLunaGenreResult(artist),
  })), [rows]);
  const unconfirmed = useMemo(() => entries.filter(entry => !entry.confirmed), [entries]);
  const confirmedEntries = useMemo(() => entries.filter(entry => entry.confirmed), [entries]);
  const oneTrack = view === "one_track";
  const filtered = view === "needs_review" || view === "unenriched" ? unconfirmed
    : view === "confirmed" ? confirmedEntries : oneTrack ? [] : entries;
  const counts: Record<string, number | null> = {
    "": entries.length, needs_review: unconfirmed.length, confirmed: confirmedEntries.length,
    one_track: single.loaded && !single.error ? single.rows.length : null,
  };

  // A right-click on a card: the artist's tracks in the Library (as «Αρχεία») and the name; the card itself is the review.
  const artistMenu = {
    entries: (name: string) => artistMenuEntries(name, {
      openTracks: () => openLibrary(name),
      copy: text => void copyText(text),
    }),
  };

  // Suggestions under the search: every artist's name, read once on the field's first focus (the cards are the server's
  // filtered rows, so they cannot be the source). A pick shows that artist's card: the view becomes «Όλα», or «1 κομμάτι».
  const artistNames = useArtistNames();
  const suggest = useSearchSuggest({
    compute: value => artistSuggestions(value, artistNames.entries),
    onFocus: artistNames.request,
    onPick: pick => {
      if (pick.kind !== "artist") return;
      setQuery(pick.name);
      runQuery(pick.name, pick.count === 1 ? "one_track" : "");
      return pick.name.length;
    },
  });

  const refreshSuggestions = suggest.refresh;
  useEffect(() => refreshSuggestions(), [artistNames.entries, refreshSuggestions]);

  const actions = (
    <>
      {enrichmentJob && <ArtistEnrichmentProgress job={enrichmentJob} connection={connection} />}
      {busy && !enrichmentJob && <p role="status" className="text-xs text-cm-muted">Η εργασία βρίσκεται σε εξέλιξη…</p>}
      <Button onClick={runRebuild} disabled={busy} variant="outline" size="sm">
        <Wrench />
        Ανανέωση λίστας
      </Button>
      {running && <Button onClick={() => void stopEnrich(running)} disabled={stopping === running.id} variant="outline" size="sm"
        title="Καμία νέα κλήση· όσες τρέχουν τελειώνουν και κρατιούνται">
        {stopping === running.id ? <><Loader2 className="animate-spin" />Σταματά…</> : "Διακοπή"}
      </Button>}
      {capabilities.artist_enrichment && !therapy && <Button onClick={() => void runEnrich()} disabled={busy} variant="outline" size="sm">
        {busy ? <Loader2 className="animate-spin" /> : <Search />}
        Έρευνα ειδών
      </Button>}
      {capabilities.artist_enrichment && !therapy && <Button onClick={() => void openAgain()} disabled={busy} variant="outline" size="sm"
        title="Ξανά έρευνα, με το μοντέλο που έχεις ρυθμίσει, για κάθε καλλιτέχνη που δεν έχεις επιβεβαιώσει">
        <RotateCcw />
        Νέα έρευνα για όλους
      </Button>}
    </>
  );

  return (
    <div ref={bodyRef} className="flex h-full flex-col">
      {embedded ? <div className="flex shrink-0 flex-wrap items-center gap-2 px-6 pt-3">{actions}</div> : (
        <PageHeader
          icon={UserRound}
          title="Καλλιτέχνες"
          subtitle={therapy ? undefined : "Ευρήματα έρευνας ειδών με πηγές από το web."}
          actions={actions}
        />
      )}
      <div className="min-h-0 flex-1 overflow-auto px-6 py-5 scroll-fade-y">

        <div className="mb-4 flex gap-2">
          <SuggestionsAnchor suggest={suggest} label="Προτάσεις καλλιτεχνών">
          <div className="glass flex h-9 flex-1 items-center gap-2 rounded-xl px-3 transition-[border-color,box-shadow] duration-(--cm-dur-fast) ease-out focus-within:border-cm-cyan/50 focus-within:ring-[3px] focus-within:ring-cm-cyan/15">
            <Search className="h-4 w-4 shrink-0 text-cm-faint" />
            <Input
              ref={suggest.inputRef}
              {...suggest.inputProps}
              aria-label="Αναζήτηση καλλιτέχνη"
              value={query}
              onChange={(e) => { setQuery(e.target.value); suggest.onInput(e); }}
              onKeyDown={(e) => {
                if (suggest.onKeyDown(e)) return;
                if (e.key === "Enter") runQuery(query);
              }}
              placeholder="Αναζήτηση καλλιτέχνη…"
              wrapperClassName="flex-1"
              className="border-none bg-transparent p-0 text-sm text-cm-text shadow-none ring-0 placeholder:text-cm-faint focus-visible:ring-0"
            />
          </div>
          </SuggestionsAnchor>
        </div>

        <div className="mb-4 flex flex-wrap gap-1.5">
          {PRESETS.map((preset) => (
            <SmartChip
              key={preset.label}
              tone="muted"
              active={view === preset.view}
              onClick={() => runQuery(query, preset.view)}
            >
              {preset.label}
              {!loading && counts[preset.view] !== null && <span className="font-mono font-bold tabular-nums">({counts[preset.view]!.toLocaleString("el-GR")})</span>}
            </SmartChip>
          ))}
          {query.trim() &&
            parseQueryChips(`artist:"${query}"`).map((chip, idx) => (
              <SmartChip key={`${chip.label}-${idx}`} tone={chip.tone}>
                {chip.label}
              </SmartChip>
            ))}
        </div>

        {(oneTrack ? !single.loaded : loading) ? (
          <LoadingLine label="Φόρτωση καλλιτεχνών…" className="py-20" />
        ) : oneTrack ? (
          <OneTrackArtists rows={single.rows} error={single.error} therapy={therapy} onLibrary={openLibrary} menu={artistMenu}
            disabled={savingReview} onGenre={(artist, genre) => choose(artist.id, "manual", genre)} />
        ) : <>
          {filtered.length === 0 && (rows.length === 0 && !query.trim() ? (
            // No artist at all: an empty library says how to add music; a library with tracks needs its list built.
            <EmptyLibraryGate>
              <EmptyState icon={Tags} title="Δεν υπάρχουν καλλιτέχνες">Φτιάξε τη λίστα με «Ανανέωση λίστας».</EmptyState>
            </EmptyLibraryGate>
          ) : (
            <EmptyState icon={Tags} title={view === "confirmed" ? "Δεν υπάρχουν επιβεβαιωμένοι καλλιτέχνες" : view === "needs_review" || view === "unenriched" ? "Δεν υπάρχουν καλλιτέχνες προς επιβεβαίωση" : "Δεν υπάρχουν καλλιτέχνες"}>
              Δοκίμασε το φίλτρο Όλα ή άλλαξε την αναζήτηση.
            </EmptyState>
          ))}
          {/* Masonry without CSS columns: WebKit misplaces glass (backdrop-filter) cards inside multi-column layout.
              Cards are dealt left to right into independent column stacks. */}
          <ActionContextMenu menu={artistMenu} rowSelector="[data-artist-name]" pick={row => row.dataset.artistName}>
          <div className="grid items-start gap-3" style={{ gridTemplateColumns: `repeat(${columnCount}, minmax(0, 1fr))` }}>
            {dealColumns([
            ...filtered.map(({ artist, confirmed, result }) => (
              <div key={artist.id} data-artist-name={artist.canonical_name} className="min-w-0">
              {result ? <ArtistGenreResultCard
                artist={artist}
                result={result}
                disabled={savingReview || therapy}
                canCorrect={canCorrectGenre(artist, therapy)}
                onLibrary={() => openLibrary(artist.canonical_name)}
                onConfirm={(choice, genre) => choose(artist.id, choice, genre)}
              /> : <PlainArtistCard artist={artist} confirmed={confirmed} therapy={therapy} onLibrary={() => openLibrary(artist.canonical_name)}
                disabled={savingReview} onGenre={genre => choose(artist.id, "manual", genre)} />}
              </div>
            )),
            ], columnCount).map((column, index) => (
              <div key={index} className="flex min-w-0 flex-col gap-3">{column}</div>
            ))}
          </div>
          </ActionContextMenu>
        </>}
      </div>
      <Dialog open={againOpen} onOpenChange={setAgainOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Νέα έρευνα για όλους</DialogTitle>
            <DialogDescription className="sr-only">Επιβεβαίωση νέας έρευνας ειδών με το μοντέλο που έχεις ρυθμίσει.</DialogDescription>
          </DialogHeader>
          {againText ? (
            <ul className="space-y-2 text-sm text-cm-muted">
              {againText.lines.map(line => <li key={line} className="text-pretty">{line}</li>)}
            </ul>
          ) : (
            <p role="status" className="flex items-center gap-2 text-sm text-cm-muted"><Loader2 className="size-4 animate-spin" />Μέτρηση καλλιτεχνών…</p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setAgainOpen(false)}>Ακύρωση</Button>
            <Button type="button" disabled={!againText?.canStart || busy} onClick={() => void runEnrich(true)}>Έναρξη έρευνας</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** An artist without a research card: a placeholder credit («Various Artists», «Unknown Artist», …), a genre confirmed before findings had sources, an error or no
 *  research yet. Name, tracks, the confirmed genre or why there is no finding, and the way to the Library. */
function PlainArtistCard({ artist, confirmed, therapy, onLibrary, disabled, onGenre }: {
  artist: ArtistProfile; confirmed: boolean; therapy: boolean; onLibrary: () => void;
  disabled: boolean; onGenre: (genre: string) => Promise<void>;
}) {
  const genre = therapy ? null : artist.confirmed_genre;
  const line = isPlaceholderArtist(artist) ? "Κομμάτια χωρίς αναγνωρισμένο καλλιτέχνη."
    : confirmed ? (artist.confirmed_genre ? "Επιβεβαιωμένο · δεν το αλλάζει νέα έρευνα" : "Επιβεβαιωμένο χωρίς είδος")
    : artist.review?.error ? `Η τελευταία έρευνα απέτυχε: ${artist.review.error}`
    : "Χωρίς εύρημα έρευνας ακόμη.";
  return (
    <GlassPanel strong className="p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="break-words text-sm font-semibold text-cm-text">{artist.canonical_name}</h2>
          <p className="mt-1 text-xs text-cm-faint">{artist.track_count.toLocaleString("el-GR")} {artist.track_count === 1 ? "κομμάτι" : "κομμάτια"}</p>
        </div>
        <Button variant="outline" size="sm" onClick={onLibrary}>Αρχεία</Button>
      </div>
      {confirmed && genre && <p className="mt-4 break-words text-lg font-semibold text-cm-text">{genre}</p>}
      <p className={confirmed && genre ? "mt-1 text-xs text-cm-cyan" : "mt-3 text-xs text-cm-muted"}>{line}</p>
      {canSetGenreByHand(artist, therapy) && <ArtistGenreByHand disabled={disabled} onConfirm={onGenre} />}
      {canCorrectGenre(artist, therapy) && <ArtistGenreByHand current={artist.confirmed_genre} disabled={disabled} onConfirm={onGenre} />}
    </GlassPanel>
  );
}
