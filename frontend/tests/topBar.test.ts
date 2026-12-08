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
const { ANALYSIS_DECK_PAUSE, AnalysisChip, analysisChipText, analysisPercent, analysisState, clockText, UpdateChip, UPDATE_CHIP_GONE, UPDATE_STATIC, UPDATE_TIERS } = await import("../src/components/layout/TopBar");

const { updateAnnouncement } = await import("../src/lib/appUpdate");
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
    // Small: 12 px, on one line.
    expect(read("../src/components/layout/TopBar.tsx")).toContain('<span data-top-bar-clock className={cn("ml-1 whitespace-nowrap font-mono text-xs font-medium tabular-nums text-cm-muted",');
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
  test("right of the centre: the background and theme buttons, then the clock, dropping out in that order", () => {
    const right = bar.slice(bar.indexOf('<div className="ml-auto flex items-center gap-1.5">'));
    expect(right.length).toBeLessThan(bar.length);
    // With the nav bar's button on the right (the bar on the right), every drop point is 75 px further out: the button adds
    // 37.5 px to the group (computed from the measured points, not measured again).
    const bg = right.indexOf('<BackgroundSettingsButton className={navRight ? "@max-[1625px]/topbar:hidden" : "@max-[1550px]/topbar:hidden"} />');
    const theme = right.indexOf('<ThemeToggle tooltipSide="bottom" className={cn(barIcon, navRight ? "@max-[1550px]/topbar:hidden" : "@max-[1475px]/topbar:hidden")} />');
    // 1,050, not 1,000: the right panel's button stands 37.5 px left of the clock, and a recording's REC (centre + half the 210 px
    // meter chip + 15 + 285, when REC was 285 px wide; it is 205 since 2026-12-04, so the point is now generous) must still
    // clear it: W - 102.5 > W / 2 + 405 from 1,015 px.
    // On Windows the 150 px corner pushes the right group in: a recording's REC reaches the clock under 1,375 px (1,100 before the bar grew).
    const clock = right.indexOf('windows ? (navRight ? "@max-[1450px]/topbar:hidden" : "@max-[1375px]/topbar:hidden") : (navRight ? "@max-[1125px]/topbar:hidden" : "@max-[1050px]/topbar:hidden"))}>{clock}');
    // The bar's button is the group's last item, at the window's edge over the strip.
    expect(right.indexOf('{navRight && <NavBarToggle side="right" />}')).toBeGreaterThan(clock);
    expect(1050 - 102.5).toBeGreaterThan(1050 / 2 + 105 + 15 + 285);
    expect(bg).toBeGreaterThan(-1);
    expect(theme).toBeGreaterThan(bg);
    expect(clock).toBeGreaterThan(theme);
    // Short icon buttons that take the pointer back; the background's popover hangs under the bar from the button's right edge.
    const controls = read("../src/components/layout/AppearanceControls.tsx");
    expect(controls).toMatch(/export const barIcon = "pointer-events-auto flex size-6 /);
    expect(controls).toContain('<PopoverContent side="bottom" align="end" sideOffset={2} collisionPadding={8} className="w-72');
  });
  test("the panel buttons: the nav bar's at the bar's end of the top bar, the page's left panel after the corner, its right panel first on the right", () => {
    const row = bar.slice(bar.indexOf('<div data-top-bar-content className={cn("@container/topbar relative flex h-full w-full items-center gap-1.5 [--spacing:0.3125rem]"'));
    const sidebarButton = row.indexOf('{!navRight && <NavBarToggle side="left" />}');
    const left = row.indexOf('<PagePanelBarToggle side="left" />');
    expect(sidebarButton).toBeGreaterThan(-1);
    expect(left).toBeGreaterThan(sidebarButton);
    // The panel buttons stand beside the traffic lights and the wordmark after them (the owner, 2026-12-04: the
    // wordmark first "does not look good"); its echoes trail to the right, away from the buttons.
    const wordmark = row.indexOf("data-top-bar-wordmark");
    expect(wordmark).toBeGreaterThan(left);
    expect(row.indexOf("{analysis !== null && <AnalysisChip state={analysis} />}")).toBeGreaterThan(wordmark);
    expect(row.slice(wordmark).split('direction="right"').length - 1).toBe(2);
    expect(row).not.toContain('direction="left"');
    // The controller status stands left of the meter and REC right of it, both placed beside the meter's box, so the
    // meter stays on the centre line whatever their widths.
    const centre = row.slice(row.indexOf('<div className="relative flex items-center">'));
    const status = centre.indexOf("{desktop && <ControllerStatus update={updating} macJob={!windows && job} />}");
    const meter = centre.indexOf("<LoudnessBarButton outside={outside} />");
    const rec = centre.indexOf("<TopBarRecord outside={outside} />");
    expect(status).toBeGreaterThan(-1);
    expect(centre.slice(0, status)).toContain('<div className="absolute inset-y-0 right-full mr-3 flex items-center">');
    expect(meter).toBeGreaterThan(status);
    expect(rec).toBeGreaterThan(meter);
    expect(centre).toContain('<div className="absolute inset-y-0 left-full ml-3 flex items-center gap-3">');
    // It gives way to the wordmark in the bar's left half: the name first, then the chip (measured widths, TopBar.tsx).
    expect(bar).toContain('const CONTROLLER_TIERS = { chip: "@max-[900px]/topbar:hidden", name: "@max-[1765px]/topbar:sr-only", full: "@max-[1805px]/topbar:sr-only" } as const;');
    const right = row.slice(row.indexOf('<div className="ml-auto flex items-center gap-1.5">'));
    expect(right.indexOf('<PagePanelBarToggle side="right" className={windows')).toBeGreaterThan(-1);
    expect(right.indexOf('<PagePanelBarToggle side="right" className={windows')).toBeLessThan(right.indexOf("<BackgroundSettingsButton"));
    // A page without a panel shows no button for it; the nav bar's is always there, on one side or the other.
    expect(bar).toContain('const navRight = navPosition === "right";');
    expect(bar).toContain("if (!panel) return null;");
    // They take the pointer back like every bar button (24 px, the shared panel button), and say their state.
    expect(bar.match(/className="pointer-events-auto" \/>/g)).toHaveLength(1);
    expect(bar).toContain('className={cn("pointer-events-auto", className)} />');
    expect(bar).toContain('icon={Compass} title="Μπάρα πλοήγησης" label={navBarToggleLabel(hidden)} pressed={!hidden}');
    expect(bar).toContain("title={panel.title} label={panelToggleLabel(panel.name, panel.shown)} pressed={panel.shown}");
    expect(read("../src/components/ui/PanelToggle.tsx")).toMatch(/export const panelToggleButton = "flex size-6 shrink-0 /);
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
  test("on Windows under 1,650 px the right panel's button stands with the left ones, clear of a recording's REC", () => {
    // Measured in Chromium with the Windows host's 150 px corner: REC's stop covered the button anywhere under about 1,625 px.
    const row = bar.slice(bar.indexOf('<div data-top-bar-content className={cn("@container/topbar relative flex h-full w-full items-center gap-1.5 [--spacing:0.3125rem]"'));
    const leftTwin = row.indexOf('{windows && <PagePanelBarToggle side="right" className={navRight ? "hidden @max-[1725px]/topbar:flex" : "hidden @max-[1650px]/topbar:flex"} />}');
    expect(leftTwin).toBeGreaterThan(row.indexOf('<PagePanelBarToggle side="left" />'));
    expect(leftTwin).toBeLessThan(row.indexOf('<div className={cn("absolute inset-0 flex items-center justify-center"'));
    expect(row).toContain('<PagePanelBarToggle side="right" className={windows ? (navRight ? "@max-[1725px]/topbar:hidden" : "@max-[1650px]/topbar:hidden") : undefined} />');
    expect(bar).toContain('const windows = host === "custom";');
  });
  test("the panel buttons never drop out as the window narrows: a hidden panel takes no room, so they are how it comes back", () => {
    const toggles = bar.slice(bar.indexOf("function NavBarToggle"), bar.indexOf("/**\n * The top bar, in every host"));
    expect(toggles.length).toBeGreaterThan(100);
    expect(toggles).not.toContain("topbar:hidden");
    expect(toggles).not.toContain("topbar:sr-only");
    for (const use of ['<NavBarToggle side="left" />', '<NavBarToggle side="right" />', '<PagePanelBarToggle side="left" />', '<PagePanelBarToggle side="right" className={windows']) expect(bar).toContain(use);
    // The right panel's only hide is the Windows move: its two places split at the same width, so exactly one shows.
    expect(bar.match(/topbar:hidden"\) : undefined} \/>/g)).toHaveLength(1);
    expect(bar).toContain('navRight ? "@max-[1725px]/topbar:hidden" : "@max-[1650px]/topbar:hidden"');
    expect(bar).toContain('navRight ? "hidden @max-[1725px]/topbar:flex" : "hidden @max-[1650px]/topbar:flex"');
  });
  test("once dropped, the theme and the background stay in reach from the palette and Settings", () => {
    const palette = read("../src/components/CommandPalette.tsx");
    expect(palette).toContain('setTheme(theme === "dark" ? "light" : "dark")');
    expect(palette).toContain('onSelect={() => go("/settings?section=appearance")}');
    const settings = read("../src/pages/Settings.tsx");
    expect(settings).toContain('ariaLabel="Θέμα εμφάνισης"');
    expect(settings).toContain("<BackgroundPicker compact hideLabel />");
  });
  test("no transform, so text, borders and the meter's gaps land on whole pixels", () => {
    // The old 1.25 scale put every edge at 1.25 px per px: soft text, and 1 px meter gaps that came out 1 or 2 px wide.
    for (const banned of ["scale-125", "origin-top-left", "-translate-x-1/2", "-translate-y-1/2"]) expect(bar).not.toContain(banned);
    expect(bar).toContain("[--spacing:0.3125rem]");
    const meter = read("../src/components/MasterMeter.tsx");
    // The meter's LEDs are a mask tile of whole pixels (a lamp of step − 1 px, then a 1 px gap), and the bar's row is
    // 200 px of 4 px LEDs.
    expect(meter).toContain("const ledMask = (step: number, height: number): string =>");
    expect(meter).toContain("WebkitMaskSize: `${segment}px ${row}px`, maskSize: `${segment}px ${row}px`");
    expect(read("../src/components/layout/AppearanceControls.tsx")).toContain("row={6} segment={4} className=\"w-40");
  });
  test("buttons take the pointer back; REC keeps its width while recording", () => {
    expect(read("../src/components/RecordingControls.tsx")).toContain('export const barChip = "pointer-events-auto');
    const rec = read("../src/components/RecordingControls.tsx");
    // As short as its words and the confirm button's 64 px slot (the owner, 2026-12-04): no fixed width any more.
    expect(rec).not.toContain("w-[205px]");
    expect(rec).toContain('<span data-rec-stop-slot className="flex w-[64px] shrink-0 items-center justify-end gap-1.5">');
    // The stop button is a square that keeps its right edge; the second press, on «Σίγουρα;», stops.
    expect(rec).toContain('state.armed && state.status !== "stopping" ? "w-[64px] bg-cm-rose text-white" : "w-[26px] bg-cm-contrast/8 text-cm-rose hover:bg-cm-rose/20"');
    expect(rec).toContain(': state.armed ? "Σίγουρα;" : <StopSquare aria-hidden className="size-3.5" />}');
    expect(rec).not.toContain('"Διακοπή"');
  });
});

describe("the update chip", () => {
  const base = { version: "1.0.1", percent: null, error: null, needs_password: false, checked_at: null } as const;
  const chip = (state: Record<string, unknown>) => renderToString(createElement(UpdateChip, { state: { ...base, ...state } as never }));
  test("found, downloading with the ring's share, ready with the cyan install button beside the text, never inside it", () => {
    const found = chip({ phase: "found" });
    expect(found).toContain('data-status="pending"');
    expect(found).toContain("Βρέθηκε ενημέρωση v1.0.1");
    expect(found).not.toContain("data-update-install");
    const downloading = chip({ phase: "downloading", percent: 40 });
    expect(downloading).toContain('data-status="running"');
    expect(downloading).toContain("Ενημέρωση v1.0.1 · λήψη 40%");
    expect(downloading).toContain(">40%</span>");
    expect(downloading).not.toContain("data-spinning");
    expect(chip({ phase: "downloading" })).toContain("data-spinning"); // no report yet: the arc turns
    const ready = chip({ phase: "ready" });
    expect(ready).toContain('data-status="done"');
    expect(ready).toContain("Ενημέρωση v1.0.1 έτοιμη");
    expect(ready).toContain("Εγκατάσταση τώρα");
    // The theme's primary pair (near-white letters on the light theme's darker cyan), and a focus ring that shows on it.
    expect(ready).toMatch(/data-update-install[^>]*class="[^"]*bg-primary text-primary-foreground/);
    expect(ready).toMatch(/data-update-install[^>]*class="[^"]*focus-visible:outline-offset-2 focus-visible:outline-cm-text/);
    expect(ready).not.toMatch(/data-update-install[^>]*class="[^"]*(text-black|text-cm-muted|outline-cm-cyan)/);
    expect(ready).not.toMatch(/<button[^>]*>(?:(?!<\/button>).)*<button/s); // no nested button
    for (const html of [found, downloading, ready]) {
      expect(html).not.toContain('role="img"'); // srText="": the button's own name says it
      expect(html).not.toContain('role="status"'); // the bar's own region, mounted before the chip, announces it
    }
    // The bar's region says the phase, never the percent, and is there (empty) before any phase shows.
    const say = (state: Record<string, unknown>) => updateAnnouncement({ ...base, ...state } as never);
    expect(say({ phase: "found" })).toBe("Βρέθηκε ενημέρωση v1.0.1");
    expect(say({ phase: "downloading", percent: 40 })).toBe("Λήψη της ενημέρωσης v1.0.1");
    expect(say({ phase: "ready" })).toBe("Ενημέρωση v1.0.1 έτοιμη");
    for (const phase of ["idle", "checking", "unavailable"]) expect(say({ phase })).toBe("");
    expect(updateAnnouncement(null)).toBe("");
    const bar = read("../src/components/layout/TopBar.tsx");
    expect(bar).toContain('<span role="status" data-update-announce className="sr-only">{updateAnnouncement(update)}</span>');
    expect(bar.indexOf("data-update-announce")).toBeLessThan(bar.indexOf("{updating && update && <UpdateChip state={update} windows={windows} job={job} />}"));
    for (const phase of ["idle", "checking", "unavailable"]) expect(chip({ phase })).toBe("");
  });
  test("stands after the job chips, takes the wordmark's place and narrows the controller status", () => {
    const bar = read("../src/components/layout/TopBar.tsx");
    const scan = bar.indexOf("{scan !== null && <ScanChip state={scan} />}");
    const update = bar.indexOf("{updating && update && <UpdateChip state={update} windows={windows} job={job} />}");
    expect(scan).toBeGreaterThan(0);
    expect(update).toBeGreaterThan(scan);
    expect(bar).toContain('updating ? "hidden" : WORDMARK_TIERS.any');
    expect(bar).toContain('<ControllerStatus update={updating} macJob={!windows && job} />');
    expect(bar).toContain('chip: "@max-[1040px]/topbar:hidden", name: "sr-only"');
    expect(bar).toContain('chip: "@max-[1135px]/topbar:hidden", name: "sr-only"');
    expect(bar).toContain("updating ? (!windows && job ? UPDATE_STATIC.macJob : UPDATE_STATIC.idle)");
    expect(bar).toContain('className={cn("flex shrink-0 items-center gap-1.5", job && UPDATE_CHIP_GONE)}');
    expect(bar).toContain("<UpdateChip state={update} windows={windows} job={job} />");
    // Literal classes (Tailwind reads the source), measured per host and with or without a job chip; the short forms
    // stand where the full ones give way.
    const point = (cls: string) => Number(/@max-\[(\d+)px\]/.exec(cls)?.[1]);
    expect(UPDATE_STATIC).toEqual({ idle: "@max-[960px]/topbar:static @max-[960px]/topbar:ml-1.5", macJob: "@max-[1135px]/topbar:static @max-[1135px]/topbar:ml-1.5" });
    expect(UPDATE_CHIP_GONE).toBe("@max-[745px]/topbar:hidden");
    const points: Record<string, number> = {};
    for (const host of ["mac", "windows"] as const) for (const job of ["idle", "job"] as const) for (const form of ["progress", "ready"] as const) {
      const tier = UPDATE_TIERS[host][job][form];
      expect(tier.short).toBe(`hidden ${tier.full.replace(":hidden", ":inline")}`);
      points[`${host}.${job}.${form}`] = point(tier.full);
    }
    expect(points).toEqual({
      "mac.idle.progress": 1155, "mac.idle.ready": 1525, "mac.job.progress": 1650, "mac.job.ready": 1945,
      "windows.idle.progress": 975, "windows.idle.ready": 1385, "windows.job.progress": 1380, "windows.job.ready": 1730,
    });
    // Each full form gives way before the meter joins the row.
    for (const value of Object.values(points)) expect(value).toBeGreaterThan(960);
    expect(bar).toMatch(/className=\{cn\(barChip, "hover:text-cm-text", ready && tiers\.full\)\}/);
  });
});
