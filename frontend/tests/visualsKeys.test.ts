import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { VisualsShortcuts } from "../src/components/visuals/VisualsShortcuts";
import { VISUALS_SCENES } from "../src/lib/visuals";
import {
  VISUALS_KEY_TABLE, shortcutGroups, visualsKeyAction, type VisualsKeyEvent,
} from "../src/lib/visualsKeys";

const event = (over: Partial<VisualsKeyEvent> = {}): VisualsKeyEvent => ({
  key: "", code: "", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...over,
});
const context = { scene: "milkdrop", fullscreenKnown: true } as const;

describe("one visuals key table", () => {
  test("every listed binding gives its action, and every action has exactly one keyboard row", () => {
    const rows = shortcutGroups({ ...context, host: "layer", mac: false }).flatMap(group => group.rows);
    for (const entry of VISUALS_KEY_TABLE) {
      const visible = rows.filter(row => row.kind === "keyboard" && row.action === entry.action);
      expect(visible).toHaveLength(1);
      for (const binding of entry.bindings) {
        const sample = event({ key: binding.key ?? "Greek layout", code: binding.code,
          altKey: !!binding.alt, shiftKey: binding.shift === true });
        expect(visualsKeyAction(sample, context)).toBe(entry.action);
        expect(visible[0]?.kind === "keyboard" && visible[0].keys.includes(binding.cap)).toBe(true);
      }
    }
    const keyboardRows = rows.filter(row => row.kind === "keyboard");
    expect(keyboardRows.map(row => row.action).sort()).toEqual(VISUALS_KEY_TABLE.map(row => row.action).sort());
    for (const row of keyboardRows) {
      const table = VISUALS_KEY_TABLE.find(entry => entry.action === row.action)!;
      for (const cap of row.keys) expect(table.bindings.some(binding => binding.cap === cap)).toBe(true);
    }
  });

  test("physical letters work under a Greek layout and a different physical key cannot impersonate them", () => {
    const greek: Record<string, string> = { N: "ν", P: "π", H: "η", L: "λ", R: "ρ", F: "φ", S: "σ", T: "τ", W: "ς" };
    for (const row of VISUALS_KEY_TABLE) for (const binding of row.bindings) {
      if (!binding.code?.startsWith("Key")) continue;
      expect(visualsKeyAction(event({ key: greek[binding.cap], code: binding.code }), context)).toBe(row.action);
      expect(visualsKeyAction(event({ key: binding.cap.toLowerCase(), code: "KeyZ" }), context)).toBeNull();
    }
  });

  test("every binding refuses extra modifiers; only ? permits Shift and only Enter permits Alt", () => {
    for (const row of VISUALS_KEY_TABLE) for (const binding of row.bindings) {
      const sample = event({ key: binding.key ?? "", code: binding.code,
        altKey: !!binding.alt, shiftKey: binding.shift === true });
      expect(visualsKeyAction({ ...sample, metaKey: true }, context)).toBeNull();
      expect(visualsKeyAction({ ...sample, ctrlKey: true }, context)).toBeNull();
      if (!binding.alt) expect(visualsKeyAction({ ...sample, altKey: true }, context)).toBeNull();
      else expect(visualsKeyAction({ ...sample, altKey: false }, context)).toBeNull();
      if (!binding.shift) expect(visualsKeyAction({ ...sample, shiftKey: true }, context)).toBeNull();
    }
  });

  test("literal ?, physical Shift+Slash, F1 and Alt+Enter have their exact examples", () => {
    expect(visualsKeyAction(event({ key: "?" }), context)).toBeNull();
    expect(visualsKeyAction(event({ key: "?", code: "Semicolon", shiftKey: true }), context)).toBe("shortcuts");
    expect(visualsKeyAction(event({ key: "/", code: "Slash", shiftKey: true }), context)).toBe("shortcuts");
    expect(visualsKeyAction(event({ key: "/", code: "Slash" }), context)).toBeNull();
    expect(visualsKeyAction(event({ key: "F1" }), context)).toBe("shortcuts");
    expect(visualsKeyAction(event({ key: "Enter", altKey: true }), context)).toBe("fullscreen");
    expect(visualsKeyAction(event({ key: "Enter", altKey: true, shiftKey: true }), context)).toBeNull();
    expect(visualsKeyAction(event({ key: "Enter" }), context)).toBeNull();
  });

  test("only MilkDrop takes preset keys and full screen is taken only where known", () => {
    for (const scene of VISUALS_SCENES) for (const row of VISUALS_KEY_TABLE) {
      const binding = row.bindings[0]!;
      const sample = event({ key: binding.key ?? "", code: binding.code, altKey: !!binding.alt,
        shiftKey: binding.shift === true });
      expect(visualsKeyAction(sample, { scene: scene.value, fullscreenKnown: true }))
        .toBe(row.milkdrop && scene.value !== "milkdrop" ? null : row.action);
      if (row.fullscreen) expect(visualsKeyAction(sample, { scene: scene.value, fullscreenKnown: false })).toBeNull();
    }
  });

  test("unowned deck and screenshot keys are left alone", () => {
    for (const char of ["I", "O", "C", "D", "M"]) {
      expect(visualsKeyAction(event({ key: char.toLowerCase(), code: `Key${char}` }), context)).toBeNull();
    }
    for (const key of [" ", "1", "2", "3", "4", "5", "6", "7", "8"]) {
      expect(visualsKeyAction(event({ key }), context)).toBeNull();
    }
    // Repeat and trust are deliberately not interpreted by this pure function; the listener consumes a held key.
    const held = { ...event({ code: "KeyF" }), repeat: true, isTrusted: false };
    expect(visualsKeyAction(held, context)).toBe("favourite");
  });
});

describe("shortcut groups and overlay", () => {
  test("B is listed under Presets on both MilkDrop hosts", () => {
    for (const host of ["layer", "window"] as const) {
      const rows = shortcutGroups({ ...context, host, mac: false }).find(group => group.title === "Presets")?.rows;
      expect(rows).toContainEqual({ kind: "keyboard", action: "presetList", label: "Λίστα presets", keys: ["B"] });
    }
  });
  test("groups follow scene and host, with deck keys and gestures separate from owned bindings", () => {
    for (const scene of VISUALS_SCENES) for (const host of ["layer", "window"] as const) {
      const groups = shortcutGroups({ scene: scene.value, host, mac: false });
      expect(groups.map(group => group.title)).toEqual([
        ...(scene.value === "milkdrop" ? ["Presets"] : []), ...(host === "layer" ? ["Decks"] : []), "Παράθυρο", "Εμφάνιση",
      ]);
      const gestures = groups.flatMap(group => group.rows).filter(row => row.kind === "gesture");
      expect(gestures.map(row => row.gesture)).toEqual([
        ...(scene.value === "milkdrop" ? ["Δεξί κλικ"] : []), "Διπλό κλικ",
      ]);
      const decks = groups.flatMap(group => group.rows).filter(row => row.kind === "deck");
      expect(decks.map(row => row.keys)).toEqual(host === "layer" ? [["Space"], ["1", "8"]] : []);
      for (const row of [...gestures, ...decks]) expect("action" in row).toBe(false);
      expect(groups.flatMap(group => group.rows).some(row => "keys" in row && row.keys.includes("W"))).toBe(host === "layer");
      expect(visualsKeyAction(event({ key: "ς", code: "KeyW" }), { scene: scene.value, fullscreenKnown: true, host }))
        .toBe(host === "layer" ? "moveOut" : null);
    }
  });

  test("unknown full screen removes its key and double-click rows, keeping Esc and the rest", () => {
    const groups = shortcutGroups({ ...context, fullscreenKnown: false, host: "window", mac: true });
    const rows = groups.flatMap(group => group.rows);
    expect(rows.some(row => row.kind === "keyboard" && row.action === "fullscreen")).toBe(false);
    expect(rows.some(row => row.kind === "gesture" && row.gesture === "Διπλό κλικ")).toBe(false);
    expect(rows.find(row => row.kind === "keyboard" && row.action === "escape")?.label).toContain("κλείσιμο παραθύρου");
    expect(rows.some(row => row.kind === "keyboard" && row.action === "shortcuts")).toBe(true);
  });

  test("the Mac's Alt+Enter is displayed as separate modifier and return caps", () => {
    for (const mac of [true, false]) {
      const row = shortcutGroups({ ...context, host: "layer", mac }).flatMap(group => group.rows)
        .find(row => row.kind === "keyboard" && row.action === "fullscreen");
      expect(row && "keys" in row && row.keys).toEqual([mac ? "⌥↩" : "Alt+Enter"]);
    }
  });

  test("the rendered overlay is a note, uses dark key caps and an accessible X, and becomes inert while closing", () => {
    const render = (closing: boolean) => renderToString(createElement(VisualsShortcuts,
      { ...context, host: "layer", mac: true, closing, onClose: () => {} }));
    const html = render(false);
    expect(html).toContain('role="note"');
    expect(html).toContain("data-visuals-shortcuts");
    expect(html).toContain("cm-visuals-keys");
    expect(html).toContain('aria-label="Κλείσιμο συντομεύσεων"');
    expect(html).toContain("border-white/25");
    expect(html).toContain("<kbd");
    expect(html).toContain("ή");
    expect(html).toContain("Δεξί κλικ");
    expect(html).not.toContain('role="dialog"');
    expect(html).not.toContain('data-state="open"');
    expect(html).not.toContain("data-closing");
    expect(html).not.toContain("inert=");
    expect(render(true)).toContain('inert=""');
    expect(render(true)).toContain('data-closing=""');
    expect(render(true)).toContain('disabled=""');
  });
});
