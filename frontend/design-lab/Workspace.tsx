import { useEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import type { TrackTableHandle } from "@/components/TrackTable";
import LibrarySplitColumn from "@/components/library/LibrarySplitColumn";
import { TableSizeButton } from "@/components/library/TableSizeButton";
import { BarIcon, useIconPlay } from "@/components/layout/BarIcons";
import { ChoiceSwitch, VERTICAL_ICON_BUTTON } from "@/components/ui/ChoiceSwitch";
import { Tip } from "@/components/ui/tooltip";
import { Artwork } from "@/components/ui/Artwork";
import { BandMeter } from "@/components/ui/BandMeter";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { GlassPanel } from "@/components/ui/GlassPanel";
import { Kbd } from "@/components/ui/KeyboardHint";
import { KeyPill } from "@/components/ui/KeyBadge";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { SubstylePill } from "@/components/ui/SubstylePill";
import { foldedOf, flattenGroups, groupTracks, initialFolding, toggleFolding, type GroupKey } from "@/lib/libraryGrouping";
import { totalDurationLabel } from "@/lib/libraryExtras";
import { splitRoom, SPLIT_PARTS } from "@/lib/librarySplit";
import { columnMenuEntries } from "@/lib/menus/columnMenu";
import { isSplitShortcut } from "@/lib/pagePanels";
import { isMacPlatform } from "@/lib/settingsWindow";
import { usePref } from "@/lib/prefs";
import { tablePreferenceStore } from "@/lib/useTablePreferences";
import { cn } from "@/lib/cn";
import { Boxes, ChevronLeft, ChevronRight, ChevronsDown, ChevronsUp, ClipboardCheck, Gauge, Headphones, Layers, List, ListMusic, Piano, Zap, type AppIcon } from "@/lib/icons";
import { isTypingTarget } from "@/lib/keyboardGuard";
import { bandName } from "@/lib/tasteProfile";
import { formatClock } from "@/lib/trackStructure";
import { sortTracks, type SortState } from "@/lib/trackSort";
import type { Track } from "@/lib/types";
import { cuesFor, tracks } from "./fixtures";
import { CratePanel, FloatingSearch, LabShortcuts } from "./LibraryControls";
import { results } from "./search";
import { SetPreview } from "./SetPreview";
import { Player, type Layout, type Transport } from "./Player";
import { Table } from "./Table";

// Only the table groupings and panels that work on these fixtures.
const groups = [
  ["none", "Χωρίς ομαδοποίηση", List], ["substyle", "Υποείδος", Layers], ["energy", "Ενέργεια", Zap],
  ["key", "Key", Piano], ["bpm", "BPM", Gauge],
] as const;

function RailButton({ icon, label, onClick, reason, className, ...props }: ComponentProps<"button"> & {
  icon: AppIcon; label: string; reason?: string;
}) {
  const glyph = useIconPlay();
  return <Tip text={reason ?? label} side="right">
    <button type="button" {...props} className={cn(className ?? VERTICAL_ICON_BUTTON, reason && "cursor-not-allowed opacity-50")} aria-label={label}
      aria-disabled={!!reason} {...glyph.hover} onClick={event => { if (!reason) { glyph.play(); onClick?.(event); } }}>
      <BarIcon ref={glyph.icon} icon={icon} className="relative mx-auto size-[18px]" />
    </button>
  </Tip>;
}

function Inspector({ track, play }: { track: Track; play: () => void }) {
  return <GlassPanel className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto rounded-none border-none p-3 xl:p-4 [&>*]:shrink-0">
    <Artwork seed={track.id} size={160} className="size-24 xl:size-36" />
    <h3 title={track.title ?? ""} className="mt-3 w-full truncate text-center text-base font-semibold">{track.title}</h3>
    <span className="mb-3 text-ui text-cm-muted">{track.artist}</span>
    <div className="flex items-center gap-3 font-mono text-xs">
      <KeyPill track={track} /> {track.bpm ?? "—"} BPM <span className="text-cm-muted">{formatClock(track.duration!)}</span>
    </div>
    <div className="mt-3 flex flex-wrap justify-center gap-2">
      <SubstylePill value={track.psy_substyle!} /><StatusBadge status={track.personal_status} quietUnknown={false} />
    </div>
    <div className="my-3 grid w-full gap-2 border-t border-cm-border pt-3 xl:my-4 xl:gap-3 xl:pt-4">
      {(["energy", "darkness", "melody"] as const).map((scale, i) => {
        const label = ["Ενέργεια", "Σκοτεινότητα", "Μελωδία"][i];
        return <div key={scale}>
          <div className="mb-1.5 flex justify-between text-xs">{label}<span className="text-cm-muted">{bandName(scale, track[scale]) ?? "—"}</span></div>
          <BandMeter scale={scale} value={track[scale]} label={label} />
        </div>;
      })}
    </div>
    <Button size="sm" className="mt-auto w-full" variant="soft" aria-label="Ακρόαση από την καρτέλα" onClick={play}><Headphones />Ακρόαση επιλογής</Button>
  </GlassPanel>;
}

export function Workspace({ layout }: { layout: Layout | null }) {
  const [query, search] = useState("");
  const [folding, fold] = useState(() => initialFolding("none"));
  const [shortcuts, showShortcuts] = useState(false);
  const [split, setSplit] = usePref("librarySplit");
  const [room, setRoom] = useState<number | null>(null);
  const [panels, setPanels] = useState({ dense: "crates", audition: "", balanced: "track" });
  const page = useRef<HTMLElement>(null);
  const [sort, setSort] = useState<SortState | null>(null);
  const [selectedId, select] = useState(tracks[3].id);
  const [deck, setDeck] = useState<Transport>({ track: tracks[2], time: 152, playing: true });
  const [played, setPlayed] = useState(() => new Set([tracks[2].id]));
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const table = useRef<TrackTableHandle>(null);
  const sorted = useMemo(() => sortTracks(results(query), sort), [query, sort]);
  const grouped = useMemo(() => {
    if (folding.key === "none") return null;
    const sections = groupTracks(sorted, folding.key, { profile: "dj", keyFormat: "camelot", crates: [], appliedQuery: query });
    return flattenGroups(sections, foldedOf(sections, folding));
  }, [folding, sorted, query]);
  const rows = grouped?.view ?? sorted;
  const selected = rows.find(t => t.id === selectedId) ?? rows[0];
  const index = rows.indexOf(selected);
  const dense = layout === "dense";
  const audition = layout === "audition";
  const splitShown = split && room !== null;
  const panel = layout && !splitShown ? panels[layout] : "";
  function togglePanel(name: string) {
    if (!layout) return;
    if (split) setSplit(false);
    setPanels(p => ({ ...p, [layout]: panel === name ? "" : name }));
  }
  useEffect(() => {
    if (!layout) return;
    const observer = new ResizeObserver(([entry]) => setRoom(splitRoom(entry.contentRect.width)));
    observer.observe(page.current!);
    return () => observer.disconnect();
  }, [layout]);
  function toggle() {
    setDeck(d => ({ ...d, playing: !d.playing, time: d.time >= d.track.duration! ? 0 : d.time }));
  }
  function play(track: Track, time = 0) {
    select(track.id);
    setPlayed(previous => new Set(previous).add(track.id));
    setDeck({ track, time, playing: true });
  }
  function skip(step: number) {
    const queue = rows.length ? rows : tracks;
    const at = queue.findIndex(t => t.id === deck.track.id);
    play(queue[at < 0 ? (step > 0 ? 0 : queue.length - 1) : (at + step + queue.length) % queue.length]);
  }

  // Only a visual clock. No source, audio element or player command is created.
  useEffect(() => {
    if (!deck.playing || !layout) return;
    const timer = window.setInterval(() => setDeck(d => {
      const time = Math.min(d.time + 1, d.track.duration!);
      return { ...d, time, playing: time < d.track.duration! };
    }), 1000);
    return () => clearInterval(timer);
  }, [deck.playing, layout]);

  useEffect(() => {
    if (layout && index >= 0) table.current?.scrollToIndex(index);
  }, [layout, index, rows, selectedId]);

  useEffect(() => {
    if (!layout) return;
    function keys(e: KeyboardEvent) {
      if (e.isComposing || e.defaultPrevented) return;
      if (room !== null && isSplitShortcut(e, isMacPlatform()) && !isTypingTarget(e.target)) {
        e.preventDefault();
        setSplit(!split);
        return;
      }
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === "?" && shortcuts) { showShortcuts(false); return; }
      if (e.target === input.current) {
        if (e.key === "Escape") { e.preventDefault(); list.current?.focus(); }
        if (e.key === "ArrowDown" || e.key === "Enter") { e.preventDefault(); list.current?.focus(); }
        return;
      }
      if (isTypingTarget(e.target)) return;
      const key = e.key.toLowerCase();
      if (key === "?") { e.preventDefault(); showShortcuts(true); return; }
      if (/^[1-4]$/.test(key)) {
        const time = cuesFor(deck.track)[Number(key) - 1].position_ms / 1000;
        setDeck(d => ({ ...d, time }));
        return;
      }
      if (key === "/") { e.preventDefault(); input.current?.focus(); return; }
      const step = key === "j" || key === "arrowdown" ? 1 : key === "k" || key === "arrowup" ? -1 : 0;
      if (step && selected) {
        e.preventDefault();
        list.current?.focus({ preventScroll: true });
        select(rows[Math.max(0, Math.min(rows.length - 1, index + step))].id);
        return;
      }
      if ((e.target as HTMLElement)?.closest("button") || e.repeat) return;
      if (key === "enter" && selected) { e.preventDefault(); play(selected); }
      if (key === " ") { e.preventDefault(); toggle(); }
    }
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  });

  if (!layout) return null;
  const player = <Player {...deck} layout={layout} controls={{
    onToggle: toggle, onSkip: skip,
    onSeek: time => setDeck(d => ({ ...d, time })),
    onReveal: () => {
      const current = rows.findIndex(t => t.id === deck.track.id);
      if (current < 0) {
        if (!sorted.some(t => t.id === deck.track.id)) search("");
        fold({ key: folding.key, ids: new Set(), open: false });
      } else table.current?.scrollToIndex(current);
      select(deck.track.id);
    },
  }} />;

  return <>
    {audition && player}
    <main ref={page} className="relative flex min-h-0 flex-1 overflow-hidden pt-2">
      {panel === "crates" && <CratePanel query={query} search={search} />}
      <nav aria-label="Αρχεία" data-library-views className="flex w-11 shrink-0 flex-col items-center justify-end gap-2 pb-3">
        <ChoiceSwitch size="icon" bare orientation="vertical" ariaLabel="Ομαδοποίηση" className="gap-[5px]"
          value={folding.key} onChange={(key: GroupKey) => fold(initialFolding(key))}
          options={groups.map(([value, name, icon]) => ({
            value, label: name, renderButton: props => <RailButton {...props} icon={icon}
              label={value === "none" ? name : "Ομαδοποίηση · " + name} />,
          }))} />
        <span aria-hidden className="h-px w-6 bg-cm-contrast/25" />
        <div className="flex flex-col items-center gap-[5px]">
          <RailButton label="Crates και φίλτρα" icon={Boxes} aria-pressed={panel === "crates"} onClick={() => togglePanel("crates")} />
          <span aria-hidden className="h-px w-5 bg-linear-to-r from-transparent via-cm-contrast/15 to-transparent" />
          <RailButton label="Καρτέλα επιλεγμένου track" icon={ClipboardCheck} aria-pressed={panel === "track"} onClick={() => togglePanel("track")} />
          <RailButton label={SPLIT_PARTS.set.title} icon={ListMusic} aria-pressed={splitShown}
            reason={room === null ? SPLIT_PARTS.set.noRoom : undefined} onClick={() => setSplit(!split)} />
        </div>
      </nav>
      <div ref={list} data-library-table tabIndex={0} role="region" aria-label="Λίστα αρχείων"
        className="@container relative min-w-0 flex-1 overflow-hidden rounded-t-2xl outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-cm-cyan">
        <Table ref={table} tracks={rows} density={dense ? "compact" : audition ? "roomy" : "normal"}
          columnSet={splitShown ? "split" : "main"} endRoom={116} rows={grouped?.rows}
          onToggleGroup={id => fold(previous => toggleFolding(previous, id))}
          selectedId={selected?.id} onSelect={id => { select(id); list.current?.focus({ preventScroll: true }); }}
          onPlay={track => play(track)} onPlayAt={play} playedIds={played} matchKey={deck.track.key_text}
          onClearSearch={query ? () => search("") : undefined}
          trackHeadNote={<span role="status" aria-label="Σύνολο tracks" className="ml-2 truncate text-2xs font-normal text-cm-muted">
            {sorted.length} κομμάτια · {totalDurationLabel(sorted.reduce((sum, t) => sum + (t.duration ?? 0), 0))}
          </span>}
          headTools={<><TableSizeButton />{grouped && <div className="flex rounded-md bg-cm-bg-2/90">
            <Button size="icon-xs" variant="ghost" aria-label="Ανάπτυξη όλων των ομάδων"
              onClick={() => fold({ key: folding.key, ids: new Set(), open: false })}><ChevronsDown /></Button>
            <Button size="icon-xs" variant="ghost" aria-label="Σύμπτυξη όλων των ομάδων"
              onClick={() => fold({ key: folding.key, ids: new Set(), open: true })}><ChevronsUp /></Button>
          </div>}</>}
          headerMenu={{ entries: id => {
            const set = splitShown ? "split" : "main";
            return columnMenuEntries(id, { sort, setSort, visibility: tablePreferenceStore.getSnapshot(set).visibility,
              setVisible: (col, visible) => tablePreferenceStore.setVisible(col, visible, set),
              resetWidth: col => tablePreferenceStore.resetWidths(col), resetWidths: () => tablePreferenceStore.resetWidths() });
          } }}
          sortKey={sort?.key} sortDir={sort?.dir} onSort={key => setSort({ key, dir: sort?.key === key && sort.dir === "asc" ? "desc" : "asc" })} />
        <FloatingSearch query={query} search={search} input={input} track={deck.track} onPlay={selected ? () => play(selected) : undefined} />
      </div>
      {panel === "track" && <aside className="flex w-[288px] shrink-0 flex-col overflow-hidden rounded-t-2xl border border-cm-border bg-cm-panel xl:w-80">
        <header className="cm-page-header panel-head-edge flex items-center gap-2 bg-cm-bg-2 px-3 py-3">
          <ClipboardCheck className="size-[18px] text-cm-cyan" />
          <h2 className="mr-auto text-ui font-semibold">Επιλογή</h2>
          <span className="text-xs tabular-nums text-cm-muted">{index + 1} / {rows.length}</span>
          <Button size="icon-xs" variant="ghost" aria-label="Προηγούμενη επιλογή" disabled={index <= 0} onClick={() => select(rows[index - 1].id)}><ChevronLeft /></Button>
          <Button size="icon-xs" variant="ghost" aria-label="Επόμενη επιλογή" disabled={index + 1 >= rows.length} onClick={() => select(rows[index + 1].id)}><ChevronRight /></Button>
        </header>
        {selected ? <Inspector track={selected} play={() => play(selected)} /> : <EmptyState className="m-3" icon={Headphones} title="Δεν υπάρχει επιλογή" />}
      </aside>}
      {split && <LibrarySplitColumn room={room} part="set"><SetPreview onPlay={play} currentId={deck.track.id} /></LibrarySplitColumn>}
    </main>
    <footer className="flex shrink-0 items-center gap-2 bg-cm-bg-2 px-4 py-1 text-xs text-cm-muted">
      <Kbd>J ↓</Kbd><Kbd>K ↑</Kbd> πλοήγηση <Kbd className="ml-3">Enter</Kbd> ακρόαση <Kbd className="ml-3">Space</Kbd> αναπαραγωγή / παύση
      <span className="ml-auto">Κλικ στην κυματομορφή για ακρόαση από το σημείο</span>
      <LabShortcuts open={shortcuts} change={showShortcuts} />
    </footer>
    {!audition && player}
  </>;
}
