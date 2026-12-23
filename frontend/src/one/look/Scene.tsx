/**
 * What lies behind the see-through screen: the ground each surface keeps over the desktop, one calm background of the app, and the
 * emblem. The panes lie over all of it, flat: nothing here or there blurs but what is open (look.css).
 */
import { memo, useEffect, useMemo, useState, type CSSProperties } from "react";
import { GuardedRenderer, QuietBackground, StaticBackground } from "../../components/layout/SoftAuroraBackground";
import { LitMark } from "../../components/layout/PageMark";
import { useMusicStage } from "../../lib/backgroundMusic";
import { useDeckFace } from "../../lib/deckFace";
import { blockSpot, spotText } from "../../lib/phraseBlocks";
import { usePlayer, type DeckId } from "../../lib/player";
import { usePref } from "../../lib/prefs";
import { partColour } from "../../lib/sectionSpans";
import type { SectionKind } from "../../lib/trackStructure";
import type { Track } from "../../lib/types";
import { useVisualsOpen } from "../../lib/visuals";
import { useDeckPlaying, useShown } from "../decks/playback";
import type { Box } from "../layout";
import { useReference } from "../list/fit";
import { useOneLayout } from "../useLayout";
import { isQuietScene, moodOf, type OneLook } from "./levels";
import { useListUsed } from "./useLook";

export const Scene = memo(function Scene({ scene, move, mark, music, desktop }: Pick<OneLook, "scene" | "move" | "mark" | "music"> & { desktop: boolean }) {
  const g = useOneLayout();
  const size = Math.min(488, Math.round((g.H - g.list.y) * .62));
  return (
    <div aria-hidden data-one-scene className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
      {desktop && <Grounds />}
      <Backdrop scene={scene} move={move} music={music} />
      {/* Cut a little by the window's corner, in whole pixels, as behind today's pages. */}
      {mark && size > 200 && <div className="absolute grid" style={{ width: size, height: size, right: -Math.round(size * .14), bottom: -Math.round(size * .16) }}><LitMark /></div>}
    </div>
  );
});

const at = ({ x, y, w, h }: Box): CSSProperties => ({ left: x, top: y, width: w, height: h });
const ground = (of: string): CSSProperties => ({ background: `oklch(.17 .008 var(--cm-surface-h, 274) / var(--one-fill-${of}))` });

/** Where the rows end the scene begins: what is left of the list keeps as little as its head. */
function Grounds() {
  const { W, title, decks, list, set, head, cols, body } = useOneLayout(), rows = Math.min(body, useListUsed());
  return <>
    <div className="absolute" style={{ ...at({ x: 0, y: 0, w: W, h: title }), ...ground("title") }} />
    <div className="one-pane absolute" style={{ ...at(decks), ...ground("deck") }} />
    <div className="one-pane absolute overflow-hidden" style={at(list)}>
      <div style={{ height: head + cols, ...ground("head") }} />
      <div style={{ height: rows, ...ground("list") }} />
      <div style={{ height: body - rows, ...ground("head") }} />
    </div>
    {set && <div className="one-pane absolute" style={{ ...at(set), ...ground("list") }} />}
  </>;
}

/** The system's wish or the app's own. */
export function useStillWish(): boolean {
  const [own] = usePref("reduceMotion");
  const [system, setSystem] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)"), read = () => setSystem(media.matches);
    media.addEventListener("change", read);
    return () => media.removeEventListener("change", read);
  }, []);
  return own || system;
}

/** Today's background and its strength (Backgrounds.css), without its ground. Still, Threads and Scanner stand at their picture; the
 *  others, which have no such rest, show their still one. */
function Backdrop({ scene, move, music }: Pick<OneLook, "scene" | "move" | "music">) {
  const never = useStillWish() || move === "never", silent = useMusicStage(move === "playing") === "off", covered = useVisualsOpen();
  // What must not move follows no music either. In silence it still sinks to its rest.
  const still = never || silent, follows = music && !never, rests = scene === "threads" || scene === "scanner";
  const [part, setPart] = useState<SectionKind | null>(null);
  const { swell, light } = moodOf(part), mood = useMemo(() => (follows ? { ink: part && partColour(part, "dark"), swell } : undefined), [follows, part, swell]);
  const { slots } = usePlayer(), ref = useReference(), track = ref && slots[ref.deck].track;
  return (
    <div className="cm-background" data-background={scene} style={{ position: "absolute", background: "none", ...(follows && { opacity: light, transition: "opacity 1.6s ease" }) }}>
      {follows && ref && track && <Ear key={ref.deck} deck={ref.deck} track={track} tell={setPart} />}
      {isQuietScene(scene) ? <QuietBackground drift={scene === "quiet-drift" && !still} paused={covered} />
        // «Οπτικά» lies over the whole window: no second picture is drawn under it.
        : covered || (still && !rests) ? <StaticBackground reason={covered ? "visuals" : "still"} />
          : <GuardedRenderer key={scene} background={scene} light={false} still={still} mood={mood} />}
    </div>
  );
}

/** The part that is heard, on the deck the whole screen counts from (list/fit.ts); null while it stands. It draws nothing. */
function Ear({ deck, track, tell }: { deck: DeckId; track: Track; tell(part: SectionKind | null): void }) {
  const playing = useDeckPlaying(deck), { blocks } = useShown(deck, track);
  const kind = useDeckFace(deck, face => (blocks?.blocks.length && face?.trackId === track.id ? spotText(blockSpot(blocks, face.time))?.kind ?? null : null));
  const part = playing ? kind : null;
  useEffect(() => { tell(part); }, [part, tell]);
  useEffect(() => () => tell(null), [tell]);
  return null;
}
