import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DeckViewToggles } from "../src/components/layout/DeckViewToggles";
import * as tooltip from "../src/components/ui/tooltip";
import { getDeckSlots, setDeckView } from "../src/lib/deckView";
import * as mixer from "../src/lib/mixer";
import { PlayerProvider } from "../src/lib/player";
import { getPrefs, getPref, setPref } from "../src/lib/prefs";

const tracksLabel = "Ολόκληρα tracks στην κορυφή";
const meterLabel = "Μετρητής φράσεων";
const onTopLabel = "Decks στην κορυφή";
const shortWindowTip = "Μετρητής φράσεων · δεν χωράει σε αυτό το ύψος παραθύρου";
let savedPrefs: ReturnType<typeof getPrefs>;

beforeEach(() => {
  savedPrefs = getPrefs();
  setPref("deckViewLayout", "lanes");
  setPref("phraseMeter", false);
  setPref("decksOnTop", false);
  setDeckView({ meter: false });
});

afterEach(() => {
  setPref("deckViewLayout", savedPrefs.deckViewLayout);
  setPref("phraseMeter", savedPrefs.phraseMeter);
  setPref("decksOnTop", savedPrefs.decksOnTop);
  setDeckView({ meter: false });
});

function render(twoDeck = true, className?: string) {
  const connected = spyOn(mixer, "useMidiConnected").mockReturnValue(twoDeck);
  try {
    return renderToStaticMarkup(<PlayerProvider><DeckViewToggles className={className} /></PlayerProvider>);
  } finally {
    connected.mockRestore();
  }
}

const buttonsIn = (html: string) => html.match(/<button\b[^>]*>/g) ?? [];

test("the group names three toggle buttons and keeps every label when pressed", () => {
  const html = render();
  expect(html).toContain('role="group" aria-label="Προβολή decks"');
  const buttons = buttonsIn(html);
  expect(buttons).toHaveLength(3);
  for (const [index, label] of [tracksLabel, meterLabel, onTopLabel].entries()) {
    expect(buttons[index]).toContain(`aria-label="${label}"`);
    expect(buttons[index]).toContain('aria-pressed="false"');
    expect(buttons[index]).toContain(`data-tip="${label}"`);
    expect(buttons[index]).toContain("size-[28px]");
    expect(buttons[index]).toContain("aria-pressed:bg-cm-cyan/12 aria-pressed:text-cm-cyan");
  }
  setPref("deckViewLayout", "tracks");
  setPref("phraseMeter", true);
  setPref("decksOnTop", true);
  const pressed = buttonsIn(render());
  expect(pressed).toHaveLength(3);
  expect(pressed[0]).toContain(`aria-label="${tracksLabel}" aria-pressed="true"`);
  expect(pressed[1]).toContain(`aria-label="${meterLabel}" aria-pressed="true"`);
  expect(pressed[2]).toContain(`aria-label="${onTopLabel}" aria-pressed="true"`);
});

test("one deck has no group and a width-constrained group uses display none", () => {
  expect(render(false)).toBe("");
  const hidden = render(true, "hidden");
  expect(hidden).toMatch(/role="group"[^>]*class="[^"]*\bhidden\b/);
  expect(hidden).not.toMatch(/role="group"[^>]*class="(?:[^"]* )?flex(?: |")/);
});

test("each button writes its own preference in both directions", () => {
  // Capture the real button callbacks while rendering the real Tip without a browser.
  const tip = spyOn(tooltip, "Tip");
  try {
    function renderPresses() {
      tip.mockClear();
      render();
      expect(tip).toHaveBeenCalledTimes(3);
      return tip.mock.calls.map(([{ children }]) => (children as ReactElement<{ onClick: () => void }>).props.onClick);
    }
    const [showTracks, showMeter, decksUp] = renderPresses();
    showTracks();
    expect(getPref("deckViewLayout")).toBe("tracks");
    expect(getPref("phraseMeter")).toBe(false);
    showMeter();
    expect(getPref("phraseMeter")).toBe(true);
    expect(getPref("deckViewLayout")).toBe("tracks");
    decksUp();
    expect(getPref("decksOnTop")).toBe(true);
    expect(getPref("deckViewLayout")).toBe("tracks");
    expect(getPref("phraseMeter")).toBe(true);
    expect(buttonsIn(render())[2]).toContain(`aria-label="${onTopLabel}" aria-pressed="true"`);

    const [showLanes, hideMeter, decksDown] = renderPresses();
    showLanes();
    expect(getPref("deckViewLayout")).toBe("lanes");
    expect(getPref("phraseMeter")).toBe(true);
    hideMeter();
    expect(getPref("phraseMeter")).toBe(false);
    expect(getPref("deckViewLayout")).toBe("lanes");
    decksDown();
    expect(getPref("decksOnTop")).toBe(false);
    expect(getPref("deckViewLayout")).toBe("lanes");
    expect(getPref("phraseMeter")).toBe(false);
    expect(buttonsIn(render())[2]).toContain(`aria-label="${onTopLabel}" aria-pressed="false"`);
  } finally {
    tip.mockRestore();
  }
});

test("the pressed meter warns only while the panel reports no visible meter", () => {
  const meterButton = () => buttonsIn(render())[1];
  expect(meterButton()).toContain(`data-tip="${meterLabel}"`);
  setPref("phraseMeter", true);
  expect(meterButton()).toContain(`data-tip="${shortWindowTip}"`);
  expect(meterButton()).toContain(`aria-label="${meterLabel}" aria-pressed="true"`);

  const a = getDeckSlots("A"), b = getDeckSlots("B");
  setDeckView({ meter: true });
  expect(meterButton()).toContain(`data-tip="${meterLabel}"`);
  expect(getDeckSlots("A")).toBe(a);
  expect(getDeckSlots("B")).toBe(b);
  setDeckView({ meter: false });
  expect(meterButton()).toContain(`data-tip="${shortWindowTip}"`);
});
