import { firstRowsNote } from "../lib/libraryLimit";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { ViewHead } from "../components/library/ViewHead";
import { GlossaryLink } from "../components/GlossaryLink";
import { EmptyState } from "../components/ui/EmptyState";
import { EmptyLibraryGate } from "../components/EmptyLibrary";
import { Button } from "../components/ui/button";
import { StructureMap } from "../components/StructureMap";
import { SECTION_COLOR } from "../lib/sectionSpans";
import { ActionContextMenu } from "../components/ui/context-menu";
import { api } from "../lib/api";
import { buildBeatGrid, useBeatGridDto } from "../lib/beatGrid";
import { ANALYSIS_FINISHED } from "../lib/bpmUpdates";
import { STRUCTURE_LABELS_CHANGED } from "../lib/trackStructureStore";
import { cn } from "../lib/cn";
import { AudioWaveform, ChevronLeft, ChevronRight, Search } from "../lib/icons";
import { useWaveStrip } from "../lib/waveStripStore";
import { useTrackMenu } from "../lib/menus/useTrackMenu";
import { seekWhenLoaded } from "../lib/loadSettings";
import { deckTransportOf, transportOwnerOf } from "../lib/mix/deckTransport";
import { usePlayer, type DeckId } from "../lib/player";
import { useCueRules } from "../lib/padGhosts";
import { usePref } from "../lib/prefs";
import { effectiveBpm } from "../lib/tempo";
import { useDownbeat } from "../lib/trackDownbeat";
import { cueSuggestions, formatBars, formatClock, mixPoints, padMixPoints, STRUCTURE_SURE, structureDuration, structureSummary, sectionParts, realDrops, type SectionPart, type StructureSummary, type TrackStructure } from "../lib/trackStructure";
import type { LibraryViewProps } from "../lib/libraryViews";
import type { Track, TrackCue } from "../lib/types";
import { LoadingLine } from "../components/ui/LoadingLine";

/** The view lists the first this many tracks of the Library's search, in the table's order. */
const LIST_SIZE = 100;
/** A saved cue this close (seconds) to a mix point is that point. */
const SAME_CUE_S = 0.05;

const durationOf = (track: Track, structure: StructureSummary) =>
  track.duration != null && track.duration > 0 ? track.duration : structureDuration(structure.sections);

/** The first drop is a useful starting point for mid-track mixing. Selecting a part only previews its bounds. */
export function PartNavigator({ structure, parts, duration, onLoad }: {
  structure: TrackStructure;
  parts: SectionPart[];
  duration: number;
  onLoad(deck: DeckId, seconds: number): void;
}) {
  const strip = useWaveStrip(structure.track_id);
  const [picked, setPicked] = useState<number | null>(null);
  const part = parts.find(p => p.start_s === picked) ?? parts.find(p => p.kind === "drop")
    ?? parts.find(p => p.baseKind === "main") ?? parts[0];
  if (!part) return null;
  const index = parts.indexOf(part);
  const end = parts[index + 1]?.start_s ?? duration;
  const name = part.detail && part.detail !== part.name ? `${part.name} · ${part.detail}` : part.name;
  const select = (i: number) => setPicked(parts[i].start_s);
  return (
    <div data-part-navigator className="overflow-hidden rounded-lg border border-cm-border bg-cm-panel">
      <StructureMap sections={structure.sections} duration={duration} phrases={structure.phrases} anchors={structure.anchors}
        levels={strip?.level} selection={{ index, onSelect: select }} tips className="h-24 rounded-none border-0" />
      <div className="flex items-center justify-between gap-2 bg-cm-bg-2 px-2 py-1 text-2xs tabular-nums text-cm-faint">
        <span className="font-mono">0:00</span>
        <span className="flex flex-wrap justify-center gap-x-4">
          <span className="inline-flex items-center gap-1.5"><span aria-hidden className="h-3 w-px bg-cm-text/70" />Είσοδος μπάσου</span>
          <span className="inline-flex items-center gap-1.5"><span aria-hidden className="h-2 w-px bg-cm-text/40" />8 bars</span>
        </span>
        <span className="font-mono">{formatClock(duration)}</span>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-cm-border p-2">
        <div className="flex items-center gap-1">
          <Button type="button" size="icon-xs" variant="outline" aria-label="Προηγούμενο μέρος"
            disabled={index === 0} onClick={() => select(index - 1)}><ChevronLeft aria-hidden /></Button>
          <span className="w-10 text-center font-mono text-2xs text-cm-muted">{index + 1}/{parts.length}</span>
          <Button type="button" size="icon-xs" variant="outline" aria-label="Επόμενο μέρος"
            disabled={index + 1 === parts.length} onClick={() => select(index + 1)}><ChevronRight aria-hidden /></Button>
        </div>
        <div aria-live="polite" aria-atomic="true" className="min-w-36 flex-1">
          <div className="text-ui font-semibold" style={{ color: SECTION_COLOR[part.kind] }}>{name}</div>
          <div className="text-xs tabular-nums text-cm-muted">{formatClock(part.start_s)} – {formatClock(end)} · {formatBars(part.beats)}</div>
        </div>
        <div className="ml-auto flex gap-2">
          {(["A", "B"] as const).map(deck => (
            <Button key={deck} type="button" size="xs" variant="outline"
              aria-label={`${name} · ${formatClock(part.start_s)} · φόρτωση στο Deck ${deck}`}
              onClick={() => onLoad(deck, part.start_s)}>→ {deck}</Button>
          ))}
        </div>
      </div>
    </div>
  );
}

/** A view of the Library (`/library?view=phrases`): the first tracks of the Library's search with their structure, and the
 *  chosen one's parts, phrases and mix points. It has no search or list request of its own: its tracks are the Library's. */
export default function PhraseFinder({ rows, rowsLoading, onQuery, onOpenTrack }: LibraryViewProps) {
  const { load } = usePlayer();
  const tracks = useMemo(() => rows.slice(0, LIST_SIZE), [rows]);
  // The structures follow the ids on show, not the rows' identity (the Library patches rows in place on every rating).
  const idsKey = tracks.map(t => t.id).join(",");
  const [maps, setMaps] = useState<{ key: string; summaries: Record<string, StructureSummary> } | null>(null);
  const [failed, setFailed] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<{ id: number; structure: TrackStructure | null; cues: TrackCue[] } | null>(null);
  const [revision, setRevision] = useState(0);

  // Ask for what is on screen when analysis measures structures or learning changes their labels.
  useEffect(() => {
    const refresh = () => setRevision(n => n + 1);
    window.addEventListener(ANALYSIS_FINISHED, refresh);
    window.addEventListener(STRUCTURE_LABELS_CHANGED, refresh);
    return () => {
      window.removeEventListener(ANALYSIS_FINISHED, refresh);
      window.removeEventListener(STRUCTURE_LABELS_CHANGED, refresh);
    };
  }, []);

  useEffect(() => {
    let active = true;
    const ids = idsKey ? idsKey.split(",").map(Number) : [];
    (ids.length ? api.getTrackStructures(ids) : Promise.resolve({}))
      .then(summaries => { if (active) { setMaps({ key: idsKey, summaries }); setFailed(false); } })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [idsKey, revision]);

  useEffect(() => {
    if (selectedId == null) return;
    let active = true;
    Promise.all([api.getTrackStructure(selectedId).catch(() => null), api.getTrackCues(selectedId).catch(() => [])])
      .then(([structure, cues]) => { if (active) setDetail({ id: selectedId, structure, cues }); });
    return () => { active = false; };
  }, [selectedId, revision]);

  // The last answer stays on screen while the next is read, so a new search does not blink every map away.
  const summaries = maps?.summaries ?? {};
  const mapsCurrent = maps?.key === idsKey;
  const selected = useMemo(() => rows.find(t => t.id === selectedId) ?? null, [rows, selectedId]);
  const shown = detail && detail.id === selectedId ? detail : null;
  const parts = selected && shown?.structure ? sectionParts(shown.structure.sections, durationOf(selected, shown.structure)) : [];
  const changes = parts.filter(p => p.change);
  const measured = tracks.filter(t => summaries[t.id]).length;
  const note = rows.length > LIST_SIZE ? firstRowsNote(tracks.length, LIST_SIZE) : null;
  // The track menu on the list; a status or BPM changed from it reads the structures again.
  const { trackRows: trackMenu, dialogs: trackMenuDialogs } = useTrackMenu({
    onChanged: () => setRevision(n => n + 1),
    // The artist's tracks open in the Library's table, through the Library's own search.
    openArtist: artist => onQuery(`artist:"${artist}"`),
  });

  // «Προτεινόμενα cues από τη δομή»: whole-track suggestions as in Quick Prep, on the grid a deck would build (asked for only with the switch on).
  const [suggest] = usePref("cueSuggestions");
  const rules = useCueRules();
  const gridDto = useBeatGridDto(suggest ? selectedId : null);
  const userDownbeat = useDownbeat(suggest ? selectedId : null).value;
  const suggestions = useMemo(() => {
    if (!suggest || !selected || !shown?.structure) return [];
    const entry = shown.cues.find(cue => cue.kind === "entry")?.position_ms;
    return cueSuggestions(shown.structure, buildBeatGrid(gridDto, effectiveBpm(selected), entry != null ? entry / 1000 : null, userDownbeat), durationOf(selected, shown.structure), rules);
  }, [suggest, selected, shown, gridDto, userDownbeat, rules]);

  function loadOnDeck(deck: DeckId, track: Track, seconds?: number) {
    const transport = deckTransportOf(deck);
    if (transportOwnerOf(deck)) { toast.info(`Το Deck ${deck} είναι σε μετάβαση`); return; }
    if (seconds != null && transport?.trackId === track.id && transport.ready && !transport.playing) { transport.seekTo(seconds); return; }
    if (transport?.playing || !load(deck, track, { play: false, ifIdle: true, placed: seconds != null ? "seek" : undefined })) { toast.info(`Το Deck ${deck} παίζει — δεν φορτώθηκε`); return; }
    if (seconds != null) seekWhenLoaded(deck, track.id, Promise.resolve(seconds));
  }

  async function saveCue(track: Track, seconds: number, label: string) {
    try {
      const cue = await api.createTrackCue(track.id, { position_ms: Math.round(seconds * 1000), kind: "cue", label });
      setDetail(d => (d && d.id === track.id ? { ...d, cues: [...d.cues, cue] } : d));
      toast.success(`Αποθηκεύτηκε cue στο ${formatClock(seconds)}`);
    } catch {
      toast.error("Το cue δεν αποθηκεύτηκε");
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {trackMenuDialogs}
      <ViewHead title="Δομή και φράσεις" count={mapsCurrent ? `${measured} από ${tracks.length} με δομή` : null}
        subtitle="Διάλεξε ένα μέρος στον χάρτη για να δεις πότε αρχίζει και πόσα bars κρατάει."
        actions={<GlossaryLink id="phrase" />} />
      {/* Stacked in a narrow box (two equal halves); side by side from a 768 px box (the view's own width, not the
          window's: the Library's side panels may stand beside it). The list is the narrow column, 40% of the box
          between 340 and 600 px, and the detail takes the rest (the owner, 2026-12-05: the list had a lot of empty
          room, a row's name and its map far apart). Every scroller fills a positioned box (`absolute inset-0`) and
          never takes its height from the flex chain: in the Mac app's WebKit the nested columns did not hold their
          height and the lists ran on under the decks. */}
      <div className="flex min-h-0 flex-1 flex-col @3xl/view:flex-row">
        <section aria-label="Tracks" className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 px-6 @3xl/view:w-[clamp(340px,40%,600px)] @3xl/view:flex-none">
          {note && <p role="note" className="text-2xs leading-4 text-cm-muted">{note}</p>}
          {failed && <p role="alert" className="text-xs leading-5 text-cm-rose">Δεν φορτώθηκαν οι δομές των κομματιών. Δοκίμασε ξανά σε λίγο.</p>}
          {/* A hairline closes the fixed part; it sits outside the scroller, whose fade would mask it. */}
          <div data-list-edge className="relative min-h-0 flex-1 border-t border-cm-border">
          <div className="scroll-fade-y absolute inset-0 overflow-y-auto pb-24" aria-busy={rowsLoading || !mapsCurrent}>
            {rows.length === 0 && rowsLoading ? <LoadingLine label="Φόρτωση tracks…" className="py-8" />
              : rows.length === 0 ? (
                // An empty library says how to add music; with tracks in it, the search matched nothing.
                <EmptyLibraryGate>
                  <EmptyState icon={Search} title="Κανένα κομμάτι">Κανένα κομμάτι δεν ταιριάζει με την αναζήτηση. Άλλαξέ τη ή σβήσε τη.</EmptyState>
                </EmptyLibraryGate>
              )
              : (
                <ActionContextMenu menu={trackMenu} rowSelector="[data-track-id]"
                  pick={row => tracks.find(t => t.id === Number(row.dataset.trackId))}>
                <ul className="space-y-1">
                  {tracks.map(track => {
                    const summary = summaries[track.id];
                    const bpm = effectiveBpm(track);
                    const drops = summary ? realDrops(summary.sections).filter(Boolean).length : 0;
                    const description = summary ? structureSummary(summary.sections) : "";
                    return (
                      <li key={track.id} data-track-id={track.id}>
                        <button type="button" onClick={() => { setSelectedId(track.id); onOpenTrack(track.id); }} aria-pressed={track.id === selectedId}
                          className={cn("block w-full rounded-md px-3 py-2 text-left outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-cm-cyan",
                            track.id === selectedId ? "row-current" : "hover:bg-cm-contrast/5")}>
                          <span className="flex items-baseline justify-between gap-3">
                            <span className="truncate text-sm font-medium text-cm-text">{track.title || track.file_name}</span>
                            {summary && drops > 0 && <span className="shrink-0 text-xs font-semibold tabular-nums text-[var(--cm-part-drop)]">{drops} {drops === 1 ? "drop" : "drops"}</span>}
                          </span>
                          <span className="mb-1.5 flex items-center justify-between gap-2 text-xs text-cm-muted">
                            <span className="truncate">{track.artist}</span>
                            <span className="shrink-0 tabular-nums">{[bpm != null ? `${bpm.toFixed(bpm % 1 ? 1 : 0)} BPM` : null, track.duration ? formatClock(track.duration) : null].filter(Boolean).join(" · ")}</span>
                          </span>
                          {summary ? (
                            <span className="block" title={description}>
                              <StructureMap sections={summary.sections} duration={durationOf(track, summary)} className="h-4 rounded-[3px] border-0" />
                              <span className="sr-only">{description}</span>
                            </span>
                          ) : mapsCurrent && !failed ? <span className="block h-4 text-xs text-cm-faint">Χωρίς δομή</span> : <span aria-hidden className="block h-4" />}
                        </button>
                      </li>
                    );
                  })}
                </ul>
                </ActionContextMenu>
              )}
          </div>
          </div>
        </section>

        {/* A full-height panel like the Library's and Set Builder's: a hairline, a fixed head and a fading scroll. Stacked,
            it takes the lower half and shows only once a track is chosen. Its end clears the Library's floating buttons. */}
        <section aria-label="Δομή track" className={cn("min-h-0 min-w-0 flex-1 flex-col border-t border-cm-border bg-cm-bg-2/40 @3xl/view:border-t-0 @3xl/view:border-l",
          selected ? "flex" : "hidden @3xl/view:flex")}>
          {!selected ? (
            <div className="relative min-h-0 flex-1">
            <div className="absolute inset-0 overflow-y-auto p-4 pb-24">
            <EmptyState icon={AudioWaveform} title="Διάλεξε κομμάτι">
              Δες τα μέρη του, τις φράσεις του και τα σημεία όπου αξίζει να μπεις ή να βγεις.
            </EmptyState>
            </div>
            </div>
          ) : (
            <>
              <div className="panel-head-edge flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
                <div className="min-w-32 flex-1">
                  <h2 className="truncate text-base font-semibold text-cm-text" title={selected.title || selected.file_name}>{selected.title || selected.file_name}</h2>
                  <p className="truncate text-sm text-cm-muted">{selected.artist}</p>
                </div>
                <div className="ml-auto flex shrink-0 items-center gap-2">
                  <Button type="button" size="sm" variant="outline" onClick={() => loadOnDeck("A", selected)}>→ Deck A</Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => loadOnDeck("B", selected)}>→ Deck B</Button>
                </div>
              </div>
              <div className="relative min-h-0 flex-1">
              <div className="scroll-fade-y absolute inset-0 space-y-5 overflow-y-auto p-4 pb-24">
              {!shown ? <LoadingLine label="Φόρτωση δομής…" className="py-6" />
                : !shown.structure ? (
                  <EmptyState icon={AudioWaveform} title="Χωρίς δομή">
                    Είτε δεν έχει μετρηθεί ακόμα (τρέξε «Ανάλυση · μόνο νέα» στις Ρυθμίσεις), είτε το μπάσο του δεν ξεχωρίζει καθαρά σε μέρη, είτε δεν έχει βέβαιο beatgrid.
                  </EmptyState>
                ) : (
                  <>
                    <div key={selected.id}>
                      <PartNavigator structure={shown.structure} parts={parts} duration={durationOf(selected, shown.structure)}
                        onLoad={(deck, seconds) => loadOnDeck(deck, selected, seconds)} />
                      {changes.length > 0 && (
                        <details className="mt-3 border-y border-cm-border">
                          <summary className="cursor-pointer py-2 text-xs font-semibold text-cm-text">Αλλαγές στον ήχο ({changes.length})</summary>
                          <ul className="divide-y divide-cm-border">
                            {changes.map(p => (
                              <li key={p.start_s} className="flex flex-wrap items-center gap-2 py-1.5 text-xs">
                                <span className="w-12 font-mono tabular-nums">{formatClock(p.start_s)}</span>
                                <span className="font-semibold" style={{ color: SECTION_COLOR[p.kind] }}>{p.name}</span>
                                {p.detail !== p.name && <span className="text-cm-muted">{p.detail}</span>}
                                <span className="ml-auto text-2xs tabular-nums text-cm-muted">{formatBars(p.beats)}</span>
                                {(["A", "B"] as const).map(deck => (
                                  <Button key={deck} type="button" size="xs" variant="outline"
                                    aria-label={`${p.detail} · ${formatClock(p.start_s)} · φόρτωση στο Deck ${deck}`}
                                    onClick={() => loadOnDeck(deck, selected, p.start_s)}>→ {deck}</Button>
                                ))}
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}
                      {shown.structure.quality < STRUCTURE_SURE && (
                        <p className="mt-2 text-xs text-cm-amber">Αβέβαιη δομή: το μπάσο αυτού του κομματιού δεν ξεχωρίζει καθαρά σε «παίζει» και «δεν παίζει».</p>
                      )}
                    </div>
                    <div>
                      <h3 className="mb-2 micro-label text-cm-faint">Σημεία μίξης</h3>
                      <ul className="divide-y divide-cm-contrast/8">
                        {padMixPoints(mixPoints(shown.structure.sections), suggestions, rules.preDropBars).map(point => {
                          const part = parts.find(p => p.start_s === point.time_s);
                          const saved = shown.cues.some(cue => Math.abs(cue.position_ms / 1000 - point.time_s) <= SAME_CUE_S);
                          return (
                            // In a narrow panel the buttons wrap under the point's name, at the row's right.
                            <li key={`${point.kind}-${point.time_s}`} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2">
                              <span className="min-w-14 shrink-0 border-l-2 pl-2 font-mono text-sm tabular-nums text-cm-text"
                                style={{ borderColor: part ? SECTION_COLOR[part.kind] : "var(--cm-border-hi)" }}>{formatClock(point.time_s)}</span>
                              <span className="min-w-32 flex-1">
                                <span className="block truncate text-sm font-medium text-cm-text">{point.label}
                                  {part && point.kind === "first-bass" && part.kind !== "main" &&
                                    <span className="ml-2 text-xs" style={{ color: SECTION_COLOR[part.kind] }}>{part.name}</span>}
                                </span>
                                <span className="block truncate text-xs text-cm-muted">{point.detail}</span>
                              </span>
                              <span className="ml-auto flex shrink-0 items-center gap-3">
                              {point.pad != null && <span title={`Πρόταση για το pad ${point.pad} στη Γρήγορη προετοιμασία. Στο deck οι προτάσεις εξαρτώνται από τις ρυθμίσεις και τη θέση αναπαραγωγής.`} className="shrink-0 rounded border border-dashed border-cm-contrast/30 px-1.5 py-0.5 text-2xs text-cm-muted">pad {point.pad}</span>}
                              <Button type="button" size="xs" variant="outline" title={`Φόρτωση στο Deck A στο ${formatClock(point.time_s)}`} aria-label={`${point.label} ${formatClock(point.time_s)}: φόρτωση στο Deck A`}
                                onClick={() => loadOnDeck("A", selected, point.time_s)}>→ A</Button>
                              <Button type="button" size="xs" variant="outline" title={`Φόρτωση στο Deck B στο ${formatClock(point.time_s)}`} aria-label={`${point.label} ${formatClock(point.time_s)}: φόρτωση στο Deck B`}
                                onClick={() => loadOnDeck("B", selected, point.time_s)}>→ B</Button>
                              <Button type="button" size="xs" variant="outline" disabled={saved} title={saved ? "Υπάρχει ήδη cue εδώ" : "Αποθήκευση ως cue (μόνο στο CrateMind)"} className="disabled:pointer-events-auto disabled:cursor-not-allowed"
                                aria-label={`${point.label} ${formatClock(point.time_s)}: αποθήκευση ως cue`} onClick={() => saveCue(selected, point.time_s, point.label)}>{saved ? "Cue ✓" : "+ Cue"}</Button>
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  </>
                )}
              </div>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
