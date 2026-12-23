/**
 * The search field. Its filters stand as chips that go with one press, the words he looks for as text; both are the search of the
 * address. While he types nothing but his keys changes the text.
 */
import { memo, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type KeyboardEvent, type Ref } from "react";
import { capFirst } from "../../components/ui/StatusBadge";
import { askSuggestion } from "../../lib/askLibrary";
import { focusBrowseList } from "../../lib/browseTarget";
import { cn } from "../../lib/cn";
import { Search, UserRound, X } from "../../lib/icons";
import { parseQueryChips } from "../../lib/queryChips";
import { applyPick, librarySuggestions, optionId, type Suggestion } from "../../lib/searchSuggest";
import { useArtistNames, useSearchSuggest, type SearchSuggest } from "../../lib/useSearchSuggest";
import type { ListAddress } from "../address";
import { Fit, KeyHint } from "../blocks/word";
import { activePane, LIST } from "../keys";
import { useOneLayout } from "../useLayout";
import { splitSearch, type Chip } from "./filters";
import { change } from "./titleMenu";
import { here } from "./useListRows";

const ARTISTS = 5;
const join = (chips: readonly Chip[], words: string) => [...chips.map(chip => chip.text), words].filter(Boolean).join(" ");
const toList = () => activePane()?.focus({ preventScroll: true });

export const FindField = memo(function FindField({ a, width, typed, found, ref }: {
  a: ListAddress; width: number; typed(text: string): void;
  /** Whether the search he typed brought a track, once that is known. */
  found(): Promise<boolean>; ref: Ref<{ focus(): void }>;
}) {
  const { big } = useOneLayout();
  const [chips, setChips] = useState(() => splitSearch(a.q).chips);
  /** The search as the field shows it: ahead of the address while he types. */
  const own = useRef(a.q);
  const names = useArtistNames();
  const suggest = useSearchSuggest({
    // The list itself shows the tracks.
    compute(value, caret) {
      const ask = askSuggestion(value, names.entries), artists = librarySuggestions(value, caret, names.entries, null).slice(0, ARTISTS);
      return ask ? [ask, ...artists] : artists;
    },
    onFocus() { focusBrowseList(LIST); names.request(); },
    onPick(pick) {
      const all = join(chips, field.current!.value), from = all.length - field.current!.value.length;
      take(applyPick(all, { ...pick, from: pick.from + from, to: pick.to + from }).query);
      toList();
    },
  });
  const field = suggest.inputRef;
  useImperativeHandle(ref, () => ({ focus() { field.current?.focus(); field.current?.select(); } }), [field]);

  const show = (q: string) => {
    const { chips, words } = splitSearch(q);
    own.current = q;
    setChips(chips);
    if (field.current) field.current.value = words;
  };
  const take = (q: string) => { show(q); change(here(), { q }); };
  // Another list, a title or ⌘[; what he typed himself stands there already.
  useLayoutEffect(() => { if (a.q.trim() !== own.current.trim()) show(a.q); }, [a.src, a.q]);
  const { refresh } = suggest;
  useEffect(() => refresh(), [names.entries, refresh]);

  const write = () => { own.current = join(chips, field.current!.value); typed(own.current); };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    const { value } = e.currentTarget;
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape") {
      suggest.close();
      if (!value) { toList(); return; }
      e.currentTarget.value = "";
      write();
    } else if (!suggest.onKeyDown(e)) {
      if (e.key === "Enter") {
        // «σκοτεινά γύρω στα 148» stands in no title: then it is what he said, not what he looked for.
        const [first] = suggest.options, said = own.current;
        toList();
        if (first?.kind === "ask") void found().then(some => { if (!some && own.current === said) take(first.query); });
      } else if (e.key === "Backspace" && !value && chips.length > 0) take(join(chips.slice(0, -1), ""));
    }
  };
  const hint = chips.length ? "" : big ? "Ψάξε ή πες το: σκοτεινά γύρω στα 148 σε 8A" : "Ψάξε ή πες το";
  return (
    <div data-one-search className="peer relative flex h-8 min-w-[180px] items-center gap-2 rounded-lg border border-cm-border bg-(--cm-well) pr-2 pl-3 focus-within:border-(--cm-focus)" style={{ width }}>
      {chips.length > 0 && (
        // One that finds no room fades out at the end.
        <div className="cm-no-scrollbar -mr-1 -ml-1.5 flex min-w-0 gap-1 overflow-x-auto mask-r-from-[calc(100%-12px)] pr-3">
          {chips.map(({ text, label }, i) => (
            <button key={text} type="button" title={label} aria-label={`Αφαίρεση φίλτρου: ${label}`} onClick={() => take(join(chips.filter((_, at) => at !== i), field.current!.value))}
              className="group/chip flex h-[22px] shrink-0 cursor-pointer items-center gap-1.5 rounded-[5px] bg-(--cm-selected) px-[7px] text-xs text-cm-text outline-none focus-visible:ring-2 focus-visible:ring-(--cm-focus) focus-visible:ring-inset">
              <Fit text={label.length > 30 ? `${label.slice(0, 29)}…` : label} /><X aria-hidden className="size-3 shrink-0 text-cm-faint group-hover/chip:text-cm-text" />
            </button>
          ))}
        </div>
      )}
      <input ref={field} data-one-find="" aria-label="Αναζήτηση" placeholder={hint} defaultValue={splitSearch(a.q).words} spellCheck={false} autoCorrect="off"
        className="h-full w-0 flex-[1_0_24px] bg-transparent text-ui outline-none placeholder:text-cm-faint focus:flex-[1_0_96px]" {...suggest.inputProps}
        onChange={e => { write(); suggest.onInput(e); }} onKeyDown={onKeyDown}
        // What he typed as a filter becomes one.
        onBlur={() => { suggest.inputProps.onBlur(); show(own.current); }} />
      {(big || chips.length === 0) && <KeyHint combo="⌘K" />}
      <span role="status" className="sr-only top-0 left-0">{suggest.open ? (suggest.options.length === 1 ? "1 πρόταση" : `${suggest.options.length} προτάσεις`) : ""}</span>
      {suggest.open && <Suggestions suggest={suggest} />}
    </div>
  );
});

const HEADS = { ask: "Κατάλαβα", artist: "Καλλιτέχνες", track: "" } as const;
const rowKey = (one: Suggestion) => (one.kind === "artist" ? one.name : one.kind);

/** Under the field, over the rows, and no pop-up: ⌘1 and ⌘2 go on while he types. */
function Suggestions({ suggest }: { suggest: SearchSuggest }) {
  return (
    <div role="listbox" id={suggest.listId} aria-label="Προτάσεις" onMouseDown={e => e.preventDefault()} onPointerLeave={suggest.leave}
      className="absolute top-9 -left-px z-20 w-[calc(100%+2px)] min-w-[420px] rounded-xl border border-(--cm-border-hi) bg-cm-panel-2 p-1.5 shadow-cm-3">
      {suggest.options.map((one, i) => (
        <div key={rowKey(one)} role="presentation">
          {one.kind !== suggest.options[i - 1]?.kind && <div role="presentation" className="px-2.5 micro-caption leading-6 text-cm-faint">{HEADS[one.kind]}</div>}
          <div role="option" id={optionId(suggest.listId, i)} aria-selected={i === suggest.active} onClick={() => suggest.pick(i)}
            // A list that opens under a resting pointer chooses nothing.
            onPointerMove={e => { if (e.pointerType !== "mouse" || e.movementX || e.movementY) suggest.setActive(i); }}
            className={cn("flex cursor-pointer items-center gap-2.5 rounded-[7px] px-2.5 text-ui leading-5 aria-selected:bg-(--cm-selected)", one.kind === "ask" ? "py-2" : "h-[30px]")}>
            {one.kind === "ask" ? <>
              <Search aria-hidden className="size-4 shrink-0 text-cm-faint" />
              <span className="min-w-0 flex-1 font-medium">{parseQueryChips(one.query, [], "dj").map(chip => capFirst(chip.label)).join(" · ")}</span>
              <Fit text="Δείξε στη λίστα" className="text-xs leading-5 text-cm-cyan" />
            </> : one.kind === "artist" && <>
              <UserRound aria-hidden className="size-4 shrink-0 text-cm-faint" />
              <span className="min-w-0 flex-1 truncate">{one.name}</span>
              <Fit text={String(one.count)} className="font-mono text-xs text-cm-faint" />
            </>}
          </div>
        </div>
      ))}
    </div>
  );
}
