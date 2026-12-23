// Every box of the decks and the mixer of «Μία οθόνη» (src/one/decks/cells.ts): whole, inside what holds it, clear of its neighbours.
import { expect, test } from "bun:test";
import { deckCells, halfCell, mixerCells, seamCells } from "../src/one/decks/cells";
import { geometry, type Box, type DecksMode, type Geometry } from "../src/one/layout";

const SIZES = [[2300, 1300], [2301, 1301], [1600, 1000], [1440, 900], [1441, 901], [1280, 720]] as const;
const at = (W: number, H: number, decks: DecksMode) =>
  geometry(W, H, { decks, setOpen: true, fit: true, wide: false, gap: 0, playhead: 1 / 3, hide: [] });
const isBox = (value: unknown): value is Box => typeof value === "object" && value !== null && "w" in value && "h" in value;
/** The boxes that stand in one, by name; those of a list or of a side one by one. */
const inside = (holder: object): [string, Box][] => Object.entries(holder).flatMap(([name, value]): [string, Box][] =>
  isBox(value) ? [[name, value]] : typeof value === "object" && value !== null ? inside(value).map(([one, box]) => [`${name}.${one}`, box]) : []);

/** What is wrong inside a holder, and inside everything it holds. `near`: the lines of the numbers share a pixel or two of air. */
function faults(where: string, holder: Box, near = 0): string[] {
  const held = inside(holder);
  return held.flatMap(([name, box], i) => [
    ...(Object.values({ x: box.x, y: box.y, w: box.w, h: box.h }).every(Number.isInteger) && box.w > 0 && box.h > 0 ? [] : [`${where}.${name} is not whole: ${JSON.stringify(box)}`]),
    ...(box.x >= 0 && box.y >= 0 && box.x + box.w <= holder.w && box.y + box.h <= holder.h ? [] : [`${where}.${name} stands out of ${holder.w} × ${holder.h}: ${JSON.stringify(box)}`]),
    ...held.slice(i + 1).filter(([, other]) => Math.min(box.x + box.w, other.x + other.w) > Math.max(box.x, other.x)
      && Math.min(box.y + box.h, other.y + other.h) - Math.max(box.y, other.y) > near).map(([other]) => `${where}.${name} lies over ${other}`),
    ...faults(`${where}.${name}`, box, name === "numbers" ? 2 : 0),
  ]);
}

test("at every size, with the mouse and with a controller, nothing is half a pixel, sticks out or covers a neighbour", () => {
  const wrong: string[] = [];
  for (const [W, H] of SIZES) for (const mode of ["mouse", "hands"] as const) {
    const g = at(W, H, mode), name = `${W} ${mode}`;
    const A = deckCells(g, "A"), B = deckCells(g, "B"), { calm, mix, ...seam } = seamCells(g), decks = { x: 0, y: 0, w: g.W, h: g.decksH };
    wrong.push(...faults(name, { ...decks, A, B, mixer: mixerCells(g) } as Box), ...faults(name, { ...seam, calm } as Box), ...faults(name, { ...seam, mix } as Box));
    // The line between the decks takes the room between their numbers.
    const foot = A.y + A.numbers.y + A.numbers.h, top = B.y + B.numbers.y;
    if (foot !== seam.y || top !== seam.y + seam.h) wrong.push(`${name}: the line ${seam.y} + ${seam.h} between ${foot} and ${top}`);
  }
  expect(wrong).toEqual([]);
});

test("the drawing's numbers", () => {
  const box = ({ x, y, w, h }: Box) => [x, y, w, h];
  const big = at(2300, 1300, "mouse"), small = at(1440, 900, "mouse"), hands = at(2300, 1300, "hands"), little = at(1440, 900, "hands");
  const strips = (g: Geometry) => (["A", "B"] as const).map(deck => {
    const { title, numbers, waves, transport, hands: row } = deckCells(g, deck);
    return [title, numbers, waves, waves.lane, waves.track, ...(transport ? [transport] : []), ...(row ? [row] : [])].map(one => [one.y, one.h]);
  });
  expect(strips(big)).toEqual([
    [[0, 48], [104, 122], [48, 192], [56, 136], [0, 56], [48, 56], [0, 48]],
    [[192, 48], [14, 122], [0, 192], [0, 136], [136, 56], [136, 56], [192, 48]],
  ]);
  expect(strips(small)).toEqual([
    [[0, 40], [82, 72], [40, 126], [42, 84], [0, 42], [40, 42], [0, 40]],
    [[126, 40], [12, 72], [0, 126], [0, 84], [84, 42], [84, 42], [126, 40]],
  ]);
  expect([strips(hands), strips(little)]).toEqual([
    [[[0, 56], [56, 138], [0, 208], [56, 152], [0, 56]], [[152, 56], [14, 138], [0, 208], [0, 152], [152, 56]]],
    [[[0, 42], [42, 84], [0, 138], [42, 96], [0, 42]], [[96, 42], [12, 84], [0, 138], [0, 96], [96, 42]]],
  ]);
  // Large numbers, second line, phrase.
  expect([big, small, hands, little].map(g => (["A", "B"] as const).map(deck => {
    const { time, elapsed, phrase } = deckCells(g, deck).numbers;
    return [time.y, elapsed.y, phrase.y];
  }))).toEqual([[[56, 102, 8], [2, 50, 86]], [[27, 55, 2], [0, 29, 48]], [[59, 105, 8], [15, 63, 102]], [[32, 60, 2], [7, 36, 60]]]);
  const { transport, hands: row } = deckCells(big, "A");
  expect([transport!.play, transport!.sync, transport!.fader].map(box)).toEqual([[12, 9, 64, 38], [140, 9, 52, 38], [232, 14, 111, 28]]);
  expect([deckCells(small, "A"), deckCells(at(1600, 1000, "mouse"), "B")].map(one => one.transport!.fader.w)).toEqual([51, 83]);
  expect([row!.pads.length, row!.pads[0].w, deckCells(small, "B").hands!.pads[0].w]).toEqual([8, 125, 57]);
  expect([seamCells(big), seamCells(small), seamCells(hands), seamCells(little)].map(box)).toEqual([[0, 226, 384, 28], [0, 154, 288, 24], [0, 194, 384, 28], [0, 126, 288, 24]]);
  expect([big, small].map(g => g.LC + g.ph)).toEqual([932, 605]);
  const mouse = mixerCells(big), read = mixerCells(hands), reads = mixerCells(little);
  if (mouse.mode !== "mouse" || read.mode !== "hands" || reads.mode !== "hands") throw new Error("the wrong mixer");
  expect([mouse.A.knobs[4], mouse.B.knobs[0], mouse.B.meter, mouse.A.fader, mouse.cross, mouse.quantize].map(box))
    .toEqual([[10, 286, 60, 66], [202, 14, 60, 66], [186, 18, 8, 330], [94, 18, 28, 330], [52, 366, 168, 32], [94, 410, 84, 24]]);
  expect([read.A.effect, read.B.effect, reads.A.effect, reads.A.amount].map(box)).toEqual([[12, 138, 128, 26], [12, 346, 128, 26], [12, 96, 100, 20], [12, 117, 100, 14]]);
});

test("nothing loaded: two halves of the window, the odd pixel in the second", () => {
  const g = at(2301, 1301, "slim");
  expect([halfCell(g, "A"), halfCell(g, "B")].map(({ x, y, w, h }) => [x, y, w, h])).toEqual([[0, 0, 1150, 44], [1150, 0, 1151, 44]]);
});
