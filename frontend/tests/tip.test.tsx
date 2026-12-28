import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { CUE_TIME_FIELD } from "../src/components/PlayerCues";
import { BARS_FIELD } from "../src/components/transitions/TransitionLength";
import { MenuKeys, TipKeys, TipWithKey } from "../src/components/ui/KeyboardHint";
import { holdWholeWidth } from "../src/lib/wholeWidth";
import { keyStep } from "../src/components/ui/ScrubField";
import { SmartChip } from "../src/components/ui/SmartChip";
import { mayOpen, Tip, Tooltip, TooltipBubble, TooltipProvider } from "../src/components/ui/tooltip";
import { isLeftPanelShortcut, isRightPanelShortcut, isSplitShortcut, leftPanelShortcutText, rightPanelShortcutText, splitShortcutText } from "../src/lib/pagePanels";
import { isSettingsShortcut } from "../src/lib/settingsWindow";
import { tagKeyAction } from "../src/lib/tagKeys";
import { EDITOR_COPY } from "../src/lib/transitions/copy";
import { isVisualsShortcut, visualsShortcutText } from "../src/lib/visuals";

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

test("the open tooltip renders a centered borderless bubble, with one cap per key", () => {
  const html = renderToStaticMarkup(
    <TooltipProvider><Tooltip open><TooltipBubble>
      <TipWithKey shortcut="⇧⌘S">Εναλλαγή πλαϊνής γραμμής</TipWithKey>
    </TooltipBubble></Tooltip></TooltipProvider>,
  );
  const bubble = html.match(/<div[^>]*data-slot="tooltip-content"[^>]*>/)?.[0] ?? "";
  expect(bubble).toContain('data-align="center"');
  expect(bubble).toContain("cm-tip ");
  expect(bubble).toContain("max-w-xs");
  expect(bubble).toContain("font-medium");
  expect(bubble).toContain("shadow-cm-tip");
  expect(bubble).toContain("fade-in-0");
  expect(bubble).not.toMatch(/\bborder\b|\bsurface-menu\b/);
  expect(html).not.toMatch(/data-tip-arrow|<svg|<kbd/);
  // Since 2026-12-14 (the owner): each key its own cap, as in the Mac's menus, never one pill for the whole shortcut.
  expect(html).toMatch(/Εναλλαγή πλαϊνής γραμμής<\/span><span data-tip-keys="⇧⌘S" class="[^"]*"><span data-tip-key="" class="[^"]*bg-\(--cm-tip-key\)[^"]*cm-key-glyph[^"]*">⇧<\/span><span data-tip-key="" class="[^"]*cm-key-glyph[^"]*">⌘<\/span><span data-tip-key="" class="[^"]*">S<\/span><\/span>/);
  expect(html.match(/data-tip-keys="[^"]*" class="([^"]*)"/)?.[1]).not.toContain("--cm-tip-key");
  const source = read("components/ui/tooltip.tsx");
  expect(source).toContain("sideOffset = 4");
  expect(source).toContain("sideOffset={sideOffset}");
  expect(source).toContain("<TooltipPrimitive.Portal><TooltipBubble {...props} />");
  expect(source).not.toContain("TooltipPrimitive.Arrow");
  const css = read("index.css").match(/\.cm-tip \{([^}]+)\}/)?.[1];
  expect(css).toContain("border-radius: 0.875rem / max(0.625rem, calc(1.75rem - 50%));");
  expect(css).not.toMatch(/\bborder(?:-width|-style|-color)?:/);
});

test("the tooltip's keys keep each word, glyph, and alternative distinct", () => {
  const caps = (combo: string) => [...renderToStaticMarkup(<TipKeys combo={combo} />).matchAll(/<span data-tip-key="" class="[^"]*">([^<]*)<\/span>/g)].map(m => m[1]);
  expect(caps("Ctrl+Shift+O")).toEqual(["Ctrl", "Shift", "O"]);
  expect(caps("⌘,")).toEqual(["⌘", ","]);
  // Alternatives: a plain slash between the caps, in no cap of its own; a lone slash key is a cap.
  expect(caps("↑ / ↓")).toEqual(["↑", "↓"]);
  expect(renderToStaticMarkup(<TipKeys combo="↑ / ↓" />)).toContain('<span class="inline-flex w-2 justify-center opacity-70">/</span>');
  expect(caps("/")).toEqual(["/"]);
  expect(renderToStaticMarkup(<TipWithKey>Βοήθεια</TipWithKey>)).toBe("Βοήθεια");
});

test("a menu row's keys are the tooltips' caps, one per key, in the menu's own colours", () => {
  // The owner, 2026-12-28: «⌘,» as plain text at the end of a menu row looked poor beside the tooltips' caps.
  const html = renderToStaticMarkup(<MenuKeys combo="⌘," />);
  expect(html).toMatch(/^<span data-menu-keys="⌘," class="[^"]*text-cm-muted[^"]*"><span data-menu-key="" class="[^"]*h-4\.5[^"]*\bw-4\.5\b[^"]*bg-cm-contrast\/10[^"]*cm-key-glyph[^"]*">⌘<\/span><span data-menu-key="" class="[^"]*bg-cm-contrast\/10[^"]*">,<\/span><\/span>$/);
  expect(html).not.toContain("--cm-tip");
  const caps = (combo: string) => [...renderToStaticMarkup(<MenuKeys combo={combo} />).matchAll(/<span data-menu-key="" class="[^"]*">([^<]*)<\/span>/g)].map(m => m[1]);
  expect(caps("Ctrl+,")).toEqual(["Ctrl", ","]);
  expect(caps("?")).toEqual(["?"]);
  expect(caps("← / →")).toEqual(["←", "→"]);
  // Whole pixels: a one-character key is an 18 px square, and a word is held at the next whole pixel by its ref.
  expect(html).toMatch(/<span data-menu-key="" class="[^"]*\bw-4\.5\b[^"]*">,<\/span>/);
  expect(renderToStaticMarkup(<MenuKeys combo="Space" />)).toMatch(/class="[^"]*min-w-4\.5 px-1[^"]*">Space</);
  expect(read("components/ui/KeyboardHint.tsx")).toContain("ref={[...key].length > 1 ? holdWholeWidth : undefined}");
  const box = (width: string) => ({ style: {} as Record<string, string>, width });
  const computed = globalThis.getComputedStyle;
  globalThis.getComputedStyle = ((el: { width: string }) => ({ width: el.width })) as never;
  try {
    const word = box("38.21875px"), whole = box("18px"), inline = box("auto");
    for (const el of [word, whole, inline]) holdWholeWidth(el as never);
    holdWholeWidth(null);
    expect(word.style.minWidth).toBe("39px");
    expect(whole.style.minWidth).toBeUndefined();
    expect(inline.style.minWidth).toBeUndefined();
  } finally {
    globalThis.getComputedStyle = computed;
  }
  // The menu itself is as wide as its widest row: all four panels are held at a whole width, so the keys at the
  // right edge of a row stand on whole pixels.
  expect(read("components/ui/context-menu.tsx").match(/ref=\{holdWholeWidth\}/g)).toHaveLength(2);
  expect(read("components/ui/dropdown-menu.tsx").match(/ref=\{holdWholeWidth\}/g)).toHaveLength(2);
  // One shared menu component draws them, and a row with keys stays as high as one without (18 px caps, 16 px line).
  const menu = read("components/ui/context-menu.tsx");
  expect(menu).toContain('{typeof children === "string" ? <MenuKeys combo={children} /> : children}');
  expect(menu).toContain('"-my-px ml-auto inline-flex shrink-0 items-center pl-4 font-sans"');
  expect(menu).not.toContain("font-mono text-2xs text-cm-faint");
});

test("the top-bar and panel tips show the shortcuts accepted by their handlers", () => {
  const topBar = read("components/layout/TopBar.tsx");
  const controls = read("components/layout/AppearanceControls.tsx");
  const nav = read("components/layout/NavBar.tsx");
  expect(topBar).toContain('shortcut={side === "right" ? RIGHT_PANEL_KEY : side === "split" ? SPLIT_KEY : LEFT_PANEL_KEY}');
  expect(topBar).toMatch(/isRightPanelShortcut\(event, mac\)[^\n]*\n[^}]*togglePagePanel\("right"\)/);
  expect(topBar).toMatch(/isSplitShortcut\(event, mac\)[^\n]*\n[^}]*togglePagePanel\("split"\)/);
  expect(topBar).toMatch(/isLeftPanelShortcut\(event, mac\)[^\n]*\n[^}]*togglePagePanel\("left"\)/);
  expect(read("components/ui/PanelToggle.tsx")).toContain("<TipWithKey shortcut={shortcut}>{label}</TipWithKey>");
  expect(read("components/ui/ResizeHandle.tsx")).toContain("<TipWithKey shortcut={collapse.shortcut}>{HANDLE_CLICK_TIP}</TipWithKey>");
  expect(read("components/CommandPalette.tsx")).toContain('(e.metaKey || e.ctrlKey) && letterFromEvent(e) === "k"');
  for (const source of [controls, nav]) expect(source).toContain('<TipWithKey shortcut={isMacPlatform() ? "⌘K" : "Ctrl+K"}>Αναζήτηση</TipWithKey>');
  expect(controls).toContain('label: "Ρυθμίσεις", shortcut: mac ? "⌘," : "Ctrl+,"');
  expect(read("components/SettingsDialog.tsx")).toMatch(/isSettingsShortcut\(event, mac\)[^\n]*\n[^]*?toggleSettings\(\)/);
  expect(controls).toContain("<TipWithKey shortcut={visualsShortcutText(isMacPlatform())}>Οπτικά</TipWithKey>");
  expect(controls).toMatch(/data-visuals-open\s+onClick=\{\(\) => \{ setOpen\(false\); openVisuals\(\);/);
  expect(read("components/visuals/VisualsMode.tsx")).toMatch(/isVisualsShortcut\(event, mac\)[^\n]*\n[^}]*toggleVisuals\(\)/);

  for (const mac of [true, false]) {
    const mod = { metaKey: mac, ctrlKey: !mac, altKey: false, shiftKey: false };
    const prefix = mac ? "⌘" : "Ctrl+";
    expect(leftPanelShortcutText(mac)).toBe(`${prefix}B`);
    expect(isLeftPanelShortcut({ ...mod, key: "β", code: "KeyB" }, mac)).toBe(true);
    expect(rightPanelShortcutText(mac)).toBe(`${prefix}.`);
    expect(isRightPanelShortcut({ ...mod, key: ".", code: "Period" }, mac)).toBe(true);
    expect(splitShortcutText(mac)).toBe(`${prefix}\\`);
    expect(isSplitShortcut({ ...mod, key: "\\", code: "Backslash" }, mac)).toBe(true);
    expect(isSettingsShortcut({ ...mod, key: ",", code: "Comma" }, mac)).toBe(true);
    expect(visualsShortcutText(mac)).toBe(mac ? "⌘⇧O" : "Ctrl+Shift+O");
    expect(isVisualsShortcut({ ...mod, key: "Ο", code: "KeyO", shiftKey: true }, mac)).toBe(true);
  }
});

test("playback, preview, bend, reorder and reset show the keys handled by each control", () => {
  const player = read("components/MiniPlayer.tsx");
  expect(player.match(/<Tip text=\{playTip\}>\s*<button data-playback-toggle/g)).toHaveLength(2);
  expect(player).toContain('<TipWithKey shortcut="Διάστημα">Αναπαραγωγή / παύση στο deck που δέχεται τα πλήκτρα αναπαραγωγής');
  expect(player).toMatch(/!ownsPlaybackKeys\(a, primary\)\) return;[^]*?else if \(e\.code === "Space"\) \{[^]*?if \(transportOwnerOf\(deck\)\) return;[^]*?else a\.pause\(\);/);
  const editor = read("components/transitions/TransitionEditorDialog.tsx");
  expect(editor).toContain("<TipWithKey shortcut={EDITOR_COPY.previewHint}>");
  expect(EDITOR_COPY.previewHint).toBe("Διάστημα");
  expect(editor).toMatch(/if \(e\.key !== " " \|\| e\.repeat \|\| e\.defaultPrevented\) return;[^}]*togglePreview\(\);/);
  const pitch = read("components/PitchStrip.tsx");
  expect(pitch.match(/e\.code === "Space" \|\| e\.code === "Enter"/g)).toHaveLength(2);
  expect(pitch).toContain('shortcut="Διάστημα / Enter"');
  expect(read("components/SetTimeline.tsx")).toMatch(/shortcut="↑ \/ ↓"[^]*?event\.key !== "ArrowUp" && event\.key !== "ArrowDown"[^]*?moveByChevron\(i, i \+ \(event\.key === "ArrowUp" \? -1 : 1\)\)/);
  expect(read("pages/Library.tsx")).not.toMatch(/LibraryCratesSets|DEFAULT_CRATES_SHARE/);
  expect(read("lib/useResizable.ts")).toContain('else if (e.key === "Enter") next = initial;');
});

test("the tagging tips follow the navigation and rating keys, including the deck's priority on O", () => {
  const queue = read("pages/TaggingQueue.tsx");
  for (const [key, delta] of [["K", -1], ["J", 1]] as const) {
    expect(queue).toMatch(new RegExp(`shortcut="${key}"[^]*?onClick=\\{\\(\\) => move\\(${delta}\\)\\}`));
    expect(queue).toContain(`case "${key.toLowerCase()}": move(${delta});`);
  }
  expect(queue).toContain("tagKeyAction(k, e.shiftKey)");
  expect(queue).toContain('<TipWithKey shortcut={keyHint}>{a.meaning ?? a.label}</TipWithKey>');
  expect(queue).toContain('a.hint === "O" && hasPlaybackKeyOwner() ? undefined : a.hint');
  expect(queue).toContain("e.defaultPrevented || e.isComposing");
  expect(read("components/MiniPlayer.tsx")).toMatch(/KeyO: "exit"[^]*?e\.preventDefault\(\);\s*captureCue\(kind\)/);
  for (const [key, status] of [["A", "approved"], ["W", "weapon"], ["X", "avoid"]] as const) {
    expect(queue).toMatch(new RegExp(`personal_status: "${status}"[^\n]*hint: "${key}"`));
    expect(tagKeyAction(key, false, "dj")?.patch).toEqual({ personal_status: status });
  }
  for (const [key, role] of [["O", "opener"], ["B", "bridge"], ["R", "reset"], ["L", "closer"]] as const) {
    expect(queue).toMatch(new RegExp(`code: "${role}"[^\n]*hint: "${key}"`));
    expect(tagKeyAction(key, false, "dj")?.patch).toEqual({ set_role: role });
  }
});

test("the hold and scrub hints use the keys and step sizes handled by the focused controls", () => {
  const hold = read("components/ui/HoldButton.tsx");
  expect(hold).toContain('<TipWithKey shortcut="Διάστημα / Enter">{hint}</TipWithKey>');
  expect(hold.match(/e\.key !== " " && e\.key !== "Enter"/g)).toHaveLength(2);
  expect(read("components/ui/ScrubField.tsx")).toContain("<TooltipContent>{tip ?? hint}</TooltipContent>");
  const cue = read("components/PlayerCues.tsx");
  const bars = read("components/transitions/TransitionLength.tsx");
  expect(cue).toContain("tip={timeTip}");
  expect(bars).toContain("tip={lengthTip}");
  expect(cue).toContain('<TipWithKey shortcut="↑ / ↓">±0,1 s</TipWithKey>');
  expect(cue).toContain('<TipWithKey shortcut={mac ? "⇧↑ / ⇧↓" : "Shift+↑ / Shift+↓"}>±1 s</TipWithKey>');
  expect(cue).toContain('<TipWithKey shortcut={mac ? "⌥↑ / ⌥↓" : "Alt+↑ / Alt+↓"}>±10 ms</TipWithKey>');
  expect(bars).toContain('<TipWithKey shortcut="↑ / ↓">±1 bar</TipWithKey>');
  expect(bars).toContain('<TipWithKey shortcut={mac ? "⇧↑ / ⇧↓" : "Shift+↑ / Shift+↓"}>±4 bars</TipWithKey>');
  for (const [arrow, dir] of [["ArrowUp", 1], ["ArrowDown", -1]] as const) {
    const plain = { shiftKey: false, altKey: false };
    const shift = { ...plain, shiftKey: true };
    const alt = { ...plain, altKey: true };
    expect(keyStep(1200, arrow, plain, CUE_TIME_FIELD)).toBe(1200 + dir * 100);
    expect(keyStep(1200, arrow, shift, CUE_TIME_FIELD)).toBe(1200 + dir * 1000);
    expect(keyStep(1200, arrow, alt, CUE_TIME_FIELD)).toBe(1200 + dir * 10);
    expect(keyStep(8, arrow, plain, BARS_FIELD)).toBe(8 + dir);
    expect(keyStep(8, arrow, shift, BARS_FIELD)).toBe(8 + dir * 4);
  }
});

test("Tip: the app's bubble in place of a native title, safe without the shell's provider, nothing without a text", () => {
  const html = renderToStaticMarkup(<Tip text="Διαγραφή"><button type="button">x</button></Tip>);
  expect(html).toContain('data-slot="tooltip-trigger"');
  expect(html).toContain('data-tip="Διαγραφή"');
  expect(html).not.toContain("title=");
  expect(renderToStaticMarkup(<Tip text={undefined}><button type="button">x</button></Tip>)).toBe('<button type="button">x</button>');
});

test("a titled chip explains itself through the app's tooltip, as a button and as a plain label", () => {
  for (const html of [
    renderToStaticMarkup(<SmartChip title="Δύο μπάσα παίζουν μαζί" onClick={() => {}}>Δύο μπάσα μαζί</SmartChip>),
    renderToStaticMarkup(<SmartChip title="Δύο μπάσα παίζουν μαζί">Δύο μπάσα μαζί</SmartChip>),
  ]) {
    expect(html).toContain('data-tip="Δύο μπάσα παίζουν μαζί"');
    expect(html).not.toContain("title=");
  }
  expect(renderToStaticMarkup(<SmartChip>Χωρίς</SmartChip>)).not.toContain("tooltip-trigger");
});

test("the top bar's chips and icon buttons carry no native title, and its icons are the panel buttons' size", () => {
  const controls = read("components/layout/AppearanceControls.tsx");
  expect(controls).not.toMatch(/\btitle="/);
  // The meter, the background, and since 2026-12-11 the search and the settings.
  expect(controls.match(/<Tip side="bottom"/g)).toHaveLength(4);
  expect(controls).toMatch(/export const barIcon = "[^"]*motion-safe:active:scale-\[0\.94\][^"]*\[&_svg\]:size-\[18px\]"/);
  const rec = read("components/RecordingControls.tsx");
  expect(rec).not.toMatch(/\btitle=/);
  expect(rec.match(/<Tip side="bottom" text=\{label\}>/g)).toHaveLength(2);
  const bar = read("components/layout/TopBar.tsx");
  expect(bar).toContain('<Tip side="bottom" text={label}>');
  expect(bar).not.toMatch(/<button[^>]*\btitle=/);
});

test("a disabled button that explains why keeps its pointer events, so its title can show", () => {
  expect(read("pages/PhraseFinder.tsx")).toMatch(/title=\{saved \? "Υπάρχει ήδη cue εδώ" : [^}]+\} className="disabled:pointer-events-auto disabled:cursor-not-allowed"/);
});

test("the Library's side-panel icon buttons and the set rows' grip and play use the app's tooltip", () => {
  for (const [file, texts] of [
    // The crate's trash button is a HoldButton, whose own bubble carries its hint (tests/holdSites.test.tsx).
    ["components/library/LibraryCrates.tsx", ['"Επεξεργασία"', '"Ανάλυση"']],
    ["components/library/LibraryHistory.tsx", ['"Άνοιγμα της πλήρους σελίδας στη στήλη του set"']],
    ["components/library/LibraryArtists.tsx", ['"Άνοιγμα της πλήρους σελίδας στη στήλη του set"']],
    ["components/SetTimeline.tsx", ['"Ακρόαση"']],
  ] as const) {
    const source = read(file);
    for (const text of texts) {
      expect(source).toContain(`<Tip text=${text}>`);
      expect(source).not.toContain(`title=${text}`);
    }
  }
  const timeline = read("components/SetTimeline.tsx");
  expect(timeline).toContain('<Tip text={<TipWithKey shortcut="↑ / ↓">{REORDER_TIP}</TipWithKey>}>');
  expect(timeline).toContain('const REORDER_TIP = "Σύρε για αλλαγή θέσης ή χρησιμοποίησε τα βέλη";');
  expect(timeline).not.toContain("title={REORDER_TIP}");
  const actions = read("components/library/SetSplitActions.tsx");
  expect(actions).toContain('<Tip text={label} side="bottom">');
  expect(actions).toContain('<Tip text={name} side="bottom" off={open}>');
  // A disabled button gets no pointer events for the bubble: its name is a native title then, and only then.
  expect(actions).toContain("title={disabled ? label : undefined}");
  expect(actions).toContain("title: disabled ? name : undefined");
});

test("Tip with `off` keeps the child mounted in the same place and shows no text", () => {
  const on = renderToStaticMarkup(<Tip text="Ανενεργός" off={false}><div>x</div></Tip>);
  const off = renderToStaticMarkup(<Tip text="Ανενεργός" off><div>x</div></Tip>);
  expect(on).toContain('data-tip="Ανενεργός"');
  expect(off).toContain('data-slot="tooltip-trigger"');
  expect(off).not.toContain("data-tip");
});

test("the deck and mixer controls use the app's tooltip; a disabled one keeps its reason as a native title", () => {
  expect(read("components/DeckDock.tsx")).toContain('<Tip text={label}>');
  expect(read("components/DeckDock.tsx")).toContain('<Tip off={!xfOff} text="Ο crossfader είναι ανενεργός (Ρυθμίσεις › Decks)">');
  const fx = read("components/FxRackRow.tsx");
  expect(fx).toContain("<Tip text={title}>");
  expect(fx).toContain("title={disabled ? title : undefined}");
  expect(fx.match(/<Tip text=\{name\}>/g)).toHaveLength(2);
  expect(read("components/FxRackPicker.tsx")).toContain("<Tip text={name} off={open || peek}>");
  const pitch = read("components/PitchStrip.tsx");
  expect(pitch).toContain('<Tip text={<TipWithKey shortcut="Διάστημα / Enter">{`Bend ${sign}');
  expect(pitch).toContain("title={disabled ? REPLAY_HINT : undefined}");
  expect(read("components/BankPads.tsx")).toContain("<Tip key={item} text={`${PAD_BANK_LABEL[item]} · κουμπί ${buttons[item]} στον controller`} side={mirrored ? \"left\" : \"right\"}>");
  // The pads themselves are hit at speed: they keep the native title.
  expect(read("components/BankPads.tsx")).toContain("title={face.title}");
  expect(read("components/DeckRatingStrip.tsx")).toContain('<Tip text="Κατάσταση">');
});

test("the player's Sync, eject and volume buttons use the app's tooltip; Sync off the engine keeps its native reason", () => {
  const player = read("components/MiniPlayer.tsx");
  expect(player).toContain('<Tip text={syncNote ? syncNote.title : "Sync: κλειδώνει tempo και beats στο άλλο deck. Ξαναπάτα για να το αφήσεις."}>');
  expect(player).toContain('title={!onEngine ? "Φόρτωσε ξανά το κομμάτι για Sync" : undefined}');
  expect(player).toContain('<Tip text="Αφαίρεση track">');
  expect(player).toContain("<Tip text={`Ένταση ${Math.round(volume * 100)}%`}>");
});

test("a bubble opens only under the pointer or on a focus Tab brought, never on the focus a closing menu hands back", () => {
  const trigger = (...on: string[]) => ({ matches: (selector: string) => on.includes(selector) });
  expect(mayOpen(trigger(), false)).toBe(false);
  // Chromium matches :focus-visible on the focus a menu returns after a mouse pick, so it opens nothing.
  expect(mayOpen(trigger(":focus-visible"), false)).toBe(false);
  expect(mayOpen(trigger(":hover"), false)).toBe(true);
  expect(mayOpen(trigger(), true)).toBe(true);
  expect(mayOpen(null, false)).toBe(true);
  const tip = read("components/ui/tooltip.tsx");
  expect(tip).toContain("onOpenChange={next => setOpen(next && mayOpen(trigger.current))}");
  expect(tip).toContain("<TooltipTrigger ref={trigger} asChild");
});

test("inside Tip a popover trigger shows its open look through aria-expanded: its data-state is the tooltip's", () => {
  const controls = read("components/layout/AppearanceControls.tsx");
  expect(controls).toMatch(/export const barIcon = "[^"]*aria-expanded:bg-cm-cyan\/12 aria-expanded:text-cm-cyan[^"]*"/);
  expect(controls).toContain("aria-expanded:border-cm-cyan/60");
  const picker = read("components/FxRackPicker.tsx");
  expect(picker).toContain("aria-expanded:border-[color-mix(in_oklch,var(--deck)_60%,transparent)] aria-expanded:text-cm-text");
  expect(picker).toContain("group-aria-expanded/fxp:text-[var(--deck)]");
  // Every trigger that nests in a Tip: none may key a class on data-state.
  for (const file of ["components/layout/AppearanceControls.tsx", "components/FxRackPicker.tsx", "components/DeckRatingStrip.tsx"]) {
    expect(read(file)).not.toContain("data-[state=open]");
  }
});
