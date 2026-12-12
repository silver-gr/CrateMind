import { ArrowUpDown, CheckCircle2, Checklist, Copy, Download, ListCheck, ListPlus, Pencil, Play, Spline, Trash2, X, type AppIcon } from "../icons";
import { GIG_MENU } from "../gigPrep";
import { MIX_COPY } from "../transitions/copy";
import { REKORDBOX_ALL_SETS, REKORDBOX_LABEL } from "../rekordboxExport";
import { SEPARATOR, tidy, type MenuEntry } from "./entries";

export const SET_EXPORTS = [
  { fmt: "m3u", label: "M3U" },
  { fmt: "csv", label: "CSV" },
  { fmt: "markdown", label: "Markdown" },
  { fmt: "json-backup", label: "JSON" },
] as const;

export type SetExportFormat = typeof SET_EXPORTS[number]["fmt"];

/**
 * One set's menu, bound to that set by the caller. The Library's set column also uses these entries for its icon buttons.
 */
export interface SetMenuActions {
  /** Export, copy and delete wait: no set loaded yet, or a change is saving. */
  busy?: boolean;
  mix?: { running: boolean; disabled: boolean; toggle(): void };
  markPlayed?: { disabled: boolean; run(): void };
  /** «Βελτίωση σειράς…» (DJ profile, Set Builder): opens the proposal for a better order. */
  improveOrder?: { disabled: boolean; run(): void };
  /** Opens «Προετοιμασία gig»: the set's checklist and «Αντιγραφή σε φάκελο / USB». */
  gigPrep?: { disabled: boolean; run(): void };
  /** «Γρήγορη προετοιμασία…»: the set's tracks, one at a time (DJ profile). */
  prep?(): void;
  exportAs(fmt: SetExportFormat): void;
  /** «Rekordbox (XML)»: this set, or with `all` every set, as one cratemind-rekordbox.xml. */
  exportRekordbox(all: boolean): void;
  duplicate(): void;
  /** Begins renaming the set. */
  rename(): void;
  inlineRename?: boolean;
  /** Opens the existing «Διαγραφή set» confirmation. */
  remove(): void;
}

export function setMenuEntries(a: SetMenuActions): MenuEntry[] {
  const busy = !!a.busy;
  const { mix, markPlayed, improveOrder, gigPrep, prep } = a;
  return tidy([
    mix && {
      type: "item", icon: mix.running ? X : Play, label: mix.running ? MIX_COPY.stopMix : MIX_COPY.playAsMix,
      disabled: mix.disabled, onSelect: mix.toggle,
    },
    markPlayed && { type: "item", icon: CheckCircle2, label: "Σήμανση set ως παιγμένο", disabled: markPlayed.disabled, onSelect: markPlayed.run },
    improveOrder && { type: "item", icon: ArrowUpDown, label: "Βελτίωση σειράς…", disabled: improveOrder.disabled, onSelect: improveOrder.run },
    gigPrep && { type: "item", icon: Checklist, label: GIG_MENU, disabled: gigPrep.disabled, onSelect: gigPrep.run },
    prep && { type: "item", icon: ListCheck, label: "Γρήγορη προετοιμασία…", disabled: busy, onSelect: prep },
    SEPARATOR,
    {
      type: "sub", icon: Download, label: "Εξαγωγή", disabled: busy,
      entries: [
        ...SET_EXPORTS.map(({ fmt, label }): MenuEntry => ({
          type: "item", label: fmt === "json-backup" ? "JSON (metadata συλλογής)" : label, onSelect: () => a.exportAs(fmt),
        })),
        SEPARATOR,
        { type: "item", label: REKORDBOX_LABEL, onSelect: () => a.exportRekordbox(false) },
        { type: "item", label: REKORDBOX_ALL_SETS, onSelect: () => a.exportRekordbox(true) },
      ],
    },
    { type: "item", icon: Pencil, label: a.inlineRename ? "Μετονομασία" : "Μετονομασία…", disabled: busy, onSelect: a.rename },
    { type: "item", icon: Copy, label: "Δημιουργία αντιγράφου", disabled: busy, onSelect: a.duplicate },
    SEPARATOR,
    { type: "item", icon: Trash2, label: "Διαγραφή set…", danger: true, disabled: busy, onSelect: a.remove },
  ]);
}

/** The split header inserts the set readings between the adjacent dividers. */
export function splitSetMenuEntries(a: SetMenuActions & { create(): void; autoSet?: { disabled: boolean; run(): void } }): MenuEntry[] {
  const entries = setMenuEntries(a);
  const action = (icon: AppIcon) => entries.find(entry => "icon" in entry && entry.icon === icon);
  const ordered: (MenuEntry | undefined)[] = [
    { type: "item", icon: ListPlus, label: "Νέο set", onSelect: a.create },
    action(Pencil),
    action(Copy),
    (a.autoSet || a.improveOrder) ? SEPARATOR : undefined,
    a.autoSet && { type: "item", icon: Spline, label: "Αυτόματο set…", disabled: a.autoSet.disabled, onSelect: a.autoSet.run },
    action(ArrowUpDown),
    SEPARATOR,
    SEPARATOR,
    action(Checklist),
    action(ListCheck),
    action(Download),
    SEPARATOR,
    action(Trash2),
  ];
  return ordered.filter(entry => entry !== undefined);
}
