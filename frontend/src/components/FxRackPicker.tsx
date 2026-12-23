import { useEffect, useId, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { fxPickerPeek, setFxPickerPeek, subscribeFxPickerPeek } from "../lib/fxPickerPeek";
import { ChevronDown, Star } from "../lib/icons";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "./ui/command";
import { Switch } from "./ui/switch";
import { cn } from "@/lib/cn";
import { selectPreset, setPhraseRelease, toggleFavourite, useFxRackStore } from "../lib/fxRack";
import { FX_FAMILIES, needsBpm, presetById, presetsOfFamily } from "../lib/fxRack/presets";
import type { FxPreset } from "../lib/fxRack/types";
import type { DeckId } from "../lib/player";
import { Tip } from "./ui/tooltip";
import { ActionContextMenu } from "./ui/context-menu";
import { usePref } from "../lib/prefs";
import { isDesktopRuntime } from "../lib/desktopRuntime";
import { useControllerDevice } from "../lib/controllers";
import { showsFxButtons } from "../lib/controllerUi";
import type { MenuSource } from "../lib/menus/entries";
import { fxButtonMenuEntries } from "../lib/menus/fxButtonMenu";
import { FX_BUTTON_LABELS, buttonsHolding, pickerFxButtons, setFxButtonPreset } from "../lib/fxButtons";

const FAV = "fav:";
const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase().replace(/ς/g, "σ");

/** cmdk filter: every typed word must appear in the item's keywords, ignoring accents, case and final sigma («ηχω» finds «Ηχώ»). */
export function fxPresetFilter(value: string, search: string, keywords?: string[]): number {
  const text = fold(keywords?.join(" ") || value);
  return fold(search).trim().split(/\s+/).every(word => text.includes(word)) ? 1 : 0;
}

const familyLabel = (p: FxPreset) => FX_FAMILIES.find(f => f.id === p.family)?.label ?? "";

/** The deck's FX row sits inside the deck menu's area, and React carries this portalled list's right-click up to it:
 * stop it at the list, so only the button menu opens (Radix's trigger runs on the same element after this). */
const stopMenuBubble = (e: MouseEvent) => e.stopPropagation();

/**
 * The effect list: a search over every preset, «Αγαπημένα» first (hidden while searching), then the families, and
 * `children` under the list. cmdk keeps focus in the search field, so Ctrl+D stars the highlighted item. `buttons`
 * (the six FX buttons' effects) marks each effect with the printed name of the button or buttons that hold it;
 * `assignable` adds the right-click «Βάλε στο κουμπί FX». With `buttons` null the list is as it was before the marks.
 */
export function FxPresetList({ presetId, noBpm, buttons = null, assignable = false, onChoose, children }: {
  presetId: string; noBpm: boolean; buttons?: readonly string[] | null; assignable?: boolean; onChoose: (id: string) => void; children?: ReactNode;
}) {
  const { favourites } = useFxRackStore();
  const [search, setSearch] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const showFavourites = !search.trim() && favourites.length > 0;

  // Open on the current preset, centred in the list. Wait one frame: until floating-ui places the popover, the list has
  // no max-height, and cmdk marks the item selected only after its first layout effect.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const list = listRef.current;
      const item = list?.querySelector<HTMLElement>('[cmdk-item][data-selected="true"]');
      if (!list || !item) return;
      // Layout offsets, not client rects: on this frame the popover is still scaled by its zoom-in-95 open animation.
      list.scrollTop = item.offsetTop - list.offsetTop - (list.clientHeight - item.offsetHeight) / 2;
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    // Latin layouts match the letter D; others (Greek: «δ») the physical D key.
    const isD = /^[a-z]$/i.test(e.key) ? e.key.toLowerCase() === "d" : e.code === "KeyD";
    if (!e.ctrlKey || e.altKey || e.metaKey || !isD) return;
    const value = e.currentTarget.querySelector<HTMLElement>('[cmdk-item][data-selected="true"]')?.dataset.value;
    if (!value) return;
    e.preventDefault();
    toggleFavourite(value.startsWith(FAV) ? value.slice(FAV.length) : value);
  }

  const item = (p: FxPreset, value: string) => {
    const blocked = noBpm && needsBpm(p);
    const fav = favourites.includes(p.id);
    const current = p.id === presetId;
    const marks = buttons ? buttonsHolding(buttons, p.id).map(i => FX_BUTTON_LABELS[i]) : [];
    return (
      <CommandItem key={value} value={value} data-fx-id={p.id} keywords={[p.name, familyLabel(p), p.line]} disabled={blocked}
        onSelect={() => onChoose(p.id)} className="group/fx items-center gap-2 py-1.5 pr-1">
        {/* The deck's current preset: a dot in the deck colour; the slot stays for every row so the names line up. */}
        <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", current ? "bg-[var(--deck)]" : "bg-transparent")} />
        <span className="min-w-0 flex-1">
          <span className={cn("block truncate text-ui font-medium leading-5", current && "text-[var(--deck)]")}>
            {p.name}{current && <span className="sr-only"> (επιλεγμένο)</span>}{fav && <span className="sr-only"> (αγαπημένο)</span>}
            {marks.length > 0 && <span className="sr-only">{` (${marks.length > 1 ? "κουμπιά" : "κουμπί"} FX ${marks.join(", ")})`}</span>}
          </span>
          {/* The description wraps onto as many lines as it needs (the owner, 2026-12-04: a cut line told half the effect). */}
          <span data-fx-line className="block text-pretty text-xs leading-4 text-cm-muted">{p.line}</span>
        </span>
        {/* Beside a button chip the reason shortens to «BPM», so the name keeps its room in the 320 px list. */}
        {blocked && <span title={marks.length > 0 ? "Χρειάζεται BPM" : undefined} className="shrink-0 rounded border border-cm-line/30 px-1 font-mono text-legend leading-4 text-cm-muted">{marks.length > 0 ? "BPM" : "Χρειάζεται BPM"}</span>}
        {/* The controller button or buttons that hold this effect, by their printed names. */}
        {marks.length > 0 && <span aria-hidden title={`${marks.length > 1 ? "Κουμπιά" : "Κουμπί"} FX ${marks.join(", ")} του controller`}
          className="shrink-0 rounded border border-cm-line/30 px-1 font-mono text-legend leading-4 text-cm-muted">{marks.join("·")}</span>}
        {/* Pointer only (cmdk keeps focus in the field): the keyboard uses Ctrl+D, and the option's text carries the state,
            so the button is hidden from screen readers. Clickable even on a disabled item. Neither the row nor the star
            has a tooltip (the owner, 2026-12-04: one was on screen wherever the pointer rested in the list). */}
        <button type="button" tabIndex={-1} aria-hidden aria-pressed={fav} aria-label={fav ? "Αφαίρεση από τα αγαπημένα" : "Στα αγαπημένα"}
          onPointerDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); toggleFavourite(p.id); }}
          className={cn("pointer-events-auto flex size-7 shrink-0 items-center justify-center rounded-md outline-none transition-[color,opacity,scale] duration-150 ease-out hover:bg-cm-contrast/10 motion-safe:active:scale-[0.9]",
            fav ? "text-cm-amber" : "text-cm-faint opacity-0 group-hover/fx:opacity-100 group-data-[selected=true]/fx:opacity-100 [@media(hover:none)]:opacity-100")}>
          <Star className={cn("size-3.5", fav ? "fill-current text-cm-amber" : "text-cm-faint")} />
        </button>
      </CommandItem>
    );
  };

  const isFav = favourites.includes(presetId);
  const menu: MenuSource<string> | undefined = assignable && buttons
    ? {
      entries: id => fxButtonMenuEntries(id, buttons, setFxButtonPreset),
      // A pointer-opened menu leaves focus on <body> when it closes: hand it back to the search field (after the
      // menu has let go of its focus trap), so the arrows move the list's highlight again.
      onOpenChange: open => { if (!open) requestAnimationFrame(() => listRef.current?.closest("[cmdk-root]")?.querySelector<HTMLElement>("[cmdk-input]")?.focus()); },
    } : undefined;
  return (
    <Command filter={fxPresetFilter} defaultValue={isFav ? FAV + presetId : presetId} loop onKeyDown={onKeyDown}>
      <CommandInput value={search} onValueChange={setSearch} aria-label="Αναζήτηση εφέ" placeholder="Αναζήτηση εφέ…" />
      <ActionContextMenu rowSelector="[data-fx-id]" pick={row => { const id = row.dataset.fxId; return id && presetById(id) ? id : null; }} menu={menu}>
      <CommandList ref={listRef} onContextMenu={menu ? stopMenuBubble : undefined} className="max-h-[min(420px,calc(var(--radix-popover-content-available-height)-104px))]">
        <CommandEmpty>Δεν βρέθηκε εφέ.</CommandEmpty>
        {showFavourites && (
          <CommandGroup heading="Αγαπημένα">
            {favourites.map(id => presetById(id)).filter((p): p is FxPreset => !!p).map(p => item(p, FAV + p.id))}
          </CommandGroup>
        )}
        {FX_FAMILIES.map(f => (
          <CommandGroup key={f.id} heading={f.label}>
            {presetsOfFamily(f.id).map(p => item(p, p.id))}
          </CommandGroup>
        ))}
      </CommandList>
      </ActionContextMenu>
      {children}
    </Command>
  );
}

/** A deck's picker contents: the effect list and the deck's phrase-release switch under it. `assignable` false (a
 * Shift + BEATS peek, which goes when Shift is let go) keeps the button chips and drops the right-click menu. */
export function FxRackPanel({ deck, presetId, noBpm, onPick, buttons = null, assignable = true }: {
  deck: DeckId; presetId: string; noBpm: boolean; onPick: () => void; buttons?: readonly string[] | null; assignable?: boolean;
}) {
  const { phraseRelease } = useFxRackStore();
  const switchId = useId();
  return (
    <FxPresetList presetId={presetId} noBpm={noBpm} buttons={buttons} assignable={assignable && buttons !== null} onChoose={id => { selectPreset(deck, id); onPick(); }}>
      <div className="flex items-center gap-3 border-t border-cm-border px-3 py-2.5">
        <label htmlFor={switchId} className="min-w-0 flex-1 cursor-pointer">
          <span className="block text-xs font-medium text-cm-text">Σταμάτημα στη φράση</span>
          <span className="block text-2xs leading-4 text-cm-muted">Όταν το κλείνεις, σβήνει στην επόμενη γραμμή φράσης.</span>
        </label>
        <Switch id={switchId} size="sm" checked={phraseRelease[deck]} onCheckedChange={on => setPhraseRelease(deck, on)} />
      </div>
    </FxPresetList>
  );
}

/** The row's preset button and its popover (above the row; deck A's opens from the start edge, B's from the end). */
export function FxRackPicker({ deck, mirrored, presetId, noBpm, disabled, onClosed }: { deck: DeckId; mirrored: boolean; presetId: string; noBpm: boolean; disabled: boolean; onClosed?: (e: Event) => void }) {
  const [open, setOpen] = useState(false);
  // A Shift + BEATS step on this deck shows the list while Shift is held (lib/fxPickerPeek). It takes no focus, and
  // the panel is mounted again on every step, so the list is centred on the effect just chosen.
  // Under «Μία οθόνη» the dock stands in a `hidden` box, and a list from there would float over it; a folded dock is a class.
  const trigger = useRef<HTMLButtonElement>(null);
  const peek = useSyncExternalStore(subscribeFxPickerPeek, fxPickerPeek, () => null) === deck && !disabled && !open && !trigger.current?.closest("[hidden]");
  const peeked = useRef(false);
  if (peek) peeked.current = true; else if (!open) peeked.current = false;
  const [fxPick] = usePref("fxButtonsPickEffect");
  const [fxSaved] = usePref("fxButtonPresets");
  const device = useControllerDevice(); // the six FX buttons are the Mixtrack's
  const name = presetById(presetId)?.name ?? "";
  return (
    <Popover open={open || peek} onOpenChange={next => { setOpen(next && !peek); if (!next) setFxPickerPeek(null); }}>
      <Tip text={name} off={open || peek}>
      <PopoverTrigger asChild>
        <button ref={trigger} type="button" disabled={disabled} aria-label={`Επιλογή εφέ, Deck ${deck}: ${name}`}
          className="group/fxp flex h-8 min-w-0 flex-1 items-center gap-1 rounded-lg border border-cm-line/30 bg-cm-contrast/8 pl-2.5 pr-1.5 text-left text-xs font-medium text-cm-text/90 outline-none select-none focus-visible:ring-2 focus-visible:ring-cm-cyan disabled:opacity-40 motion-safe:transition-[color,background-color,border-color,scale] motion-safe:duration-150 ease-out enabled:hover:border-cm-line/50 enabled:hover:text-cm-text motion-safe:enabled:active:scale-[0.98] aria-expanded:border-[color-mix(in_oklch,var(--deck)_60%,transparent)] aria-expanded:text-cm-text">
          <span className="min-w-0 flex-1 truncate">{name}</span>
          <ChevronDown aria-hidden className="size-3.5 shrink-0 text-cm-muted group-aria-expanded/fxp:text-[var(--deck)]" />
        </button>
      </PopoverTrigger>
      </Tip>
      {/* Portalled outside the deck, so it sets the deck colour itself. */}
      <PopoverContent side="top" align={mirrored ? "end" : "start"} collisionPadding={12} className="cm-fx-picker w-80 overflow-hidden p-0"
        onOpenAutoFocus={e => { if (peek) e.preventDefault(); }} onCloseAutoFocus={e => { if (peeked.current) e.preventDefault(); else onClosed?.(e); }}
        style={{ "--deck": deck === "A" ? "var(--cm-deck-a)" : "var(--cm-deck-b)", "--cm-menu-accent": "var(--deck)" } as CSSProperties}>
        <FxRackPanel key={peek ? presetId : "own"} deck={deck} presetId={presetId} noBpm={noBpm} buttons={pickerFxButtons(showsFxButtons(isDesktopRuntime(), device), fxPick, fxSaved)} assignable={!peek} onPick={() => { setOpen(false); setFxPickerPeek(null); }} />
      </PopoverContent>
    </Popover>
  );
}
