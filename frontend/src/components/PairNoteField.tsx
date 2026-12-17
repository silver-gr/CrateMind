import { useRef, type KeyboardEvent } from "react";
import { cn } from "../lib/cn";
import { Link2, Pencil } from "../lib/icons";
import { noteEdit, type NoteEdit } from "../lib/transitionNote";

/** Shown only while the pair row is hovered or holds the focus; always where nothing can hover. The space stays. */
const ON_ROW_HOVER = "opacity-0 transition-opacity duration-150 group-hover/connector:opacity-100 group-focus-within/connector:opacity-100 [@media(hover:none)]:opacity-100";

/**
 * A pair row's note, edited in place. With text: the text on one line, taking the row's free width; under the pointer
 * or the focus it is lit, wraps onto up to three lines and shows a pencil. A click, Enter or F2 turns it into a
 * one-line field: Enter or leaving it saves, Escape cancels, an emptied field clears the text. Without text: a
 * «σημείωση» button of the same width that shows with the row's hover. Only the text is written: the note's rating and type stay.
 */
export default function PairNoteField({ text, editing, onEdit, onDone, pairName }: {
  /** The note's stored text (null or empty: none). */
  text: string | null | undefined;
  editing: boolean;
  onEdit: () => void;
  /** The field closed: what to save, if anything. */
  onDone: (edit: NoteEdit) => void;
  /** «A → B», for the accessible names. */
  pairName: string;
}) {
  // A field closes once: Enter or Escape, then the blur of its unmounting, must not close it twice.
  const closed = useRef(false);
  const close = (draft: string, cancelled: boolean) => {
    if (closed.current) return;
    closed.current = true;
    onDone(noteEdit(text, draft, cancelled));
  };

  if (editing) {
    closed.current = false;
    return (
      <input
        autoFocus
        type="text"
        defaultValue={text ?? ""}
        aria-label={`Σημείωση μετάβασης ${pairName}`}
        placeholder="Σημείωση μετάβασης"
        data-pair-note-input
        spellCheck={false}
        onFocus={event => event.currentTarget.select()}
        onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
          if (event.key === "Enter") { event.preventDefault(); close(event.currentTarget.value, false); }
          else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(event.currentTarget.value, true); }
        }}
        onBlur={event => close(event.currentTarget.value, false)}
        className="h-6 min-w-24 flex-1 rounded-md border border-cm-amber/50 bg-cm-bg/70 px-2 text-xs text-cm-text outline-none placeholder:text-cm-faint focus-visible:ring-1 focus-visible:ring-cm-amber/60"
      />
    );
  }

  if (text) {
    return (
      <button
        type="button"
        data-pair-note
        onClick={onEdit}
        onKeyDown={event => { if (event.key === "F2") { event.preventDefault(); onEdit(); } }}
        aria-label={`Σημείωση μετάβασης: ${text}. Επεξεργασία`}
        className="group/note flex min-w-24 flex-1 cursor-text items-start gap-1.5 rounded-md px-1.5 py-[3px] text-left text-xs leading-4 text-cm-muted transition-colors hover:bg-cm-amber/10 hover:text-cm-text focus-visible:bg-cm-amber/10 focus-visible:text-cm-text focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-cm-amber/50"
      >
        <Link2 aria-hidden="true" className="mt-px size-3.5 shrink-0 text-cm-amber" />
        <span className="min-w-0 flex-1 truncate group-hover/note:line-clamp-3 group-hover/note:whitespace-normal group-hover/note:break-words group-focus-visible/note:line-clamp-3 group-focus-visible/note:whitespace-normal group-focus-visible/note:break-words">
          {text}
        </span>
        <Pencil aria-hidden="true" className="mt-px size-3.5 shrink-0 opacity-0 transition-opacity group-hover/note:opacity-100 group-focus-visible/note:opacity-100" />
      </button>
    );
  }

  return (
    <button
      type="button"
      data-pair-note-add
      onClick={onEdit}
      aria-label={`Προσθήκη σημείωσης μετάβασης ${pairName}`}
      className={cn("flex min-w-7 flex-1 cursor-text items-start gap-1.5 overflow-hidden rounded-md px-1.5 py-[3px] text-left text-xs leading-4 text-cm-muted hover:bg-cm-amber/10 hover:text-cm-text focus-visible:bg-cm-amber/10 focus-visible:text-cm-text focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-cm-amber/50", ON_ROW_HOVER)}
    >
      <Link2 aria-hidden="true" className="mt-px size-3.5 shrink-0 text-cm-amber" />
      <span className="truncate">σημείωση</span>
    </button>
  );
}
