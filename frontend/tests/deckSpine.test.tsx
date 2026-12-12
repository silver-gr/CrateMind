import { afterEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import DeckViewSlot from "../src/components/DeckViewSlot";
import { DEFAULT_PREFS, setPref } from "../src/lib/prefs";

const meter = "Μετρητής φράσεων";
const nextUp = "Προτάσεις επόμενου track στα decks";
const fold = "Απόκρυψη κυματομορφών";
const noRoom = " · δεν χωράει σε αυτό το ύψος παραθύρου";

function renderPanel(innerHeight: number) {
  const saved = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: { innerHeight } });
  try {
    return renderToStaticMarkup(<DeckViewSlot dockHeight={262} onHeight={() => {}} position="top" />);
  } finally {
    if (saved) Object.defineProperty(globalThis, "window", saved);
    else Reflect.deleteProperty(globalThis, "window");
  }
}

const buttons = (html: string) => html.slice(html.indexOf("data-deck-spine"), html.indexOf('data-deck-facts="B"'))
  .match(/<button[^>]*>/g) ?? [];
const button = (html: string, label: string) => buttons(html).find(tag => tag.includes(`aria-label="${label}"`)) ?? "";

afterEach(() => {
  for (const key of ["overviewBlocks", "phraseMeter", "deckNextUp", "deckViewCollapsed"] as const) {
    setPref(key, DEFAULT_PREFS[key]);
  }
});

describe("the facts centre controls", () => {
  test("full mode has two corner buttons and five controls in order, with the two strips off by default", () => {
    const html = renderPanel(1050);
    const [q, menu, transparent, grid, chevron, phrase, next] = buttons(html);
    expect(buttons(html)).toHaveLength(7);
    expect(q).toContain("data-quantize");
    expect(menu).toContain('aria-label="Ρυθμίσεις κυματομορφών"');
    expect(transparent).toContain('aria-label="Διαφανές πάνελ κυματομορφών"');
    expect(grid).toContain('aria-label="Έντονο beatgrid"');
    expect(chevron).toContain(`aria-label="${fold}"`);
    for (const [tag, label] of [[phrase, meter], [next, nextUp]]) {
      expect(tag).toContain(`aria-label="${label}"`);
      expect(tag).toContain('aria-pressed="false"');
      expect(tag).toContain(`data-tip="${label}"`);
    }
    expect(html).not.toContain("data-phrase-meter");
    expect(html).not.toContain("data-next-up");
  });

  test("headers keep Q, the chevron and the two strip toggles, while compact shows the facts alone", () => {
    setPref("deckViewCollapsed", true);
    const html = renderPanel(1050);
    expect(buttons(html)).toHaveLength(4);
    expect(buttons(html)[0]).toContain("data-quantize");
    expect(button(html, "Εμφάνιση κυματομορφών")).toContain('aria-expanded="false"');
    expect(button(html, meter)).toContain('aria-pressed="false"');
    expect(button(html, nextUp)).toContain('aria-pressed="false"');
    expect(buttons(renderPanel(580))).toHaveLength(0);
  });

  for (const blocks of [true, false]) {
    test(`the next-up tooltip accounts for the meter's height with phrase blocks ${blocks ? "on" : "off"}`, () => {
      setPref("overviewBlocks", blocks);
      setPref("phraseMeter", true);
      setPref("deckNextUp", true);
      const base = blocks ? 884 : 862;
      const neither = renderPanel(base + 45);
      const meterOnly = renderPanel(base + 52);

      for (const [html, meterFits] of [[neither, false], [meterOnly, true]] as const) {
        expect(html.includes("data-phrase-meter")).toBe(meterFits);
        expect(html).not.toContain("data-next-up");
        expect(button(html, meter)).toContain('aria-pressed="true"');
        expect(button(html, meter)).toContain(`data-tip="${meter}${meterFits ? "" : noRoom}"`);
        expect(button(html, nextUp)).toContain('aria-pressed="true"');
        expect(button(html, nextUp)).toContain(`data-tip="${nextUp}${noRoom}"`);
      }
    });
  }
});
