import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { ResizeHandle } from "./ui/ResizeHandle";
import { Tip } from "./ui/tooltip";
import { FactsCentre, FactsLetter } from "./DeckFacts";
import NextUpStrip from "./NextUpStrip";
import PhraseMeterStrip from "./PhraseMeterStrip";
import { PHRASE_METER_HEIGHT, PHRASE_METER_LABEL, phraseMeterFits } from "../lib/phraseMeter";
import { useResizable } from "../lib/useResizable";
import { TOP_BAR_HEIGHT, WAVE_DEFAULT_HEIGHT, WAVE_MAX_HEIGHT, WAVE_MIN_HEIGHT, deckViewHeight, deckViewMode, fittedWaveHeight, setDeckView } from "../lib/deckView";
import { usePref } from "../lib/prefs";
import { quantizeLabel } from "../lib/quantize";
import { NEXT_UP_HEIGHT, nextUpFits } from "../lib/nextUp";
import { watchDeckPanelShape } from "../lib/seeThrough";
import { Blend, ChevronDown, ChevronUp, Columns3, Ruler, SkipForward } from "../lib/icons";
import { playheadShare } from "../lib/deckScroll";
import { WaveViewMenu } from "./WaveViewMenu";
import { cn } from "../lib/cn";

/** The lane's identity colour on the screen (rail, chip, tint, the djay badge). */
const deckVar = (d: "A" | "B") => ({ "--deck": d === "A" ? "var(--cm-deck-a-lit)" : "var(--cm-deck-b-lit)" }) as CSSProperties;
/** The same deck's colour on the facts row's glass, which follows the theme. */
const factsVar = (d: "A" | "B") => ({ "--deck": d === "A" ? "var(--cm-deck-a)" : "var(--cm-deck-b)" }) as CSSProperties;

/** The facts row's glass. Each cell carries its own, so the centre cell can add its own backdrop filter: a filter nested
 *  inside another element's backdrop filter would only see that element, not the page behind it. */
const factsGlass = "bg-cm-bg-2/35 backdrop-blur-xl dark:bg-cm-bg-2/50";

const spineBtn = "flex size-[18px] items-center justify-center rounded-[5px] transition-colors duration-150 hover:bg-cm-cyan/10 hover:text-cm-cyan focus-visible:outline-2 focus-visible:outline-cm-cyan motion-safe:active:scale-95";
const spineToggle = cn(spineBtn, "text-cm-muted aria-pressed:bg-cm-cyan/18 aria-pressed:text-cm-cyan");

function SpineToggle({ label, pressed, fits = true, onClick, icon: Icon, tipSide }: {
  label: string;
  pressed: boolean;
  fits?: boolean;
  onClick: () => void;
  icon: typeof Blend;
  tipSide: "top" | "bottom";
}) {
  return (
    <Tip side={tipSide} text={pressed && !fits ? `${label} · δεν χωράει σε αυτό το ύψος παραθύρου` : label}>
      <button type="button" className={spineToggle} aria-label={label} aria-pressed={pressed} onClick={onClick}>
        <Icon className="size-3.5" aria-hidden="true" />
      </button>
    </Tip>
  );
}

/**
 * Two-deck panel under the top bar, right of the sidebar (`top`), or between the page and the dock (`bottom`), laid out like djay: both scrolling lanes stacked edge
 * to edge in one screen (dark glass in Night Void, white glass in Solar Void) with a shared playhead, then the facts row: each deck's
 * numbers and overview, mirrored around a centre cell with the key relation, the Sync state and the fold and view toggles. It only provides
 * the slots: each MiniPlayer portals its own lane and its own half of the facts row, so no media is owned here.
 * Reports its height through `onHeight` so the shell can fold it into --cm-player-height and the Toaster.
 * Folded (`deckViewCollapsed`), the lanes go (mode "headers", so the waveforms unmount) and the facts row stays.
 */
export default function DeckViewSlot({ dockHeight, onHeight, position }: { dockHeight: number; onHeight: (px: number) => void; position: "top" | "bottom" }) {
  // At the bottom the handle is on the top edge (drag up grows); at the top it is on the bottom edge (drag down grows).
  const wave = useResizable({ direction: "vertical", initial: WAVE_DEFAULT_HEIGHT, min: WAVE_MIN_HEIGHT, max: WAVE_MAX_HEIGHT, storageKey: "cm:deck-wave-height", reverse: position === "bottom" });
  const [collapsed, setCollapsed] = usePref("deckViewCollapsed");
  const [translucent, setTranslucent] = usePref("waveformTranslucent");
  const [strongGrid, setStrongGrid] = usePref("waveformStrongGrid");
  const [quantize, setQuantize] = usePref("quantize");
  const [playhead] = usePref("waveformPlayhead");
  // «Γραμμή φράσεων»: 16 px under each deck's seek overview, in modes full and headers.
  const [blocksOn] = usePref("overviewBlocks");
  const blocks = blocksOn === true;
  const [windowHeight, setWindowHeight] = useState(() => window.innerHeight);
  useEffect(() => {
    const onResize = () => setWindowHeight(window.innerHeight);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  // Each ref callback nulls its own slot on detach.
  const waveA = useCallback((el: HTMLElement | null) => setDeckView({ waveA: el }), []);
  const waveB = useCallback((el: HTMLElement | null) => setDeckView({ waveB: el }), []);
  const factsA = useCallback((el: HTMLElement | null) => setDeckView({ factsA: el }), []);
  const factsB = useCallback((el: HTMLElement | null) => setDeckView({ factsB: el }), []);
  // A short window shows smaller lanes than the stored height before it folds them away.
  const laneHeight = fittedWaveHeight(windowHeight, dockHeight, wave.size, TOP_BAR_HEIGHT, blocks);
  const fit = deckViewMode(windowHeight, dockHeight, laneHeight, TOP_BAR_HEIGHT, blocks);
  const mode = collapsed && fit === "full" ? "headers" : fit;
  // «Προτάσεις επόμενου track στα decks»: a row under the facts row, only where the page keeps its height with it (never from the lanes).
  const [nextUpOn, setNextUp] = usePref("deckNextUp");
  // «Μετρητής φράσεων»: its row stands first under the facts row; next-up then needs room for both.
  const [meterOn, setMeter] = usePref("phraseMeter");
  const meter = meterOn && phraseMeterFits(windowHeight, dockHeight, mode, laneHeight, blocks);
  const nextUp = nextUpOn && nextUpFits(windowHeight, dockHeight, mode, laneHeight, TOP_BAR_HEIGHT + (meter ? PHRASE_METER_HEIGHT : 0), blocks);
  const height = deckViewHeight(mode, laneHeight, blocks) + (nextUp ? NEXT_UP_HEIGHT : 0) + (meter ? PHRASE_METER_HEIGHT : 0);
  useEffect(() => { onHeight(height); }, [height, onHeight]);
  useEffect(() => { setDeckView({ mode }); }, [mode]);
  // Only the mode here: when «deckViewPosition» changes, this (old) panel's cleanup runs after the new panel's ref callbacks,
  // so clearing the slots would wipe the new panel's. The new panel's mode effect runs after this cleanup.
  useEffect(() => () => { setDeckView({ mode: "hidden" }); onHeight(0); }, [onHeight]);

  // On top, the panel tells the Mac app's see-through its shape, so the whole background stops at its rounded corners.
  const panelRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => (position === "top" ? watchDeckPanelShape(panelRef.current) : undefined), [position, mode]);
  if (mode === "hidden") return null;

  // Both lanes must keep identical widths so their px per beat match (viewPxPerSec uses the lane width): the rail, chip and empty grid are
  // absolutely positioned overlays and never take layout width. The empty placeholder hides once the deck portals its waveform in.
  const lane = (deck: "A" | "B") => (
    <div ref={deck === "A" ? waveA : waveB} data-deck-lane={deck} style={{ ...deckVar(deck), height: `${laneHeight}px` }}
      className={cn("cm-deck-lane relative overflow-hidden [&:has(>[data-deck-scroll-waveform])>[data-deck-empty]]:hidden", deck === "B" && "shadow-[inset_0_1px_0_var(--cm-wave-seam)]")}>
      {/* The lane's rail: a slim straight bar in the deck's colour on the straight part of the left edge, as a list's
          current row has (the owner, 2026-12-04: the 3 px glowing bracket that ran round the corner into a tapering tail
          looked off against the hairline on the right). Its glow is back on the slim bar, for the owner to compare
          with the build without it (his ask, later the same day): his call which stays. */}
      <span aria-hidden data-deck-lane-rail className={cn("pointer-events-none absolute left-0 z-10 w-[2px] bg-[var(--deck)] shadow-[0_0_10px_var(--deck)]", deck === "A" ? "bottom-0 top-4 rounded-t-full" : "bottom-4 top-0 rounded-b-full")} />
      {/* The seam between the two lanes is lane A's bottom edge, in deck A's colour and as quiet as the facts row's top line. */}
      {deck === "A" && <span aria-hidden data-deck-lane-seam className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-px bg-[var(--deck)] opacity-60" />}
      {/* The letters sit at the seam between the lanes (A's at its bottom, B's at its top), away from the facts row's own letter under lane B. */}
      <span aria-hidden className={cn("pointer-events-none absolute left-2 z-10 flex h-5 min-w-5 items-center justify-center rounded-[5px] bg-black/45 px-1 font-mono text-xs font-bold leading-none text-[var(--deck)] ring-1 ring-inset ring-[color-mix(in_oklch,var(--deck)_50%,transparent)] light:bg-[var(--deck)] light:text-black/85 light:ring-black/15", deck === "A" ? "bottom-1" : "top-1")}>{deck}</span>
      {/* Ghost beat grid only: the dock already says the deck is empty. */}
      <span aria-hidden data-deck-empty className="cm-deck-lane-empty pointer-events-none absolute inset-0" />
    </div>
  );

  // One deck's half of the facts row: a frame in the deck's colour (the lane's 3 px rail at its outer and inner edge, a 2 px
  // line along the top and the bottom), and the slot the deck portals its numbers and overview into. The frame is drawn over the padding.
  // The frame's outer end is rounded on both decks' sides and dimmed, so the row does not stand out beside a side panel.
  // It is a size container, so a narrow half drops items by its own width. An empty deck shows its letter alone.
  const facts = (deck: "A" | "B") => (
    <div ref={deck === "A" ? factsA : factsB} data-deck-facts={deck} style={factsVar(deck)}
      className={cn("@container/facts relative flex min-w-0 flex-1 px-[11px] py-[2px] [&:has(>[data-deck-facts-half])>[data-deck-facts-empty]]:hidden", factsGlass, "overflow-hidden", deck === "A" ? "rounded-l-2xl" : "rounded-r-2xl")}>
      {/* The outer end's frame: one rounded line in the deck's colour (3 px at the end, 2 px along the bottom, 1 px along the
          top, which for deck B is lane B's bottom edge), dimmed so the row does not stand out beside a side panel. Deck B's
          mirrors deck A's (the owner, 2026-12-04): its square end drew two square corners and a brighter square where its
          rail and its bottom line overlapped. */}
      <span aria-hidden data-deck-facts-curve className={cn("pointer-events-none absolute inset-0 z-20 border-b-2 border-t border-[var(--deck)] opacity-50",
        deck === "A" ? "rounded-l-2xl border-l-[3px] shadow-[inset_8px_0_10px_-8px_var(--deck),inset_0_-8px_10px_-8px_var(--deck)]"
          : "rounded-r-2xl border-r-[3px] shadow-[inset_-8px_0_10px_-8px_var(--deck),inset_0_-8px_10px_-8px_var(--deck)]")} />
      {/* The lane's 3 px rail at the centre cell's side, at full strength. */}
      <span aria-hidden data-deck-facts-rail className={cn("pointer-events-none absolute inset-y-0 z-20 w-[3px] bg-[var(--deck)] shadow-[0_0_10px_var(--deck)]", deck === "A" ? "right-0" : "left-0")} />
      {/* An empty deck's letter sits where a loaded one's does: at the centre side of its half. */}
      <span data-deck-facts-empty className={cn("flex h-[30px] flex-1 items-center", deck === "A" && "justify-end")}><FactsLetter deck={deck} /></span>
    </div>
  );

  // The centre cell sits exactly under the playhead at its default, centre position, so the screen's centre axis lands on it. stopPropagation keeps clicks from seeking.
  // Between the two decks' inner rails it is a cell of its own: the same glass with the backdrop's colours pushed up.
  // Its buttons' tooltips open away from the lanes: under the row when the screen is on top, over it when at the bottom.
  const tipSide = position === "top" ? "bottom" : "top";
  // The facts row holds «Γραμμή φράσεων» under the overviews in these modes, 22 px taller (lib/deckView.ts deckViewHeight).
  const tallFacts = blocks && mode !== "compact";
  const foldLabel = collapsed ? "Εμφάνιση κυματομορφών" : "Απόκρυψη κυματομορφών";
  const centre = (
    <div data-deck-spine onPointerDown={e => e.stopPropagation()}
      className={cn("relative flex w-[132px] shrink-0 flex-col items-center", mode === "compact" ? "py-[2px]" : "px-1 pt-[5px] pb-1.5", factsGlass, "backdrop-saturate-200")}>
      {/* The row's bottom line runs on under the centre, from deck A's colour to deck B's. */}
      <span aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-linear-to-r from-[var(--cm-deck-a)] to-[var(--cm-deck-b)] opacity-45" />
      <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px bg-linear-to-r from-[var(--cm-deck-a)] to-[var(--cm-deck-b)] opacity-50" />
      {/* «Q» and the settings button stand in the top corners and the buttons on the bottom edge, each 4 px clear of the
          cell's lines and rails, and the buttons stand together round the centred chevron, 4 px apart (the owner,
          2026-12-14: "Q is in top left corner but has some padding, same for the top right one … small buttons in the
          bottom move to the real bottom and aren't so distant from each other"; until then the buttons filled the
          width under «Q» and the settings button, 1 px in, and floated 4 px over the bottom line). */}
      <div className="grid w-full grid-cols-[18px_minmax(0,1fr)_18px] items-start">
        {/* «Q», Quantize for both decks: in the mixer only while this row has no buttons. */}
        {mode !== "compact" && (
          <Tip side={tipSide} text={quantizeLabel(quantize)}>
            <button type="button" data-quantize className={cn(spineToggle, "font-mono text-2xs font-bold leading-none")} aria-pressed={quantize}
              aria-label={quantizeLabel(quantize)} onClick={() => setQuantize(!quantize)}>Q</button>
          </Tip>
        )}
        {/* With «Γραμμή φράσεων» the row is 22 px taller: the KEY and BPM lines leave the corners' row for the middle, larger. */}
        <div className="col-start-2 row-start-1">{!tallFacts && <FactsCentre />}</div>
        {mode === "full" && <WaveViewMenu tipSide={tipSide} buttonClass={spineBtn} />}
      </div>
      {tallFacts && <div className="my-auto w-full"><FactsCentre large /></div>}
      {mode !== "compact" && (
        <div className="mt-auto grid w-full shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-x-1">
          {mode === "full" && (
            <div data-waveform-view-toggles className="col-start-1 row-start-1 flex justify-end gap-1">
              <SpineToggle label="Διαφανές πάνελ κυματομορφών" pressed={translucent} onClick={() => setTranslucent(!translucent)} icon={Blend} tipSide={tipSide} />
              <SpineToggle label="Έντονο beatgrid" pressed={strongGrid} onClick={() => setStrongGrid(!strongGrid)} icon={Columns3} tipSide={tipSide} />
            </div>
          )}
          <Tip side={tipSide} text={foldLabel}>
            <button type="button" onClick={() => setCollapsed(!collapsed)} aria-expanded={!collapsed} aria-label={foldLabel}
              className={cn(spineBtn, "col-start-2 row-start-1 text-cm-muted")}>
              {(position === "top") !== collapsed ? <ChevronUp className="size-3.5" aria-hidden="true" /> : <ChevronDown className="size-3.5" aria-hidden="true" />}
            </button>
          </Tip>
          <div className="col-start-3 row-start-1 flex justify-start gap-1">
            <SpineToggle label={PHRASE_METER_LABEL} pressed={meterOn} fits={meter} onClick={() => setMeter(!meterOn)} icon={Ruler} tipSide={tipSide} />
            <SpineToggle label="Προτάσεις επόμενου track στα decks" pressed={nextUpOn} fits={nextUp} onClick={() => setNextUp(!nextUpOn)} icon={SkipForward} tipSide={tipSide} />
          </div>
        </div>
      )}
    </div>
  );

  // Same order in both positions: screen, then the facts row.
  return (
    <div ref={panelRef} data-deck-view-panel style={{ height: `${height}px` }}
      className={cn("relative z-20 flex shrink-0 flex-col", position === "top" ? "shadow-[0_10px_24px_-12px_oklch(0_0_0/0.45)]" : "shadow-[0_-10px_24px_-12px_oklch(0_0_0/0.45)]")}>
      {mode === "full" && (
        <ResizeHandle orientation="horizontal" isDragging={wave.isDragging} ariaLabel="Αλλαγή ύψους κυματομορφών"
          className={cn("absolute inset-x-0 z-30", position === "top" ? "-bottom-1.5" : "-top-1.5")} {...wave.handleProps} />
      )}
      {mode === "full" && (
        // «Διαφανές πάνελ κυματομορφών» only ever affects this screen, which exists only in full mode, where its toggle is visible.
        <div data-deck-screen data-screen-solid={translucent ? undefined : ""} className={cn("relative shrink-0 overflow-hidden rounded-2xl", translucent ? "bg-[var(--cm-wave-bg-translucent)]" : "bg-[var(--cm-wave-bg)]")}>
          {lane("A")}
          {lane("B")}
          {/* Top edge and both top corners: the side panels' frame hairline (the owner, 2026-12-04), so the three boxes under
              the top bar read as one row. The left corners take it too since the lanes' rails stopped running round them:
              the screen's four corners are one frame. Lane B's bottom edge is the facts row's top line. */}
          <span aria-hidden data-deck-screen-top className="pointer-events-none absolute inset-x-0 top-0 z-20 h-4 rounded-t-2xl border-x border-t border-cm-border-hi" />
          {/* The bottom corners: the same hairline follows each arc and thins out along the bottom, where the facts row's
              top line takes over. */}
          <span aria-hidden data-deck-screen-corner className="pointer-events-none absolute inset-x-0 bottom-0 z-20 h-4 rounded-b-2xl border-x border-cm-border-hi" />
          {/* Shared playhead caps (decorative); the line itself is drawn by each lane's canvas and joins through the seam. */}
          <span aria-hidden className="pointer-events-none absolute top-0 z-20 -translate-x-1/2 border-x-[5px] border-t-[6px] border-x-transparent border-t-[var(--cm-playhead)]" style={{ left: `${playheadShare(playhead) * 100}%` }} />
          <span aria-hidden className="pointer-events-none absolute bottom-0 z-20 -translate-x-1/2 border-x-[5px] border-b-[6px] border-x-transparent border-b-[var(--cm-playhead)]" style={{ left: `${playheadShare(playhead) * 100}%` }} />
        </div>
      )}
      <div data-deck-facts-row className="flex min-h-0 flex-1">
        {facts("A")}
        {centre}
        {facts("B")}
      </div>
      {meter && <PhraseMeterStrip />}
      {nextUp && <NextUpStrip />}
    </div>
  );
}
