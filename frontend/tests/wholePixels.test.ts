// .claude/rules/whole-pixels.md: the owner's displays are 1x, and half a pixel of offset or size draws a picture soft.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("the start screen's emblem is set in whole pixels, with no transform and no flex centring", () => {
  const page = read("../native/startup/index.html");
  // Measured in a WKWebView at 1x on 2026-12-20: 92% of 326 px, translated by half, was 299.9 px at y 165.5 and soft.
  expect(page).toContain(".mark img { position: absolute; inset: 0; margin: auto; -webkit-user-drag: none; }");
  expect(page).toContain(".mark > img { width: 200px; height: 200px; }");
  expect(page).toContain('body:not([data-state="error"]) .mark > img { width: 300px; height: 300px; }');
  // The old rule: a percentage size and a half-way translate. (The blurred glow copy keeps its 71%: it is a blur.)
  expect(page.includes("width: 92%; height: 92%; transform: translate(-50%, -50%)")).toBe(false);
  // The large stage is laid out from its top; centred, the symbol stood on half a pixel and moved with the texts.
  expect(page).toMatch(/body:not\(\[data-state="error"\]\) \.stage \{[^}]*justify-content: flex-start; padding: 112px 56px 40px; \}/);
});

test("the About emblem is rounded to whole pixels and placed from its box's corner", () => {
  const css = read("src/styles/about.css");
  const rule = css.slice(css.indexOf(".cm-about-emblem, .cm-about-emblem-glow {"), css.indexOf(".cm-about-emblem-glow { filter"));
  for (const part of ["left: round(calc(var(--about-mark) * -0.06), 1px);", "top: round(calc(var(--about-mark) * -0.06), 1px);",
    "width: round(calc(var(--about-mark) * 1.12), 1px);", "height: round(calc(var(--about-mark) * 1.12), 1px);"]) expect(rule).toContain(part);
  expect(rule).not.toContain("translate");
});

test("the Settings window is centred to the whole pixel", () => {
  // Measured in a WKWebView at 1x on 2026-12-22: at 1441 px flex centring put the whole window at x 195.5.
  expect(read("src/styles/pages.css")).toContain("margin-left: max(0px, round(down, calc((100% - 1050px) / 2), 1px));");
  for (const page of ["src/pages/Settings.tsx", "src/components/SettingsDialog.tsx"]) expect(read(page)).toMatch(/cm-settings-panel [^"]*max-w-\[1050px\]/);
});

test("the track card stands on whole pixels, and so does what is above it in its column", () => {
  // Measured in a WKWebView at 1x on 2026-12-22: the 18.4 px switch, a notes line of 22.75 px and a table of 55% of the
  // window's height put every box of the card at y .64, and its links were as wide as their text.
  expect(read("src/components/ui/switch.tsx")).toContain("data-[size=default]:h-[18px]");
  expect(read("src/components/TrackNotes.tsx")).toContain("leading-[23px]");
  expect(read("src/pages/Library.tsx")).toContain("h-[round(min(55dvh,28rem),1px)]");
  expect(read("src/components/InspectorSection.tsx")).toContain('<span className="min-w-0 flex-1 wrap-anywhere">');
  const card = read("src/components/CanonicalTrackCard.tsx");
  for (const part of ["flex-[1_1_190px]", '"flex w-40 gap-x-3"', "w-20 text-cm-cyan", "w-[68px] text-cm-cyan"]) expect(card).toContain(part);
  expect(card).not.toContain("NumberCount");   // a number in a span of its own is as wide as its digits
});

test("the rule is binding in the root guide and listed in the rules index", () => {
  expect(read("../AGENTS.md")).toContain("**Whole pixels, without exception.**");
  expect(read("../docs/AGENT_REFERENCE.md")).toContain("[whole-pixels](../.claude/rules/whole-pixels.md)");
});

test("Settings help texts, the guide window and the readers' contents list are set in whole-pixel lines", () => {
  // Read in Chromium at 1x on 2026-12-28: with a third cell in «Βοήθεια» its texts took two lines of 19.5 px, the card was
  // 160.5 px high and every section under it stood at y .5; a card's description of one such line made five more cards
  // half a pixel high. After the fix, in a WKWebView at 1x: «Γενικά» and the guide window whole at 1440x900 to 2301x1301.
  const row = read("src/components/settings/SettingRow.tsx");
  expect(row).toContain('const HELP = "text-xs leading-5 text-pretty text-cm-muted";');
  expect(row.match(/leading-relaxed/g)?.length).toBe(1); // its own comment
  expect(read("src/pages/Settings.tsx")).toContain('<span className="text-xs leading-5 text-pretty text-cm-muted">{text}</span>');
  // The guide window: 85% of an odd window height, text lines of 22.75 px and contents items of 17.875 px were fractions.
  const guide = read("src/components/FirstStepsDialog.tsx");
  expect(guide).toContain('className="flex h-[round(down,min(85dvh,820px),1px)] flex-col gap-0 overflow-clip p-0 sm:max-w-3xl"');
  expect(guide).toContain("px-6 py-5 text-sm leading-[23px] text-pretty");
  expect(read("src/components/ReadingContents.tsx")).toContain("text-left text-ui leading-[18px] ");
});

test("the coverage tiles of «Ενοποιημένη συλλογή» stand in three whole-pixel columns", () => {
  // Measured in a WKWebView at 1x on 2026-12-20: equal thirds of a 1441 px window were 426.33 px wide.
  const page = read("src/pages/UnifiedLibrary.tsx");
  expect(page).toContain('className="grid gap-3 sm:grid-cols-[repeat(3,round(down,calc((100%_-_24px)/3),1px))]"');
  expect(page).not.toContain('className="grid gap-3 sm:grid-cols-3"');
});

test("«Πού το έχω» stands on whole pixels: fixed columns and segments, its header and its pager's range", () => {
  // Measured in a WKWebView at 1x on 2026-12-21 at 1440x900 to 701x663, in both layouts: 60 runs, no fraction.
  const page = read("src/pages/WherePlaces.tsx");
  // Without a subtitle the shared header's 64 px put the icon at y 55.5 and the title at 57.5; the title was text-sized.
  expect(page).toContain('<PageHeader icon={MapPin} title="Πού το έχω" className="min-h-[65px] [&_h1]:flex-1" />');
  // «101–136» was 46.2 px wide.
  expect(page).toContain('[&_span]:w-[88px] [&_span]:text-right" data-where-pager');
  expect(page).toContain('{ all: "w-[83px]", service: "w-[162px]", file: "w-[130px]", both: "w-[165px]" }');
  expect(page).toContain('"flex items-center gap-1 px-2", SEGMENT[value]');
  expect(page).toContain('<span className="w-10 shrink-0 text-right tabular-nums text-cm-faint">');
  expect(page).toContain('3: "grid-cols-[minmax(0,1fr)_repeat(3,96px)]"');
  expect(page).toContain('4: "grid-cols-[minmax(0,1fr)_repeat(4,96px)]"');
  // A row with a hairline and a fixed height centred its 48 px cells by half a pixel.
  expect(page).toContain('<li role="row" data-where-row className={cn("grid", COLUMNS[places.length])}>');
});

test("«Ζωντανές λίστες» stands on whole pixels: its header, columns, segments, buttons and the waiting spinner", () => {
  // Measured in a WKWebView at 1x on 2026-12-22 at 1440x900 to 701x663: every state, both lists and every dialog step.
  const page = read("src/pages/LiveLists.tsx");
  expect(page).toContain('<PageHeader icon={LiveSignal} title="Ζωντανές λίστες" className="min-h-[65px] [&_h1]:flex-1" />');
  expect(page).toContain('{ total: "w-[83px]", have: "w-[126px]", maybe: "w-[92px]", not_found: "w-[133px]" }');
  expect(page).toContain('@min-[720px]/live:grid-cols-[minmax(0,1fr)_repeat(4,96px)]"');
  expect(page).toContain('"grid grid-cols-[minmax(0,1fr)_64px_96px]"');
  expect(page).toContain('[&_span]:w-[88px] [&_span]:text-right" data-live-pager');
  const dialog = read("src/components/collections/ConnectDialog.tsx");
  expect(dialog).toContain('ml-[round(down,calc(50%_-_10px),1px)] block size-5');
  expect(dialog).toContain('sm:grid-cols-[repeat(2,round(down,calc((100%_-_12px)/2),1px))]');
  expect(dialog).toContain('cn("relative w-36"');
});
