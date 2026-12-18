import { ArrowUpDown, CheckCircle2, Checklist, Copy, Download, ListCheck, Pencil, Play, Spline, Trash2, X } from "../icons";
import { GIG_MENU } from "../gigPrep";
import { MIX_COPY } from "../transitions/copy";
import { REKORDBOX_ALL_SETS, REKORDBOX_LABEL } from "../rekordboxExport";
import { SEPARATOR, tidy, type MaybeEntry, type MenuEntry } from "./entries";

export const SET_EXPORTS = [
  { fmt: "m3u", label: "M3U" },
  { fmt: "csv", label: "CSV" },
  { fmt: "markdown", label: "Markdown" },
  { fmt: "json-backup", label: "JSON" },
] as const;

export type SetExportFormat = typeof SET_EXPORTS[number]["fmt"];

/**
 * One set's menu in «Χτίσιμο set», bound to that set by the caller. The Library's set column offers five of these as the
 * icon buttons of its head (`splitSetTools`); rename, copy and delete are on the set's row in its picker there.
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
  /** Opens the existing «Διαγραφή set» confirmation. */
  remove(): void;
}

type SetToolActions = Pick<SetMenuActions, "busy" | "improveOrder" | "gigPrep" | "prep" | "exportAs" | "exportRekordbox"> & {
  autoSet?: { disabled: boolean; run(): void };
};

function toolEntries(a: SetToolActions) {
  const busy = !!a.busy;
  const { improveOrder, gigPrep, prep } = a;
  return {
    improveOrder: improveOrder && { type: "item", icon: ArrowUpDown, label: "Βελτίωση σειράς…", disabled: improveOrder.disabled, onSelect: improveOrder.run },
    gigPrep: gigPrep && { type: "item", icon: Checklist, label: GIG_MENU, disabled: gigPrep.disabled, onSelect: gigPrep.run },
    prep: prep && { type: "item", icon: ListCheck, label: "Γρήγορη προετοιμασία…", disabled: busy, onSelect: prep },
    exports: {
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
  } satisfies Record<string, MaybeEntry>;
}

export function setMenuEntries(a: SetMenuActions): MenuEntry[] {
  const busy = !!a.busy;
  const { mix, markPlayed } = a;
  const tools = toolEntries(a);
  return tidy([
    mix && {
      type: "item", icon: mix.running ? X : Play, label: mix.running ? MIX_COPY.stopMix : MIX_COPY.playAsMix,
      disabled: mix.disabled, onSelect: mix.toggle,
    },
    markPlayed && { type: "item", icon: CheckCircle2, label: "Σήμανση set ως παιγμένο", disabled: markPlayed.disabled, onSelect: markPlayed.run },
    tools.improveOrder,
    tools.gigPrep,
    tools.prep,
    SEPARATOR,
    tools.exports,
    { type: "item", icon: Pencil, label: "Μετονομασία…", disabled: busy, onSelect: a.rename },
    { type: "item", icon: Copy, label: "Δημιουργία αντιγράφου", disabled: busy, onSelect: a.duplicate },
    SEPARATOR,
    { type: "item", icon: Trash2, label: "Διαγραφή set…", danger: true, disabled: busy, onSelect: a.remove },
  ]);
}

export type SetTool = Extract<MenuEntry, { type: "item" | "sub" }>;

/** The set head's icon buttons in the Library, in order: the DJ profile has all five, therapy the gig list and the export. */
export function splitSetTools(a: SetToolActions): SetTool[] {
  const tools = toolEntries(a);
  return [
    a.autoSet && { type: "item" as const, icon: Spline, label: "Αυτόματο set…", disabled: a.autoSet.disabled, onSelect: a.autoSet.run },
    tools.improveOrder, tools.gigPrep, tools.prep, tools.exports,
  ].filter(tool => tool !== undefined);
}
