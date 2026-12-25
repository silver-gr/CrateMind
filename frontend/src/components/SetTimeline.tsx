import { cn } from "../lib/cn";
import { effectiveBpm } from "../lib/tempo";
import { formatKey, isCompatible, keyColor, shownKey, toCamelot, uncertainKey } from "../lib/camelot";
import { bpmColor } from "../lib/bpmColor";
import { axisLabel } from "../lib/labels";
import { ratingAction } from "../lib/fastRating";
import { usePref, type LibraryProfile } from "../lib/prefs";
import { bandAction, type TagKeyAction } from "../lib/tagKeys";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Reorder, useDragControls, useReducedMotionConfig, type DragControls, type Transition } from "motion/react";
import { Check, ChevronDown, ChevronUp, Clock, ExclamationMark, Link2, ListMusic, Moon, Music2, Play, Split, X, Zap } from "../lib/icons";
import type { SetClockPlan } from "../lib/prefs";
import { setClock, type Drift } from "../lib/setClock";
import { ROLE_LOOK } from "../lib/roleLook";
import { ROLE_LABEL, ROLE_MEANING, ROLE_VALUES, roleParts, texturePair, type RoleValue } from "../lib/tasteProfile";
import type { ChipTone } from "../lib/queryChips";
import type { PairNote, SetTrackRow, Track } from "../lib/types";
import { pairKey, type SetTransition } from "../lib/transitions/types";
import type { PairWarning } from "../lib/setChecks";
import type { NoteEdit } from "../lib/transitionNote";
import { carryRowKeys } from "../lib/setTimelineKeys";
import PairNoteField from "./PairNoteField";
import PairPills from "./PairPills";
import { FileQualityMark } from "./FileQualityMark";
import { suspectQuality } from "../lib/fileQuality";
import { flagChips, stretchChip } from "../lib/transitions/copy";
import { keyClashBars } from "../lib/transitions/flags";
import { STRETCH_WARN, tempoDeviation } from "../lib/transitions/planner";
import { carryChip, carryOffers, type CarriedTransition } from "../lib/transitions/carry";
import { TransitionPill, TransitionPreview } from "./transitions/TransitionPill";
import { VoiceTag } from "./TasteOptional";
import { Artwork } from "./ui/Artwork";
import { BandMeter } from "./ui/BandMeter";
import { KeyBadge, KeyPill } from "./ui/KeyBadge";
import { EmptyState } from "./ui/EmptyState";
import { Segmented } from "./ui/Segmented";
import { SmartChip } from "./ui/SmartChip";
import { StatusBadge, capFirst } from "./ui/StatusBadge";
import { endTrackDrag, startTrackDrag } from "../lib/trackDrag";
import { TipWithKey } from "./ui/KeyboardHint";
import { Tip } from "./ui/tooltip";

interface Props {
  rows: SetTrackRow[];
  pairNotes: Record<string, PairNote>;
  /** Commit the full ordered id list once, on drag end. */
  onReorder: (orderedTrackIds: number[], orderedPositions?: number[]) => void;
  /** Single-step move for the chevron keyboard/a11y fallback. */
  onMove: (from: number, to: number) => void;
  onRemove: (id: number, position: number) => void;
  onPlay: (track: Track) => void;
  /** «γέφυρα» on a pair row; left out, the chip is not drawn (the Library's set column has no suggestions). */
  onBridge?: (i: number) => void;
  /** Saves a pair's note text (null clears it); its rating and type stay. Absent: the note shows, read only. */
  onSaveNote?: (fromTrackId: number, toTrackId: number, notes: string | null) => void;
  /**
   * The pair whose note field is open, by its outgoing row's `position` (the pair menu opens it). Left out, the
   * timeline keeps it itself.
   */
  editingNote?: number | null;
  onEditingNote?: (position: number | null) => void;
  /** The analysis's warnings per pair (`pairWarnings`), each a chip on its pair row; the DJ profile passes them. */
  warnings?: Record<string, PairWarning[]>;
  disabled?: boolean;
  /** Audible track identity; a paused selection should not keep the playing treatment. */
  playingTrackId?: number | null;
  selectedTrackId?: number | null;
  onSelect?: (trackId: number) => void;
  /** Transition per ordered pair (`pairKey`); absent → no pills. */
  transitions?: Record<string, SetTransition>;
  /** Track id → can play on the stretch engine; a missing entry counts as mixable. */
  mixable?: Record<number, boolean>;
  /** `i` is the outgoing row's index. */
  onEditTransition?: (i: number) => void;
  onPreviewTransition?: (i: number) => void;
  /** Tuned transitions other sets hold for these pairs; an unsaved pair shows «Ρυθμισμένη στο set «…»» with «Χρήση». */
  elsewhere?: CarriedTransition[];
  onUseCarried?: (offer: CarriedTransition) => void;
  /** Extra per-row control before the remove button («Προσθήκη σε άλλο set»). */
  rowAction?: (track: Track) => ReactNode;
  /**
   * One click on the row's energy meter (absent: the meter only shows the value): the write to make, a band in the DJ
   * profile (null band = clear) and one of ten steps in therapy.
   */
  onRateEnergy?: (row: SetTrackRow, action: TagKeyAction | null) => void;
  /** The library profile; the stored preference when absent. */
  profile?: LibraryProfile;
  /** «Ρολόι βραδιάς»: with a plan each row shows its start on the clock and the list ends with the set's end. */
  clockPlan?: SetClockPlan | null;
  /** The row (by its `position`) a deck plays now, and how far it is from the plan. */
  clockDrift?: { position: number; drift: Drift } | null;
  /**
   * What the row's fixed columns follow: the window's width («Χτίσιμο set», the default) or the width of the nearest
   * `@container/set-rows` (the Library's set column).
   */
  fit?: "viewport" | "container";
  /** The empty set's text; today's by default. */
  emptyHint?: ReactNode;
}

/** The breakpoints at which a row's fixed columns show, per `fit`. The viewport strings are the page's own, unchanged. */
const SHOW = {
  viewport: { energy: "md:flex", rating: "lg:flex", therapyEnergy: "md:block", tempo: "sm:flex", key: "sm:flex", bridge: "sm:not-sr-only" },
  container: {
    energy: "@min-[48rem]/set-rows:flex", rating: "@min-[60rem]/set-rows:flex", therapyEnergy: "@min-[48rem]/set-rows:block",
    tempo: "@min-[40rem]/set-rows:flex", key: "@min-[40rem]/set-rows:flex",
    // The word beside the icon; a narrow column shows the icon alone.
    bridge: "@min-[40rem]/set-rows:not-sr-only",
  },
} as const;

const DRIFT_TONE = { on: "chartreuse", ahead: "cyan", behind: "amber" } as const;
const MARK_TITLE = "Ο βαθμός και ο τύπος της σημείωσης μετάβασης: ο βαθμός αλλάζει από τα pads μετάβασης του controller";
const REORDER_TIP = "Σύρε για αλλαγή θέσης ή χρησιμοποίησε τα βέλη";
export const DRIFT_TITLE = "Πόσο μπροστά ή πίσω από το πλάνο του «Ρολόι βραδιάς» παίζει αυτό το κομμάτι τώρα";

/**
 * Whether a press on `target` must not start the card's drag onto a deck: the reorder grip (its own drag) and the energy
 * meter (a click there rates, and a small slip while pressing must not drag the card away).
 */
export function blocksTrackDrag(target: { closest(selector: string): unknown } | null): boolean {
  return !!target?.closest("[data-reorder-grip], [data-no-track-drag]");
}

/** A chevron move: both rows slide to their new places on the app's ease-out (`--ease-out`), in 200 ms. */
const CHEVRON_MOVE: Transition = { layout: { duration: 0.2, ease: [0.23, 1, 0.32, 1] } };
/** How long a chevron press keeps CHEVRON_MOVE on the rows: past the optimistic move's render, before any drag. */
const CHEVRON_MOVE_MS = 400;

/**
 * A pair row's contents, keyed by its pair: a pair that changed after the list was first drawn mounts again and fades
 * in while the rows move (`cm-pair-in`, which reduced motion turns off). Chosen once, at mount, so a later render never
 * starts the animation on a pair that stayed.
 */
function PairIn({ animate, className, children }: { animate: boolean; className: string; children: ReactNode }) {
  const [play] = useState(animate);
  return <div className={cn(className, play && "cm-pair-in")} data-pair-in={play || undefined}>{children}</div>;
}

function TimelineItem({ row, transition, disabled, onDragStart, onDragEnd, children }: {
  row: SetTrackRow;
  transition: Transition | undefined;
  disabled: boolean;
  onDragStart: () => void;
  onDragEnd: () => void;
  children: (controls: DragControls) => ReactNode;
}) {
  const controls = useDragControls();
  return (
    <Reorder.Item
      value={row}
      as="div"
      tabIndex={-1}
      dragListener={false}
      dragControls={controls}
      drag={disabled ? false : "y"}
      transition={transition}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      className="relative select-none"
    >
      {children(controls)}
    </Reorder.Item>
  );
}

/** What a pair pill says: green with a tick, the two go together; with a «!», amber is a risk and rose does not match. */
type Verdict = "chartreuse" | "amber" | "rose";
const Tick = ({ className }: { className?: string }) => <Check aria-hidden strokeWidth={2.75} className={className} />;
const Bang = ({ className }: { className?: string }) => <ExclamationMark aria-hidden strokeWidth={2.75} className={className} />;

function VerdictPill({ verdict, title, className, children }: { verdict: Verdict; title?: string; className?: string; children: ReactNode }) {
  const good = verdict === "chartreuse";
  return (
    <SmartChip tone={verdict} icon={good ? Tick : Bang} title={title} className={cn("gap-1 px-2 py-0.5", className)}>
      <span className="sr-only">{good ? "Ταιριάζει:" : "Προσοχή:"} </span>{children}
    </SmartChip>
  );
}

/**
 * The pair pills stand under what they compare (the owner, 2026-12-18: "align perfectly the pills between the … tracks"):
 * the key pill is as wide as the cards' key column, and the BPM pill (86 px, 6 px before it) is centred under the 78 px
 * tempo column, which stands 10 px before the key's. Each value has a cell of its own, so the ticks, the numbers and the
 * arrows make columns too. 98 px holds «12A → 12B» with its mark.
 */
const KEY_WIDTH = "w-[98px]";
const TEMPO_WIDTH = "w-[78px]";
const BPM_PILL = "min-w-[86px] justify-center";
const KEY_PILL = `${KEY_WIDTH} justify-center`;
const KEY_CELL = "inline-block min-w-[3.25ch]";
const BPM_CELL = "inline-block min-w-[3ch] text-right";

/** More than this between two tracks is a jump (the set analysis's `bpm_jump` threshold). */
const BPM_JUMP = 8;

/** The keys the two rows show, side by side; null when either has none the wheel knows. `texture`: two «υφή» neighbours. */
function keyPill(from: Track, to: Track, texture: boolean): ReactNode {
  const [a, b] = [formatKey(shownKey(from)), formatKey(shownKey(to))];
  const [x, y] = [toCamelot(a), toCamelot(b)];
  if (!x || !y) return null;
  const keys = <span className="whitespace-nowrap tabular-nums"><span className={cn(KEY_CELL, "text-right")}>{a}</span> → <span className={KEY_CELL}>{b}</span></span>;
  if (isCompatible(x, y)) return <VerdictPill verdict="chartreuse" className={KEY_PILL}>{keys}</VerdictPill>;
  if (texture) return <SmartChip tone="muted" title="Δύο «υφή» στη σειρά: εδώ το key δεν μετράει" className={cn("px-2 py-0.5", KEY_PILL)}>{keys}</SmartChip>;
  const unsure = uncertainKey(from) || uncertainKey(to) ? " · τουλάχιστον ένα από τα δύο δεν είναι σίγουρο" : "";
  return <VerdictPill verdict="amber" className={KEY_PILL} title={`Τα keys δεν ταιριάζουν στον τροχό Camelot${unsure}`}>{keys}</VerdictPill>;
}

function fmtDur(s?: number | null) {
  if (s == null) return "—";
  return `${Math.floor(s / 60)}:${Math.floor(s % 60).toString().padStart(2, "0")}`;
}

export default function SetTimeline({
  rows,
  pairNotes,
  onReorder,
  onMove,
  onRemove,
  onPlay,
  onBridge,
  onSaveNote,
  editingNote,
  onEditingNote,
  warnings,
  disabled = false,
  playingTrackId = null,
  selectedTrackId = null,
  onSelect,
  transitions,
  mixable,
  onEditTransition,
  onPreviewTransition,
  elsewhere,
  onUseCarried,
  rowAction,
  onRateEnergy,
  profile,
  clockPlan = null,
  clockDrift = null,
  fit = "viewport",
  emptyHint,
}: Props) {
  const show = SHOW[fit];
  const [storedProfile] = usePref("libraryProfile");
  const libraryProfile = profile ?? storedProfile;
  // The OS's reduced motion and the in-app «Μειωμένη κίνηση» (AppShell's MotionConfig).
  const reduce = useReducedMotionConfig();
  const offers = carryOffers(transitions ?? {}, elsewhere ?? []);
  const [localOrder, setLocalOrder] = useState<SetTrackRow[]>(rows);
  const orderRef = useRef(rows);
  const listRef = useRef<HTMLDivElement>(null);
  const dragStartOrder = useRef<number[] | null>(null);
  // A press on the reorder grip belongs to the reorder drag, never to a drag onto a deck; nor does one on the energy meter.
  const gripPressed = useRef(false);
  const [ownEditing, setOwnEditing] = useState<number | null>(null);
  const editingAt = editingNote !== undefined ? editingNote : ownEditing;
  const setEditingAt = (position: number | null) => { setOwnEditing(position); onEditingNote?.(position); };
  // Keys that survive the server's renumbering, so a chevron move animates once (lib/setTimelineKeys.ts).
  const keyed = useRef<{ row: SetTrackRow; key: string }[]>([]);
  const keyCount = useRef(0);
  const rowKeys = useMemo(() => {
    const keys = carryRowKeys(keyed.current, localOrder, () => `row-${++keyCount.current}`);
    keyed.current = localOrder.map((row, i) => ({ row, key: keys[i] }));
    return keys;
  }, [localOrder]);
  // A chevron press: the rows slide with CHEVRON_MOVE, and the pairs that change fade in with them. A drag and the
  // first drawing of a set animate no pair.
  const [chevronMove, setChevronMove] = useState(false);
  const chevronTimer = useRef<number | null>(null);
  useEffect(() => () => { if (chevronTimer.current !== null) window.clearTimeout(chevronTimer.current); }, []);
  const moveByChevron = (from: number, to: number) => {
    setChevronMove(true);
    if (chevronTimer.current !== null) window.clearTimeout(chevronTimer.current);
    chevronTimer.current = window.setTimeout(() => { chevronTimer.current = null; setChevronMove(false); }, CHEVRON_MOVE_MS);
    onMove(from, to);
  };
  const drawn = useRef(false);
  useLayoutEffect(() => { if (localOrder.length) drawn.current = true; });
  const pairMotion = drawn.current && dragStartOrder.current === null && !reduce;
  const itemTransition: Transition | undefined = reduce ? { duration: 0 } : chevronMove ? CHEVRON_MOVE : undefined;

  // Keep the local ordered copy synced with the committed server order.
  useEffect(() => {
    if (dragStartOrder.current) return;
    orderRef.current = rows;
    setLocalOrder(rows);
  }, [rows]);

  // Controller browse moves the selection; keep the selected row in view (rows aren't virtualised).
  useEffect(() => {
    listRef.current?.querySelector("[data-set-position][data-selected]")?.scrollIntoView?.({ block: "nearest" });
  }, [selectedTrackId]);

  if (rows.length === 0) {
    return (
      <div className="flex h-full min-h-[18rem] items-center justify-center p-6">
        <EmptyState icon={ListMusic} title="Άδειο set" className="w-full max-w-md">
          {emptyHint ?? "Πρόσθεσε κομμάτια από τα «Αρχεία» (δεξί κλικ › «Προσθήκη στο…» με το όνομα του set) ή από τις προτάσεις."}
        </EmptyState>
      </div>
    );
  }

  // Computed on the list as it stands, so the times follow a row while it is dragged.
  const clock = clockPlan ? setClock(localOrder.map(row => row.track.duration), clockPlan) : null;
  const fileMarks = localOrder.some(row => suspectQuality(row.track) !== null);

  const commit = () => {
    const before = dragStartOrder.current;
    dragStartOrder.current = null;
    const order = orderRef.current;
    const positions = order.map((r) => r.position);
    if (before && positions.some((position, i) => position !== before[i])) {
      onReorder(order.map((r) => r.track.id), positions);
    }
  };

  return (<>
    <Reorder.Group
      as="div"
      ref={listRef}
      axis="y"
      values={localOrder}
      onReorder={(order) => {
        if (disabled) return;
        orderRef.current = order;
        setLocalOrder(order);
      }}
      className="space-y-1.5 p-2"
    >
      {localOrder.map((row, i) => {
        const next = localOrder[i + 1];
        const playing = row.track.id === playingTrackId;
        const selected = row.track.id === selectedTrackId;
        const note = next ? pairNotes[`${row.track.id}-${next.track.id}`] : undefined;
        const transition = next ? transitions?.[pairKey(row.track.id, next.track.id)] : undefined;
        const offer = next ? offers[pairKey(row.track.id, next.track.id)] : undefined;
        const carry = offer && carryChip(offer);
        const time = clock?.rows[i];
        const rowDrift = clockDrift?.position === row.position ? clockDrift.drift : null;
        const curBpm = effectiveBpm(row.track);
        const nextBpm = effectiveBpm(next?.track);
        const delta =
          curBpm != null && nextBpm != null ? Math.round(nextBpm - curBpm) : null;
        const stretch = transition && curBpm != null && nextBpm != null ? stretchChip(tempoDeviation(curBpm, nextBpm), transition) : null;
        // The list has no grids or structures, so only the key check (it needs the keys and the saved curves) shows here.
        // The melody goes in only in the DJ profile: two «υφή» neighbours get no key flag there.
        const dj = libraryProfile === "dj";
        const pairWarns = next && dj ? warnings?.[`${row.track.id}-${next.track.id}`] ?? [] : [];
        // The note's rating and type, read only (the controller's transition pads rate it). A noted clash already names
        // its rating in its warning chip.
        const clashShown = pairWarns.some(w => w.kind === "noted_clash");
        const markText = note ? [note.transition_type, note.rating && !clashShown ? `${note.rating}/5` : null].filter(Boolean).join(" · ") : "";
        const deviation = curBpm != null && nextBpm != null ? tempoDeviation(curBpm, nextBpm) : null;
        const bpmVerdict: Verdict = stretch?.tone ?? (delta != null && Math.abs(delta) > BPM_JUMP ? "amber" : "chartreuse");
        const flags = transition && next ? flagChips({ keyBars: keyClashBars(
          dj ? { ...row.track, melody: row.profile?.melody } : row.track,
          dj ? { ...next.track, melody: next.profile?.melody } : next.track, transition) }) : [];

        return (
          <TimelineItem
            key={rowKeys[i]}
            row={row}
            transition={itemTransition}
            disabled={disabled}
            onDragStart={() => { dragStartOrder.current = orderRef.current.map((r) => r.position); }}
            onDragEnd={commit}
          >
            {(controls) => <>
            {/* track card */}
            <div draggable={!disabled}
              onPointerDownCapture={(event) => { gripPressed.current = blocksTrackDrag(event.target as HTMLElement); }}
              onDragStart={(event) => { if (gripPressed.current) event.preventDefault(); else startTrackDrag(event, row.track, "set"); }}
              onDragEnd={endTrackDrag}
              data-set-position={row.position} data-playing={playing || undefined} data-selected={selected || undefined} className={cn("group/row glass relative focus-within:ring-1 focus-within:ring-cm-cyan/50 flex items-center gap-2.5 rounded-xl border px-2.5 py-2 transition-colors hover:border-cm-cyan/25 hover:bg-black/[0.02] dark:hover:bg-white/[0.03] data-[playing=true]:border-cm-cyan/25 data-[playing=true]:bg-black/[0.02] dark:data-[playing=true]:bg-white/[0.03] data-[selected=true]:border-cm-cyan/50", selected ? "border-cm-cyan/50 bg-cm-cyan/12 shadow-[inset_2px_0_0_var(--color-cm-cyan)]" : !playing && "border-black/10 dark:border-white/5")}>
              {/* drag handle + position */}
              <div className="flex shrink-0 items-center gap-1.5">
                <Tip text={<TipWithKey shortcut="↑ / ↓">{REORDER_TIP}</TipWithKey>}>
                <button
                  type="button"
                  data-tip={REORDER_TIP}
                  data-reorder-grip
                  disabled={disabled}
                  aria-label={`Αλλαγή θέσης: ${row.track.title || row.track.file_name}`}
                  style={{ touchAction: "none" }}
                  onPointerDown={(event) => {
                    if (!disabled && event.isPrimary && event.button === 0) controls.start(event);
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                    event.preventDefault();
                    moveByChevron(i, i + (event.key === "ArrowUp" ? -1 : 1));
                  }}
                  className="grid h-8 w-6 cursor-grab content-center justify-center grid-cols-[repeat(2,3px)] gap-[2px] rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cm-cyan active:cursor-grabbing disabled:cursor-wait disabled:opacity-40"
                >
                  {Array.from({ length: 6 }).map((_, k) => (
                    <span aria-hidden key={k} className="h-[3px] w-[3px] rounded-full bg-cm-faint/50" />
                  ))}
                </button>
                </Tip>
                <span className="grid h-5 w-5 place-items-center rounded-md bg-cm-cyan/10 font-mono text-2xs tabular-nums text-cm-text">
                  {i + 1}
                </span>
                {time && (
                  <span data-set-column="clock" className="w-11 text-right font-mono text-xs tabular-nums text-cm-text"
                    aria-label={`Μπαίνει στις ${time.time}${time.approx ? " περίπου" : ""}`}>
                    {time.approx ? "≈" : ""}{time.time}
                  </span>
                )}
              </div>

              {/* The play button lies over the cover, as in the Library's table (the owner, 2026-12-05; a round button
                  beside the cover before): on the row under the pointer or with keyboard focus, and always, in cyan with
                  its glow (a live state), on the row that is playing. Always shown where nothing can hover. */}
              <div data-row-cover className="relative size-9 shrink-0">
                <Artwork seed={row.track.id} revision={row.track.modified_time} className="h-9 w-9" />
                <Tip text="Ακρόαση">
                <button
                  onClick={() => onPlay(row.track)}
                  aria-label="Ακρόαση track"
                  data-playback-toggle
                  className={cn("absolute inset-0 flex cursor-pointer items-center justify-center rounded-lg outline-none transition-opacity duration-150 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-cm-cyan [@media(hover:none)]:opacity-100",
                    playing ? "bg-black/45 text-cm-cyan opacity-100 shadow-[0_0_12px_var(--color-cm-cyan)]" : "bg-black/55 text-white opacity-0 group-hover/row:opacity-100")}
                >
                  <Play className="ml-0.5 size-3.5 fill-current" />
                </button>
                </Tip>
              </div>

              <div className="min-w-0 flex-1">
                {onSelect ? (
                  <button type="button" onClick={() => onSelect(row.track.id)} aria-pressed={selected}
                    aria-label={`Επιλογή track: ${row.track.title || row.track.file_name}`}
                    className="block w-full min-w-0 cursor-pointer rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cm-cyan">
                    <span className="block truncate text-sm text-cm-text">{row.track.title || row.track.file_name}</span>
                    <span className="block truncate text-2xs text-cm-faint">{row.track.artist || "—"}</span>
                  </button>
                ) : <>
                  <div className="truncate text-sm text-cm-text">{row.track.title || row.track.file_name}</div>
                  <div className="truncate text-2xs text-cm-faint">{row.track.artist || "—"}</div>
                </>}
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {rowDrift && (
                  <span data-set-drift={rowDrift.tone} className="contents">
                    <SmartChip tone={DRIFT_TONE[rowDrift.tone]} icon={Clock} title={DRIFT_TITLE}
                      className="px-1.5 py-0 font-mono text-2xs tabular-nums">{rowDrift.text}</SmartChip>
                  </span>
                )}
                {libraryProfile === "dj" && roleParts(row.profile?.set_role).filter((code): code is RoleValue => (ROLE_VALUES as readonly string[]).includes(code)).map(code => (
                  <SmartChip key={code} tone={ROLE_LOOK[code].tone} icon={ROLE_LOOK[code].icon} title={ROLE_MEANING[code]} className="px-1.5 py-0 text-2xs">{capFirst(ROLE_LABEL[code])}</SmartChip>
                ))}
                {libraryProfile === "dj" && <VoiceTag voice={row.profile?.vocal_density} />}
                <StatusBadge status={row.profile?.personal_status} profile={libraryProfile} solid />
                {/* A place of its own while any row has the mark, so the marks stand under one another. */}
                {fileMarks && <span data-set-column="file" className="w-7 shrink-0"><FileQualityMark track={row.track} /></span>}
              </div>

              {/* Fixed metadata columns stay aligned across every track. */}
              {/* The DJ profile's three ratings, each in its own column behind its icon: all three can be rated here when the page
                  passes `onRateEnergy` (its name is older than the other two); darkness and melody drop out first in a narrow row. Therapy keeps its one ten-step meter. */}
              {libraryProfile === "dj" ? (<>
                <div className={cn("hidden w-24 shrink-0 items-center gap-1.5", show.energy)} data-set-column="energy" data-no-track-drag={onRateEnergy ? "" : undefined}>
                  <Zap aria-hidden="true" className="size-3.5 shrink-0 text-cm-chartreuse" />
                  <BandMeter scale="energy" layout="meter" nativeTitle value={row.profile?.energy} label={axisLabel("energy", "dj")}
                    className={cn("min-w-0 flex-1", onRateEnergy && "h-3")}
                    onChange={onRateEnergy ? (band) => onRateEnergy(row, bandAction("energy", band, "dj")) : undefined} />
                </div>
                <div className={cn("hidden w-24 shrink-0 items-center gap-1.5", show.rating)} data-set-column="darkness" data-no-track-drag={onRateEnergy ? "" : undefined}>
                  <Moon aria-hidden="true" className="size-3.5 shrink-0 text-cm-violet" />
                  <BandMeter scale="darkness" layout="meter" nativeTitle value={row.profile?.darkness} label={axisLabel("darkness", "dj")}
                    className={cn("min-w-0 flex-1", onRateEnergy && "h-3")}
                    onChange={onRateEnergy ? (band) => onRateEnergy(row, bandAction("darkness", band, "dj")) : undefined} />
                </div>
                <div className={cn("hidden w-20 shrink-0 items-center gap-1.5", show.rating)} data-set-column="melody" data-no-track-drag={onRateEnergy ? "" : undefined}>
                  <Music2 aria-hidden="true" className="size-3.5 shrink-0 text-cm-cyan" />
                  <BandMeter scale="melody" layout="meter" nativeTitle value={row.profile?.melody} label="Μελωδία"
                    className={cn("min-w-0 flex-1", onRateEnergy && "h-3")}
                    onChange={onRateEnergy ? (band) => onRateEnergy(row, bandAction("melody", band, "dj")) : undefined} />
                </div>
              </>) : (
                <div className={cn("hidden w-20 shrink-0 text-center", show.therapyEnergy)} data-set-column="energy" data-no-track-drag={onRateEnergy ? "" : undefined}>
                  <Segmented value={row.profile?.energy} max={10} ramp="energy" className={cn("w-full", onRateEnergy && "h-3")} ariaLabel={axisLabel("energy", libraryProfile)}
                      title={onRateEnergy ? `${axisLabel("energy", libraryProfile)} ${row.profile?.energy ?? "—"} · κλικ για βαθμολογία` : undefined}
                      onChange={onRateEnergy ? (value) => onRateEnergy(row, ratingAction("energy", value, libraryProfile)) : undefined} />
                </div>
              )}
              <div className={cn("hidden shrink-0 flex-col items-center font-mono text-2xs leading-tight text-cm-muted", TEMPO_WIDTH, show.tempo)} data-set-column="tempo-duration">
                <span className="whitespace-nowrap"><span style={{color: bpmColor(curBpm)}} className="text-ui font-semibold leading-tight tabular-nums">{curBpm?.toFixed(0) ?? "—"}</span>{curBpm != null && <span className="ml-[3px] text-2xs text-cm-text">BPM</span>}</span>
                <span className="text-xs text-cm-text tabular-nums">{fmtDur(row.track.duration)}</span>
              </div>
              <div className={cn("hidden shrink-0 justify-center", KEY_WIDTH, show.key)} data-set-column="key">
                {keyColor(formatKey(shownKey(row.track)))
                  ? <KeyPill track={row.track} className="text-ui leading-5" />
                  : <KeyBadge keyText={shownKey(row.track)} uncertain={uncertainKey(row.track)} className="max-w-full" />}
              </div>

              {/* The row's controls show only under the pointer or with the focus inside the row, drawn over the key and
                  BPM columns at the row's end (the owner, 2026-12-12: "to save space"); always where nothing can hover. */}
              <div data-set-row-actions className="pointer-events-none absolute inset-y-px right-px flex items-center gap-2.5 rounded-r-[11px] bg-linear-to-r from-transparent via-cm-bg-2/95 via-35% to-cm-bg-2 pr-2.5 pl-8 opacity-0 transition-opacity duration-150 group-hover/row:pointer-events-auto group-hover/row:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100">
              <div className="flex w-4 shrink-0 flex-col">
                <button
                  onClick={() => moveByChevron(i, i - 1)}
                  disabled={disabled || i === 0}
                  aria-label="Μετακίνηση πάνω"
                  className="cursor-pointer text-cm-faint transition hover:text-cm-text disabled:cursor-default disabled:opacity-30"
                >
                  <ChevronUp className="h-3.5 w-3.5" />
                </button>
                <button
                  onClick={() => moveByChevron(i, i + 1)}
                  disabled={disabled || i === localOrder.length - 1}
                  aria-label="Μετακίνηση κάτω"
                  className="cursor-pointer text-cm-faint transition hover:text-cm-text disabled:cursor-default disabled:opacity-30"
                >
                  <ChevronDown className="h-3.5 w-3.5" />
                </button>
              </div>

              {rowAction?.(row.track)}

              <button
                onClick={() => onRemove(row.track.id, row.position)}
                disabled={disabled}
                aria-label="Αφαίρεση από set"
                className="flex w-4 shrink-0 cursor-pointer justify-center text-cm-faint transition hover:text-cm-rose"
              >
                <X className="h-3.5 w-3.5" />
              </button>
              </div>
            </div>

            {/* The pair row between this track and the next, on one line (the owner, 2026-12-17): the transition, then the
                note, which fills the row up to the pills at its right end (PairPills). «σημείωση» (without a note) and
                «γέφυρα» show with the row's hover or focus. */}
            {next && (
              <div data-set-connector onPointerDown={e => e.stopPropagation()} className="group/connector flex items-start pt-[7px] pb-px">
                {/* The spine: its line under the track numbers' centre (card border, padding, grip, gap: 51 px), the
                    preview on it, and the chips from the covers' left edge (61 px + 10 px; 50 px more with the clock
                    column), so every pair row lines up with the cards (the owner, 2026-12-12). */}
                <span data-set-spine className={cn("relative shrink-0 self-stretch", time ? "w-[111px]" : "w-[61px]")}>
                  <span aria-hidden="true" className="absolute -inset-y-[7px] left-[50px] w-px bg-gradient-to-b from-cm-violet/50 via-cm-cyan/30 to-transparent" />
                  {transition && onPreviewTransition && (
                    <TransitionPreview mixable={mixable?.[row.track.id] !== false && mixable?.[next.track.id] !== false}
                      onPreview={() => onPreviewTransition(i)} className="absolute top-px left-[41px]" />
                  )}
                </span>
                <PairIn key={`${row.track.id}-${next.track.id}`} animate={pairMotion} className="ml-2.5 flex min-w-0 flex-1 items-start gap-1.5 pr-[11px]">
                {transition && (
                  <TransitionPill
                    transition={transition}
                    mixable={mixable?.[row.track.id] !== false && mixable?.[next.track.id] !== false}
                    onEdit={onEditTransition && (() => onEditTransition(i))}
                  />
                )}
                {offer && carry && (
                  <span className="inline-flex min-w-0 items-center gap-1" data-carry-offer>
                    <SmartChip tone="blue" title={carry.title} className="min-w-0 shrink truncate px-2 py-0.5">{carry.label}</SmartChip>
                    {onUseCarried && (
                      <SmartChip tone="cyan" onClick={() => onUseCarried(offer)} title={carry.title} className="px-2 py-0.5">{carry.action}</SmartChip>
                    )}
                  </span>
                )}
                <PairNoteField text={note?.notes} editing={editingAt === row.position}
                  pairName={`${i + 1} → ${i + 2}`}
                  onEdit={() => { if (onSaveNote) setEditingAt(row.position); }}
                  onDone={(edit: NoteEdit) => {
                    setEditingAt(null);
                    if (edit.save) onSaveNote?.(row.track.id, next.track.id, edit.notes);
                  }} />
                {/* Takes no room until the row is hovered, so the note reaches the pills. */}
                {onBridge && (
                <span data-pair-bridge className="hidden shrink-0 group-focus-within/connector:flex group-hover/connector:flex [@media(hover:none)]:flex">
                  <SmartChip tone="muted" icon={Split} onClick={() => onBridge(i)} title="Βρες track-γέφυρα" className="px-2 py-0.5">
                    <span className={cn("sr-only", show.bridge)}>γέφυρα</span>
                  </SmartChip>
                </span>
                )}
                <PairPills>
                  {markText && (
                    <SmartChip tone="magenta" icon={Link2} title={MARK_TITLE} className="px-2 py-0.5">{markText}</SmartChip>
                  )}
                  {pairWarns.map(w => (
                    <span key={w.kind} data-pair-warning={w.kind} className="contents">
                      <VerdictPill verdict={w.tone}>{w.text}</VerdictPill>
                    </span>
                  ))}
                  {flags.map(f => <VerdictPill key={f.label} verdict={f.tone} title={f.title}>{f.label}</VerdictPill>)}
                  {stretch && <VerdictPill verdict={stretch.tone} title={stretch.title}>{stretch.label}</VerdictPill>}
                  {delta != null && (
                    <VerdictPill verdict={bpmVerdict} className={BPM_PILL} title={bpmVerdict === "chartreuse" ? undefined : stretch?.title ?? (deviation != null && deviation <= STRETCH_WARN
                      ? "Άλμα στο BPM, αλλά τα δύο tempo ταιριάζουν στο μισό ή στο διπλό" : `Άλμα πάνω από ${BPM_JUMP} BPM`)}>
                      <span className="whitespace-nowrap tabular-nums"><span className={BPM_CELL}>{delta >= 0 ? "+" : ""}{delta}</span> BPM</span>
                    </VerdictPill>
                  )}
                  {/* A pair without a key on both sides keeps the column, so its BPM pill stays under the others'. */}
                  {keyPill(row.track, next.track, dj && texturePair(row.profile?.melody, next.profile?.melody))
                    ?? (delta != null && <span aria-hidden="true" data-pair-key-blank className={cn(KEY_WIDTH, "shrink-0")} />)}
                </PairPills>
                </PairIn>
              </div>
            )}
            </>}
          </TimelineItem>
        );
      })}
    </Reorder.Group>
    {clock && (
      <p data-set-clock-end className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-4 pb-2 text-xs text-cm-muted">
        <Clock aria-hidden="true" className="size-3.5 text-cm-cyan" />
        <span>Τέλος set <span className="font-mono font-semibold tabular-nums text-cm-text">{clock.approx ? "≈ " : ""}{clock.end}</span></span>
        {clock.slot && <span data-slot-state={clock.slot.kind} className={clock.slot.kind === "over" ? "text-cm-amber" : clock.slot.kind === "on" ? "text-cm-chartreuse" : undefined}>· {clock.slot.text}</span>}
      </p>
    )}
  </>);
}
