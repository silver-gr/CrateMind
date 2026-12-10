import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { dimPath, holeRound, TourBubble, TourCard, TourSpotlight } from "../src/components/TourBubble";

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const noop = () => {};

describe("TourBubble and TourCard", () => {
  test("an ambient tip: its caption, «Εντάξει» and «Όχι άλλες συμβουλές»; a note, never a dialog", () => {
    const html = renderToStaticMarkup(<TourBubble mode="ambient" title="Τίτλος" body="Κείμενο." onOk={noop} onMute={noop} onClose={noop} />);
    expect(html).toContain("Νέο στην 1.0");
    expect(html).toContain("Εντάξει");
    expect(html).toContain("Όχι άλλες συμβουλές");
    expect(html).toContain("data-tour-bubble");
    expect(html).toContain('role="note"');
    expect(html).toContain('aria-label="Κλείσιμο"');
    expect(html).not.toContain("Επόμενο");
    expect(html).not.toContain("data-state");
  });

  test("a walk step: «Βήμα 2 από 9» and «Επόμενο»; the last one «Τέλος»; an action stands first", () => {
    const middle = renderToStaticMarkup(<TourBubble mode="walk" title="Τ" body="Κ." step={{ index: 1, count: 9 }} onNext={noop} onClose={noop} />);
    expect(middle).toContain("Βήμα 2 από 9");
    expect(middle).toContain("Επόμενο");
    expect(middle).not.toContain("Εντάξει");
    const last = renderToStaticMarkup(<TourBubble mode="walk" title="Τ" body="Κ." step={{ index: 8, count: 9 }} onNext={noop} onClose={noop}
      action={{ label: "Στις Ρυθμίσεις", onClick: noop }} />);
    expect(last).toContain("Τέλος");
    expect(last).not.toContain("Επόμενο");
    expect(last.indexOf("Στις Ρυθμίσεις")).toBeLessThan(last.indexOf("Τέλος"));
  });

  test("the card: both buttons, no switch", () => {
    const html = renderToStaticMarkup(<TourCard onOpen={noop} onLater={noop} />);
    expect(html).toContain("Το CrateMind ενημερώθηκε στην 1.0");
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
    expect(readFileSync(new URL("../../scripts/desktop/create_qa_fixture.py", import.meta.url), "utf8")).toContain('"whatsNew"');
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

  test("the dark layer takes no pointer, stands under the message, and lifts when the user goes on working", () => {
    expect(bubble).toContain('data-tour-spotlight aria-hidden className="pointer-events-none fixed inset-0 z-[54]"');
    expect(bubble).toContain("fixed z-[55]");
    expect(coach).toContain('window.addEventListener("pointerdown", outside, true);');
    expect(coach).toContain('window.addEventListener("keydown", outside, true);');
    expect(coach).toContain("subscribeDeckPlayState(lift)");
    expect(coach).toContain('event.target.closest("[data-tour-bubble]")');
  });
});

describe("the spotlight", () => {
  const hole = holeRound({ left: 100.4, top: 50.2, width: 80, height: 24 });

  test("the hole leaves room round the control, on whole pixels", () => {
    expect(hole).toEqual({ left: 95, top: 45, width: 90, height: 34 });
  });

  test("with a control the layer has a hole and a ring; without one it covers the whole window", () => {
    const lit = renderToStaticMarkup(<TourSpotlight hole={hole} dim />);
    expect(lit).toContain("data-tour-ring");
    expect(lit).toContain('fill-rule="evenodd"');
    expect(dimPath(hole).match(/M/g)).toHaveLength(2);
    const card = renderToStaticMarkup(<TourSpotlight hole={null} dim />);
    expect(card).toContain("data-tour-dim");
    expect(card).not.toContain("data-tour-ring");
    expect(dimPath(null).match(/M/g)).toHaveLength(1);
  });

  test("lifted, the ring stays and the dark layer goes", () => {
    const html = renderToStaticMarkup(<TourSpotlight hole={hole} dim={false} />);
    expect(html).toContain("data-tour-ring");
    expect(html).not.toContain("data-tour-dim");
  });
});
