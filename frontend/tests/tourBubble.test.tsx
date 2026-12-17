import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { dimPath, holeRound, TourBubble, TourCard, TourSpotlight } from "../src/components/TourBubble";
import { TOUR_ID } from "../src/lib/tour";

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const noop = () => {};

describe("TourBubble and TourCard", () => {
  test("an ambient tip: its caption, «Εντάξει» and «Όχι άλλες συμβουλές»; a note, never a dialog", () => {
    const html = renderToStaticMarkup(<TourBubble mode="ambient" tour="1.1" title="Τίτλος" body="Κείμενο." onOk={noop} onMute={noop} onClose={noop} />);
    expect(html).toContain("Νέο στην 1.1");
    expect(html).toContain("Εντάξει");
    expect(html).toContain("Όχι άλλες συμβουλές");
    expect(html).toContain("data-tour-bubble");
    expect(html).toContain('role="note"');
    expect(html).toContain('aria-label="Κλείσιμο"');
    expect(html).not.toContain("Επόμενο");
    expect(html).not.toContain("data-state");
  });

  test("a walk step: «Βήμα 2 από 9» and «Επόμενο»; the last one «Τέλος»; an action stands first", () => {
    const middle = renderToStaticMarkup(<TourBubble mode="walk" tour="1.1" title="Τ" body="Κ." step={{ index: 1, count: 9 }} onNext={noop} onClose={noop} />);
    expect(middle).toContain("Βήμα 2 από 9");
    expect(middle).toContain("Επόμενο");
    expect(middle).not.toContain("Εντάξει");
    const last = renderToStaticMarkup(<TourBubble mode="walk" tour="1.1" title="Τ" body="Κ." step={{ index: 8, count: 9 }} onNext={noop} onClose={noop}
      action={{ label: "Στις Ρυθμίσεις", onClick: noop }} />);
    expect(last).toContain("Τέλος");
    expect(last).not.toContain("Επόμενο");
    expect(last.indexOf("Στις Ρυθμίσεις")).toBeLessThan(last.indexOf("Τέλος"));
  });

  test("the card: both buttons, no switch", () => {
    const html = renderToStaticMarkup(<TourCard tour="1.0" onOpen={noop} onLater={noop} />);
    // The card names the tour it offers: 1.0's for an install still on it, 1.1's after (2026-12-17).
    expect(html).toContain("Το CrateMind ενημερώθηκε στην 1.0");
    expect(renderToStaticMarkup(<TourCard tour="1.1" onOpen={noop} onLater={noop} />)).toContain("Το CrateMind ενημερώθηκε στην 1.1");
    expect(html).toContain("Δες τι νέο");
    expect(html).toContain("Αργότερα");
    expect(html).toContain('data-mode="card"');
    expect(html).toContain('role="note"');
    expect(html).not.toContain('role="switch"');
  });

  test("Escape alone is stopped: one stopPropagation, inside the Escape branch", () => {
    const source = read("components/TourBubble.tsx");
    expect(source.match(/stopPropagation/g)).toHaveLength(1);
    expect(source.indexOf('"Escape"')).toBeGreaterThan(-1);
    expect(source.indexOf("stopPropagation")).toBeGreaterThan(source.indexOf('"Escape"'));
  });
});

describe("the coach's wiring (source)", () => {
  const coach = read("components/TourCoach.tsx");
  const bubble = read("components/TourBubble.tsx");

  test("never an open surface, no frame loop", () => {
    for (const source of [coach, bubble]) {
      for (const banned of ['role="dialog"', 'role="menu"', 'role="listbox"', "data-state", "requestAnimationFrame"]) {
        expect(source).not.toContain(banned);
      }
    }
  });

  test("portalled, and every write through updateTourState", () => {
    expect(coach).toContain("createPortal(");
    expect(coach).toContain("updateTourState(");
    expect(coach).not.toContain('setPref("whatsNew"');
  });

  test("main.tsx starts the tour after the background move; the chooser stores a new install's state", () => {
    const main = read("main.tsx");
    expect(main.indexOf("initTour();")).toBeGreaterThan(main.indexOf("moveOldDefaultBackground("));
    const chooser = read("components/ProfileChooser.tsx");
    const fresh = chooser.indexOf('setPref("whatsNew", FRESH_TOUR_STATE);');
    expect(fresh).toBeGreaterThan(-1);
    expect(fresh).toBeLessThan(chooser.indexOf('setPref("profileChosen", true);'));
  });

  test("the QA fixture presets the tour", () => {
    // On the newest tour with its card answered, or the native QA and the Windows proof would meet the next tour's card.
    expect(readFileSync(new URL("../../scripts/desktop/create_qa_fixture.py", import.meta.url), "utf8"))
      .toContain(`"whatsNew": {"tour": "${TOUR_ID}", "hints": False, "card": "done", "seen": []}`);
  });

  test("AppShell mounts the window and the coach once each, after «Οπτικά»", () => {
    const shell = read("components/layout/AppShell.tsx");
    for (const tag of ["<TourCoach />", "<WhatsNewDialog />"]) {
      expect(shell.split(tag)).toHaveLength(2);
      expect(shell.indexOf(tag)).toBeGreaterThan(shell.indexOf("<VisualsMode />"));
    }
  });

  test("index.css: the ring and the message pulse a fixed number of times, rest under reduced motion, and hide under «Οπτικά»", () => {
    const css = read("index.css");
    expect(css).toContain("animation: cm-tour-pulse 1100ms var(--ease-out) 180ms 3;");
    expect(css).toContain(":root[data-reduce-motion] .cm-tour-ring::after { animation: none; }");
    expect(css).toContain("[data-head-tools][data-tour-on] [data-head-tool] { opacity: 1; }");
    expect(css).toContain(":root[data-visuals] :is([data-tour-bubble], [data-tour-spotlight]) { display: none !important; }");
  });

  test("the dark layer takes no pointer, stands under the message, and stays until the message is closed", () => {
    expect(bubble).toContain('data-tour-spotlight aria-hidden className="pointer-events-none fixed inset-0 z-[54]"');
    expect(bubble).toContain("fixed z-[55]");
    // No press, key or deck start lifts it any more (the owner, 2026-12-11): it goes with the message.
    expect(coach).toContain("<TourSpotlight step={messageKey} hole={hole} />");
    expect(coach).not.toMatch(/setLifted|subscribeDeckPlayState|addEventListener\("pointerdown", outside/);
  });
});

describe("the spotlight", () => {
  const hole = holeRound({ left: 100.4, top: 50.2, width: 80, height: 24 });

  test("the hole leaves room round the control, on whole pixels", () => {
    expect(hole).toEqual({ left: 95, top: 45, width: 90, height: 34 });
  });

  test("with a control the layer has a hole and a ring; without one it covers the whole window", () => {
    const lit = renderToStaticMarkup(<TourSpotlight hole={hole} />);
    expect(lit).toContain("data-tour-ring");
    expect(lit).toContain('fill-rule="evenodd"');
    expect(dimPath(hole).match(/M/g)).toHaveLength(2);
    const card = renderToStaticMarkup(<TourSpotlight hole={null} />);
    expect(card).toContain("data-tour-dim");
    expect(card).not.toContain("data-tour-ring");
    expect(dimPath(null).match(/M/g)).toHaveLength(1);
  });
});
