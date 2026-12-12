import { useState, type RefObject } from "react";
import { BarIcon, useIconPlay } from "@/components/layout/BarIcons";
import { FAB, FAB_PLAIN } from "@/components/library/LibraryActionFabs";
import { PinnedCrateChipsView } from "@/components/library/PinnedCrateChips";
import { PanelTabs } from "@/components/library/PanelTabs";
import { BandFilter, RoleFilter, StatusFilter } from "@/components/TasteFilters";
import { ShortcutsDialogContent } from "@/components/ShortcutsDialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Kbd, TipWithKey } from "@/components/ui/KeyboardHint";
import { SmartChip } from "@/components/ui/SmartChip";
import { SubstylePill } from "@/components/ui/SubstylePill";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { Tip } from "@/components/ui/tooltip";
import { cn } from "@/lib/cn";
import { Boxes, Headphones, Keyboard, Link2, ListFilter, ListMusic, Search, SlidersHorizontal, X } from "@/lib/icons";
import { deckMatchTerms, termsActive, toggleTerms } from "@/lib/libraryExtras";
import { parseQueryChips } from "@/lib/queryChips";
import type { Track } from "@/lib/types";
import { tracks } from "./fixtures";
import { crates, presets } from "./search";

type FilterProps = { query: string; search: (value: string) => void };

function Filters({ query, search, compact = false }: FilterProps & { compact?: boolean }) {
  const props = { draft: query, onApply: search };
  return <div className="space-y-2">
    {Object.entries({
      "Κατάσταση": <StatusFilter {...props} />,
      "Ρόλος στο set": <RoleFilter {...props} />,
      ...(!compact && {
        "Ενέργεια": <BandFilter {...props} label="Ενέργεια" scale="energy" />,
        "Σκοτεινότητα": <BandFilter {...props} label="Σκοτεινότητα" scale="darkness" />,
        "Μελωδία": <BandFilter {...props} label="Μελωδία" scale="melody" />,
      }),
    }).map(([label, control]) => <section key={label} data-filter-section={label}
      className="rounded-xl border border-cm-border bg-cm-contrast/[0.025] px-1.5 py-1">
      <h3 className="micro-label px-1 py-1.5 text-cm-muted">{label}</h3>
      {control}
    </section>)}
    {query && <Button variant="ghost" size="xs" onClick={() => search("")}><X />Καθαρισμός φίλτρων</Button>}
  </div>;
}

export function CratePanel({ query, search }: FilterProps) {
  const [tab, change] = useState("crates");
  return <Tabs value={tab} onValueChange={change} className="w-[294px] shrink-0 gap-0 bg-cm-bg-2">
    <div className="panel-head-edge p-3">
      <PanelTabs compact tabs={[{ value: "crates", label: "Crates", icon: Boxes },
        { value: "filters", label: "Φίλτρα", icon: SlidersHorizontal }]} value={tab} ariaLabel="Πάνελ συλλογής" />
    </div>
    <TabsContent value="crates" className="min-h-0 overflow-y-auto p-3">
      <div data-list-top className="mb-4 divide-y divide-cm-border overflow-hidden rounded-xl border border-cm-border">
        {crates.map(c => <Button key={c.id} variant="ghost" aria-pressed={query === c.query} onClick={() => search(query === c.query ? "" : c.query)}
          className="w-full justify-start rounded-none px-3 text-ui aria-pressed:bg-cm-cyan/12 aria-pressed:text-cm-cyan">
          <ListMusic />{c.name}<span className="ml-auto tabular-nums text-cm-muted">{c.count}</span>
        </Button>)}
      </div>
      <Filters compact query={query} search={search} />
      <h3 className="micro-label mb-2 mt-4 text-cm-muted">Υποείδη</h3>
      <div className="flex flex-wrap gap-1.5">
        {Array.from(new Set(tracks.map(track => track.psy_substyle))).map(value => {
          const term = "substyle:" + value;
          return <button key={value} aria-pressed={term === query} onClick={() => search(query === term ? "" : term)}
            className="flex cursor-pointer rounded-md hover:bg-cm-contrast/10 aria-pressed:ring-2 aria-pressed:ring-cm-cyan">
            <SubstylePill value={value} />
          </button>;
        })}
      </div>
    </TabsContent>
    <TabsContent value="filters" className="min-h-0 overflow-y-auto p-3">
      <Filters query={query} search={search} />
    </TabsContent>
  </Tabs>;
}

export function FloatingSearch({ query, search, track, input, onPlay }: FilterProps & {
  track: Track; input: RefObject<HTMLInputElement | null>; onPlay?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [focused, focus] = useState(false);
  const magnifier = useIconPlay(), filter = useIconPlay(), link = useIconPlay();
  const terms = deckMatchTerms(track);
  const matched = terms.length > 0 && termsActive(query, terms);
  const chips = parseQueryChips(query);
  return <div data-library-float className="pointer-events-none absolute inset-x-3 bottom-3 z-30 flex flex-col items-end gap-2"
    onKeyDown={event => { if (event.key === "Escape") setOpen(false); }}>
    <div className="flex w-full items-end justify-end gap-2">
      {open && <section aria-label="Έτοιμα φίλτρα" data-presets-bar id="lab-presets"
        className="cm-nav-panel pointer-events-auto grid max-h-[min(45vh,26rem)] min-w-0 flex-1 max-w-4xl grid-flow-row-dense grid-cols-[repeat(auto-fill,minmax(5.5rem,1fr))] gap-1.5 overflow-y-auto rounded-2xl border border-cm-contrast/10 bg-cm-bg-2/90 p-2.5 shadow-cm-3 backdrop-blur-xl [&>*]:col-span-2 [&>*]:w-full [&>*]:justify-center [&_[data-pinned-divider]]:hidden">
        {presets.map(p => <SmartChip key={p.label} active={p.q === query} className={p.label.length <= 9 ? "col-span-1!" : undefined}
          onClick={() => { search(query === p.q ? "" : p.q); setOpen(false); }}>{p.label}</SmartChip>)}
        <PinnedCrateChipsView crates={crates} query={query} onApply={q => { search(q === query ? "" : q); setOpen(false); }} />
      </section>}
      {terms.length > 0 && <Tip side="left" text={"Ταιριάζει με το Deck A · " + track.title + " · " + terms.join(" ")}>
        <button type="button" aria-label="Ταιριάζει με το Deck A" aria-pressed={matched} {...link.hover}
          onClick={() => { link.play(); search(toggleTerms(query, terms)); setOpen(false); }}
          className={cn(FAB, "gap-1 px-3 font-mono text-sm font-bold", matched ? "border-cm-deck-a bg-cm-deck-a text-black/85" :
            "border-cm-deck-a/60 bg-cm-bg-2/85 text-cm-deck-a hover:bg-cm-deck-a/70 hover:text-black/85")}>
          <BarIcon ref={link.icon} icon={Link2} className="size-4" />A
        </button>
      </Tip>}
    </div>
    <div data-library-fabs className="flex w-full max-w-2xl items-center justify-end gap-2">
      <div data-library-search={focused ? "open" : "closed"} {...magnifier.hover}
        className={cn("pointer-events-auto flex h-10 min-w-0 cursor-text items-center gap-2 rounded-full border border-cm-border-hi bg-cm-bg-2/90 px-3 shadow-cm-3 backdrop-blur-md focus-within:border-cm-cyan/50 focus-within:ring-[3px] focus-within:ring-cm-cyan/15", focused || query ? "flex-1" : "w-64")}
        onClick={() => { magnifier.play(); input.current?.focus(); }}>
        <BarIcon ref={magnifier.icon} icon={Search} className="size-4 shrink-0 text-cm-muted" />
        <Input type="search" aria-label="Αναζήτηση στη συλλογή" ref={input} value={query} placeholder="Αναζήτηση στα Αρχεία"
          onFocus={() => focus(true)} onBlur={() => focus(false)} onChange={event => search(event.target.value)} onClear={() => search("")}
          wrapperClassName={focused || !chips.length ? "flex-1" : "w-0! overflow-hidden opacity-0"}
          className="border-none bg-transparent p-0 text-sm text-cm-text shadow-none placeholder:text-cm-muted focus-visible:ring-0" />
        {!focused && chips.length > 0 && <>
          <div className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto [scrollbar-width:none]">
            {chips.map((chip, i) => <SmartChip key={i} tone={chip.tone} className="shrink-0">{chip.label}</SmartChip>)}
          </div>
          <Button size="icon-xs" variant="ghost" aria-label="Καθαρισμός αναζήτησης" onClick={e => { e.stopPropagation(); search(""); }}><X /></Button>
        </>}
        {!query && <Kbd>/</Kbd>}
      </div>
      <button type="button" aria-expanded={open} aria-controls={open ? "lab-presets" : undefined} {...filter.hover}
        className={cn(FAB, FAB_PLAIN, "gap-1.5 px-3 text-xs font-medium")} onClick={() => { filter.play(); setOpen(!open); }}>
        <BarIcon ref={filter.icon} icon={ListFilter} className="size-4" />Έτοιμα φίλτρα
      </button>
      <Tip text={<TipWithKey shortcut="Enter">Ακρόαση επιλογής</TipWithKey>}>
        <button type="button" className={cn(FAB, FAB_PLAIN, "w-10 disabled:opacity-50")} aria-label="Ακρόαση επιλογής" disabled={!onPlay} onClick={onPlay}>
          <Headphones className="size-4" />
        </button>
      </Tip>
    </div>
  </div>;
}

export function LabShortcuts({ open, change }: { open: boolean; change: (next: boolean) => void }) {
  return <Dialog open={open} onOpenChange={change}>
    <Button size="xs" variant="ghost" onClick={() => change(true)} aria-label="Συντομεύσεις πληκτρολογίου">
      <Keyboard /><Kbd>?</Kbd>
    </Button>
    <DialogContent aria-describedby={undefined} className="max-h-[80vh] gap-0 p-0 sm:max-w-2xl">
      <ShortcutsDialogContent sections={[{ kind: "here", title: "Αρχεία", place: "Αρχεία", groups: [
        { section: "Πλοήγηση", rows: [
          { label: "Αναζήτηση", keys: ["/"] }, { label: "Επόμενο", keys: ["J", "↓"], alternatives: true },
          { label: "Προηγούμενο", keys: ["K", "↑"], alternatives: true }, { label: "Κλείσιμο αναζήτησης", keys: ["Esc"] },
        ] },
        { section: "Ακρόαση", rows: [
          { label: "Ακρόαση επιλογής", keys: ["Enter"] }, { label: "Αναπαραγωγή / παύση", keys: ["Διάστημα"] },
          { label: "Μετάβαση σε cue", keys: ["1", "2", "3", "4"], alternatives: true },
        ] },
      ]}]} />
    </DialogContent>
  </Dialog>;
}
