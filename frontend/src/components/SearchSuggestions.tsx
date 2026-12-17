import type { ReactElement, ReactNode } from "react";
import { Popover as PopoverPrimitive } from "radix-ui";
import { cn } from "../lib/cn";
import { FADE_IN } from "../lib/fadeIn";
import { MessageQuestion, Music2, UserRound } from "../lib/icons";
import { parseQueryChips } from "../lib/queryChips";
import { NAV_BAR_BOTTOM_LIFT } from "../lib/navBar";
import { markRange, optionId, type Suggestion } from "../lib/searchSuggest";
import type { SearchSuggest } from "../lib/useSearchSuggest";
import { SmartChip } from "./ui/SmartChip";

const stay = (e: { preventDefault(): void }) => e.preventDefault();

/** The room under the page that the list must not cover: the dock (with the mix strip and a bottom deck panel, all in
 *  `--cm-player-height`) and the nav bar when it floats over the dock (`--cm-dock-clearance` is set only then). */
export function bottomRoom(root: HTMLElement = document.documentElement): number {
  const player = Number.parseFloat(root.style.getPropertyValue("--cm-player-height")) || 0;
  return player + (root.style.getPropertyValue("--cm-dock-clearance") ? NAV_BAR_BOTTOM_LIFT : 0);
}

/** The suggestions of a query bar, under it. Focus stays in the field: the list never opens, closes or moves it, and
 *  the field handles Escape itself. It is NOT an open surface for `hasOpenSurface` (Radix's content is
 *  role="presentation", and the listbox carries no data-state): the focused field already holds back the deck keys,
 *  and counting the list would newly stop the controller's pads, Cmd+B and Cmd+. while typing. No animation classes:
 *  it opens with the app's fade and is gone at once on close. */
export function SuggestionsAnchor({ suggest, label, grouped = false, above, children }: {
  suggest: SearchSuggest;
  /** The listbox's own name; the field keeps its label. */
  label: string;
  grouped?: boolean;
  /** The list opens upwards, for a field at the bottom of its page (the Library's floating search): the number is how
   *  far down the window the list may start, the top of the area it may cover (so it never climbs over the deck lanes). */
  above?: number;
  /** The query bar's box, unchanged: the list hangs from it. */
  children: ReactElement;
}) {
  const count = suggest.options.length;
  return (
    <PopoverPrimitive.Root open={suggest.open} onOpenChange={open => { if (!open) suggest.close(); }}>
      <PopoverPrimitive.Anchor asChild>{children}</PopoverPrimitive.Anchor>
      <span role="status" className="sr-only">{suggest.open ? (count === 1 ? "1 πρόταση" : `${count} προτάσεις`) : ""}</span>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          role="presentation"
          side={above === undefined ? "bottom" : "top"}
          align="start"
          sideOffset={6}
          avoidCollisions={false}
          collisionPadding={{ top: (above ?? 0) + 12, right: 12, bottom: bottomRoom() + 12, left: 12 }}
          onOpenAutoFocus={stay}
          onCloseAutoFocus={stay}
          onEscapeKeyDown={stay}
          onMouseDown={stay}
          className={cn(
            "z-50 max-h-(--radix-popover-content-available-height) w-(--radix-popover-trigger-width) max-w-xl min-w-72 overflow-y-auto overscroll-contain rounded-xl border surface-menu cm-menu-panel p-1.5 outline-hidden",
            FADE_IN,
          )}
        >
          <SuggestionListbox id={suggest.listId} label={label} grouped={grouped} options={suggest.options} active={suggest.active}
            onActive={suggest.setActive} onLeave={suggest.leave} onPick={suggest.pick} />
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

function Marked({ text, needle }: { text: string; needle: string }) {
  const range = markRange(text, needle);
  if (!range) return <>{text}</>;
  return (
    <>
      {text.slice(0, range[0])}
      <mark className="bg-transparent font-semibold text-cm-cyan">{text.slice(range[0], range[1])}</mark>
      {text.slice(range[1])}
    </>
  );
}

const GROUPS = [{ kind: "artist", title: "Καλλιτέχνες" }, { kind: "track", title: "Tracks" }, { kind: "by", title: "Tracks των καλλιτεχνών" }] as const;
/** Which group a row stands in: a track offered for its artist's name has a group of its own, after the titles. */
const groupOf = (option: Suggestion) => (option.kind === "ask" ? "ask" : option.kind === "artist" ? "artist" : option.via === "artist" ? "by" : "track");

/** «Κατάλαβα: …»: what the phrase was read as, in the chips the search bar shows (DJ profile words). */
function AskRow({ query }: { query: string }) {
  const chips = parseQueryChips(query, [], "dj");
  return (
    <>
      <MessageQuestion aria-hidden="true" className="size-3.5 shrink-0 self-start mt-1.5 text-cm-cyan" />
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 py-0.5">
        <span className="font-medium text-cm-cyan">Κατάλαβα:</span>
        {chips.map((chip, i) => (
          <SmartChip key={`${chip.label}-${i}`} tone={chip.tone} className="px-2 py-0.5">{chip.label}</SmartChip>
        ))}
      </span>
    </>
  );
}

/** The list itself: pure markup. The highlighted row is `aria-selected` only (no hover style), so the row that looks
 *  chosen is always the row Enter picks. */
export function SuggestionListbox({ id, label, grouped, options, active, onActive, onLeave, onPick }: {
  id: string;
  label: string;
  grouped: boolean;
  options: readonly Suggestion[];
  active: number;
  onActive(index: number): void;
  onLeave(): void;
  onPick(index: number): void;
}) {
  const row = (option: Suggestion, index: number): ReactNode => (
    <div
      key={optionId(id, index)}
      role="option"
      id={optionId(id, index)}
      aria-selected={index === active}
      // A list that appears under a resting pointer highlights nothing: only a real move chooses a row.
      onPointerMove={e => { if (e.pointerType !== "mouse" || e.movementX !== 0 || e.movementY !== 0) onActive(index); }}
      onClick={() => onPick(index)}
      className="flex min-h-8 cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-ui leading-5 text-cm-text select-none aria-selected:bg-(--cm-hover)"
    >
      {option.kind === "ask" ? <AskRow query={option.query} /> : option.kind === "artist" ? (
        <>
          <UserRound aria-hidden="true" className="size-3.5 shrink-0 text-cm-faint" />
          <span className="min-w-0 flex-1 truncate"><Marked text={option.name} needle={option.needle} /></span>
          <span className="shrink-0 font-mono text-2xs text-cm-faint tabular-nums">
            {option.count}<span className="sr-only">{option.count === 1 ? " κομμάτι" : " κομμάτια"}</span>
          </span>
        </>
      ) : (
        <>
          <Music2 aria-hidden="true" className="size-3.5 shrink-0 text-cm-faint" />
          <span className="min-w-0 flex-1 truncate">{option.via === "artist" ? option.title : <Marked text={option.title} needle={option.needle} />}</span>
          {option.artist && <span className="max-w-[45%] shrink-0 truncate text-xs text-cm-muted">{option.via === "artist" ? <Marked text={option.artist} needle={option.needle} /> : option.artist}</span>}
        </>
      )}
    </div>
  );
  const indexed = options.map((option, index) => ({ option, index }));
  return (
    <div role="listbox" id={id} aria-label={label} onPointerLeave={onLeave}>
      {grouped && indexed.filter(item => item.option.kind === "ask").map(item => row(item.option, item.index))}
      {grouped
        ? GROUPS.map(group => {
          const rows = indexed.filter(item => groupOf(item.option) === group.kind);
          if (!rows.length) return null;
          const headId = `${id}-${group.kind}`;
          return (
            <div key={group.kind} role="group" aria-labelledby={headId}>
              <div id={headId} role="presentation" className="micro-label px-2 pt-1.5 pb-1 text-cm-faint">{group.title}</div>
              {rows.map(item => row(item.option, item.index))}
            </div>
          );
        })
        : indexed.map(item => row(item.option, item.index))}
    </div>
  );
}
