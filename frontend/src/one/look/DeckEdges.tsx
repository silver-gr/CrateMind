/**
 * The edge of a deck that plays, alight in its colour as in today's design: deck A's along the top of both decks, deck B's along their
 * foot, so that one look says who is heard. The line shivers with the deck's own level. Over the panes and under the words of the bar;
 * it takes no pointer.
 */
import { useEffect, useRef, type CSSProperties } from "react";
import { deckLevelNow } from "../../lib/deckTelemetry";
import type { DeckId } from "../../lib/player";
import { onDeckFrame } from "../decks/frames";
import { useDeckPlaying } from "../decks/playback";
import { useOneLayout } from "../useLayout";
import { useStillWish } from "./Scene";

/** What the line has around the edge for its shiver, how far it runs down both sides, and the way between two of its points. */
const PAD = 14, DOWN = 22, STEP = 6;
/** How far the light may reach around the panes. */
const GLOW = 80;

const spot = (n: number) => { const x = Math.sin(n * 127.1) * 43758.5453; return x - Math.floor(x); };
/** Smooth noise along a line, -1 to 1. */
function noise(x: number): number {
  const at = Math.floor(x), t = x - at, soft = t * t * (3 - 2 * t);
  return (spot(at) * (1 - soft) + spot(at + 1) * soft) * 2 - 1;
}

/** Points along the edge from one side to the other, with the way out of the pane at each. */
export function edgePath(w: number, r: number): { x: number; y: number; nx: number; ny: number }[] {
  const all: { x: number; y: number; nx: number; ny: number }[] = [];
  for (let y = r + DOWN; y > r; y -= STEP) all.push({ x: 0, y, nx: -1, ny: 0 });
  for (let i = 0; i <= 4; i++) { const a = Math.PI * (1 + i / 8); all.push({ x: r + r * Math.cos(a), y: r + r * Math.sin(a), nx: Math.cos(a), ny: Math.sin(a) }); }
  for (let x = r + STEP; x < w - r; x += STEP) all.push({ x, y: 0, nx: 0, ny: -1 });
  const left = all.filter(point => point.x <= r && !(point.nx === 0));
  return [...all, ...left.reverse().map(point => ({ ...point, x: w - point.x, nx: -point.nx }))];
}

export const DeckEdges = () => <><DeckEdge deck="A" /><DeckEdge deck="B" /></>;

function DeckEdge({ deck }: { deck: DeckId }) {
  const { decks, gap } = useOneLayout(), { x, y, w, h } = decks, r = gap === 8 ? 14 : 10;
  const playing = useDeckPlaying(deck), still = useStillWish();
  const canvas = useRef<HTMLCanvasElement>(null), halo = useRef<HTMLDivElement>(null);
  const W = w + 2 * PAD, H = r + DOWN + 2 * PAD, B = deck === "B";

  useEffect(() => {
    const box = canvas.current!, ctx = box.getContext("2d");
    if (!playing || !ctx) return;
    const px = window.devicePixelRatio || 1, path = edgePath(w, r), colour = getComputedStyle(box).color;
    box.width = W * px; box.height = H * px;
    // It comes out of the corners and is whole in between.
    const ends = ctx.createLinearGradient(0, 0, W * px, 0), way = Math.min(.2, 120 / W);
    for (const [at, alpha] of [[0, 0], [way, 1], [1 - way, 1], [1, 0]]) ends.addColorStop(at, `rgb(0 0 0 / ${alpha})`);
    let t = 0, level = 0, skip = false;
    const draw = () => {
      if ((skip = !skip)) return;
      t += .055;
      level += (Math.min(1, deckLevelNow(deck)) - level) * .22;
      const reach = still ? 0 : 1.2 + level * 6.5;
      ctx.setTransform(px, 0, 0, px * (B ? -1 : 1), PAD * px, (B ? H - PAD : PAD) * px);
      ctx.clearRect(-PAD, -PAD, W, H);
      ctx.beginPath();
      path.forEach((point, i) => {
        // Mostly outward: inside stand the names of the track's parts.
        const at = i * .16, off = reach * (.34 + noise(at + t * 2.3) * .5 + noise(at * 2.7 - t * 4.1 + 90) * .26 + noise(at * 7.3 + t * 7.7 + 40) * .14);
        ctx.lineTo(point.x + point.nx * off, point.y + point.ny * off);
      });
      ctx.lineJoin = "round"; ctx.strokeStyle = colour;
      ctx.globalAlpha = .2; ctx.lineWidth = 7; ctx.stroke();
      ctx.globalAlpha = .95; ctx.lineWidth = 2; ctx.stroke();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = "destination-in"; ctx.fillStyle = ends; ctx.fillRect(0, 0, box.width, box.height);
      ctx.globalCompositeOperation = "source-over";
      if (halo.current) halo.current.style.opacity = String(still ? .8 : .62 + level * .38);
    };
    // The first picture at once: a window behind another gets no frame.
    skip = true; draw();
    return still ? undefined : onDeckFrame(deck, draw);
  }, [deck, playing, still, w, r, W, H, B]);

  const lit: CSSProperties = { opacity: playing ? 1 : 0, transition: "opacity 300ms ease" }, colour = `var(--cm-deck-${B ? "b" : "a"})`;
  return (
    <div aria-hidden data-one-edge={deck} className="pointer-events-none fixed z-20" style={{ ...lit, left: x, top: y, width: w, height: h }}>
      {/* An outer shadow paints nothing inside its box, so the decks' own glass takes no tint. Down the sides it fades out. */}
      <div ref={halo} className="absolute will-change-[opacity]" style={{ inset: -GLOW, maskImage: `linear-gradient(to ${B ? "top" : "bottom"}, #000 ${GLOW + 16}px, transparent 58%)` }}>
        <div className="absolute" style={{ inset: GLOW, borderRadius: r, boxShadow: `0 0 52px 5px color-mix(in oklch, ${colour} 58%, transparent)` }} />
      </div>
      <canvas ref={canvas} className="absolute will-change-transform" style={{ color: colour, left: -PAD, width: W, height: H, ...(B ? { bottom: -PAD } : { top: -PAD }) }} />
    </div>
  );
}
