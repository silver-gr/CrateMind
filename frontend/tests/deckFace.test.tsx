// What a deck's player publishes for «Μία οθόνη» (src/lib/deckFace.ts), and where it does so.
import { afterEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { act } from "react";
import { getDeckFace, publishDeckFace, useDeckFace, type DeckFace } from "../src/lib/deckFace";
import { onePage } from "./onePage";

const at = onePage();
afterEach(() => { publishDeckFace("A", null); publishDeckFace("B", null); });

const slots = [7, null, null, null, null, null, null, null], ghosts: DeckFace["ghosts"] = [];
const face = (over: Partial<DeckFace> = {}): DeckFace => ({
  trackId: 1, time: 0, duration: 300, loading: false, error: null, canSeek: true, canCapture: true, onEngine: true, syncFold: 1,
  loopBeats: 4, looping: false, grid: null, slots, ghosts, ...over,
});

test("equal values keep the old object and tell nobody; one that differs, or a deck that left, does", async () => {
  let renders = 0;
  function Reader() { renders += 1; return <p>{useDeckFace("A", f => f?.time ?? "—")}</p>; }
  await at.render(<Reader />);
  const first = face({ time: 12 });
  await act(async () => publishDeckFace("A", first));
  expect([at.text(), renders]).toEqual(["12", 2]);
  await act(async () => { publishDeckFace("A", face({ time: 12 })); publishDeckFace("B", face({ time: 40 })); });
  expect([getDeckFace("A") === first, renders]).toEqual([true, 2]);
  await act(async () => publishDeckFace("A", null));
  expect([at.text(), getDeckFace("A"), getDeckFace("B")?.time]).toEqual(["—", null, 40]);
});

test("a reader of the pads does not render for the time", async () => {
  let renders = 0;
  function Pads() { renders += 1; return <p>{useDeckFace("A", f => f?.slots)?.[0]}</p>; }
  await at.render(<Pads />);
  for (let time = 0; time < 2; time += 0.25) await act(async () => publishDeckFace("A", face({ time })));
  expect([at.text(), renders]).toEqual(["7", 2]);
});

test("MiniPlayer publishes in a layout effect of every render, before its empty deck returns, and takes the values back as it leaves", () => {
  const source = readFileSync(new URL("../src/components/MiniPlayer.tsx", import.meta.url), "utf8");
  const effect = source.indexOf("publishDeckFace(deck, current && {");
  expect(source.slice(0, effect)).toMatch(/useLayoutEffect\(\(\) => \{\n[^\n]*\n[^\n]*$/);
  expect(source.slice(effect, effect + 700)).toMatch(/\n {4}\}\);\n {2}\}\);\n {2}useLayoutEffect\(\(\) => \(\) => publishDeckFace\(deck, null\), \[deck\]\);/);
  expect(effect).toBeLessThan(source.indexOf("if (!current) {\n    return ("));
});
