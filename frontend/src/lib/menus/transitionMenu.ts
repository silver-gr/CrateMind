import { Link2, Play, SlidersHorizontal, Split, Trash2 } from "../icons";
import { MIX_COPY } from "../transitions/copy";
import { SEPARATOR, tidy, type MenuEntry } from "./entries";

/** The connector between two set rows: the pill's ▶ and edit, «γέφυρα» and the pair note. */
export interface TransitionMenuContext {
  /** The pair's transition is loaded (the pill shows). */
  hasTransition: boolean;
  /** Both tracks can play and mix (the pill's ▶ is enabled). */
  mixable: boolean;
  /** The pair's note holds text: it can be cleared. */
  hasNote: boolean;
  preview(): void;
  edit(): void;
  /** «Βρες track-γέφυρα»; left out where no suggestions can show (the Library's set column). */
  bridge?(): void;
  /** Puts the row's note field into editing, with the focus. */
  note(): void;
  /** Empties the note's text; its rating and type stay. */
  clearNote(): void;
}

export function transitionMenuEntries(ctx: TransitionMenuContext): MenuEntry[] {
  return tidy([
    {
      type: "item", icon: Play, label: MIX_COPY.previewTransition, onSelect: ctx.preview,
      ...(!ctx.hasTransition ? { disabled: true } : !ctx.mixable ? { disabled: true, reason: MIX_COPY.unmixable } : {}),
    },
    { type: "item", icon: SlidersHorizontal, label: `${MIX_COPY.editorTitle}…`, disabled: !ctx.hasTransition, onSelect: ctx.edit },
    SEPARATOR,
    ...(ctx.bridge ? [{ type: "item", icon: Split, label: "Βρες track-γέφυρα", onSelect: ctx.bridge } satisfies MenuEntry] : []),
    // No ellipsis: the note is edited on the row itself, no dialog opens.
    { type: "item", icon: Link2, label: "Σημείωση μετάβασης", onSelect: ctx.note },
    ...(ctx.hasNote ? [{ type: "item", icon: Trash2, label: "Διαγραφή σημείωσης", danger: true, onSelect: ctx.clearNote } satisfies MenuEntry] : []),
  ]);
}
