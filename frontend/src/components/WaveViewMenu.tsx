import { useId, useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { Tip } from "./ui/tooltip";
import { ChoiceSwitch } from "./ui/ChoiceSwitch";
import { Slider } from "./ui/slider";
import { Button } from "./ui/button";
import { Switch } from "./ui/switch";
import { RotateCcw, SlidersHorizontal } from "../lib/icons";
import { usePref } from "../lib/prefs";
import { clampZoom, sliderToZoom, zoomText, zoomToSlider, ZOOM_DEFAULT_BARS } from "../lib/deckScroll";
import { SECTION_COLOURS_HELP, SECTION_COLOURS_LABEL } from "../lib/sectionSpans";
import { cn } from "../lib/cn";

type PlayheadPlace = "center" | "third" | "quarter";
const PLAYHEAD_PLACES = [
  { value: "center" as const, label: "Κέντρο" },
  { value: "third" as const, label: "Στο 1/3" },
  { value: "quarter" as const, label: "Στο 1/4" },
];

/**
 * «Ρυθμίσεις κυματομορφών»: the third small button of the facts row's centre cell (mode "full" only), a popover with the
 * lanes' view options. Both decks' lanes read the same preferences. It always opens downwards: the facts row is under
 * the lanes in both panel positions, so the popover opens away from them.
 */
export function WaveViewMenu({ tipSide, buttonClass }: { tipSide: "top" | "bottom"; buttonClass: string }) {
  const [open, setOpen] = useState(false);
  const [zoomBars, setZoomBars] = usePref("waveformZoomBars");
  const [playheadPref, setPlayhead] = usePref("waveformPlayhead");
  const [sections, setSections] = usePref("waveformSections");
  const id = useId();
  const playhead: PlayheadPlace = playheadPref === "third" || playheadPref === "quarter" ? playheadPref : "center";
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tip text="Ρυθμίσεις κυματομορφών" side={tipSide} off={open}>
        <PopoverTrigger asChild>
          <button type="button" aria-label="Ρυθμίσεις κυματομορφών" className={cn(buttonClass, "text-cm-muted aria-expanded:bg-cm-cyan/18 aria-expanded:text-cm-cyan")}>
            <SlidersHorizontal className="size-3" aria-hidden="true" />
          </button>
        </PopoverTrigger>
      </Tip>
      <PopoverContent side="bottom" align="center" collisionPadding={8} className="w-72 max-w-[calc(100vw-1rem)] space-y-3">
        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between gap-2">
            <span className="micro-caption text-cm-faint">Ζουμ</span>
            <span className="font-mono text-2xs tabular-nums text-cm-text">{zoomText(zoomBars)}</span>
          </div>
          <Slider min={0} max={1} step={0.005} value={[zoomToSlider(zoomBars)]} onValueChange={([s]) => setZoomBars(sliderToZoom(s))}
            aria-label="Ζουμ κυματομορφών" aria-valuetext={zoomText(zoomBars)} />
          <div className="flex items-start justify-between gap-2">
            <p className="text-2xs text-cm-muted">Και με τη ροδέλα ή με τσίμπημα στο trackpad, πάνω στις κυματομορφές. Ισχύει και για τα δύο decks.</p>
            <Button type="button" size="xs" variant="ghost" disabled={clampZoom(zoomBars) === ZOOM_DEFAULT_BARS} onClick={() => setZoomBars(ZOOM_DEFAULT_BARS)}><RotateCcw aria-hidden />Επαναφορά</Button>
          </div>
        </div>
        <div className="space-y-1.5">
          <div className="micro-caption text-cm-faint">Θέση playhead</div>
          <ChoiceSwitch size="xs" ariaLabel="Θέση playhead" value={playhead} onChange={setPlayhead} options={PLAYHEAD_PLACES} />
          <p className="text-2xs text-cm-muted">Πιο αριστερά βλέπεις περισσότερα από όσα έρχονται.</p>
        </div>
        {/* The switch and its label on one centred row, the help under the label (the owner, 2026-12-10: the switch sat
            about 3 px above the label's line). */}
        <div>
          <div className="flex items-center gap-2.5">
            <Switch id={id} size="sm" checked={sections} onCheckedChange={setSections} aria-label={SECTION_COLOURS_LABEL} />
            <label htmlFor={id} className="min-w-0 cursor-pointer text-ui leading-5 font-medium text-cm-text">{SECTION_COLOURS_LABEL}</label>
          </div>
          <p className="mt-0.5 pl-[34px] text-2xs text-cm-muted">{SECTION_COLOURS_HELP}</p>
        </div>
      </PopoverContent>
    </Popover>
  );
}
