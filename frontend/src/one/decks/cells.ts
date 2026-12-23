/**
 * Where everything of the decks and the mixer stands: whole pixels in, whole pixels out, no DOM. **Every box counts from the
 * corner of the box that holds it**, so a part takes `place(box)` for its style and its children go on inside:
 * `deckCells(g, deck).hands.pads[0]` counts from the row of hands, the row from the strip, the strip from the decks' box.
 * Deck B mirrors deck A about the line between them.
 */
import type { CSSProperties } from "react";
import type { DeckId } from "../../lib/player";
import type { Box, Geometry } from "../layout";

const box = (x: number, y: number, w: number, h: number): Box => ({ x, y, w, h });
export const place = ({ x, y, w, h }: Box): CSSProperties => ({ left: x, top: y, width: w, height: h });

/** Nothing loaded: a deck is half of the window's width. */
export function halfCell(g: Geometry, deck: DeckId): Box {
  const half = Math.floor(g.decks.w / 2);
  return deck === "A" ? box(0, 0, half, g.strip) : box(half, 0, g.decks.w - half, g.strip);
}

export type DeckCells = ReturnType<typeof deckCells>;
export function deckCells(g: Geometry, deck: DeckId) {
  const { big, LC, waveW, ov, band, lane, strip } = g, B = deck === "B", mouse = g.mode === "mouse";
  // From the top: deck A its hands, the whole track, the lane; deck B the other way round.
  const waves = { ...box(LC, B ? 0 : g.hands, waveW, ov + lane),
    track: { ...box(0, B ? lane : 0, waveW, ov), parts: box(0, B ? ov - band : 0, waveW, band), wave: box(0, B ? 0 : band, waveW, ov - band) },
    lane: box(0, B ? 0 : ov, waveW, lane) };
  const title = mouse ? box(0, B ? ov + lane : 0, LC, g.hands) : box(0, waves.track.y, LC, ov);
  return {
    ...box(0, B ? strip : 0, LC + waveW, strip),
    title, waves,
    numbers: numberCells(big, LC, lane - g.seam / 2, B ? g.seam / 2 : strip - lane, B),
    transport: mouse ? transportCells(big, box(0, waves.y + waves.track.y, LC, ov)) : null,
    hands: mouse ? handCells(big, box(LC, title.y, waveW, g.hands)) : null,
  };
}

function numberCells(big: boolean, LC: number, h: number, y: number, B: boolean) {
  const x2 = big ? 192 : 122, x3 = big ? 304 : 196, large = big ? 48 : 30, phrase = big ? 28 : 22, edge = big ? 8 : 2;
  // With a controller there is more room than the lines need: half of it on either side.
  const spare = h > (big ? 126 : 76) ? Math.floor((h - (big ? 112 : 70)) / 2) : 0;
  const y1 = B ? (big ? 2 : 0) + spare : h - large - (big ? 18 : 15) - spare;
  const y2 = B ? (big ? 50 : 29) + spare : h - (big ? 20 : 17) - spare;
  const w1 = big ? 172 : 102, w2 = big ? 104 : 66, w3 = LC - 12 - x3;
  return { ...box(0, y, LC, h),
    time: box(12, y1, w1, large), bpm: box(x2, y1, w2, large), key: box(x3, y1, w3, large),
    elapsed: box(12, y2, w1, 16), pitch: box(x2, y2, w2, 16), note: box(x3, y2, w3, 16),
    phrase: box(12, B ? h - phrase - edge : edge, LC - 24, phrase),
  };
}

function transportCells(big: boolean, holder: Box) {
  const play = big ? 64 : 48, small = big ? 52 : 42, tall = big ? 38 : 30, y = (holder.h - tall) / 2, low = holder.h / 2 - 14;
  const cue = 12 + play + 6, sync = cue + small + 6, down = sync + small + 12, fader = down + 28, w = holder.w - 13 - 28 - fader;
  return { ...holder,
    play: box(12, y, play, tall), cue: box(cue, y, small, tall), sync: box(sync, y, small, tall),
    down: box(down, low, 22, 28), fader: box(fader, low, w, 28), up: box(fader + w + 6, low, 22, 28),
  };
}

/** «Bank» · eight pads · line · ÷2 LOOP ×2 · line · FX, its list, beats, WET. */
function handCells(big: boolean, holder: Box) {
  const gap = big ? 5 : 3, h = big ? 36 : 30, y = (holder.h - h) / 2;
  const [bankW, loopW, listW, wetW] = big ? [92, 66, 156, 92] : [74, 58, 92, 58];
  const padW = Math.floor((holder.w - 16 - bankW - loopW - listW - wetW - 60 - 6 - 2 - 34 - 44 - 15 * gap) / 8);
  let x = 8;
  const next = (w: number, after = gap): Box => { const one = box(x, y, w, h); x += w + after; return one; };
  const line = (): Box => { const one = box(x, holder.h / 2 - 12, 1, 24); x += 1 + gap; return one; };
  return { ...holder,
    bank: next(bankW), pads: Array.from({ length: 8 }, () => next(padW)), loopLine: line(),
    half: next(30, 3), loop: next(loopW, 3), double: next(30), fxLine: line(),
    fx: next(34), list: next(listW), beats: next(44), wet: next(wetW),
  };
}

/** The line between the two decks, as wide as the numbers: `calm` while he mixes, `mix` while the app does. */
export function seamCells(g: Geometry) {
  const { big, LC, seam: h } = g, x2 = big ? 192 : 122, x3 = big ? 304 : 196, now = LC - 108;
  return { ...box(0, g.strip - h / 2, LC, h),
    calm: { ...box(0, 0, LC, h), phrase: box(12, 0, x2 - 16, h), gap: box(x2, 0, x3 - x2 - 2, h), key: box(x3, 0, LC - x3 - 1, h) },
    mix: { ...box(0, 0, LC, h), text: box(12, 0, now - 16, h), now: box(now, 0, 42, h), stop: box(now + 47, 0, 60, h) },
  };
}

/** The mixer beside both strips; with a controller it only shows, and holds a place per deck for the effect. */
export function mixerCells(g: Geometry) {
  const { big, MX, strip } = g, holder = box(g.decks.w - MX, 0, MX, g.decksH);
  if (g.mode === "mouse") {
    const kw = big ? 60 : 48, kh = big ? 66 : 50, top = big ? 14 : 8, fy = big ? 18 : 10, fh = big ? 330 : 238, xy = big ? 366 : 262, xw = big ? 168 : 120;
    const side = (knob: number, meter: number, fader: number) => ({
      /** TRIM, HIGH, MID, LOW, FILTER. */
      knobs: Array.from({ length: 5 }, (_, i) => box(knob, top + i * (kh + (big ? 2 : 0)), kw, kh)), meter: box(meter, fy, 8, fh), fader: box(fader, fy, 28, fh),
    });
    return { mode: "mouse" as const, ...holder,
      A: side(big ? 10 : 4, big ? 78 : 56, big ? 94 : 72), B: side(big ? 202 : 148, big ? 186 : 136, big ? 150 : 100),
      letterA: box(big ? 32 : 20, xy + 6, 8, 20), cross: box((MX - xw) / 2, xy, xw, 32), letterB: box(big ? 232 : 172, xy + 6, 8, 20),
      quantize: box((MX - 84) / 2, xy + (big ? 44 : 34), 84, 24),
    };
  }
  const top = big ? 14 : 8, every = big ? 20 : 14, w = MX - 46;
  const side = (y: number) => ({
    /** TRIM, HIGH, MID, LOW, FILTER, VOL: each a name and a bar. */
    reads: Array.from({ length: 6 }, (_, i) => ({ ...box(34, y + top + i * every, w, 14), name: box(0, 0, 40, 14), bar: box(46, 6, w - 46, 3) })),
    meter: box(14, y + top, 8, big ? 112 : 84),
    effect: box(12, y + (big ? 138 : 96), MX - 24, big ? 26 : 20), amount: box(12, y + (big ? 168 : 117), MX - 24, big ? 16 : 14),
  });
  // Its mark is 3 px wide and as tall as the box; it rides on the line over the seam.
  return { mode: "hands" as const, ...holder, A: side(0), B: side(strip), cross: { ...box(12, strip - 5, MX - 24, 11), line: box(0, 4, MX - 24, 3) } };
}
