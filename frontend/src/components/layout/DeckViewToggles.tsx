import { cn } from "../../lib/cn";
import { useDeckViewMeter } from "../../lib/deckView";
import { LayoutNavbar, Ruler, Timeline, type AppIcon } from "../../lib/icons";
import { PHRASE_METER_LABEL } from "../../lib/phraseMeter";
import { useTwoDeck } from "../../lib/player";
import { usePref } from "../../lib/prefs";
import { Tip } from "../ui/tooltip";
import { barIcon } from "./AppearanceControls";
import { BarIcon, useIconPlay } from "./BarIcons";

function DeckViewToggle({ label, tip = label, pressed, icon, onToggle }: {
  label: string;
  tip?: string;
  pressed: boolean;
  icon: AppIcon;
  onToggle: () => void;
}) {
  const glyph = useIconPlay();
  return (
    <Tip side="bottom" text={tip}>
      <button type="button" aria-label={label} aria-pressed={pressed} {...glyph.hover}
        onClick={() => { glyph.play(); onToggle(); }}
        className={cn(barIcon, "aria-pressed:bg-cm-cyan/12 aria-pressed:text-cm-cyan")}>
        <BarIcon ref={glyph.icon} icon={icon} />
      </button>
    </Tip>
  );
}

export function DeckViewToggles({ className }: { className?: string }) {
  const twoDeck = useTwoDeck();
  const [layout, setLayout] = usePref("deckViewLayout");
  const [meterOn, setMeter] = usePref("phraseMeter");
  const meterShown = useDeckViewMeter();
  const [decksOnTop, setDecksOnTop] = usePref("decksOnTop");
  if (!twoDeck) return null;
  const tracks = layout === "tracks";
  const meterTip = meterOn && !meterShown
    ? `${PHRASE_METER_LABEL} · δεν χωράει σε αυτό το ύψος παραθύρου`
    : PHRASE_METER_LABEL;
  return (
    <div role="group" aria-label="Προβολή decks" className={cn("flex shrink-0 items-center gap-1.5", className)}>
      <DeckViewToggle label="Ολόκληρα tracks στην κορυφή" pressed={tracks} icon={Timeline}
        onToggle={() => setLayout(tracks ? "lanes" : "tracks")} />
      <DeckViewToggle label={PHRASE_METER_LABEL} tip={meterTip} pressed={meterOn} icon={Ruler}
        onToggle={() => setMeter(!meterOn)} />
      <DeckViewToggle label="Decks στην κορυφή" pressed={decksOnTop} icon={LayoutNavbar}
        onToggle={() => setDecksOnTop(!decksOnTop)} />
    </div>
  );
}
