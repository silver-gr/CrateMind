import { describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
// Vite supplies these emitted module URLs in-app; the Maximizer flag and stand-in engine match tests/masterHost.test.ts, which
// shares this process and expects a build that has the Maximizer whichever file loads the audio modules first.
mock.module("../src/lib/audio/peak-limiter.worklet.js?worker&url", () => ({ default: "/test/peak-limiter.worklet.js" }));
mock.module("../src/lib/audio/master-tap.worklet.js?worker&url", () => ({ default: "/test/master-tap.worklet.js" }));
mock.module("../src/lib/audio/masterTap.worker.ts?worker&url", () => ({ default: "/test/masterTap.worker.js" }));
(globalThis as { __MAXIMIZER__?: boolean }).__MAXIMIZER__ = true;
mock.module("virtual:maximizer-engine", () => ({ loadMaximizer: async () => new ArrayBuffer(8), createMaximizer: () => { throw new Error("not stubbed"); } }));
const { ANALYSIS_DECK_PAUSE, ANALYZE_NEW, AnalysisChip, AnalysisWaitingChip, WAITING_TIERS, WORDMARK_TIERS, analysisChipText, analysisPercent, analysisState, clockText, DECK_VIEW_WIDTH, RIGHT_GROUP, RIGHT_GROUP_ALL, rightGroup, rightGroupWidth, UpdateChip, UPDATE_STATIC, UPDATE_TIERS } = await import("../src/components/layout/TopBar");
/** A right group with only the named items showing. */
const only = (...on: Array<keyof typeof RIGHT_GROUP_ALL>) =>
  ({ panelRight: false, search: false, help: false, background: false, clock: false, update: false, deckView: false, ...Object.fromEntries(on.map(key => [key, true])) }) as typeof RIGHT_GROUP_ALL;

const { updateAnnouncement } = await import("../src/lib/appUpdate");
const { loudnessTip } = await import("../src/components/layout/AppearanceControls");
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("top bar readouts", () => {
  test("the analysis chip is a 15 px ring with the share done, the word and the percent; no line under it and no end state", () => {
    const chip = (state: { percent: number; waiting: boolean }) => renderToString(createElement(AnalysisChip, { state }));
    const running = chip({ percent: 41, waiting: false });
    expect(running).toContain('data-slot="status-mark"');
    expect(running).toContain('data-status="running"');
    expect(running).toMatch(/<svg[^>]*width="15"[^>]*aria-hidden="true"/);
    expect(running).not.toContain("data-spinning"); // determinate: nothing turns
    expect(running).not.toContain('role="img"'); // the button's own name says it once
    expect(running).toContain("σε εξέλιξη: 41%");
    // The word goes under 1,500 px, as before the ring; the percent shows at every width.
    expect(running).toContain('<span class="@max-[1500px]/topbar:hidden">Ανάλυση</span>');
    expect(running).toMatch(/<span class="whitespace-nowrap font-mono tabular-nums text-cm-text">41%<\/span>/);
    expect(running).toContain("text-cm-cyan");
    const waiting = chip({ percent: 41, waiting: true });
    expect(waiting).toMatch(/data-slot="status-mark"[^>]*class="[^"]*text-cm-muted/);
    expect(waiting).not.toMatch(/data-slot="status-mark"[^>]*class="[^"]*text-cm-cyan/);
    expect(waiting).toContain("41% · παύση");
    const bar = read("../src/components/layout/TopBar.tsx");
    // The ring took the place of the 2 px line only.
    expect(bar).not.toContain("h-0.5");
    expect(bar).toContain("{analysis !== null && <AnalysisChip state={analysis} />}"); // gone with the job
    for (const status of ["done", "failed", "cancelled"]) expect(bar).not.toContain(`status="${status}"`);
  });
  test("«Ανάλυση · μόνο νέα» stands in the job chips' place while tracks wait: an icon, the label, the count as its tooltip", () => {
    const text = "Περιμένουν ανάλυση: 3.959 κομμάτια με ελλιπή ή παλιότερη ανάλυση.";
    const chip = renderToString(createElement(AnalysisWaitingChip, { text }));
    expect(chip).toContain('data-tour="analysis-waiting"');
    expect(chip).toContain(`data-tip="${text}"`);                       // the details are the tooltip (the owner, 2026-12-11)
    expect(chip).toContain(`aria-label="${ANALYZE_NEW}. ${text}"`);
    expect(chip).toMatch(/<svg[^>]*class="[^"]*size-4 shrink-0 text-cm-cyan/);
    // The label shortens to «Ανάλυση» and then to the icon in a narrower bar; the tiers are container widths.
    expect(chip.replace(/<!-- -->/g, "")).toContain(`<span class="whitespace-nowrap ${WAITING_TIERS.word}">Ανάλυση<span class="${WAITING_TIERS.more}"> · μόνο νέα</span></span>`);
    expect(ANALYZE_NEW).toBe("Ανάλυση · μόνο νέα");
    const bar = read("../src/components/layout/TopBar.tsx");
    const row = bar.slice(bar.indexOf("data-top-bar-wordmark"));
    expect(row.indexOf("{waiting !== null && <AnalysisWaitingChip text={waiting} />}")).toBeGreaterThan(-1);
    expect(row.indexOf("{waiting !== null && <AnalysisWaitingChip text={waiting} />}")).toBeLessThan(row.indexOf("{analysis !== null && <AnalysisChip state={analysis} />}"));
    // While it shows, the large wordmark and the controller's name give way earlier than beside a job chip, never later.
    const px = (tier: string) => Number(tier.match(/@max-\[(\d+)px\]/)![1]);
    expect(px(WAITING_TIERS.wordmark.large)).toBeGreaterThan(px(WORDMARK_TIERS.large));
    expect(px(WAITING_TIERS.wordmark.small)).toBe(px(WAITING_TIERS.wordmark.large));
    expect(WAITING_TIERS.wordmark.any).toBe(WORDMARK_TIERS.any);
    expect(px(WAITING_TIERS.controller.name)).toBeGreaterThan(1765);
    expect(px(WAITING_TIERS.controller.full)).toBeGreaterThan(px(WAITING_TIERS.controller.name));
    expect(px(WAITING_TIERS.more)).toBeGreaterThan(px(WAITING_TIERS.word));
    expect(bar).toContain("const wordmark = waiting !== null ? WAITING_TIERS.wordmark : WORDMARK_TIERS;");
    expect(bar).toContain("waiting ? WAITING_TIERS.controller : CONTROLLER_TIERS;");
    // It counts as a chip in the job chips' place for the update chip's tiers.
    expect(bar).toContain("const job = analysis !== null || scan !== null || waiting !== null;");
  });
  test("the volume button says it opens a panel: a chevron, the pointer's hand, cyan under the pointer and while open, and a tooltip that names what is on", () => {
    const controls = read("../src/components/layout/AppearanceControls.tsx");
    const button = controls.slice(controls.indexOf("export function LoudnessBarButton"), controls.indexOf("export const barIcon"));
    expect(button).toContain('<Tip side="bottom" text={tip} off={open}>');
    expect(button).toContain("group/vol cursor-pointer");
    for (const part of ["hover:border-cm-cyan/50", "dark:hover:border-cm-cyan/50", "aria-expanded:border-cm-cyan/60", "dark:aria-expanded:border-cm-cyan/60", "group-hover/vol:text-cm-cyan", "group-aria-expanded/vol:text-cm-cyan"]) expect(button).toContain(part);
    expect(button).toContain('<ChevronDown aria-hidden className="size-[10px] transition-transform duration-200 group-aria-expanded/vol:rotate-180 motion-reduce:transition-none" />');
    expect(loudnessTip({ autoGain: true, limiter: false, maximizer: true })).toBe("Ρυθμίσεις έντασης · ενεργά: Auto Gain, Maximizer");
    expect(loudnessTip({ autoGain: true, limiter: true, maximizer: true })).toBe("Ρυθμίσεις έντασης · ενεργά: Auto Gain, Audio Limiter, Maximizer");
    expect(loudnessTip({ autoGain: false, limiter: false, maximizer: false })).toBe("Ρυθμίσεις έντασης · όλα ανενεργά");
    // What the meter and «LIM» mean is written in the panel, never a native tooltip over the bar's button.
    const meter = read("../src/components/MasterMeter.tsx");
    expect(meter).not.toMatch(/title=\{/);
    expect(controls).toContain("<p data-meter-note");
    expect(controls).toContain("{LIM_NOTE}");
    const options = read("../src/components/PlaybackOptions.tsx");
    expect(options.slice(options.indexOf("if (wide)"), options.indexOf("// Settings ›"))).not.toContain("title=");
  });
  test("the analysis chip shows only while a BPM / key analysis is pending or running", () => {
    expect(analysisPercent({ kind: "analyze", status: "running", processed: 41, total: 100 })).toBe(41);
    expect(analysisPercent({ kind: "analyze", status: "running", processed: 2, total: 3 })).toBe(66);
    expect(analysisPercent({ kind: "analyze", status: "pending", processed: 0 })).toBe(0);
    expect(analysisPercent({ kind: "analyze", status: "done", processed: 100, total: 100 })).toBeNull();
    expect(analysisPercent({ kind: "scan", status: "running", processed: 5, total: 10 })).toBeNull();
    expect(analysisPercent(null)).toBeNull();
  });
  test("the chip says when the analysis waits for the decks, from the job row's message", () => {
    const running = { kind: "analyze", status: "running", processed: 18, total: 100, message: "Ανάλυση 18/100" };
    expect(analysisState(running)).toEqual({ percent: 18, waiting: false });
    expect(analysisState({ ...running, message: ANALYSIS_DECK_PAUSE })).toEqual({ percent: 18, waiting: true });
    expect(analysisState({ ...running, status: "done", message: ANALYSIS_DECK_PAUSE })).toBeNull();
    expect(analysisChipText({ percent: 18, waiting: false }).value).toBe("18%");
    expect(analysisChipText({ percent: 18, waiting: true }).value).toBe("18% · παύση");
    expect(analysisChipText({ percent: 18, waiting: true }).label).toContain("Συνεχίζει μόλις σταματήσουν");
    expect(analysisChipText({ percent: 18, waiting: false }).label).toContain("σε εξέλιξη: 18%");
    // The same words the backend writes on the job row while it holds tracks back.
    expect(read("../../backend/app/services/audio_analysis.py")).toContain(`PLAYBACK_PAUSE_MESSAGE = "${ANALYSIS_DECK_PAUSE}"`);
  });
  test("the clock is 12-hour with «ΠΜ» / «ΜΜ» and two-digit minutes", () => {
    expect(clockText(new Date(2026, 10, 27, 23, 4))).toBe("11:04 ΜΜ");
    expect(clockText(new Date(2026, 10, 27, 7, 30))).toBe("7:30 ΠΜ");
    // Midnight and noon are 12, never 0.
    expect(clockText(new Date(2026, 10, 27, 0, 5))).toBe("12:05 ΠΜ");
    expect(clockText(new Date(2026, 10, 27, 12, 0))).toBe("12:00 ΜΜ");
    // Small: 12 px, on one line; drawn only while the window fills the screen (the owner, 2026-12-11), which the Mac shell marks.
    const source = read("../src/components/layout/TopBar.tsx");
    expect(source).toContain('{fullscreen && <span ref={clockEl} data-top-bar-clock className={cn("mx-1 whitespace-nowrap font-mono text-xs font-medium tabular-nums text-cm-muted",');
    expect(source).toContain('const fullscreen = host === "fullscreen";');
  });
});

describe("the bar over the title strip", () => {
  const shell = read("../src/components/layout/AppShell.tsx");
  const bar = read("../src/components/layout/TopBar.tsx");
  const css = read("../src/index.css");
  test("the strip stays bare and drag-only; the bar is a separate layer in every host, and the floating REC pill is gone", () => {
    expect(shell).toContain('<div data-native-titlebar-strip data-tauri-drag-region aria-hidden="true" />');
    expect(shell).toMatch(/<WindowControls \/>\s*<TopBar \/>/);
    expect(shell).not.toContain("RecordingPill");
    expect(read("../src/components/RecordingControls.tsx")).not.toContain("RecordingPill");
  });
  test("the strip is 40 px in every host: the desktop windows, macOS full screen and the web runner", () => {
    expect(css).toContain(":root { --cm-titlebar-height: 40px; }");
    expect(css.match(/--cm-titlebar-height:/g)).toHaveLength(1);
    expect(css).not.toMatch(/\[data-native-titlebar-strip\] \{\s*display: none;/);
    // The deck panel counts the bar when it decides whether the lanes fit.
    expect(read("../src/lib/deckView.ts")).toContain("chrome = TOP_BAR_HEIGHT");
  });
  test("the layer ignores the pointer, keeps 40 px and keeps each host's corners clear", () => {
    expect(bar).toContain("pointer-events-none fixed inset-x-0 top-0 z-50 h-[var(--cm-titlebar-height)]");
    // macOS windowed: the traffic lights; Windows: the caption buttons; full screen and the web runner: 15 px each side.
    expect(bar).toContain('mac ? "pl-[94px] pr-3" : host === "custom" ? "pl-3 pr-[150px]" : "px-3"');
    expect(bar).toContain('const mac = host === "overlay";');
    // The controller status is plain text that drags the window.
    expect(bar).toMatch(/barChip, "pointer-events-none border-transparent/);
  });
  test("every item sits on the strip's middle, and on windowed macOS the traffic lights are moved down to it", () => {
    // No host lifts the items: the meter chip has the same air above and below.
    expect(bar).not.toContain("pb-1");
    expect(bar).toContain('"absolute inset-0 flex items-center justify-center');
    // Centre 16 pt below the top (wry's inset: 16 + 14 - 6 - 8), 7 pt in as before.
    expect(read("../../native/src-tauri/src/lib.rs")).toContain(".traffic_light_position(tauri::LogicalPosition::new(13.0, 18.0))");
  });
  test("an installed PWA keeps its own title band above the bar", () => {
    const pwa = read("../src/components/layout/PwaTitlebar.css");
    expect(pwa).toMatch(/\.cm-pwa-titlebar \{\s*display: block;[^}]*order: -1;/);
    expect(pwa).toMatch(/\[data-top-bar\] \{\s*top: calc\(env\(titlebar-area-y, 0px\) \+ env\(titlebar-area-height, 0px\)\);/);
    expect(bar).toContain("data-top-bar");
  });
  test("right of the centre: update, deck views, search, help, background, the clock, then every panel button at the edge", () => {
    const right = bar.slice(bar.indexOf('<div className="ml-auto flex items-center gap-1.5">'));
    expect(right.length).toBeLessThan(bar.length);
    // Read from the window's edge inwards: the panel buttons, the clock, the background, the help menu (in the theme
    // button's place since 2026-12-18), the search, then the deck views and the update chip.
    const order = [
      '<UpdateChip state={update} short hidden={!right.update} measureRef={updateRef} />',
      '<DeckViewToggles className={right.deckView ? undefined : "hidden"} />',
      '<SearchBarButton className={right.search ? undefined : "hidden"} />',
      '<HelpBarButton className={right.help ? undefined : "hidden"} />',
      '<BackgroundSettingsButton className={right.background ? undefined : "hidden"} />',
      '!right.clock && "hidden")}>{clock}</span>',
      '{right.panelRight && <PagePanelBarToggle side="split" />}',
      '{right.panelRight && <PagePanelBarToggle side="right" />}',
    ].map(mark => right.indexOf(mark));
    expect(order.every(index => index > -1)).toBe(true);
    expect([...order].sort((x, y) => x - y)).toEqual(order);
    // No fixed drop point is left in the group (the owner, 2026-12-08: they show whenever they fit).
    expect(right.slice(0, right.indexOf("</div>"))).not.toContain("topbar:hidden");
    // Short icon buttons that take the pointer back; the background's popover hangs under the bar from the button's right edge.
    const controls = read("../src/components/layout/AppearanceControls.tsx");
    expect(controls).toMatch(/export const barIcon = "pointer-events-auto flex size-\[28px\] /);
    // Both popovers inherit the Cards and fields fill. The picker scrolls within the available popover height.
    expect(controls).toContain('<PopoverContent ref={content} side="bottom" align="end" sideOffset={2} collisionPadding={8}');
    expect(controls).toContain('className={cn("cm-dense max-w-[calc(100vw-1rem)]", page === "presets"');
    expect(controls).toContain(': "cm-no-scrollbar max-h-(--radix-popover-content-available-height) w-72 overflow-y-auto overscroll-contain")}');
    expect(controls).toContain('className={cn("cm-dense max-w-[calc(100vw-1rem)] p-3", MAXIMIZER_BUILT');
    // The background button wears a palette (a photo until 2026-12-11); search opens the palette, settings the window.
    expect(controls).toContain("<BarIcon ref={glyph.icon} icon={Palette} />");
    expect(controls).not.toContain("ImageIcon");
    expect(controls).toContain('onClick={() => { glyph.play(); window.dispatchEvent(new Event("cm:palette")); }}');
    // No theme and no settings button of their own (the owner, 2026-12-18): the help menu holds the settings.
    expect(bar).not.toMatch(/ThemeToggle|SettingsBarButton/);
    expect(controls).toContain("<BarIcon ref={glyph.icon} icon={HelpCircle} />");
  });
  test("«Βοήθεια και Ρυθμίσεις» lists the settings, the shortcuts, what's new, the guide, the glossary and the version", async () => {
    const { helpMenuEntries } = await import("../src/components/layout/AppearanceControls");
    const rows = helpMenuEntries("1.1", true, "CrateMind 1.1.0 · Desktop · macOS").map(entry => entry.type === "separator" ? "-"
      : entry.type === "item" ? [entry.label, entry.shortcut ?? ""].join(" ").trim() : "label" in entry ? entry.label : entry.type);
    expect(rows).toEqual(["Ρυθμίσεις ⌘,", "-", "Συντομεύσεις πληκτρολογίου ?", "Τι νέο στην 1.1", "Πρώτα βήματα", "Λεξικό όρων", "-", "CrateMind 1.1.0 · Desktop · macOS"]);
    const windows = helpMenuEntries("1.0", false, "").filter(entry => entry.type === "item");
    expect(windows.map(entry => entry.shortcut)).toEqual(["Ctrl+,", "?", undefined, undefined, undefined]);
    expect(windows[2].label).toBe("Τι νέο στην 1.0");
    // Each entry asks its own window to open.
    const asked: string[] = [];
    const original = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = { dispatchEvent: (event: Event) => { asked.push(event.type); return true; } };
    try { for (const entry of windows) entry.onSelect(); } finally { (globalThis as { window?: unknown }).window = original; }
    expect(asked).toEqual(["cm:settings", "cm:shortcuts", "cm:whats-new", "cm:first-steps", "cm:glossary"]);
  });
  test("the right group shows what fits beside the centre, and gives way clock, search, background, help", () => {
    // The bar's own sizes: 28 px icon buttons, 7.5 px gaps (gap-1.5), the clock's 5 px margin on each side.
    expect(RIGHT_GROUP).toEqual({ icon: 28, gap: 7.5, clockMargin: 5, clearance: 12 });
    const base = { panel: true, clock: 60, windows: false, update: 0 };
    const full = rightGroupWidth(RIGHT_GROUP_ALL, base);
    // Search, help, background and the panel button; the clock with its two margins.
    expect(full).toBe(28 * 4 + 70 + 4 * 7.5);
    expect(rightGroup({ ...base, room: full })).toEqual({ ...RIGHT_GROUP_ALL, update: false, deckView: false });
    expect(rightGroup({ ...base, room: full - 1 })).toEqual(only("panelRight", "search", "background", "help"));
    expect(rightGroup({ ...base, room: 134.5 })).toEqual(only("panelRight", "search", "background", "help"));
    expect(rightGroup({ ...base, room: 134 })).toEqual(only("panelRight", "background", "help"));
    expect(rightGroup({ ...base, room: 99 })).toEqual(only("panelRight", "background", "help"));
    expect(rightGroup({ ...base, room: 98 })).toEqual(only("panelRight", "help"));
    expect(rightGroup({ ...base, room: 63.5 })).toEqual(only("panelRight", "help"));
    expect(rightGroup({ ...base, room: 63 })).toEqual(only("panelRight"));
    // Outside full screen no clock is drawn, so it takes no room.
    expect(rightGroupWidth(RIGHT_GROUP_ALL, { ...base, clock: 0 })).toBe(134.5);
    expect(rightGroup({ ...base, clock: 0, room: 134.5 })).toEqual({ ...RIGHT_GROUP_ALL, update: false, deckView: false });
    // The panel button never goes, off Windows, even with no room at all.
    expect(rightGroup({ ...base, room: -200 })).toEqual(only("panelRight"));
    // On Windows it moves to the left buttons only when even it would reach REC.
    expect(rightGroup({ ...base, windows: true, room: 28 })).toEqual(only("panelRight"));
    expect(rightGroup({ ...base, windows: true, room: 27 })).toEqual(only());
    // No right panel on the page: nothing to move, and the others still give way in order.
    expect(rightGroup({ ...base, panel: false, windows: true, room: 0 })).toEqual(only("panelRight"));
    expect(rightGroupWidth(only("panelRight"), { panel: false, clock: 60, update: 0 })).toBe(0);
  });
  test("the right update takes its measured width and gap and gives way just before the panels", () => {
    const base = { panel: true, clock: 60, windows: true, update: 88 };
    const full = rightGroupWidth(RIGHT_GROUP_ALL, base);
    expect(full).toBe(28 * 4 + 70 + 88 + 5 * 7.5);
    expect(rightGroup({ ...base, room: full })).toEqual({ ...RIGHT_GROUP_ALL, deckView: false });
    expect(rightGroup({ ...base, room: full - 1 })).toEqual({ ...RIGHT_GROUP_ALL, clock: false, deckView: false });
    expect(rightGroup({ ...base, room: 123.5 })).toEqual(only("panelRight", "update"));
    expect(rightGroup({ ...base, room: 123 })).toEqual(only("panelRight"));
    expect(rightGroup({ ...base, room: 27 })).toEqual(only());
    expect(rightGroupWidth(RIGHT_GROUP_ALL, { ...base, update: 53 })).toBe(full - 35);
  });
  test("the full-screen group fits exactly beside MAX and armed REC, then drops the clock one pixel under", () => {
    const base = { panel: true, split: true, clock: 60, windows: false, update: 88, deckView: true };
    // Search, help, background and two panel buttons, then the clock, update chip and deck views.
    expect(DECK_VIEW_WIDTH).toBe(99);
    expect(rightGroupWidth(RIGHT_GROUP_ALL, base)).toBe(5 * 28 + 70 + 88 + 99 + 7 * 7.5);
    // Synthetic edges with MAX and the armed stop inside the measured centre cluster.
    const end = 1400;
    const armedRecRight = 938.5;
    const room = end - armedRecRight - RIGHT_GROUP.clearance;
    expect(room).toBe(449.5);
    expect(rightGroup({ ...base, room })).toEqual(RIGHT_GROUP_ALL);
    expect(rightGroup({ ...base, room: room - 1 })).toEqual({ ...RIGHT_GROUP_ALL, clock: false });
  });
  test("deck views give way after the help menu and before the update, with no width or gap when hidden", () => {
    const base = { panel: true, split: true, clock: 60, windows: false, update: 88, deckView: true };
    expect(rightGroup({ ...base, room: 301 })).toEqual(only("panelRight", "update", "deckView", "help"));
    expect(rightGroup({ ...base, room: 300 })).toEqual(only("panelRight", "update", "deckView"));
    expect(rightGroup({ ...base, room: 265.5 })).toEqual(only("panelRight", "update", "deckView"));
    const hidden = rightGroup({ ...base, room: 264.5 });
    expect(hidden).toEqual(only("panelRight", "update"));
    expect(rightGroupWidth(hidden, base)).toBe(2 * 28 + 88 + 2 * 7.5);
    expect(rightGroupWidth(only(), base)).toBe(0);
    expect(rightGroupWidth(only("deckView"), { ...base, deckView: false })).toBe(0);
  });
  test("the split's button counts in the right group before the right panel's, and moves with it on Windows", () => {
    const base = { panel: true, clock: 60, windows: false, update: 0 };
    expect(rightGroupWidth(RIGHT_GROUP_ALL, { ...base, split: true })).toBe(rightGroupWidth(RIGHT_GROUP_ALL, base) + 28 + 7.5);
    expect(rightGroupWidth(RIGHT_GROUP_ALL, { ...base, split: false })).toBe(rightGroupWidth(RIGHT_GROUP_ALL, base));
    // A page with the split and no right panel can still move it to the left on Windows.
    expect(rightGroup({ ...base, panel: false, split: true, windows: true, room: 27 })).toEqual(only());
    expect(rightGroup({ ...base, panel: false, split: true, windows: false, room: -200 })).toEqual(only("panelRight"));
    const bar = read("../src/components/layout/TopBar.tsx");
    expect(bar).toContain('{right.panelRight && <PagePanelBarToggle side="split" />}\n          {right.panelRight && <PagePanelBarToggle side="right" />}');
    expect(bar).toContain('{windows && !right.panelRight && <PagePanelBarToggle side="split" />}\n        {windows && !right.panelRight && <PagePanelBarToggle side="right" />}');
    expect(bar).toMatch(/useRightPanelShortcut\(\);\s*useSplitShortcut\(\);/);
    expect(bar).toContain("if (inRow && windows && split && !group.panelRight) room += RIGHT_GROUP.icon + RIGHT_GROUP.gap;");
  });
  test("the room is measured from the centre cluster, on a size change or a render, never per frame", () => {
    const hook = bar.slice(bar.indexOf("function useRightGroup"), bar.indexOf("/** Plain text that ignores the pointer"));
    expect(hook).toContain("let room = end - recBox.getBoundingClientRect().right - RIGHT_GROUP.clearance;");
    // A Windows right panel button on the left pushes a centre that stands in the row: it is counted as if on the right,
    // so the answer does not hang on which way the window was resized.
    expect(hook).toContain("if (inRow && windows && panel && !group.panelRight) room += RIGHT_GROUP.icon + RIGHT_GROUP.gap;");
    expect(hook).toContain("new ResizeObserver(() => measure.current())");
    expect(hook).toContain("for (const el of [content.current, centre.current, rec.current, clockEl.current, updateEl.current]) if (el) resize.observe(el);");
    expect(hook).toContain("useState<RightGroup>(RIGHT_GROUP_ALL)");
    expect(hook).toContain("observer.current?.unobserve(updateEl.current)");
    expect(hook).toContain("observer.current?.observe(el)");
    expect(hook).toContain("updateEl.current?.offsetWidth");
    expect(hook).toContain("update: updateEl.current ? updateWidth.current : 0");
    expect(hook).toContain("useLayoutEffect(() => { measure.current(); });");
    expect(hook).not.toContain("requestAnimationFrame");
    expect(bar).toContain('<div ref={centre} className="relative flex items-center">');
    expect(bar).toContain('<div ref={rec} className="absolute inset-y-0 left-full ml-[6px] flex items-center gap-[6px]">');
  });
  test("the panel buttons: the page's left panel after the corner, its right panel at the right edge, and none for the nav bar", () => {
    const row = bar.slice(bar.indexOf('<div data-top-bar-content className={cn("@container/topbar relative flex h-full w-full items-center gap-1.5 [--spacing:0.3125rem]"'));
    const left = row.indexOf('<PagePanelBarToggle side="left" />');
    expect(left).toBeGreaterThan(-1);
    // The nav bar's own button stood before it until 2026-12-14 (the owner removed it; Cmd+B is the left panel's).
    expect(bar).not.toMatch(/NavBarToggle|navRight|navBarToggleLabel|Μπάρα πλοήγησης/);
    // The panel buttons stand beside the traffic lights and the wordmark after them (the owner, 2026-12-04: the
    // wordmark first "does not look good"); its echoes trail to the right, away from the buttons.
    const wordmark = row.indexOf("data-top-bar-wordmark");
    expect(wordmark).toBeGreaterThan(left);
    expect(row.indexOf("{analysis !== null && <AnalysisChip state={analysis} />}")).toBeGreaterThan(wordmark);
    expect(row.slice(wordmark).split('direction="right"').length - 1).toBe(2);
    expect(row).not.toContain('direction="left"');
    // The controller status stands left of the meter and REC right of it, both placed beside the meter's box, so the
    // meter stays on the centre line whatever their widths.
    const centre = row.slice(row.indexOf('<div ref={centre} className="relative flex items-center">'));
    const status = centre.indexOf("{desktop && <ControllerStatus update={updateLeft} waiting={waiting !== null} />}");
    const meter = centre.indexOf("<LoudnessBarButton outside={outside} />");
    const rec = centre.indexOf("<TopBarRecord outside={outside} />");
    expect(status).toBeGreaterThan(-1);
    expect(centre.slice(0, status)).toContain('<div className="absolute inset-y-0 right-full mr-3 flex items-center">');
    expect(meter).toBeGreaterThan(status);
    expect(rec).toBeGreaterThan(meter);
    expect(centre).toContain('<div ref={rec} className="absolute inset-y-0 left-full ml-[6px] flex items-center gap-[6px]">');
    // «Automix» stands before REC, inside the box the right group is measured against; its word goes where the meter narrows.
    const automix = centre.indexOf("<AutomixBarButton wordClassName={AUTOMIX_WORD} />");
    expect(automix).toBeGreaterThan(centre.indexOf("<div ref={rec}"));
    expect(automix).toBeLessThan(rec);
    expect(bar).toContain('export const AUTOMIX_WORD = "@max-[1250px]/topbar:hidden";');
    // It gives way to the wordmark in the bar's left half: the name first, then the chip (measured widths, TopBar.tsx).
    expect(bar).toContain('const CONTROLLER_TIERS = { chip: "@max-[900px]/topbar:hidden", name: "@max-[1765px]/topbar:sr-only", full: "@max-[1805px]/topbar:sr-only" } as const;');
    const right = row.slice(row.indexOf('<div className="ml-auto flex items-center gap-1.5">'));
    expect(right.indexOf('{right.panelRight && <PagePanelBarToggle side="right" />}')).toBeGreaterThan(-1);
    expect(right.indexOf('{right.panelRight && <PagePanelBarToggle side="right" />}')).toBeGreaterThan(right.indexOf("<BackgroundSettingsButton"));
    // A page without a panel shows no button for it.
    expect(bar).toContain("if (!panel) return null;");
    // They take the pointer back like every bar button (24 px, the shared panel button), and say their state.
    expect(bar).toContain('className={cn("pointer-events-auto", className)} />');
    expect(bar).toContain("title={panel.title} label={panelToggleLabel(panel.name, panel.shown)} pressed={panel.shown}");
    expect(read("../src/components/ui/PanelToggle.tsx")).toMatch(/export const panelToggleButton = "flex size-\[28px\] shrink-0 /);
  });
  test("a change of the corner padding makes WebKit measure the bar again", () => {
    // WebKit keeps a size container's queries when only its own padding changes (seen in the Mac app on leaving full
    // screen, 2026-12-06, and reproduced in a bare WKWebView on 2026-12-07): the bar takes its container off for one pass.
    const effect = bar.slice(bar.indexOf("const content = useRef<HTMLDivElement>(null);"), bar.indexOf('const mac = host === "overlay";'));
    expect(effect).toContain('el.style.containerType = "normal";');
    expect(effect.indexOf("void el.offsetWidth;")).toBeGreaterThan(effect.indexOf('el.style.containerType = "normal";'));
    expect(effect.indexOf('el.style.containerType = "";')).toBeGreaterThan(effect.indexOf("void el.offsetWidth;"));
    expect(effect).toContain("}, [host]);");
    expect(bar).toContain('"px-3")} ref={content}>');
  });
  test("on Windows the right panel's button stands with the left ones only when it would reach REC", () => {
    const row = bar.slice(bar.indexOf('<div data-top-bar-content className={cn("@container/topbar relative flex h-full w-full items-center gap-1.5 [--spacing:0.3125rem]"'));
    const leftTwin = row.indexOf('{windows && !right.panelRight && <PagePanelBarToggle side="right" />}');
    expect(leftTwin).toBeGreaterThan(row.indexOf('<PagePanelBarToggle side="left" />'));
    expect(leftTwin).toBeLessThan(row.indexOf('<div className={cn("absolute inset-0 flex items-center justify-center"'));
    expect(bar).toContain('const windows = host === "custom";');
  });
  test("the panel buttons never drop out as the window narrows: a hidden panel takes no room, so they are how it comes back", () => {
    const toggles = bar.slice(bar.indexOf("function PagePanelBarToggle"), bar.indexOf("/**\n * The top bar, in every host"));
    expect(toggles.length).toBeGreaterThan(100);
    expect(toggles).not.toContain("topbar:hidden");
    expect(toggles).not.toContain("topbar:sr-only");
    for (const use of ['<PagePanelBarToggle side="left" />', '{right.panelRight && <PagePanelBarToggle side="right" />}']) expect(bar).toContain(use);
    // The right panel's two places split on one flag, so exactly one shows.
    expect(bar.match(/PagePanelBarToggle side="right"/g)).toHaveLength(2);
    expect(bar).toContain('{windows && !right.panelRight && <PagePanelBarToggle side="right" />}');
  });
  test("the theme and a dropped background stay in reach from the palette and Settings", () => {
    const palette = read("../src/components/CommandPalette.tsx");
    expect(palette).toContain('setTheme(theme === "dark" ? "light" : "dark")');
    expect(palette).toContain('onSelect={() => go("/settings?section=appearance")}');
    const settings = read("../src/pages/Settings.tsx");
    expect(settings).toContain("<ThemeSwitch />");   // «Θέμα εμφάνισης», components/ThemeSwitch.tsx
    expect(settings).toContain("<BackgroundPicker compact hideLabel />");
  });
  test("no transform, so text, borders and the meter's gaps land on whole pixels", () => {
    // The old 1.25 scale put every edge at 1.25 px per px: soft text, and 1 px meter gaps that came out 1 or 2 px wide.
    for (const banned of ["scale-125", "origin-top-left", "-translate-x-1/2", "-translate-y-1/2"]) expect(bar).not.toContain(banned);
    expect(bar).toContain("[--spacing:0.3125rem]");
    const meter = read("../src/components/MasterMeter.tsx");
    // The meter's LEDs are a mask tile of whole pixels (a lamp of step − 1 px, then a 1 px gap), and the bar's row is
    // 188 px of 4 px LEDs (200 until 2026-12-11: the 12 px went to the button's chevron, so the chip kept its width).
    expect(meter).toContain("const ledMask = (step: number, height: number): string =>");
    expect(meter).toContain("WebkitMaskSize: `${segment}px ${row}px`, maskSize: `${segment}px ${row}px`");
    expect(read("../src/components/layout/AppearanceControls.tsx")).toContain("row={6} segment={4} className=\"w-[188px] @max-[1250px]/topbar:w-[108px]\"");
  });
  test("REC expands the same stop button beside the timer and gives the clipping mark its space back on disarm", async () => {
    const rec = read("../src/components/RecordingControls.tsx");
    expect(rec).toContain('export const barChip = "pointer-events-auto');
    expect(rec).not.toMatch(/w-\[205px\]|data-rec-stop-slot|w-\[64px\]/);
    expect(rec).not.toMatch(/data-rec-confirm|absolute top-full|Πάτα ξανά για διακοπή/);
    expect(rec.match(/\{\.\.\.stopClick\}/g)).toHaveLength(1);
    expect(rec).toContain('"cursor-pointer font-bold tracking-wider hover:bg-cm-contrast/10 hover:text-cm-text');
    expect(rec).not.toContain('"Διακοπή"');

    const { spyOn } = await import("bun:test");
    const recorder = await import("../src/lib/recorder");
    const { PlayerProvider } = await import("../src/lib/player");
    const { TopBarRecord } = await import("../src/components/RecordingControls");
    const { TooltipProvider } = await import("../src/components/ui/tooltip");
    const state = spyOn(recorder, "useRecording");
    const render = () => renderToString(createElement(PlayerProvider, {
      children: createElement(TooltipProvider, null, createElement(TopBarRecord, { outside: false })),
    }));
    const recording = { status: "on", seconds: 4, clipped: 1, armed: false } as const;
    try {
      state.mockReturnValue(recording);
      const square = render();
      expect(square).toContain("data-rec-clipped=");
      expect(square).toContain("size-[8px] shrink-0 rounded-full bg-cm-rose motion-safe:animate-pulse");
      expect(square).toMatch(/<button[^>]*data-rec-stop="idle"[^>]*class="(?=[^"]*mr-\[2px\])(?=[^"]*size-\[21px\])[^"]*rounded-\[5px\]/);

      state.mockReturnValue({ ...recording, armed: true });
      const armed = render();
      expect(armed.match(/<button\b/g)).toHaveLength(1);
      expect(armed).not.toContain("data-rec-clipped");
      expect(armed).toMatch(/data-rec-time[^>]*>00:04<\/span><button[^>]*aria-label="Σίγουρα; Διακοπή εγγραφής"[^>]*data-rec-stop="armed"/);
      expect(armed).toContain('data-tip="Σίγουρα; Διακοπή εγγραφής"');
      expect(armed).toMatch(/rounded-\[5px\][^"]*h-\[21px\][^"]*min-w-\[49px\][^"]*px-\[6px\][^"]*text-\[12\.5px\][^"]*font-semibold/);
      expect(armed).toMatch(/<svg[^>]*class="[^"]*size-\[11px\][^"]*"[^>]*>.*<\/svg>Σίγουρα;<\/button>/);

      state.mockReturnValue(recording);
      expect(render()).toContain("data-rec-clipped=");

      state.mockReturnValue({ ...recording, status: "stopping" });
      expect(render()).toMatch(/<button[^>]*disabled=""[^>]*aria-label="Αποθήκευση…"[^>]*data-rec-stop="saving"/);
    } finally {
      state.mockRestore();
    }
  });
});

describe("the update chip", () => {
  const base = { version: "1.0.1", percent: null, error: null, needs_password: false, checked_at: null } as const;
  const chip = (state: Record<string, unknown>, props = {}) => renderToString(createElement(UpdateChip, { state: { ...base, ...state } as never, ...props }));
  test("one actionable chip with a cyan download icon, and a ring during download", () => {
    const found = chip({ phase: "found" });
    const ready = chip({ phase: "ready" });
    for (const html of [found, ready]) {
      expect(html).toContain("v1.0.1 διαθέσιμη · αναβάθμιση;");
      expect(html).toContain('class="size-4 shrink-0 text-cm-cyan"');
      expect(html).toContain("hover:border-cm-cyan/50 hover:bg-cm-contrast/10 dark:hover:border-cm-cyan/50");
      expect(html).not.toContain("data-status");
    }
    expect(found).toMatch(/aria-label="[^"]*λήψη, κλείσιμο, εγκατάσταση και επανεκκίνηση/);
    expect(ready).toMatch(/aria-label="[^"]*κατέβηκε[^"]*κλείσιμο, εγκατάσταση και επανεκκίνηση/);
    const downloading = chip({ phase: "downloading", percent: 40 });
    expect(downloading).toContain('data-status="running"');
    expect(downloading).toContain("v1.0.1 · λήψη 40%");
    expect(downloading).toContain(">40%</span>");
    expect(downloading).not.toContain("data-spinning");
    expect(chip({ phase: "downloading" })).toContain("data-spinning");
    expect(downloading).toMatch(/aria-label="[^"]*Άνοιγμα των ενημερώσεων στις Ρυθμίσεις/);
    for (const html of [found, downloading, ready]) {
      expect(html.match(/<button\b/g)).toHaveLength(1);
      expect(html).not.toContain('role="img"');
      expect(html).not.toContain('role="status"');
    }
    const short = chip({ phase: "found" }, { short: true });
    expect(short).toContain(">v1.0.1</span>");
    expect(short).not.toContain(">v1.0.1 διαθέσιμη");
    expect(short).toContain('data-tip="v1.0.1 διαθέσιμη');
    expect(chip({ phase: "downloading", percent: 40 }, { short: true })).not.toContain(">v1.0.1 · λήψη 40%");
    expect(chip({ phase: "found" }, { short: true, hidden: true })).toContain("absolute left-0 invisible w-max");
    const bar = read("../src/components/layout/TopBar.tsx");
    expect(bar).toContain('onClick={() => { glyph.play(); void upgrade(); }}');
    expect(bar).toContain('{...glyph.hover}');
  });

  test("the mounted announcement names the phase and skips progress updates", () => {
    const say = (state: Record<string, unknown>) => updateAnnouncement({ ...base, ...state } as never);
    expect(say({ phase: "found" })).toBe("Βρέθηκε ενημέρωση v1.0.1");
    expect(say({ phase: "downloading", percent: 40 })).toBe("Λήψη της ενημέρωσης v1.0.1");
    expect(say({ phase: "downloading", percent: 45 })).toBe(say({ phase: "downloading", percent: 40 }));
    expect(say({ phase: "ready" })).toBe("Ενημέρωση v1.0.1 έτοιμη");
    for (const phase of ["idle", "checking", "unavailable"]) {
      expect(say({ phase })).toBe("");
      expect(chip({ phase })).toBe("");
    }
    expect(updateAnnouncement(null)).toBe("");
    const bar = read("../src/components/layout/TopBar.tsx");
    expect(bar).toContain('<span role="status" data-update-announce className="sr-only">{updateAnnouncement(update)}</span>');
    expect(bar.indexOf("data-update-announce")).toBeLessThan(bar.indexOf("<UpdateChip state={update}"));
  });

  test("only the left placement replaces the wordmark and narrows the controller and meter layout", () => {
    const bar = read("../src/components/layout/TopBar.tsx");
    expect(bar).toContain("const updateLeft = updating && !job;");
    expect(bar).toContain('updateLeft ? "hidden" : wordmark.any');
    expect(bar).toContain('<ControllerStatus update={updateLeft} waiting={waiting !== null} />');
    expect(bar).toContain("updateLeft ? UPDATE_STATIC :");
    expect(bar).not.toMatch(/macJob|UPDATE_CHIP_GONE|CONTROLLER_TIERS_UPDATE_JOB/);
    const update = bar.indexOf("{updateLeft && update && <UpdateChip state={update} windows={windows} />}");
    expect(update).toBeGreaterThan(bar.indexOf("data-top-bar-wordmark"));
    expect(update).toBeLessThan(bar.indexOf("{waiting !== null && <AnalysisWaitingChip text={waiting} />}"));
    expect(bar).toContain('{updating && job && update && <UpdateChip state={update} short hidden={!right.update} measureRef={updateRef} />}');

    const point = (cls: string) => Number(/@max-\[(\d+)px\]/.exec(cls)?.[1]);
    for (const host of ["mac", "windows"] as const) {
      for (const tier of Object.values(UPDATE_TIERS[host])) {
        expect(tier.short).toBe(`hidden ${tier.full.replace(":hidden", ":inline")}`);
        expect(point(tier.full)).toBeGreaterThan(point(UPDATE_STATIC));
      }
    }
    const classes = (html: string) => html.match(/class="[^"]*@max-[^"]*"/g);
    const found = chip({ phase: "found" });
    const ready = chip({ phase: "ready" });
    expect(classes(found)?.length).toBeGreaterThan(0);
    expect(classes(found)).toEqual(classes(ready));
  });
});
