import type { CSSProperties } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";
import { cn } from "../lib/cn";
import type { DeckId } from "../lib/player";
import { usePref } from "../lib/prefs";
import { tickClick } from "../lib/preTrigger";
import { preAlign, queueJump, usePreTrigger } from "../lib/preTriggerStore";
import { isMacPlatform } from "../lib/settingsWindow";
import { formatClock, mixPoints, STRUCTURE_SURE } from "../lib/trackStructure";
import { useTrackStructure } from "../lib/trackStructureStore";
import { mixPointSection, SECTION_COLOR, sectionSpans, type SectionSpan } from "../lib/sectionSpans";

/**
 * The track's parts as a 4 px strip along the bottom of a deck's mini waveform, each in its colour («Επισήμανση μερών», drawn
 * only with «Συχνότητες» and the block row off: DeckHeader's `strip`): full height where the bass plays, half where it does
 * not, fainter for an unsure structure. It takes no pointer.
 */
export function SectionStripView({ spans, duration, unsure }: { spans: readonly SectionSpan[]; duration: number; unsure: boolean }) {
  return (
    <div data-section-strip aria-hidden className={cn("pointer-events-none absolute inset-x-0 bottom-0 h-1", unsure && "opacity-45")}>
      {spans.map((s, i) => (
        <span key={i} data-section-kind={s.kind} className="absolute bottom-0"
          style={{ left: `${s.start_s / duration * 100}%`, width: `${(s.end_s - s.start_s) / duration * 100}%`, height: s.bass ? "100%" : "50%", backgroundColor: SECTION_COLOR[s.kind] }} />
      ))}
    </div>
  );
}

/** The strip for a track's measured structure; nothing without one or without a duration. */
export function SectionStrip({ trackId, duration }: { trackId: number; duration: number }) {
  const structure = useTrackStructure(trackId);
  if (!structure || !(Number.isFinite(duration) && duration > 0)) return null;
  return <SectionStripView spans={sectionSpans(structure.sections, duration)} duration={duration} unsure={structure.quality < STRUCTURE_SURE} />;
}

/**
 * The track's mix points along a deck's mini waveform: a small tick on its bottom edge where the bass comes in (bright)
 * or stops (dim). The cue flags keep the top edge. Hover names the point and how long what starts there lasts; a click
 * moves the deck there. Nothing is drawn for a track without a measured structure. `coloured` (the parts' colours on):
 * the ticks stand on the parts' strip, in the colour of the part that starts there. With `deck` and «Ενέργειες στο τέλος
 * του μέρους» on, Shift + click queues the jump for the end of the playing part and ⌘ + click (Ctrl elsewhere) starts a
 * paused deck from the point together with the other deck's next part; a queued point pulses cyan. A Mac Control-click is
 * the deck menu's and never seeks.
 */
export function StructureMarkers({ deck, trackId, duration, canSeek, onSeek, coloured = false }: {
  deck?: DeckId;
  trackId: number;
  duration: number;
  canSeek: boolean;
  onSeek: (seconds: number) => void;
  coloured?: boolean;
}) {
  const structure = useTrackStructure(trackId);
  const [on] = usePref("preTrigger");
  const queued = usePreTrigger(deck ?? null);
  if (!structure || !Number.isFinite(duration) || duration <= 0) return null;
  return (
    <div className="pointer-events-none absolute inset-0">
      {mixPoints(structure.sections).map(point => {
        const pct = Math.min(100, Math.max(0, (point.time_s / duration) * 100));
        const bassIn = point.kind === "first-bass" || point.kind === "return";
        const clock = formatClock(point.time_s);
        const pending = queued.items.some(i => i.source === point.time_s);
        return (
          <Tooltip key={`${point.kind}-${point.time_s}`} delayDuration={120}>
            <TooltipTrigger asChild>
              <button type="button" data-structure-marker={point.kind} data-pending={pending ? "" : undefined} disabled={!canSeek} aria-label={`${point.label} ${clock}, ${point.detail}`}
                className={coloured ? "group/mark pointer-events-auto absolute bottom-1 z-30 -ml-[7px] flex h-2.5 w-3.5 cursor-pointer items-end justify-center outline-none focus-visible:ring-2 focus-visible:ring-cm-cyan/60 disabled:cursor-default"
                  : "group/mark pointer-events-auto absolute bottom-0 z-30 -ml-[7px] flex h-3.5 w-3.5 cursor-pointer items-end justify-center outline-none focus-visible:ring-2 focus-visible:ring-cm-cyan/60 disabled:cursor-default"}
                style={{ left: `clamp(7px, ${pct}%, calc(100% - 7px))` }}
                onPointerDown={event => event.stopPropagation()}
                onClick={event => {
                  event.stopPropagation();
                  if (event.detail > 0) event.currentTarget.blur();   // a mouse click must not keep focus: Space stays the transport toggle
                  const what = tickClick(event, isMacPlatform(), on && deck != null);
                  if (what === "menu") return;                       // the Mac's right-click is the deck menu's, never a seek
                  if (what === "queue") { queueJump(deck!, { time: point.time_s, label: `${point.label} ${clock}`, source: point.time_s }); return; }
                  if (what === "align") { preAlign(deck!, point.time_s, point.label); return; }
                  onSeek(point.time_s);
                }}
                onKeyDown={event => event.stopPropagation()}
                onKeyUp={event => event.stopPropagation()}>
                <span aria-hidden className={cn("h-[5px] w-[6px] transition-colors duration-150 [clip-path:polygon(50%_0,100%_100%,0_100%)] group-hover/mark:bg-cm-text group-focus-visible/mark:bg-cm-text",
                  pending ? "bg-cm-cyan motion-safe:animate-pulse" : coloured ? "bg-[var(--tick)]" : bassIn ? "bg-cm-text/80" : "bg-cm-text/35")}
                  style={coloured ? { "--tick": SECTION_COLOR[mixPointSection(point, structure.sections)] } as CSSProperties : undefined} />
              </button>
            </TooltipTrigger>
            <TooltipContent side="top" className="text-left">
              <span className="font-medium">{point.label} · <span className="font-mono tabular-nums">{clock}</span></span>
              <span className="block text-cm-muted">{point.detail}</span>
              {on && deck && <span className="block text-cm-faint">Shift + κλικ: πήγαινε εδώ στο τέλος του μέρους · {isMacPlatform() ? "⌘" : "Ctrl"} + κλικ σε deck σε παύση: ξεκίνα από εδώ μαζί με το επόμενο μέρος του άλλου deck</span>}
            </TooltipContent>
          </Tooltip>
        );
      })}
    </div>
  );
}
