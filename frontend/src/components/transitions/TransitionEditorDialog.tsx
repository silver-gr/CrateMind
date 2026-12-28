import { useCallback, useEffect, useId, useMemo, useReducer, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { api } from "../../lib/api";
import { barSeconds, buildBeatGrid, timeAfterBars, useBeatGridDtoState, type BeatGrid } from "../../lib/beatGrid";
import { uncertainKey } from "../../lib/camelot";
import { cn } from "../../lib/cn";
import { holdWholeWidth } from "../../lib/wholeWidth";
import { TOP_BAR_HEIGHT } from "../../lib/deckView";
import { ArrowBackUp, ArrowForwardUp, Blend, Pause, Pencil, Play, RotateCcw, Save, Trash2, TriangleAlert, X } from "../../lib/icons";
import { deckTransportOf } from "../../lib/mix/deckTransport";
import { savedInTime } from "../../lib/mix/liveLock";
import { getMixSession, stopMixSession, subscribeMix } from "../../lib/mix/mixSession";
import { createSecondPress, shouldRequireSecondPress, startTransitionPreview } from "../../lib/mix/mixStart";
import { getMixer } from "../../lib/mixer";
import { noteWindowOpen } from "../../lib/openWindows";
import { playbackContext, unlockPlaybackAudio } from "../../lib/playbackAudio";
import { usePlayer } from "../../lib/player";
import { usePref, type Prefs } from "../../lib/prefs";
import { effectiveBpm } from "../../lib/tempo";
import { useTrackCues } from "../../lib/trackCues";
import { useDownbeat } from "../../lib/trackDownbeat";
import { useTrackStructureState } from "../../lib/trackStructureStore";
import { PAIR_COPY, bracketEdges, bracketWindow } from "../../lib/transitions/brackets";
import { CONTROL_COPY, CURVE_EDIT_COPY, EDITOR_COPY, GUIDE_COPY, LOCK_COPY, MIX_COPY, STRUCTURE_COPY, flagChips, stretchChip, structureHint } from "../../lib/transitions/copy";
import { escapeStep, halfBarUs, type CurveSelection, type CurveSide } from "../../lib/transitions/curveEdit";
import { lineError } from "../../lib/transitions/curvePoints";
import { sampleCurves, seedLine } from "../../lib/transitions/curves";
import {
  fitView, LABEL_ROW, LANE_GAP, nudgeInLane, nudgeInLaneBar, snapWindow, stageHeight, stepBeat, viewMaxBars, windowAudioS, zoomView,
  type LaneSpec, type TransitionView, type WindowState,
} from "../../lib/transitions/dualWaveform";
import {
  BAND_GAP, BAND_HEIGHT, BAND_PAD_TOP, BODY_PAD_BOTTOM, BODY_PAD_TOP, BODY_PAD_X, EDITOR_TOP, OPTIONS_WIDTH, OPTIONS_WIDTH_COMPACT,
  OVERVIEW_GAP, OVERVIEW_HEIGHT, type EditorScreen,
} from "../../lib/transitions/editorLayout";
import { canRedo, canUndo, draftTransition, historyReducer, initHistory, isDirty, onRecipePlace, resizeWindow, savePayload, type HistoryAction } from "../../lib/transitions/editorState";
import { transitionFlags } from "../../lib/transitions/flags";
import { introFor, withIntro } from "../../lib/transitions/introLead";
import { laneParts, laneUnsure } from "../../lib/transitions/laneParts";
import { isMixable } from "../../lib/transitions/mixable";
import { resolveAnchors, tempoDeviation, tempoMatchRate, type LaneInput } from "../../lib/transitions/planner";
import { CLASH_BARS, guideFor, pairFacts, pairVerdicts, suggestedPreset } from "../../lib/transitions/presetGuide";
import { applyPreset, presetFor } from "../../lib/transitions/presets";
import { recipeWindow } from "../../lib/transitions/recipePlacement";
import { bassStopS, entrance, structureLine } from "../../lib/transitions/structurePlacement";
import { FAMILY_KEY, isRecipe, pairKey, type CurveLine, type Preset, type SetTransition, type TransitionParams as Params } from "../../lib/transitions/types";
import type { SetTrackRow, Track } from "../../lib/types";
import { usePartChips } from "../../lib/usePartChips";
import type { StripBracket } from "../structure/PartStrip";
import { Artwork } from "../ui/Artwork";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../ui/dialog";
import { KeyPill } from "../ui/KeyBadge";
import { Kbd, TipWithKey } from "../ui/KeyboardHint";
import { Tip } from "../ui/tooltip";
import { isMacPlatform } from "../../lib/settingsWindow";
import { DurationPicker, EntryNudges, IntroLead, TempoMatch, TransitionWarnings, WindowNudges, ZoomControls, formatRate, gridChip } from "./TransitionLength";
import { LiveLockChip } from "./LiveLockChip";
import { CARD_WIDTH, TransitionOverview, followWindow, overviewLayout } from "./TransitionOverview";
import { EditorResizeHandles, useEditorSize } from "./EditorResize";
import { TransitionParams, type CurveFamily } from "./TransitionParams";
import { TransitionPresets } from "./TransitionPresets";
import { TransitionStructureTiming } from "./TransitionStructureTiming";
import { STAGE_FRAME, StageGround, TransitionWaveform } from "./TransitionWaveform";

export interface TransitionEditorDialogProps {
  open: boolean;
  setId: number;
  from: SetTrackRow;
  to: SetTrackRow;
  transition: SetTransition;
  onClose(): void;
  onSaved(t: SetTransition): void;
}

const trackName = (t: Track) => t.title || t.file_name;
const beatOf = (grid: BeatGrid, t: number) => barSeconds(grid, t) / 4;
/** The type a draft plays: Auto's own choice under «Αυτόματο». */
const playedType = (p: Params): Preset => (p.preset === "auto" ? presetFor(p) : p.preset);
/** The families whose lines can be shaped on the lanes. */
const EDITABLE_CURVES: readonly CurveFamily[] = ["volume", "eq", "filter"];
/** Space toggles the preview unless a control that owns Space (or typing) has focus. */
const OWNS_SPACE = 'button, input, textarea, select, a[href], [role="combobox"], [role="switch"], [role="slider"], [role="option"], [role="menuitem"], [contenteditable="true"]';

function readScreen(): EditorScreen {
  const bar = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--cm-titlebar-height"));
  return { width: window.innerWidth, height: window.innerHeight, titlebar: Number.isFinite(bar) ? bar : TOP_BAR_HEIGHT };
}

/** The grid a deck would build for this track: imported grid, else BPM + entry cue, with the user's downbeat. */
function useLaneData(track: Track, dropGapBars: Prefs["dropGapBars"]) {
  const { cues } = useTrackCues(track.id);
  const dtoState = useBeatGridDtoState(track.id);
  const dto = dtoState ?? null;
  const downbeat = useDownbeat(track.id).value;
  const bpm = effectiveBpm(track);
  const entryMs = cues.find(c => c.kind === "entry")?.position_ms;
  const grid = useMemo(() => buildBeatGrid(dto, bpm, entryMs != null ? entryMs / 1000 : null, downbeat), [dto, bpm, entryMs, downbeat]);
  const duration = track.duration ?? 0;
  const structureState = useTrackStructureState(track.id);
  const structure = structureState ?? null;
  // The deck helper reads the current drop-gap preference when naming the parts.
  const parts = useMemo(() => laneParts(structure, grid, duration), [structure, grid, duration, dropGapBars]);
  const chips = usePartChips(structure, grid, duration);
  /** The grid and the structure have both answered: until then nothing is said about them. */
  const read = dtoState !== undefined && structureState !== undefined;
  return { grid, cues, bpm, duration, structure, parts, chips, read };
}

/** A track's card on the overview: its cover, its title over the artist, and its BPM over its key. Alone (when it gives
 *  way on the overview) only the cover shows. The column at the right has whole-pixel boxes: text there sets no edge. */
function TrackCard({ side, track, bpm, tile }: { side: "out" | "in"; track: Track; bpm: number | null; tile: boolean }) {
  const unsure = uncertainKey(track);
  return (
    <div role="group" aria-label={side === "out" ? EDITOR_COPY.outgoing : EDITOR_COPY.incoming}
      className={cn("flex h-12 w-full min-w-0 items-center gap-2.5 overflow-hidden rounded-xl border border-cm-border-hi bg-cm-bg-2 pl-[5px]", !tile && "pr-2.5")}>
      <Artwork seed={track.id} revision={track.modified_time} className="size-9" />
      {!tile && (
        <div className="flex min-w-0 flex-1 animate-in items-center gap-2 fade-in duration-150">
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-ui font-semibold text-cm-text">{trackName(track)}</span>
            {track.artist && <span className="truncate text-xs text-cm-muted">{track.artist}</span>}
          </div>
          <div ref={holdWholeWidth} className="flex shrink-0 flex-col items-stretch gap-0.5 text-right">
            <span className="font-mono text-xs whitespace-nowrap text-cm-text tabular-nums">
              {bpm != null ? bpm.toFixed(1).replace(".0", "") : "—"}<span className="text-2xs text-cm-faint">BPM</span>
            </span>
            <KeyPill track={track} className={cn("self-end leading-[18px]", unsure ? "w-[50px] justify-center" : "w-9 text-center")} />
          </div>
        </div>
      )}
    </div>
  );
}

/** Without lanes (a cut, no grid, loading, an unmixable pair) the stage keeps its frame and height: empty rows and lanes,
 *  the reason centred in the outgoing lane, and the rail with the length (none on a cut), preview and «Εισαγωγή» centred. */
function StagePlaceholder({ text, laneHeight, play, length, intro }: { text: string; laneHeight: number; play: ReactNode; length: ReactNode; intro: ReactNode }) {
  const railTop = LABEL_ROW + laneHeight;
  return (
    <div data-theme="dark" data-transition-stage className={STAGE_FRAME} style={{ height: stageHeight(laneHeight) }}>
      <StageGround laneHeight={laneHeight} />
      <div className="absolute inset-x-0 flex items-center justify-center px-6 text-center text-sm text-cm-muted" style={{ top: LABEL_ROW, height: laneHeight }}>{text}</div>
      <div aria-hidden="true" className="absolute inset-x-0 h-0.5 bg-cm-border" style={{ top: railTop + LANE_GAP / 2 - 1 }} />
      <div data-rail className="absolute inset-x-0 flex items-center justify-center gap-2" style={{ top: railTop, height: LANE_GAP }}>
        {length}
        <div data-stage-play className="flex">{play}</div>
        {intro}
      </div>
    </div>
  );
}

/**
 * «Επεξεργασία μετάβασης»: one pair's transition, with two full-width lanes above the presets and options. The draft lives in
 * `editorReducer`; the window is the saved anchors or, until the user moves it, the planner's own choice. Preview plays
 * the unsaved draft on the decks through a preview mix session.
 */
export function TransitionEditorDialog({ open, setId, from, to, transition, onClose, onSaved }: TransitionEditorDialogProps) {
  const [screen, setScreen] = useState(readScreen);
  const { fit, width, x, y } = useEditorSize(screen);
  useEffect(() => {
    if (!open) return;
    const onResize = () => setScreen(readScreen());
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [open]);

  const [history, dispatchAt] = useReducer(historyReducer, transition, initHistory);
  // Every action carries its time, so a run of the same edit (a scrubbed length, held arrow keys) is one undo step.
  const dispatch = useCallback((action: HistoryAction) => dispatchAt({ ...action, at: performance.now() }), []);
  const state = history.state;
  const dirty = isDirty(state);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  /** The family whose line the pointer lit on the lanes, and the point selected on that family's lines. */
  const [lineCurve, setLineCurve] = useState<CurveFamily | null>(null);
  const [selected, setSelected] = useState<CurveSelection | null>(null);
  /** The stage's abort of a running point drag (Escape). */
  const cancelCurveRef = useRef<(() => boolean) | null>(null);
  // A reloaded row (save, reset, another view) replaces a clean draft; an edit in progress is kept.
  useEffect(() => {
    if (dirtyRef.current) return;
    dispatch({ type: "load", row: transition });
    setSelected(null);
  }, [transition]);

  const [saving, setSaving] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  /** Where the focus was when the unsaved-changes card opened: «Συνέχεια επεξεργασίας» brings it back there. */
  const returnFocus = useRef<HTMLElement | null>(null);
  /** The length an edge drag of the window would give, while it runs (the «Διάρκεια» field follows it). */
  const [liveBars, setLiveBars] = useState<number | null>(null);
  /** The curve whose row is under the pointer, has the focus or is open: the lanes fade the other curves. */
  const [focusCurve, setFocusCurve] = useState<CurveFamily | null>(null);
  const drawRef = useRef<(() => void) | null>(null);

  const [dropGapBars] = usePref("dropGapBars");
  const out = useLaneData(from.track, dropGapBars);
  const inn = useLaneData(to.track, dropGapBars);
  const p = state.draft;
  const cut = p.preset === "none" || p.bars === 0;
  const grids = out.grid && inn.grid ? { out: out.grid, in: inn.grid } : null;
  // «Χρονισμός από τη δομή»: one preference for every transition, not part of this draft.
  const [timing, setTiming] = usePref("transitionStructureTiming");
  const [introLeads, setIntroLeads] = usePref("transitionIntroLeads");
  const introBars = timing ? introFor(introLeads, to.track.id) : null;
  const sampleRate = playbackContext()?.sampleRate ?? 48000;
  const mixable = isMixable(from.track, sampleRate) && isMixable(to.track, sampleRate);
  // Two «υφή» tracks get no key-change flag, in the DJ profile only.
  const dj = usePref("libraryProfile")[0] === "dj";

  /** The planner's two lanes; `structured`: read the structure (a recipe picked by hand does, whatever the switch says). */
  const planLanes = useMemo(() => {
    if (!grids) return null;
    const lane = (d: typeof out, grid: BeatGrid, id: number, structured: boolean): LaneInput =>
      ({ trackId: id, grid, duration: d.duration, cues: d.cues, rate: 1, onEngine: true, structure: structured ? d.structure : null });
    return (structured: boolean) => ({
      out: { ...lane(out, grids.out, from.track.id, structured), soundEndS: out.structure?.sound_end_s },
      in: { ...lane(inn, grids.in, to.track.id, structured), introBars: introBars ?? undefined },
    });
  }, [grids?.out, grids?.in, out.duration, inn.duration, out.cues, inn.cues, from.track.id, to.track.id, introBars, out.structure, inn.structure]); // eslint-disable-line react-hooks/exhaustive-deps
  const played = playedType(p);
  const handRecipe = isRecipe(p.preset);
  const resolved = useMemo(() => {
    if (!planLanes) return null;
    const lane = planLanes(timing || handRecipe);
    return resolveAnchors(lane.out, lane.in, p);
  }, [planLanes, timing, handRecipe, p]);
  /** «Εισαγωγή» is offered only where the planner reads it: an older type without a window of its own. */
  const introActs = useMemo(() => {
    const lane = timing && planLanes ? planLanes(true) : null;
    return lane != null && resolveAnchors(lane.out, { ...lane.in, introBars: 16 }, p).intro != null;
  }, [planLanes, timing, p]);
  // Without anchors of its own the draft is the planner's window as fitted: its place and its length, everywhere below.
  const fitted = resolved && !cut && resolved.bars > 0
    && (p.out_anchor_s == null && p.in_anchor_s == null || p.in_anchor_s == null && resolved.reasons.includes("structure_intro")) ? resolved : undefined;
  const outStartS = p.out_anchor_s ?? resolved?.outStartS ?? 0;
  const inStartS = p.in_anchor_s ?? resolved?.inStartS ?? 0;
  const bars = fitted?.bars ?? Math.max(1, p.bars);
  const rateIn = grids && p.tempo_match ? tempoMatchRate(60 / beatOf(grids.out, outStartS), 1, 60 / beatOf(grids.in, inStartS)) : null;
  // Where the next track's bass comes in to stay: past a teaser that is its first drop, and the mark says so.
  const into = useMemo(() => inn.grid && inn.structure ? entrance(inn.structure, inn.grid, inn.duration) : null,
    [inn.grid, inn.structure, inn.duration]);

  const lanes = useMemo((): { out: LaneSpec; in: LaneSpec } | null => {
    if (!grids) return null;
    // The two points the structure placement works from, where the planner reads them.
    const bassEnd = out.structure && bassStopS(out.structure);
    return {
      out: {
        trackId: from.track.id, revision: from.track.modified_time, grid: grids.out, duration: out.duration, rate: 1, anchorS: outStartS,
        parts: out.parts,
        marks: bassEnd != null ? [{ timeS: structureLine(grids.out, bassEnd), label: STRUCTURE_COPY.bassEnd }] : undefined,
      },
      in: {
        trackId: to.track.id, revision: to.track.modified_time, grid: grids.in, duration: inn.duration, rate: rateIn ?? 1, anchorS: inStartS,
        parts: inn.parts,
        marks: into ? [{ timeS: into.atS, label: into.teaser ? STRUCTURE_COPY.firstDrop : STRUCTURE_COPY.firstBass }] : undefined,
      },
    };
  }, [grids?.out, grids?.in, from.track, to.track, out.duration, inn.duration, outStartS, inStartS, rateIn, out.structure, into, out.parts, inn.parts]); // eslint-disable-line react-hooks/exhaustive-deps

  const brackets = useMemo<{ out?: StripBracket; in?: StripBracket } | undefined>(() => {
    if (!lanes || cut) return;
    const w = { outStartS, inStartS, bars };
    const canMark = (chips: typeof out.chips) => chips.length > 0 && chips.every(chip => chip.bars > 0);
    return {
      out: canMark(out.chips) ? {
        kind: "end", atS: timeAfterBars(lanes.out.grid, outStartS, bars), label: PAIR_COPY.outEnd,
        edges: bracketEdges("end", out.chips, w, lanes.out, lanes.in),
      } : undefined,
      in: canMark(inn.chips) ? {
        kind: "start", atS: inStartS, label: PAIR_COPY.inStart,
        edges: bracketEdges("start", inn.chips, w, lanes.out, lanes.in),
      } : undefined,
    };
  }, [lanes, cut, outStartS, inStartS, bars, out.chips, inn.chips]);

  const curves = useMemo(() => {
    if (!grids || cut) return null;
    const span = timeAfterBars(grids.out, outStartS, bars) - outStartS;
    // Two samples a beat, so a recipe's one-beat swap is drawn in its place in a long window too.
    return span > 0 ? sampleCurves(p, Math.max(128, bars * 8), beatOf(grids.out, outStartS) / span, bars) : null;
  }, [grids?.out, cut, outStartS, bars, p.volume_curve, p.eq_curve, p.filter_curve, p.curve_points]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- curves shaped by hand ------------------------------------------------------------------------------------
  /** The lit family: a line under the pointer, else the options row pointed at, focused or open. */
  const family = lineCurve ?? focusCurve;
  const halfBars = useMemo(() => (grids && !cut ? halfBarUs(grids.out, outStartS, bars) : []), [grids?.out, cut, outStartS, bars]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Points only on the window the planner plays (D6). */
  const playable = !!grids && !cut && !!resolved && resolved.bars > 0 && resolved.bars === bars;
  const litKey = family && EDITABLE_CURVES.includes(family) ? FAMILY_KEY[family] : null;
  /** The lit family's lines: stored ones, else seeds from its named shape on the half-bar lines. */
  const lines = useMemo(() => {
    if (!litKey || !grids || cut || halfBars.length < 2) return null;
    const span = timeAfterBars(grids.out, outStartS, bars) - outStartS;
    if (!(span > 0)) return null;
    const beatFraction = beatOf(grids.out, outStartS) / span;
    const stored = p.curve_points?.[litKey];
    const line = (side: CurveSide): CurveLine => stored?.[side]?.length ? stored[side] : seedLine(litKey, side, p, beatFraction, halfBars, bars);
    return { out: line("out"), in: line("in") };
  }, [litKey, grids?.out, cut, outStartS, bars, halfBars, p.volume_curve, p.eq_curve, p.filter_curve, p.curve_points]); // eslint-disable-line react-hooks/exhaustive-deps
  // A selection whose point is gone, or whose lanes went, is not shown.
  const shownSelected = selected && lines && selected.index < lines[selected.side].length ? selected : null;
  const onCurveChange = (f: CurveFamily, side: CurveSide, line: CurveLine, foldKey?: string) => {
    if (!playable || lineError(line, FAMILY_KEY[f], side)) return;
    ensureAnchors();
    dispatch({ type: "curvePoints", family: FAMILY_KEY[f], side, line, foldKey });
  };

  // The view opens at twice the window. Its widest setting fits the pair on the same axis as the overview.
  const [viewState, setViewState] = useState<TransitionView | null>(null);
  const { t0, t1 } = lanes ? overviewLayout(lanes.out, lanes.in) : { t0: 0, t1: 0 };
  const maxBars = viewMaxBars(t1 - t0, grids ? barSeconds(grids.out, outStartS) : 0);
  const pairCentre = (t0 + t1) / 2;
  const windowCentre = grids ? windowAudioS(grids.out, outStartS, bars, 1) / 2 : 0;
  const opening = { bars: Math.min(maxBars, bars * 2), centerAudioS: windowCentre };
  const view = fitView(viewState ?? opening, maxBars, pairCentre);
  const zoomTo = (zoomBars: number) => setViewState(zoomView(view, zoomBars, { max: maxBars, pairCentre, windowCentre }));

  /** Freeze the planner's window into the draft before the first edit, as part of the baseline: an edit works on the window
   *  on screen, and never on another one the planner would find for the edited type. */
  const ensureAnchors = () => {
    // No window fits (0 bars): there is no place to keep, and the cut's own point is none.
    if ((p.out_anchor_s == null || p.in_anchor_s == null) && resolved && resolved.bars > 0) {
      dispatch({ type: "setAnchors", outStartS: resolved.outStartS, inStartS: resolved.inStartS, bars: fitted?.bars });
    }
  };
  /** Snap the window onto both grids and keep it inside both tracks. */
  const commitWindow = (w: WindowState, unit: "bar" | "beat", follow = false) => {
    if (!grids) return;
    const next = snapWindow(w, { grid: grids.out, duration: out.duration, rate: 1 }, { grid: grids.in, duration: inn.duration, rate: rateIn ?? 1 }, unit);
    ensureAnchors();
    // The axis origin follows the window: shift the view so the waveforms stay put and the window moves.
    const halfAudioS = view.bars * barSeconds(grids.out, next.outStartS) / 2;
    const followed = (center: number) => followWindow(center, halfAudioS, windowAudioS(grids.out, next.outStartS, next.bars, 1));
    let centerAudioS = view.centerAudioS - (next.outStartS - outStartS);
    if (follow) centerAudioS = followed(centerAudioS);
    // The opening view opens again when the window outgrows it: a recipe's length moves its start too.
    const outgrown = viewState === null && followed(centerAudioS) !== centerAudioS;
    if (centerAudioS !== view.centerAudioS && !outgrown) setViewState({ bars: view.bars, centerAudioS });
    dispatch({ type: "window", ...next });
  };
  const onBracket = (kind: StripBracket["kind"], atS: number) => {
    if (confirmClose) return;
    if (!grids) return;
    commitWindow(bracketWindow(kind, atS, { outStartS, bars, inStartS }, grids.out), kind === "end" ? "bar" : "beat", true);
  };
  /** Undo or redo one edit. A type that comes back with its place opens on it, as when it is picked, and the opening view
   *  stays one for another length. Any other moved window leaves the waveforms still, as the length controls do, unless none
   *  of it would be left in view. */
  const stepHistory = (type: "undo" | "redo") => {
    const target = type === "undo" ? history.past[history.past.length - 1] : history.future[0];
    if (!target) return;
    const nextOut = target.out_anchor_s;
    if (grids && nextOut != null && nextOut !== outStartS) {
      const centerAudioS = view.centerAudioS - (nextOut - outStartS);
      const halfAudioS = view.bars * barSeconds(grids.out, nextOut) / 2, lenAudioS = windowAudioS(grids.out, nextOut, target.bars, 1);
      const away = centerAudioS + halfAudioS <= 0 || centerAudioS - halfAudioS >= lenAudioS;
      const reopen = playedType(target) !== played || viewState === null && target.bars !== bars;
      setViewState(reopen ? null : { bars: view.bars, centerAudioS: away ? followWindow(centerAudioS, halfAudioS, lenAudioS) : centerAudioS });
    }
    setSelected(null);
    dispatch({ type });
  };
  /** Where picking `preset` puts the window, null where it keeps its place: a recipe has its own (the planner's for it when
   *  the structure gives none); a simple type on a recipe's place goes back to the planner's, since a recipe's long window is
   *  no place for its few bars. */
  const placeOf = (preset: Preset) => {
    if (!planLanes || preset === "none" || !(isRecipe(preset) || onRecipePlace(history))) return null;
    // As the reducer: «Έξοδος με echo» had turned the tempo match off for itself.
    const from = p.preset === "echo_tail" ? { ...p, tempo_match: true } : p;
    const next = { ...applyPreset(preset, from, out.bpm), out_anchor_s: null, in_anchor_s: null };
    // Two melodies whose keys clash play together as briefly as under «Αυτόματο»; a length set by hand afterwards stays.
    if (preset === "bass_swap" && facts?.key === "clash") next.bars = CLASH_BARS;
    const lane = planLanes(timing || isRecipe(preset));
    // «Εισαγωγή» is not offered for a type picked now, so a choice made for this track earlier does not set its length.
    lane.in.introBars = undefined;
    const place = (isRecipe(preset) ? recipeWindow(lane.out, lane.in, preset, next.bars, next) : null) ?? resolveAnchors(lane.out, lane.in, next);
    return place.bars > 0 ? { outStartS: place.outStartS, inStartS: place.inStartS, bars: place.bars } : null;
  };
  const pickPreset = (preset: Preset) => {
    if (preset === "auto" && !state.auto) { toast.info(CONTROL_COPY.autoLocked); return; }
    setSelected(null);
    const place = preset === "auto" ? null : placeOf(preset);
    if (place) {
      // The window on screen first, as part of the baseline: undo goes back to it.
      if (!cut) ensureAnchors();
      setViewState(null);
    }
    dispatch({ type: "preset", preset, outBpm: out.bpm, ...(place && { place }) });
  };

  // ---- guidance: what the two tracks' measurements say about every type -----------------------------------------
  const facts = useMemo(() => (grids && out.read && inn.read ? pairFacts(
    { track: { ...from.track, melody: dj ? from.profile?.melody : null }, bpm: out.bpm, grid: grids.out, duration: out.duration, cues: out.cues, structure: out.structure },
    { track: { ...to.track, melody: dj ? to.profile?.melody : null }, bpm: inn.bpm, grid: grids.in, duration: inn.duration, cues: inn.cues, structure: inn.structure },
  ) : null), [grids?.out, grids?.in, out.read, inn.read, from, to, dj, out.bpm, inn.bpm, out.duration, inn.duration, out.cues, inn.cues, out.structure, inn.structure]); // eslint-disable-line react-hooks/exhaustive-deps
  const onScreen = { outStartS, inStartS, bars: cut ? 0 : bars, rateIn };
  const guide = (() => {
    if (!facts || !mixable) {
      const card = guideFor(played, null, null, null, null);
      return { verdicts: null, suggested: null, card: mixable && !(out.read && inn.read) ? { ...card, why: GUIDE_COPY.loading } : card };
    }
    const fade = p.preset === "fade" ? onScreen : { ...(placeOf("fade") ?? { ...onScreen, bars: 4 }), rateIn };
    const verdicts = pairVerdicts(facts, fade), suggested = suggestedPreset(facts, verdicts);
    return { verdicts, suggested, card: guideFor(played, facts, verdicts, suggested, onScreen) };
  })();
  /** The window at `n` bars with the change of a recipe on its line; null for a type that keeps its starts. */
  const resize = (n: number) => grids && resizeWindow(p, history.lengthFrom ?? { outStartS, bars, inStartS }, n, grids.out, grids.in);
  const setBars = (n: number) => {
    if (grids) commitWindow(resize(n) ?? { outStartS, bars: n, inStartS }, "beat");
    else dispatch({ type: "bars", bars: n });
  };

  /** What a running mix of this set would play: the header's countdown and the overview's cut-off line read it. */
  const livePair = useMemo(() => ({ setId, from: from.track.id, to: to.track.id }), [setId, from.track.id, to.track.id]);

  // ---- save / reset / close ---------------------------------------------------------------------------------
  const announceSaved = (row: SetTransition, message: string) => {
    window.dispatchEvent(new Event("cratemind:set-transition"));
    onSaved(row);
    // A running mix of this set says whether the row came in time to be heard now.
    void savedInTime(livePair, row).then(inTime => { if (inTime) toast.success(message); else toast.info(LOCK_COPY.savedLate); });
  };
  const draftRef = useRef(p);
  draftRef.current = p;
  /** True when the draft on screen is the saved one, so the editor can close: false after a failure, or an edit made while it saved. */
  const save = async (): Promise<boolean> => {
    if (saving || !dirty) return !dirty;
    setSaving(true);
    try {
      const body = savePayload(state, fitted);
      const row = await api.saveSetTransition(setId, body);
      const untouched = draftRef.current === p;
      dispatch({ type: "saved", row, sent: p });
      announceSaved(row, MIX_COPY.saved);
      return untouched;
    } catch {
      toast.error(EDITOR_COPY.saveFailed);
      return false;
    } finally {
      setSaving(false);
    }
  };
  const resetToAuto = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await api.deleteSetTransition(setId, from.track.id, to.track.id);
      const row = (await api.getSetTransitions(setId)).find(t => pairKey(t.from_track_id, t.to_track_id) === pairKey(from.track.id, to.track.id));
      if (row) {
        dispatch({ type: "reset", row });
        setSelected(null);
        setViewState(null);
        announceSaved(row, EDITOR_COPY.resetDone);
      } else toast.success(EDITOR_COPY.resetDone);
    } catch {
      toast.error(EDITOR_COPY.resetFailed);
    } finally {
      setSaving(false);
    }
  };
  const requestClose = (at = document.activeElement) => {
    if (!dirty) { onClose(); return; }
    if (confirmClose) return; // the card is already open: keep the control it will hand the focus back to
    returnFocus.current = at instanceof HTMLElement && contentRef.current?.contains(at) ? at : null;
    setConfirmClose(true);
  };
  const keepEditing = () => {
    setConfirmClose(false);
    requestAnimationFrame(() => (returnFocus.current?.isConnected ? returnFocus.current : closeRef.current)?.focus());
  };
  useEffect(() => { if (!dirty) setConfirmClose(false); }, [dirty]);

  // Toasts stand in the window's corner while the editor is open (it is reported as an app window).
  useEffect(() => { noteWindowOpen("transition", open); return () => noteWindowOpen("transition", false); }, [open]);

  // ---- preview ------------------------------------------------------------------------------------------------
  const player = usePlayer();
  // Only this boolean re-renders the editor, not every mix-store tick of a running preview or set mix.
  const readPreviewing = useCallback(() => {
    const mix = getMixSession();
    return mix.mode === "preview" && mix.status !== "idle" && mix.queue[0]?.trackId === from.track.id && mix.queue[1]?.trackId === to.track.id;
  }, [from.track.id, to.track.id]);
  const previewing = useSyncExternalStore(subscribeMix, readPreviewing, readPreviewing);
  const previewingRef = useRef(previewing);
  previewingRef.current = previewing;
  const gate = useRef(createSecondPress());

  const togglePreview = () => {
    if (previewing) { stopMixSession("preview-stop"); return; }
    if (!mixable) return;
    const pair = new Set([from.track.id, to.track.id]);
    if (shouldRequireSecondPress(player.slots, player.deckIsPlaying, pair, getMixSession()) && !gate.current.confirm(Date.now())) {
      toast.info(MIX_COPY.pressAgain);
      return;
    }
    gate.current.reset();
    // The preview plays exactly the window on screen: the unsaved draft with its anchors filled in.
    const row = grids ? { ...draftTransition(state), out_anchor_s: outStartS, in_anchor_s: inStartS, bars: cut ? 0 : bars } : draftTransition(state);
    startTransitionPreview({ load: player.load, unlock: () => { void unlockPlaybackAudio(); }, mixer: getMixer }, { from: from.track, to: to.track, transition: row });
  };

  const playhead = useCallback(() => {
    if (!previewingRef.current) return null;
    const a = deckTransportOf("A");
    const b = deckTransportOf("B");
    if (!a || !b || a.trackId !== from.track.id || b.trackId !== to.track.id) return null;
    return { outS: a.position(), inS: b.position() };
  }, [from.track.id, to.track.id]);

  // Playheads move on a rAF while the preview runs; one last frame clears them.
  useEffect(() => {
    if (!previewing) { drawRef.current?.(); return; }
    let id = requestAnimationFrame(function frame() { drawRef.current?.(); id = requestAnimationFrame(frame); });
    return () => cancelAnimationFrame(id);
  }, [previewing]);

  // Closing the editor ends its preview.
  useEffect(() => () => {
    const s = getMixSession();
    if (s.mode === "preview" && s.status !== "idle" && s.queue[0]?.trackId === from.track.id) stopMixSession("editor-closed");
  }, [from.track.id]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (confirmClose) return;
    // ⌘Z / ⇧⌘Z (Ctrl off the Mac, and Ctrl+Y). A text field keeps its own undo.
    const mod = isMacPlatform() ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
    if (mod && !e.altKey && (e.code === "KeyZ" || (e.code === "KeyY" && !isMacPlatform())) && !e.defaultPrevented) {
      const field = e.target instanceof HTMLElement && (e.target.isContentEditable || e.target.matches("input, textarea"));
      if (!field) {
        e.preventDefault();
        e.stopPropagation();
        if (!saving) stepHistory(e.code === "KeyY" || e.shiftKey ? "redo" : "undo");
        return;
      }
    }
    if (e.key !== " " || e.repeat || e.defaultPrevented) return;
    if (e.target instanceof Element && e.target.closest(OWNS_SPACE)) return;
    e.preventDefault();
    togglePreview();
  };

  const focusPresets = (e: Event) => {
    e.preventDefault();
    // An older type has no pressed cell: the dialog itself then, where Space and ⌘Z are heard.
    const pressed = contentRef.current?.querySelector<HTMLElement>('[data-transition-presets] [aria-pressed="true"]');
    (pressed ?? contentRef.current)?.focus({ preventScroll: true });
  };

  const description = `${trackName(from.track)} → ${trackName(to.track)}`;
  const confirmTitle = useId();
  const confirmText = useId();
  const notice = !mixable ? EDITOR_COPY.unmixable : cut ? EDITOR_COPY.cutNotice : !grids ? EDITOR_COPY.noGrid : null;

  const play = (
    <Tip text={<TipWithKey shortcut={EDITOR_COPY.previewHint}>{previewing ? EDITOR_COPY.stopPreview : MIX_COPY.preview}</TipWithKey>}>
      <Button
        data-play-button
        size="icon-sm"
        className="shrink-0 rounded-full active:scale-[0.96] motion-reduce:active:scale-100"
        aria-label={previewing ? EDITOR_COPY.stopPreview : MIX_COPY.preview}
        aria-keyshortcuts="Space"
        disabled={!mixable && !previewing}
        onClick={togglePreview}
      >
        {previewing ? <Pause aria-hidden="true" className="size-4" /> : <Play aria-hidden="true" className="ml-0.5 size-4" />}
      </Button>
    </Tip>
  );
  const duration = <DurationPicker bars={liveBars ?? bars} onBars={setBars} />;
  const intro = introActs ? (
    <IntroLead bars={introBars} onChange={n => {
      setIntroLeads(withIntro(introLeads, to.track.id, n));
      setViewState(null);
    }} />
  ) : null;
  const trackCard = (side: "out" | "in", tile: boolean) => side === "out"
    ? <TrackCard side="out" track={from.track} bpm={out.bpm} tile={tile} />
    : <TrackCard side="in" track={to.track} bpm={inn.bpm} tile={tile} />;

  return (
    <Dialog open={open} onOpenChange={next => { if (!next) requestClose(); }}>
      <DialogContent
        ref={contentRef}
        showCloseButton={false}
        onOpenAutoFocus={focusPresets}
        onKeyDown={onKeyDown}
        onEscapeKeyDown={e => { if (confirmClose) { e.preventDefault(); if (!saving) keepEditing(); return; }
          // Then a running point drag, then the selected point, then the close as before.
          const step = escapeStep({ dragging: cancelCurveRef.current?.() ?? false, selected: shownSelected != null });
          if (step === "point") setSelected(null);
          if (step !== "close") e.preventDefault();
        }}
        // A toast over the editor is closed or acted on, never a press outside it: without this a press on a toast (a
        // swipe to dismiss it, a misclick) would close a clean editor or raise the unsaved-changes card.
        onInteractOutside={e => { const at = e.target; if (at instanceof Element && at.closest("[data-sonner-toaster]")) e.preventDefault(); }}
        // The left margin is rounded: centred by half, an odd window width put the whole editor on half a pixel.
        style={{ top: EDITOR_TOP, height: fit.height, maxWidth: width, marginLeft: `max(0px, round(down, calc((100% - 2rem - ${width}px) / 2), 1px))` }}
        className={cn(
          // No transition: the dialog's entrance duration would ease every size a drag gives, 240 ms behind the pointer.
          "cm-dense right-4 left-4 mx-auto flex w-auto translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden p-0 transition-none",
          // Reduced motion: the sheet only fades.
          "motion-reduce:data-[state=open]:zoom-in-100 motion-reduce:data-[state=closed]:zoom-out-100",
        )}
      >
        <div inert={confirmClose} className={cn("@container/editor flex min-h-0 flex-1 flex-col motion-safe:transition-opacity motion-safe:duration-150", confirmClose && "opacity-35")}>
          <header className="flex h-14 shrink-0 items-center gap-3 border-b border-cm-border pr-3.5 pl-5">
            <DialogTitle className="flex min-w-0 items-center gap-3 leading-normal">
              <Blend aria-hidden="true" className="size-5 shrink-0 text-cm-muted" />
              <span className="title-display truncate text-lg font-medium">{MIX_COPY.editorTitle}</span>
            </DialogTitle>
            {dirty && (
              <span data-unsaved-mark className="ml-2 flex shrink-0 items-center gap-1.5 text-xs whitespace-nowrap text-cm-faint">
                <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-cm-amber" />
                <span className="@max-[900px]/editor:sr-only">{MIX_COPY.unsaved}</span>
              </span>
            )}
            <LiveLockChip pair={livePair} draftStartS={dirty && grids && !cut ? outStartS : null} />
            <DialogDescription className="sr-only">{description}</DialogDescription>
            <div className="ml-auto flex items-center gap-2">
              <div role="group" aria-label={`${EDITOR_COPY.undo} / ${EDITOR_COPY.redo}`} className="flex items-center">
                <Tip text={<TipWithKey shortcut={isMacPlatform() ? "⌘Z" : "Ctrl+Z"}>{EDITOR_COPY.undo}</TipWithKey>}>
                  <Button size="icon-sm" variant="ghost" aria-label={EDITOR_COPY.undo} disabled={!canUndo(history) || saving}
                    onClick={() => stepHistory("undo")} className="text-cm-muted hover:text-cm-text">
                    <ArrowBackUp aria-hidden="true" />
                  </Button>
                </Tip>
                <Tip text={<TipWithKey shortcut={isMacPlatform() ? "⇧⌘Z" : "Ctrl+Y"}>{EDITOR_COPY.redo}</TipWithKey>}>
                  <Button size="icon-sm" variant="ghost" aria-label={EDITOR_COPY.redo} disabled={!canRedo(history) || saving}
                    onClick={() => stepHistory("redo")} className="text-cm-muted hover:text-cm-text">
                    <ArrowForwardUp aria-hidden="true" />
                  </Button>
                </Tip>
              </div>
              {state.row.persisted && (
                <Button size="sm" variant="ghost" disabled={saving} onClick={() => { void resetToAuto(); }} className="text-cm-muted">
                  <RotateCcw aria-hidden="true" />{MIX_COPY.resetAuto}
                </Button>
              )}
              <Button size="sm" disabled={!dirty || saving} onClick={async () => { if (await save()) onClose(); }} className="min-w-28 active:scale-[0.97] motion-reduce:active:scale-100 disabled:opacity-40 disabled:saturate-0">
                {saving ? EDITOR_COPY.saving : MIX_COPY.save}
              </Button>
              <span aria-hidden="true" className="mx-0.5 h-5 w-px shrink-0 bg-cm-border" />
              <Button ref={closeRef} size="icon-sm" variant="ghost" aria-label={MIX_COPY.close} title={MIX_COPY.close} onClick={event => requestClose(event.currentTarget)}>
                <X aria-hidden="true" />
              </Button>
            </div>
          </header>

          <div className={cn("flex min-h-0 flex-1 flex-col", fit.scroll && "overflow-y-auto")}
            style={{ padding: `${BODY_PAD_TOP}px ${BODY_PAD_X}px ${BODY_PAD_BOTTOM}px` }}>
            {/* The rows' trays and the cards stand 4 px outside the strip at both ends, which is clipped only sideways. */}
            <div className="relative shrink-0 overflow-x-clip overflow-y-visible px-1" style={{ height: OVERVIEW_HEIGHT }}>
              {lanes
                ? <TransitionOverview out={lanes.out} in={lanes.in} window={{ outStartS, bars }} view={view}
                    outChips={out.chips} inChips={inn.chips} brackets={brackets} onBracket={onBracket} card={trackCard} live={livePair}
                    onViewChange={centerAudioS => setViewState({ bars: view.bars, centerAudioS })} />
                : <>
                    <div className="absolute inset-0 rounded-md bg-cm-line/5" />
                    {(["out", "in"] as const).map(side => (
                      <div key={side} className={cn("pointer-events-none absolute flex", side === "out" ? "bottom-0 left-0" : "top-0 right-0")}
                        style={{ width: CARD_WIDTH }}>
                        {trackCard(side, false)}
                      </div>
                    ))}
                  </>}
            </div>
            <div data-overview-gap aria-hidden="true" className="shrink-0" style={{ height: OVERVIEW_GAP }} />
            {lanes && !cut ? (
              <TransitionWaveform
                out={lanes.out}
                in={lanes.in}
                laneHeight={fit.lane}
                window={{ outStartS, bars }}
                view={view}
                maxBars={maxBars}
                pairCentre={pairCentre}
                windowCentre={windowCentre}
                curves={curves}
                focusCurve={focusCurve}
                edit={{ family, editable: EDITABLE_CURVES, stored: p.curve_points ?? null, lines, halfBars, selected: shownSelected, playable }}
                onCurveHover={f => { if ((f ?? focusCurve) !== family) setSelected(null); setLineCurve(f); }}
                onCurveSelect={setSelected}
                onCurveChange={onCurveChange}
                onCurveBlocked={() => toast.info(CURVE_EDIT_COPY.notPlayable)}
                cancelCurveRef={cancelCurveRef}
                loopBeats={p.loop_beats}
                playhead={playhead}
                drawRef={drawRef}
                onWindowChange={next => { ensureAnchors(); dispatch({ type: "window", ...next }); }}
                onViewChange={setViewState}
                onLiveBars={setLiveBars}
                resize={resize}
                slots={{
                  play,
                  outCorner: <WindowNudges onNudge={(dir, unit) => {
                    if (!grids) return;
                    const t = unit === "bar" ? timeAfterBars(grids.out, outStartS, dir) : stepBeat(grids.out, outStartS, dir);
                    commitWindow({ outStartS: t, bars, inStartS }, unit);
                  }} />,
                  zoom: <ZoomControls bars={view.bars} max={maxBars} onZoom={zoomTo} onReset={() => setViewState(null)} canReset={viewState !== null} />,
                  inCorner: <EntryNudges onNudge={(dir, unit) => {
                    if (!grids) return;
                    const nudge = unit === "bar" ? nudgeInLaneBar : nudgeInLane;
                    commitWindow({ outStartS, bars, inStartS: nudge(grids.in, inStartS, dir) }, "beat");
                  }} />,
                  railLength: duration,
                  railWarnings: <TransitionWarnings
                    unmixable={!mixable}
                    grid={grids && gridChip(laneUnsure(grids.out), laneUnsure(grids.in))}
                    stretch={grids && stretchChip(tempoDeviation(60 / beatOf(grids.out, outStartS), 60 / beatOf(grids.in, inStartS)), p)}
                    flags={grids && !cut ? flagChips(transitionFlags({ grid: grids.out, structure: out.structure }, { grid: grids.in, structure: inn.structure },
                      dj ? { ...from.track, melody: from.profile?.melody } : from.track,
                      dj ? { ...to.track, melody: to.profile?.melody } : to.track, p, { outStartS, inStartS, bars, rateIn })) : undefined}
                  />,
                  railIntro: intro,
                }}
              />
            ) : (
              <StagePlaceholder text={notice ?? EDITOR_COPY.loading} laneHeight={fit.lane} play={play} length={cut ? null : duration} intro={intro} />
            )}
            <div aria-hidden="true" className="shrink-0" style={{ height: BAND_GAP }} />
            <div data-editor-band
              className="grid shrink-0 grid-cols-[minmax(0,1fr)_var(--options)] gap-4 border-t border-cm-border @max-[1100px]/editor:grid-cols-[minmax(0,1fr)_var(--options-compact)]"
              style={{ height: BAND_HEIGHT, paddingTop: BAND_PAD_TOP, "--options": `${OPTIONS_WIDTH}px`, "--options-compact": `${OPTIONS_WIDTH_COMPACT}px` } as CSSProperties}>
              <TransitionPresets
                value={p.preset}
                resolved={state.row.resolved_preset}
                autoLocked={!state.auto}
                guide={guide}
                onChange={pickPreset}
              />
              <div data-editor-options className="flex min-w-0 flex-col gap-2.5 border-l border-cm-border pl-4">
                <div className="flex h-5 shrink-0 items-baseline justify-between gap-3 overflow-hidden whitespace-nowrap @max-[1100px]/editor:hidden">
                  <span className="micro-label w-20 shrink-0 text-cm-muted">{CONTROL_COPY.settings}</span>
                  <span className="min-w-0 flex-1 truncate text-right text-2xs text-cm-faint">{CONTROL_COPY.settingsHint}</span>
                </div>
                <TransitionParams value={p} lit={family} onChange={patch => { setSelected(null); ensureAnchors(); dispatch({ type: "params", patch }); }}
                  onFocusCurve={f => { if ((lineCurve ?? f) !== family) setSelected(null); setFocusCurve(f); }} />
                {/* One row of two at full width; stacked in the compact column (2 × 28 + 4), the same height. */}
                <div data-editor-switches className="mt-0.5 flex h-7 shrink-0 items-center justify-between gap-3 *:min-h-7 *:last:w-[170px] @max-[1100px]/editor:mt-0 @max-[1100px]/editor:h-15 @max-[1100px]/editor:flex-col @max-[1100px]/editor:items-stretch @max-[1100px]/editor:justify-center @max-[1100px]/editor:gap-1">
                  <TempoMatch on={p.tempo_match} disabled={cut} onChange={on => { ensureAnchors(); dispatch({ type: "tempoMatch", on }); }} rateText={formatRate(p.tempo_match ? rateIn : 1)} />
                  {/* A global switch: it stays usable on a «Χωρίς μετάβαση» pair. */}
                  <TransitionStructureTiming
                    on={timing}
                    onChange={on => { setTiming(on); setViewState(null); }}
                    hint={timing && !cut && resolved ? structureHint(resolved.reasons, p.out_anchor_s != null && p.in_anchor_s != null, resolved.intro) : null}
                  />
                </div>
              </div>
            </div>
          </div>
          <EditorResizeHandles x={x} y={y} />
        </div>

        {confirmClose && (
          <div className="absolute inset-0 z-20 grid place-items-center p-4">
            <div role="alertdialog" aria-labelledby={confirmTitle} aria-describedby={confirmText}
              onKeyDown={e => {
                // The dialog's Tab loop counts the inert editor's buttons, so its wrap goes nowhere: loop the card's own.
                if (e.key !== "Tab" || e.altKey || e.ctrlKey || e.metaKey) return;
                const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
                const first = buttons[0], last = buttons[buttons.length - 1];
                if (!first || !last) return;
                if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); e.stopPropagation(); first.focus(); }
                else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); e.stopPropagation(); last.focus(); }
              }}
              className="w-full max-w-xl rounded-xl border border-cm-amber/35 bg-cm-panel-2 p-5 shadow-cm-3">
              <div className="flex items-start gap-3">
                <div className="grid size-9 shrink-0 place-items-center rounded-full bg-cm-amber/15 text-cm-amber">
                  <TriangleAlert aria-hidden="true" className="size-5" />
                </div>
                <div className="min-w-0 pt-0.5">
                  <h3 id={confirmTitle} className="text-base font-semibold text-cm-text">{MIX_COPY.unsaved}</h3>
                  <p id={confirmText} className="mt-1 text-ui text-cm-muted">{MIX_COPY.unsavedText}</p>
                </div>
              </div>
              <div className="mt-5 flex flex-wrap items-center gap-2">
                <Button variant="destructive" disabled={saving} onClick={onClose} className="mr-auto">
                  <Trash2 aria-hidden="true" />{MIX_COPY.discard}
                </Button>
                <Button variant="outline" disabled={saving} onClick={keepEditing}>
                  <Pencil aria-hidden="true" />{MIX_COPY.keepEditing}<Kbd>Esc</Kbd>
                </Button>
                <Button autoFocus disabled={saving} onClick={async () => { if (await save()) onClose(); }}>
                  <Save aria-hidden="true" />{saving ? EDITOR_COPY.saving : MIX_COPY.save}
                </Button>
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
