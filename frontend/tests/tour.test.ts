import { beforeEach, describe, expect, test } from "bun:test";
import { getPref, resetPrefs, setPref } from "../src/lib/prefs";
import {
  blocked, candidate, COOLDOWN_MS, endedRun, FRESH_TOUR_STATE, initialTourState, initTour, isTextEntry, LAUNCH_QUIET_MS,
  listTips, markSeen, newRun, onTourWalkRequest, onWhatsNewRequest, openWhatsNew, readTourState, relevant, REST_MS,
  RUN_CAP, SAME_SCREEN_MS, screenOf, shownRun, startTourWalk, stepPacing, TOUR_ID, tourHref, updateTourState, walkIds,
  TOUR_ORDER, WHATS_NEW_TITLE, whatsNewTitle, type TourBlockers, type TourFacts, type TourState, type TourTip,
} from "../src/lib/tour";
import { placeBubble } from "../src/lib/tourDom";

// Fixture tips (never TOUR_TIPS): two Library tips, a decks tip, a DJ-only and a desktop-only one, a window-only one.
const tip = (over: Partial<TourTip> & { id: string }): TourTip => ({
  group: "library", title: "Τίτλος", body: "Κείμενο.", ambient: true, where: { path: "/library" }, show: { kind: "stay" }, ...over,
});
const TIPS: TourTip[] = [
  tip({ id: "lib-a" }),
  tip({ id: "lib-b", where: { path: "/library", view: "table" } }),
  tip({ id: "dj", profile: "dj", where: { path: "/sets" }, group: "sets" }),
  tip({ id: "desk", desktop: true, where: { path: "/library" }, group: "gig" }),
  tip({ id: "deck", area: "decks", where: undefined, group: "decks", when: f => f.loaded.A }),
  tip({ id: "window", ambient: false, where: undefined, group: "decks", show: undefined }),
  tip({ id: "deck-2", area: "decks", where: undefined, group: "decks" }),
];

const facts = (over: Partial<TourFacts> = {}): TourFacts => ({
  path: "/library", view: "table", profile: "dj", desktop: true, twoDeck: true,
  loaded: { A: true, B: false }, playing: { A: false, B: false }, recorded: false,
  prefs: { phraseMeter: false, mixPointHelper: false, preTrigger: false, deckNextUp: false, purePlay: false, filterFxA: "none", filterFxB: "none" },
  has: () => true, ...over,
});
const state = (over: Partial<TourState> = {}): TourState => ({ tour: TOUR_ID, hints: true, card: "done", seen: [], ...over });
const NONE: TourBlockers = {
  setup: false, card: false, surface: false, window: false, asking: false, mix: false, recording: false, visuals: false,
  bothPlaying: false, typing: false, hidden: false,
};

beforeEach(() => resetPrefs());

describe("state", () => {
  test("readTourState refuses garbage and cleans the seen list", () => {
    for (const raw of [null, undefined, 3, "x", [], {}, { tour: "1.0" }, { tour: "1.0", hints: "yes", card: "done", seen: [] },
      { tour: "1.0", hints: true, card: "later", seen: [] }, { tour: "1.0", hints: true, card: "done", seen: "a" },
      { tour: "", hints: true, card: "done", seen: [] }]) {
      expect(readTourState(raw)).toBeNull();
    }
    expect(readTourState({ tour: "1.0", hints: false, card: "pending", seen: ["a", 2, null, "b", "a"] }))
      .toEqual({ tour: "1.0", hints: false, card: "pending", seen: ["a", "b"] });
  });

  test("initialTourState: the tours come in order, the next one only once the last one's card was answered (2026-12-17)", () => {
    // 1.3 has no tour of its own: the 1.4 tour holds both (the owner, 2026-12-28).
    expect(TOUR_ORDER).toEqual(["1.0", "1.1", "1.2", "1.4"]);
    expect(TOUR_ID).toBe("1.4");
    // On the newest tour: nothing to do.
    expect(initialTourState(state({ tour: "1.4", seen: ["x"] }), true)).toBeNull();
    expect(initialTourState(state({ tour: "1.4", card: "pending" }), true)).toBeNull();
    // 1.2's card answered: the card of 1.3 and 1.4 is offered; still waiting: 1.2 goes on.
    expect(initialTourState(state({ tour: "1.2", hints: true, card: "done", seen: ["z"] }), true))
      .toEqual({ tour: "1.4", hints: true, card: "pending", seen: ["z"] });
    expect(initialTourState(state({ tour: "1.2", card: "pending" }), true)).toBeNull();
    // 1.1's card answered: 1.2's is offered (2026-12-20); still waiting: 1.1 goes on.
    expect(initialTourState(state({ tour: "1.1", hints: true, card: "done", seen: ["y"] }), true))
      .toEqual({ tour: "1.2", hints: true, card: "pending", seen: ["y"] });
    expect(initialTourState(state({ tour: "1.1", card: "pending" }), true)).toBeNull();
    // 1.0's card answered: 1.1's card is offered, with the switch and the tips seen kept.
    expect(initialTourState(state({ tour: "1.0", hints: false, card: "done", seen: ["x"] }), true))
      .toEqual({ tour: "1.1", hints: false, card: "pending", seen: ["x"] });
    // 1.0's card still waiting: 1.0 goes on, 1.1 waits for the next launch after it.
    expect(initialTourState(state({ tour: "1.0", card: "pending" }), true)).toBeNull();
    // A tour this build does not know starts over at the first one; an updated install with none does too.
    expect(initialTourState(state({ tour: "0.9", hints: false, seen: ["x"] }), true))
      .toEqual({ tour: "1.0", hints: false, card: "pending", seen: ["x"] });
    expect(initialTourState(null, true)).toEqual({ tour: "1.0", hints: true, card: "pending", seen: [] });
    expect(initialTourState(null, false)).toBeNull();
    expect(FRESH_TOUR_STATE).toEqual({ tour: TOUR_ID, hints: false, card: "done", seen: [] });
    expect(WHATS_NEW_TITLE).toBe("Τι νέο στις 1.3 και 1.4");
    expect(whatsNewTitle("1.0")).toBe("Τι νέο στην 1.0");
  });

  test("initTour stores nothing on a fresh install, offers 1.0 to an updated one, and 1.1 at the launch after its card", () => {
    setPref("profileChosen", false);
    initTour();
    expect(getPref("whatsNew")).toBeNull();
    setPref("profileChosen", true);
    initTour();
    expect(getPref("whatsNew")).toEqual({ tour: "1.0", hints: true, card: "pending", seen: [] });
    initTour();
    expect(getPref("whatsNew")?.tour).toBe("1.0");
    updateTourState(s => ({ ...markSeen(s, ["analysis"]), card: "done" }));
    initTour();
    expect(getPref("whatsNew")).toEqual({ tour: "1.1", hints: true, card: "pending", seen: ["analysis"] });
    initTour();
    expect(getPref("whatsNew")?.card).toBe("pending");
  });

  test("updateTourState: two writes in a row both land; null and an unchanged state store nothing", () => {
    updateTourState(s => ({ ...s, hints: false }));
    expect(getPref("whatsNew")).toBeNull();
    setPref("whatsNew", state());
    updateTourState(s => markSeen(s, ["a"]));
    updateTourState(s => ({ ...s, hints: false }));
    expect(getPref("whatsNew")).toEqual(state({ seen: ["a"], hints: false }));
    const before = getPref("whatsNew");
    updateTourState(s => s);
    expect(getPref("whatsNew")).toBe(before);
  });

  test("markSeen keeps the same object when nothing is new", () => {
    const s = state({ seen: ["a"] });
    expect(markSeen(s, ["a"])).toBe(s);
    expect(markSeen(s, ["b", "a", "b"]).seen).toEqual(["a", "b"]);
  });
});

describe("relevance", () => {
  test("profile, desktop, path and view", () => {
    const [libA, libB, dj, desk] = TIPS;
    expect(relevant(libA, facts(), true)).toBe(true);
    expect(relevant(libA, facts({ path: "/sets" }), true)).toBe(false);
    expect(relevant(libB, facts({ view: "energy" }), true)).toBe(false);
    expect(relevant(dj, facts({ path: "/sets", profile: "therapy" }), true)).toBe(false);
    expect(relevant(dj, facts({ path: "/sets" }), true)).toBe(true);
    expect(relevant(desk, facts({ path: "/library", desktop: false }), true)).toBe(false);
    expect(relevant(desk, facts({ path: "/library" }), true)).toBe(true);
    expect(relevant(TIPS[5], facts(), true)).toBe(false); // window only
  });

  test("an anchor that is needed and absent", () => {
    const anchored = tip({ id: "a", anchor: { selector: "[data-x]", file: "f", text: "t" } });
    expect(relevant(anchored, facts({ has: () => false }), true)).toBe(false);
    expect(relevant(anchored, facts({ has: s => s === "[data-x]" }), true)).toBe(true);
    expect(relevant({ ...anchored, needsAnchor: false }, facts({ has: () => false }), true)).toBe(true);
  });

  test("when, and the deck rule: refused while a deck plays only before it shows", () => {
    const deck = TIPS[4];
    expect(relevant(deck, facts(), true)).toBe(true);
    expect(relevant(deck, facts({ loaded: { A: false, B: true } }), true)).toBe(false);
    expect(relevant(deck, facts({ twoDeck: false }), true)).toBe(false);
    expect(relevant(deck, facts({ playing: { A: false, B: true } }), true)).toBe(false);
    expect(relevant(deck, facts({ playing: { A: false, B: true } }), false)).toBe(true);
    expect(relevant(deck, facts({ path: "/sets" }), true)).toBe(true);
  });

  test("candidate: registry order, seen skipped, a recent screen skipped for another screen's tip", () => {
    const now = 1_000_000;
    const run = newRun(0);
    expect(candidate(TIPS, state(), run, facts(), now)?.id).toBe("lib-a");
    expect(candidate(TIPS, state({ seen: ["lib-a"] }), run, facts(), now)?.id).toBe("lib-b");
    const recent = { ...run, byScreen: { "/library": now - SAME_SCREEN_MS + 1 } };
    expect(candidate(TIPS, state(), recent, facts(), now)?.id).toBe("deck");
    const old = { ...run, byScreen: { "/library": now - SAME_SCREEN_MS } };
    expect(candidate(TIPS, state(), old, facts(), now)?.id).toBe("lib-a");
    expect(screenOf(TIPS[4])).toBe("decks");
    expect(screenOf(tip({ id: "x", where: undefined }))).toBe("any");
  });
});

describe("pacing", () => {
  const t = TIPS[0];
  const other = TIPS[1];
  const awake = LAUNCH_QUIET_MS;

  test("nothing before the launch quiet", () => {
    let run = newRun(0);
    for (let now = 0; now < LAUNCH_QUIET_MS; now += 2_000) {
      const step = stepPacing(run, t, false, now);
      expect(step.show).toBe(false);
      expect(step.run.pending).toBeNull();
      run = step.run;
    }
  });

  test("the rest: shows at REST_MS; a blocker or another candidate starts it over", () => {
    let run = stepPacing(newRun(0), t, false, awake).run;
    expect(run.pending).toEqual({ id: t.id, since: awake });
    expect(stepPacing(run, t, false, awake + REST_MS - 1).show).toBe(false);
    expect(stepPacing(run, t, false, awake + REST_MS).show).toBe(true);
    const reset = stepPacing(run, t, true, awake + 3_000);
    expect(reset.run.pending).toBeNull();
    expect(reset.show).toBe(false);
    const swapped = stepPacing(run, other, false, awake + REST_MS);
    expect(swapped.show).toBe(false);
    expect(swapped.run.pending).toEqual({ id: other.id, since: awake + REST_MS });
    run = stepPacing(run, null, false, awake + 1).run;
    expect(run.pending).toBeNull();
  });

  test("nothing inside the cooldown, nothing at the run's cap", () => {
    const ended = endedRun(shownRun(newRun(0), t, awake), awake + 10_000);
    expect(ended.shown).toBe(1);
    expect(ended.byScreen["/library"]).toBe(awake);
    let run = stepPacing(ended, other, false, awake + 10_000 + COOLDOWN_MS - 1).run;
    expect(run.pending).toBeNull();
    run = stepPacing(ended, other, false, awake + 10_000 + COOLDOWN_MS).run;
    expect(run.pending?.id).toBe(other.id);
    const capped = { ...newRun(0), shown: RUN_CAP, pending: { id: t.id, since: awake } };
    expect(stepPacing(capped, t, false, awake + REST_MS * 2).show).toBe(false);
  });

  test("blocked: each flag alone blocks", () => {
    expect(blocked(NONE)).toBe(false);
    const keys = Object.keys(NONE) as (keyof TourBlockers)[];
    expect(keys).toHaveLength(11);
    for (const key of keys) expect(blocked({ ...NONE, [key]: true })).toBe(true);
  });

  test("isTextEntry: typing fields only", () => {
    for (const el of [{ tag: "INPUT", type: "text" }, { tag: "input", type: "search" }, { tag: "INPUT" }, { tag: "INPUT", type: null },
      { tag: "TEXTAREA" }, { tag: "DIV", editable: true }]) expect(isTextEntry(el)).toBe(true);
    for (const el of [{ tag: "INPUT", type: "range" }, { tag: "INPUT", type: "checkbox" }, { tag: "SELECT" }, { tag: "BUTTON" }, null])
      expect(isTextEntry(el)).toBe(false);
  });
});

describe("walk and addresses", () => {
  test("listTips and walkIds", () => {
    expect(listTips(TIPS, "therapy", false).map(x => x.id)).toEqual(["lib-a", "lib-b", "deck", "window", "deck-2"]);
    expect(walkIds(TIPS, "lib-a")).toEqual(["lib-a", "lib-b"]);
    expect(walkIds(TIPS, "deck")).toEqual(["deck", "deck-2"]); // "window" has no place to show
    expect(walkIds(TIPS, "nope")).toEqual([]);
  });

  test("tourHref", () => {
    const go = (path: string, view?: "table" | "replace") => ({ kind: "go" as const, path, view });
    expect(tourHref(go("/library", "replace"), "/library", "?q=goa&section=x")).toBe("/library?q=goa&view=replace");
    expect(tourHref(go("/library", "replace"), "/sets", "?id=5")).toBe("/library?view=replace");
    expect(tourHref(go("/library", "table"), "/library", "?view=gaps&q=a")).toBe("/library?q=a");
    expect(tourHref(go("/library", "table"), "/library", "")).toBeNull();
    expect(tourHref(go("/library"), "/library", "?q=a")).toBeNull();
    expect(tourHref(go("/library", "replace"), "/library", "?view=replace")).toBeNull();
    expect(tourHref(go("/library"), "/dashboard", "")).toBe("/library");
    expect(tourHref(go("/sets"), "/sets", "?id=5")).toBeNull();
    expect(tourHref(go("/history"), "/sets", "?id=5")).toBe("/history");
  });

  test("events reach their listeners", () => {
    // Another test file may leave a stand-in `window` behind: give these events a real target, then put it back.
    const holder = globalThis as { window?: unknown };
    const hadWindow = "window" in holder;
    const before = holder.window;
    holder.window = new EventTarget();
    try {
      const walks: string[] = [];
      let opened = 0;
      const offWalk = onTourWalkRequest(id => walks.push(id));
      const asked: (string | null)[] = [];
      const offOpen = onWhatsNewRequest(tour => { opened += 1; asked.push(tour); });
      startTourWalk("lib-a");
      openWhatsNew();
      openWhatsNew("1.0"); // a release in «Ιστορικό εκδόσεων» names its tour; the others open the tour in progress
      offWalk(); offOpen();
      expect(asked).toEqual([null, "1.0"]);
      opened -= 1;
      startTourWalk("lib-b");
      openWhatsNew();
      expect(walks).toEqual(["lib-a"]);
      expect(opened).toBe(1);
    } finally {
      if (hadWindow) holder.window = before; else delete holder.window;
    }
  });
});

describe("placeBubble", () => {
  const view = { width: 1200, height: 800 };
  const size = { width: 320, height: 120 };

  test("below when it fits, centred on the anchor", () => {
    expect(placeBubble({ left: 500, top: 100, width: 100, height: 30 }, size, view, null))
      .toEqual({ left: 390, top: 140, side: "bottom" });
  });

  test("above near the bottom; clamped at the right edge", () => {
    expect(placeBubble({ left: 500, top: 700, width: 100, height: 30 }, size, view, null))
      .toEqual({ left: 390, top: 570, side: "top" });
    expect(placeBubble({ left: 1150, top: 100, width: 40, height: 30 }, size, view, null))
      .toEqual({ left: 1200 - 320 - 12, top: 140, side: "bottom" });
  });

  test("null in a viewport too small", () => {
    expect(placeBubble({ left: 10, top: 10, width: 40, height: 30 }, size, { width: 300, height: 140 }, null)).toBeNull();
  });

  test("an anchor just above the dock goes above it, and no keep-out acts as without one", () => {
    const dock = { left: 0, top: 600, width: 1200, height: 200 };
    const anchor = { left: 500, top: 565, width: 100, height: 30 };
    expect(placeBubble(anchor, size, view, dock)?.side).toBe("top");
    expect(placeBubble({ left: 500, top: 100, width: 100, height: 30 }, size, view, null))
      .toEqual(placeBubble({ left: 500, top: 100, width: 100, height: 30 }, size, view, { left: 0, top: 790, width: 1, height: 1 }));
  });
});
