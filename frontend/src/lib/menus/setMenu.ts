import { ArrowUpDown, CheckCircle2, Checklist, Copy, Download, ListCheck, Pencil, Play, Spline, Trash2, X, type AppIcon } from "../icons";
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
 * One set's menu, bound to that set by the caller. The Library's set column also uses these entries for its head tools.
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

type SplitSetMenuActions = SetMenuActions & { autoSet?: { disabled: boolean; run(): void } };

/** The set head's overflow and right-click menus use the same entries. */
export function splitSetMenuEntries(a: SplitSetMenuActions): MenuEntry[] {
  const entries = setMenuEntries({ ...a, inlineRename: true });
  const action = (icon: AppIcon) => entries.find(entry => "icon" in entry && entry.icon === icon);
  return tidy([
    action(Pencil),
    action(Copy),
    SEPARATOR,
    a.autoSet && { type: "item", icon: Spline, label: "Αυτόματο set…", disabled: a.autoSet.disabled, onSelect: a.autoSet.run },
    action(ArrowUpDown),
    SEPARATOR,
    action(Checklist),
    action(ListCheck),
    action(Download),
    SEPARATOR,
    action(Trash2),
  ]);
}

export type SplitSetTool = { entry: MenuEntry; from: "48rem" | "60rem" };

export function splitSetTools(a: SplitSetMenuActions): SplitSetTool[] {
  const gigAndExportFrom = a.autoSet || a.improveOrder || a.prep ? "60rem" : "48rem";
  return splitSetMenuEntries(a).flatMap<SplitSetTool>(entry => {
    if (entry.type !== "item" && entry.type !== "sub") return [];
    if (entry.icon === Spline || entry.icon === ArrowUpDown) return [{ entry, from: "48rem" }];
    if (entry.icon === Checklist || entry.icon === Download) return [{ entry, from: gigAndExportFrom }];
    return [];
  });
}
