import {
  AppWindow, ArrowLeftRight, BookOpen, ChevronLeft, ChevronRight, CircleDot, Disc3, Flag, FolderOpen, Gauge, HistoryIcon, ImageIcon, Keyboard, LayoutNavbar,
  Lightbulb, Link2, ListCheck, Monitor, Moon, Movie, PanelLeft, PanelRight, Pause, Play, Scan, Search, SkipBack, Spiral, SplitView, StopSquare, Sun,
  AudioWaveform, Folder, Crosshair, type AppIcon,
} from "../icons";
import { CHANGELOG_TITLE } from "../appInfo";
import { seekSymbol } from "../menuSymbols";
import type { MenuScreen } from "../nativeMenu";
import { HISTORY_KEYS, HISTORY_LABELS } from "../pageHistory";
import { leftPanelShortcutText, rightPanelShortcutText, splitShortcutText, type PagePanel, type PagePanels, type PanelSide } from "../pagePanels";
import type { DeckId } from "../player";
import type { ThemeChoice } from "../theme";
import { WHATS_NEW_TITLE } from "../tour";
import { visualsShortcutText } from "../visuals";
import { SEPARATOR, tidy, type MaybeEntry, type MenuEntry } from "./entries";

/**
 * The Mac menu bar's own menus (lib/nativeMenu.ts), as pure builders. A deck's menu takes the entries of its right-click
 * menu (`deckMenuEntries`) and puts the transport and the cues before them, so the two never say different things.
 */

const MAC = true;

export interface FileMenuContext {
  recording: "off" | "starting" | "on" | "stopping";
  /** The single deck plays outside the master, where a recording would be silent. */
  outsideMaster: boolean;
  /** This install can analyse audio. */
  analysis: boolean;
  record(): void;
  stop(): void;
  setVideo(): void;
  exports(): void;
  scan(): void;
  analyse(): void;
  prep(): void;
}

export function fileMenu(c: FileMenuContext): MenuEntry[] {
  const live = c.recording === "on" || c.recording === "stopping";
  return tidy([
    live
      ? { type: "item", icon: StopSquare, label: "Διακοπή εγγραφής", disabled: c.recording === "stopping", reason: c.recording === "stopping" ? "αποθήκευση…" : undefined, onSelect: c.stop }
      : {
        type: "item", icon: CircleDot, label: "Εγγραφή set", disabled: c.recording === "starting" || c.outsideMaster,
        reason: c.outsideMaster ? "το κομμάτι παίζει εκτός master" : undefined, onSelect: c.record,
      },
    { type: "item", icon: Movie, label: "Πακέτο για YouTube…", onSelect: c.setVideo },
    { type: "item", icon: Folder, label: "Άνοιγμα φακέλου εξαγωγών", onSelect: c.exports },
    SEPARATOR,
    { type: "item", icon: Scan, label: "Σάρωση για νέα μουσική", onSelect: c.scan },
    c.analysis && { type: "item", icon: AudioWaveform, label: "Ανάλυση…", onSelect: c.analyse },
    { type: "item", icon: ListCheck, label: "Γρήγορη προετοιμασία…", onSelect: c.prep },
  ]);
}

export interface ViewMenuContext {
  back: boolean;
  forward: boolean;
  step(by: -1 | 1): void;
  palette(): void;
  panels: PagePanels;
  togglePanel(side: PanelSide): void;
  twoDeck: boolean;
  decksOnTop: boolean;
  decksShown: boolean;
  deckRating: boolean;
  set(what: "decksOnTop" | "decksShown" | "deckRating", on: boolean): void;
  theme: ThemeChoice;
  setTheme(choice: ThemeChoice): void;
  background(): void;
  visuals(): void;
  visualsWindow(): void;
  /** «Μία οθόνη» (lib/design.ts): whether it is on, and its entry. While it is on, what writes today's look or walks its pages is out. */
  design?: { one: boolean; entry: MaybeEntry };
}

/** The three choices of `ThemeSwitch`, in its order. */
const THEMES: readonly { value: ThemeChoice; label: string; icon: AppIcon }[] = [
  { value: "system", label: "Σύστημα", icon: Monitor },
  { value: "light", label: "Ηλιακό Φως", icon: Sun },
  { value: "dark", label: "Νυχτερινό Κενό", icon: Moon },
];

export function viewMenu(c: ViewMenuContext): MenuEntry[] {
  const today = !c.design?.one;
  const keys = HISTORY_KEYS(MAC);
  const panel = (side: PanelSide, own: PagePanel | null, icon: AppIcon, shortcut: string): MaybeEntry =>
    own && { type: "check", icon, label: own.title, shortcut, checked: own.shown, onSelect: () => c.togglePanel(side) };
  return tidy([
    { type: "item", icon: Search, label: "Παλέτα εντολών", shortcut: "⌘K", onSelect: c.palette },
    today && { type: "item", icon: ChevronLeft, label: HISTORY_LABELS.back, shortcut: keys.back, disabled: !c.back, onSelect: () => c.step(-1) },
    today && { type: "item", icon: ChevronRight, label: HISTORY_LABELS.forward, shortcut: keys.forward, disabled: !c.forward, onSelect: () => c.step(1) },
    SEPARATOR,
    panel("left", c.panels.left, PanelLeft, leftPanelShortcutText(MAC)),
    panel("split", c.panels.split, SplitView, splitShortcutText(MAC)),
    panel("right", c.panels.right, PanelRight, rightPanelShortcutText(MAC)),
    SEPARATOR,
    today && { type: "check", icon: Disc3, label: "Εμφάνιση decks", checked: c.decksShown, onSelect: () => c.set("decksShown", !c.decksShown) },
    today && {
      type: "check", icon: LayoutNavbar, label: "Decks στην κορυφή", checked: c.decksOnTop, disabled: !c.twoDeck,
      reason: c.twoDeck ? undefined : "μόνο με δύο decks", onSelect: () => c.set("decksOnTop", !c.decksOnTop),
    },
    today && { type: "check", icon: Gauge, label: "Γρήγορη βαθμολογία στα decks", checked: c.deckRating, onSelect: () => c.set("deckRating", !c.deckRating) },
    SEPARATOR,
    c.design?.entry,
    {
      type: "sub", icon: Moon, label: "Θέμα εμφάνισης",
      entries: THEMES.map(({ value, label, icon }): MenuEntry => ({ type: "radio", icon, label, checked: c.theme === value, onSelect: () => c.setTheme(value) })),
    },
    today && { type: "item", icon: ImageIcon, label: "Επιλογή φόντου…", onSelect: c.background },
    { type: "item", icon: Spiral, label: "Οπτικά σε όλο το παράθυρο", shortcut: visualsShortcutText(MAC), onSelect: c.visuals },
    { type: "item", icon: AppWindow, label: "Οπτικά σε ξεχωριστό παράθυρο", onSelect: c.visualsWindow },
  ]);
}

/** «Οθόνες»: the sidebar's groups, a line between them. */
export function screensMenu(groups: readonly MenuScreen[][], go: (route: string) => void): MenuEntry[] {
  return tidy(groups.flatMap(group => [
    SEPARATOR, ...group.map((screen): MenuEntry => ({ type: "item", icon: screen.icon, label: screen.label, onSelect: () => go(screen.route) })),
  ]));
}

export interface HelpMenuContext { firstSteps(): void; shortcuts(): void; glossary(): void; whatsNew(): void; releases(): void; logs(): void }

export function helpMenu(c: HelpMenuContext): MenuEntry[] {
  return [
    { type: "item", icon: Flag, label: "Πρώτα βήματα", onSelect: c.firstSteps },
    { type: "item", icon: Keyboard, label: "Συντομεύσεις πληκτρολογίου", shortcut: "?", onSelect: c.shortcuts },
    { type: "item", icon: BookOpen, label: "Λεξικό όρων", onSelect: c.glossary },
    SEPARATOR,
    { type: "item", icon: Lightbulb, label: WHATS_NEW_TITLE, onSelect: c.whatsNew },
    { type: "item", icon: HistoryIcon, label: CHANGELOG_TITLE, onSelect: c.releases },
    SEPARATOR,
    { type: "item", icon: FolderOpen, label: "Άνοιγμα φακέλου logs", onSelect: c.logs },
  ];
}

export interface DeckBarContext {
  /** Why nothing here can act: no track, a transition holds the deck, the track still loads; null when it can. */
  reason: string | null;
  playing: boolean;
  /** Space, the arrows and I / O / C act on this deck now: only its menu shows them. */
  keys: boolean;
  /** Sync and Quantize; null with a single deck, which has neither. */
  sync: { on: boolean; reason: string | null; quantize: boolean; toggle(): void; toggleQuantize(): void } | null;
  cues: readonly { seconds: number; label: string }[];
  toggle(): void;
  /** Moves the playhead by so many seconds; null: to the start. */
  seek(by: number | null): void;
  mark(kind: number): void;
  jump(seconds: number): void;
  /** The deck's right-click entries; none without a track. */
  own: readonly MenuEntry[];
}

const SEEKS = [[-5, "Πίσω 5 δευτ.", "←"], [5, "Μπροστά 5 δευτ.", "→"], [-30, "Πίσω 30 δευτ.", "⇧←"], [30, "Μπροστά 30 δευτ.", "⇧→"]] as const;
/** In `MARK_KINDS` order (lib/midi.ts). */
const MARKS = [["Νέο Entry", "I"], ["Νέο Exit", "O"], ["Νέο Cue", "C"]] as const;

export function deckBarMenu(deck: DeckId, c: DeckBarContext): MenuEntry[] {
  const off = { disabled: c.reason !== null, reason: c.reason ?? undefined };
  const key = (text: string) => (c.keys ? text : undefined);
  // The right-click menu starts with the deck's name, eject and the other deck; here those two close the menu, as in other DJ apps.
  const cut = c.own.findIndex(entry => entry.type === "separator");
  const load = c.own.slice(0, Math.max(0, cut)).filter(entry => entry.type !== "label");
  return tidy([
    { type: "item", icon: c.playing ? Pause : Play, label: c.playing ? "Παύση" : "Αναπαραγωγή", shortcut: key("Space"), ...off, onSelect: c.toggle },
    { type: "item", icon: SkipBack, label: "Στην αρχή του track", ...off, onSelect: () => c.seek(null) },
    ...SEEKS.map(([by, label, keys]): MenuEntry => ({ type: "item", symbol: seekSymbol(by), label, shortcut: key(keys), ...off, onSelect: () => c.seek(by) })),
    SEPARATOR,
    ...MARKS.map(([label, keys], kind): MenuEntry => ({ type: "item", icon: Flag, label: `${label} στη θέση αναπαραγωγής`, shortcut: key(keys), ...off, onSelect: () => c.mark(kind) })),
    {
      type: "sub", icon: Crosshair, label: "Μετάβαση σε cue", disabled: off.disabled || c.cues.length === 0, reason: off.reason ?? (c.cues.length ? undefined : "χωρίς cues"),
      entries: c.cues.map((cue): MenuEntry => ({ type: "item", label: cue.label, onSelect: () => c.jump(cue.seconds) })),
    },
    SEPARATOR,
    c.sync && { type: "check", icon: Link2, label: `Sync με το Deck ${deck === "A" ? "B" : "A"}`, checked: c.sync.on, disabled: c.sync.reason !== null, reason: c.sync.reason ?? undefined, onSelect: c.sync.toggle },
    c.sync && { type: "check", icon: ArrowLeftRight, label: "Quantize", checked: c.sync.quantize, onSelect: c.sync.toggleQuantize },
    ...c.own.slice(cut + 1),
    SEPARATOR,
    ...load,
  ]);
}
