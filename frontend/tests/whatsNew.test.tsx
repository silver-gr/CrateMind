import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { Dialog as DialogPrimitive } from "radix-ui";
import { WhatsNewBody, type WhatsNewBodyProps } from "../src/components/WhatsNewDialog";
import { HINTS_LABEL, TOUR_GROUPS, WHATS_NEW_TITLE, type TourTip } from "../src/lib/tour";

const src = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");

// Fixture tips (never TOUR_TIPS): no tip in «Sets», «Πριν από το gig» or «Μετά το set / stream».
const TIPS: TourTip[] = [
  { id: "one", group: "start", title: "Πρώτο νέο", body: "Κείμενο του πρώτου.", ambient: false },
  { id: "two", group: "library", title: "Δεύτερο νέο", body: "Κείμενο του δεύτερου.", ambient: true, where: { path: "/library" }, show: { kind: "go", path: "/library" } },
  { id: "three", group: "library", title: "Τρίτο νέο", body: "Κείμενο του τρίτου.", ambient: true, where: { path: "/library" }, show: { kind: "go", path: "/library", view: "gaps" } },
  { id: "four", group: "decks", title: "Τέταρτο νέο", body: "Κείμενο του τέταρτου.", ambient: true, area: "decks", show: { kind: "stay" } },
];

function render(props: Partial<WhatsNewBodyProps> = {}): string {
  return renderToStaticMarkup(
    <DialogPrimitive.Root open>
      <WhatsNewBody title={WHATS_NEW_TITLE} tips={TIPS} groups={TOUR_GROUPS} seen={["two"]} hints onHints={() => {}} onShow={() => {}} {...props} />
    </DialogPrimitive.Root>,
  );
}

describe("WhatsNewBody", () => {
  const html = render();

  test("the title and the count line", () => {
    expect(html).toContain(`>${WHATS_NEW_TITLE}<`);
    expect(html).toContain("title-display");
    expect(html).toContain("1 από 4 · Με τη σειρά, όποτε θες.");
  });

  test("groups in order, an empty group left out, in the nav and in the list", () => {
    const heads = [...html.matchAll(/data-reading-section="([^"]+)"/g)].map(m => m[1]);
    expect(heads).toEqual(["start", "library", "decks"]);
    const nav = html.slice(html.indexOf('aria-label="Ενότητες"'), html.indexOf("data-whats-new-body"));
    for (const label of ["Μετά την ενημέρωση", "Αρχεία", "Decks"]) expect(nav).toContain(`>${label}<`);
    for (const label of ["Sets", "Πριν από το gig", "Μετά το set / stream"]) expect(html).not.toContain(`>${label}<`);
    expect(html.indexOf("Πρώτο νέο")).toBeLessThan(html.indexOf("Δεύτερο νέο"));
    expect(html.indexOf("Τρίτο νέο")).toBeLessThan(html.indexOf("Τέταρτο νέο"));
  });

  test("a seen tip is marked, for the eye and for a screen reader", () => {
    const row = (id: string) => html.match(new RegExp(`<li data-tour-tip="${id}"[\\s\\S]*?</li>`))![0];
    expect(row("two")).toContain("text-cm-cyan");
    expect(row("two")).toContain("(το είδες)");
    expect(row("three")).not.toContain("(το είδες)");
    expect(row("three")).toContain("rounded-full bg-cm-faint");
  });

  test("«Δείξε μου» only on a tip with a place to show", () => {
    expect(html.match(/>Δείξε μου</g)?.length).toBe(3);
    expect(html).not.toContain('aria-label="Δείξε μου: Πρώτο νέο"');
    expect(html).toContain('aria-label="Δείξε μου: Τέταρτο νέο"');
  });

  test("the switch is in the foot and follows `hints`", () => {
    const foot = html.slice(html.indexOf("<footer"));
    expect(HINTS_LABEL).toBe("Διαδραστικός οδηγός νέων χαρακτηριστικών");
    expect(foot).toContain(HINTS_LABEL);
    expect(foot).toMatch(/role="switch"[^>]*aria-checked="true"/);
    expect(render({ hints: false })).toMatch(/role="switch"[^>]*aria-checked="false"/);
  });

  test("with no tour state the switch and every «Δείξε μου» are disabled", () => {
    const off = render({ hintsDisabled: true });
    const buttons = off.match(/<button[^>]*>Δείξε μου</g) ?? [];
    expect(buttons.length).toBe(3);
    for (const button of buttons) expect(button).toMatch(/ disabled=""/);
    expect(off).toMatch(/<button[^>]*role="switch"[^>]* disabled=""/);
    expect(html).not.toMatch(/<button[^>]*role="switch"[^>]* disabled=""/);
    for (const button of html.match(/<button[^>]*>Δείξε μου</g) ?? []) expect(button).not.toMatch(/ disabled=""/);
  });
});

describe("the window and its openers", () => {
  test("jumping to a group cannot scroll the dialog frame", () => {
    const dialog = src("components/WhatsNewDialog.tsx");
    expect(dialog).not.toContain("scrollIntoView");
    expect(dialog).toContain("overflow-clip");
  });

  test("the window reports itself and writes only through updateTourState", () => {
    const dialog = src("components/WhatsNewDialog.tsx");
    expect(dialog).toContain('noteWindowOpen("whatsnew", open)');
    expect(dialog).toContain("onWhatsNewRequest(");
    expect(dialog).toContain("updateTourState(");
    expect(dialog).not.toContain('setPref("whatsNew"');
    expect(dialog).toMatch(/setOpen\(false\);\s*startTourWalk\(id\);/);
    expect(src("lib/openWindows.ts")).toContain('"whatsnew"');
  });

  test("the palette has a row that opens it, and finds it by its words", () => {
    const palette = src("components/CommandPalette.tsx");
    // The row is named after the newest tour and opens it by name.
    expect(palette).toMatch(/<CommandItem value=\{WHATS_NEW_TITLE\}[^\n]*onSelect=\{\(\) => \{ setOpen\(false\); openWhatsNew\(TOUR_ID\); \}\}>/);
    expect(palette).toContain('[WHATS_NEW_TITLE, "νέα", "ξενάγηση"]');
    expect(palette.indexOf("openWhatsNew(TOUR_ID); }}")).toBeGreaterThan(palette.indexOf("openFirstSteps(); }}"));
  });

  test("a click on the tour's bubble never closes the Settings window", () => {
    const dialog = src("components/SettingsDialog.tsx");
    // The toast guard stays as tests/settingsWindow.test.ts pins it.
    expect(dialog).toMatch(/onInteractOutside=\{event => \{[\s\S]*?closest\("\[data-sonner-toaster\]"\)\) event\.preventDefault\(\)/);
    expect(dialog).toContain('closest("[data-tour-bubble]")');
  });

  test("the window's icon comes from lib/icons", () => {
    expect(src("lib/icons.ts")).toContain("IconBulb as Lightbulb,");
  });
});
