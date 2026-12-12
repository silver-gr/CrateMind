import { VISUALS_WINDOW_LABEL, type VisualsScene } from "./visuals";

export type VisualsKeyAction = "next" | "previous" | "cut" | "auto" | "order" | "favourite"
  | "presetList" | "shortcuts" | "fullscreen" | "escape" | "trackName" | "presetName" | "moveOut";

export interface VisualsKeyEvent {
  key: string;
  code?: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

interface KeyBinding {
  key?: string;
  code?: string;
  cap: string;
  shift?: boolean;
  alt?: boolean;
}

interface KeyRow {
  action: VisualsKeyAction;
  group: "Presets" | "Παράθυρο" | "Εμφάνιση";
  label: string;
  milkdrop?: boolean;
  fullscreen?: boolean;
  layerOnly?: boolean;
  bindings: readonly KeyBinding[];
}

const letter = (char: string): KeyBinding => ({ code: `Key${char}`, cap: char });
const key = (name: string, cap = name): KeyBinding => ({ key: name, cap });

/** The bindings and their visible rows share this table. Trust, repeats and open surfaces belong to the listener. */
export const VISUALS_KEY_TABLE: readonly KeyRow[] = [
  { action: "next", group: "Presets", label: "Επόμενο preset", milkdrop: true,
    bindings: [key("ArrowRight", "→"), key("ArrowDown", "↓"), letter("N")] },
  { action: "previous", group: "Presets", label: "Προηγούμενο preset", milkdrop: true,
    bindings: [key("ArrowLeft", "←"), key("ArrowUp", "↑"), letter("P")] },
  { action: "cut", group: "Presets", label: "Επόμενο preset με άμεση αλλαγή στο beat", milkdrop: true,
    bindings: [letter("H")] },
  { action: "auto", group: "Presets", label: "Κράτημα preset / Αυτόματη αλλαγή", milkdrop: true,
    bindings: [letter("L")] },
  { action: "order", group: "Presets", label: "Τυχαία σειρά / Σειρά φακέλου", milkdrop: true,
    bindings: [letter("R")] },
  { action: "favourite", group: "Presets", label: "Αγαπημένο", milkdrop: true,
    bindings: [letter("F")] },
  { action: "presetList", group: "Presets", label: "Λίστα presets", milkdrop: true,
    bindings: [letter("B")] },
  { action: "fullscreen", group: "Παράθυρο", label: "Πλήρης οθόνη", fullscreen: true,
    bindings: [{ key: "Enter", alt: true, cap: "Alt+Enter" }] },
  { action: "escape", group: "Παράθυρο", label: "Κλείσιμο λίστας ή συντομεύσεων, έξοδος από πλήρη οθόνη ή κλείσιμο των Οπτικών",
    bindings: [key("Escape", "Esc")] },
  { action: "moveOut", group: "Παράθυρο", label: VISUALS_WINDOW_LABEL, layerOnly: true, bindings: [letter("W")] },
  { action: "shortcuts", group: "Παράθυρο", label: "Συντομεύσεις",
    bindings: [{ key: "?", shift: true, cap: "?" }, { code: "Slash", shift: true, cap: "?" }, key("F1")] },
  { action: "trackName", group: "Εμφάνιση", label: "Όνομα track: σε κάθε νέο track / πάντα / ποτέ",
    bindings: [letter("S")] },
  { action: "presetName", group: "Εμφάνιση", label: "Όνομα preset: εμφάνιση / απόκρυψη", milkdrop: true,
    bindings: [letter("T")] },
];

interface KeyContext {
  scene: VisualsScene;
  fullscreenKnown: boolean;
  host?: "layer" | "window";
}

function available(row: KeyRow, context: KeyContext): boolean {
  return (!row.milkdrop || context.scene === "milkdrop") && (!row.fullscreen || context.fullscreenKnown)
    && (!row.layerOnly || context.host !== "window");
}

function matches(binding: KeyBinding, event: VisualsKeyEvent): boolean {
  if (event.metaKey || event.ctrlKey || event.altKey !== !!binding.alt) return false;
  if (event.shiftKey !== !!binding.shift) return false;
  return binding.code ? event.code === binding.code : event.key === binding.key;
}

export function visualsKeyAction(event: VisualsKeyEvent, context: KeyContext): VisualsKeyAction | null {
  return VISUALS_KEY_TABLE.find(row => available(row, context) && row.bindings.some(binding => matches(binding, event)))?.action ?? null;
}

export type VisualsShortcutRow =
  | { kind: "keyboard"; action: VisualsKeyAction; label: string; keys: string[] }
  | { kind: "gesture"; label: string; gesture: string }
  | { kind: "deck"; label: string; keys: string[]; range?: boolean };

export interface VisualsShortcutGroup {
  title: "Presets" | "Decks" | "Παράθυρο" | "Εμφάνιση";
  rows: VisualsShortcutRow[];
}

/** Existing deck keys and picture gestures are descriptions, not bindings taken by visualsKeyAction. */
export function shortcutGroups({ scene, host, mac, fullscreenKnown = true }: {
  scene: VisualsScene;
  host: "layer" | "window";
  mac: boolean;
  fullscreenKnown?: boolean;
}): VisualsShortcutGroup[] {
  const groups: VisualsShortcutGroup[] = [];
  for (const title of ["Presets", "Decks", "Παράθυρο", "Εμφάνιση"] as const) {
    const rows: VisualsShortcutRow[] = VISUALS_KEY_TABLE.filter(row => row.group === title && available(row, { scene, fullscreenKnown, host }))
      .map(row => ({ kind: "keyboard", action: row.action,
        label: row.action === "escape" && host === "window" ? row.label.replace("κλείσιμο των Οπτικών", "κλείσιμο παραθύρου") : row.label,
        keys: [...new Set(row.bindings.map(binding => mac && binding.cap === "Alt+Enter" ? "⌥↩" : binding.cap))] }));
    if (title === "Presets" && scene === "milkdrop") rows.push({ kind: "gesture", label: "Επόμενο preset", gesture: "Δεξί κλικ" });
    if (title === "Decks" && host === "layer") rows.push(
      { kind: "deck", label: "Αναπαραγωγή / παύση", keys: ["Space"] },
      { kind: "deck", label: "Cues", keys: ["1", "8"], range: true },
    );
    if (title === "Παράθυρο" && fullscreenKnown) rows.splice(1, 0, { kind: "gesture", label: "Πλήρης οθόνη", gesture: "Διπλό κλικ" });
    if (rows.length) groups.push({ title, rows });
  }
  return groups;
}
