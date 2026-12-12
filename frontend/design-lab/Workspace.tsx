import { useEffect, useMemo, useRef, useState } from "react";
import type { TrackTableHandle } from "@/components/TrackTable";
import { PinnedCrateChipsView } from "@/components/library/PinnedCrateChips";
import { Artwork } from "@/components/ui/Artwork";
import { BandMeter } from "@/components/ui/BandMeter";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { GlassPanel } from "@/components/ui/GlassPanel";
import { Kbd } from "@/components/ui/KeyboardHint";
import { KeyPill } from "@/components/ui/KeyBadge";
import { SearchField } from "@/components/ui/SearchField";
import { SmartChip } from "@/components/ui/SmartChip";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { SubstylePill } from "@/components/ui/SubstylePill";
import { isCompatible, toCamelot } from "@/lib/camelot";
import { cn } from "@/lib/cn";
import { AudioWaveform, CheckCircle2, Disc3, Flame, Flask, Headphones, Layers, ListFilter, ListMusic } from "@/lib/icons";
import { isTypingTarget } from "@/lib/keyboardGuard";
import { bandName } from "@/lib/tasteProfile";
import { formatClock } from "@/lib/trackStructure";
import { sortTracks, type SortState } from "@/lib/trackSort";
import type { Track } from "@/lib/types";
import { tracks } from "./fixtures";
import { Player, type Layout, type Transport } from "./Player";
import { Table } from "./Table";

const crates = [
  { name: "Ζέσταμα", query: "bpm:135-142", test: (t: Track) => t.bpm != null && t.bpm >= 135 && t.bpm <= 142 },
  { name: "Αιχμή", query: "energy:9-10", test: (t: Track) => (t.energy ?? 0) >= 9 },
  { name: "Μετά τα μεσάνυχτα", query: "darkness:8-10", test: (t: Track) => (t.darkness ?? 0) >= 8 },
].map((c, i) => ({ ...c, id: i + 1, pinned: true, sort_order: i, count: tracks.filter(c.test).length }));
const statuses = [
  { id: "approved", name: "Εγκεκριμένα", icon: CheckCircle2 },
  { id: "testing", name: "Δοκιμή", icon: Flask },
  { id: "weapon", name: "Bangers", icon: Flame },
];
const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

function Inspector({ track, play }: { track: Track; play: () => void }) {
  return <GlassPanel className="flex w-64 shrink-0 flex-col items-center overflow-y-auto p-3 xl:w-72 xl:p-4 [&>*]:shrink-0">
    <h2 className="micro-label mb-3 self-start text-cm-muted">Επιλεγμένο track</h2>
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
    <Button size="sm" className="mt-auto w-full" variant="soft" onClick={play}><Headphones />Ακρόαση επιλογής</Button>
  </GlassPanel>;
}

export function Workspace({ layout }: { layout: Layout | null }) {
  const [query, search] = useState("");
  const [status, setStatus] = useState("");
  const [crate, setCrate] = useState("");
  const [match, setMatch] = useState(false);
  const [sort, setSort] = useState<SortState | null>(null);
  const [selectedId, select] = useState(tracks[3].id);
  const [deck, setDeck] = useState<Transport>({ track: tracks[2], time: 152, playing: true });
  const [played, setPlayed] = useState(() => new Set([tracks[2].id]));
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const table = useRef<TrackTableHandle>(null);
  const rows = useMemo(() => {
    const test = crates.find(c => c.query === crate)?.test;
    const words = fold(query.trim()).split(/\s+/);
    const filtered = tracks.filter(t => {
      if ((test && !test(t)) || (status && t.personal_status !== status)) return false;
      if (match && !isCompatible(toCamelot(t.key_text), toCamelot(deck.track.key_text))) return false;
      const text = fold([t.title, t.artist, t.psy_substyle, t.bpm, t.key_text].join(" "));
      return words.every(w => text.includes(w));
    });
    return sortTracks(filtered, sort);
  }, [crate, status, match, query, sort, deck.track]);
  const selected = rows.find(t => t.id === selectedId) ?? rows[0];
  const index = rows.indexOf(selected);
  const dense = layout === "dense";
  const audition = layout === "audition";
  const filtered = !!(query || status || crate || match);

  function clear() { search(""); setStatus(""); setCrate(""); setMatch(false); }
  function toggleCrate(value: string) { setCrate(value === crate ? "" : value); }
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
      if (e.altKey || e.ctrlKey || e.metaKey || e.isComposing || e.defaultPrevented) return;
      if (e.target === input.current) {
        if (e.key === "Escape") { search(""); list.current?.focus(); }
        if (e.key === "ArrowDown" || e.key === "Enter") { e.preventDefault(); list.current?.focus(); }
        return;
      }
      if (isTypingTarget(e.target)) return;
      const key = e.key.toLowerCase();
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
      if (current < 0) clear();
      else table.current?.scrollToIndex(current);
      select(deck.track.id);
    },
  }} />;

  return <>
    {audition && player}
    <main className="flex min-h-0 flex-1 flex-col gap-3 px-6 pt-4">
      <div className="flex items-center gap-4">
        <h1 className="title-display text-xl">Αρχεία</h1>
        <span aria-live="polite" className="font-mono text-xs text-cm-muted">{rows.length} / {tracks.length}</span>
        <div className="relative min-w-0 flex-1">
          <SearchField type="search" aria-label="Αναζήτηση" placeholder="Τίτλος, καλλιτέχνης, BPM ή key" ref={input}
            value={query} onChange={event => search(event.target.value)} onClear={() => search("")} />
          {!query && <Kbd className="pointer-events-none absolute top-1.5 right-2">/</Kbd>}
        </div>
        {layout !== "balanced" && <Button size="sm" variant="soft" disabled={!selected} onClick={() => play(selected)}><Headphones />Ακρόαση επιλογής</Button>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <ListFilter className="mr-1 size-4 text-cm-muted" />
        {statuses.map(s => <SmartChip key={s.id} icon={s.icon} active={status === s.id} onClick={() => setStatus(status === s.id ? "" : s.id)}>{s.name}</SmartChip>)}
        <SmartChip icon={AudioWaveform} active={match} onClick={() => setMatch(!match)}>Συμβατό key</SmartChip>
        {!dense && <PinnedCrateChipsView crates={crates} query={crate} onApply={toggleCrate} />}
        {filtered && <Button variant="ghost" size="xs" onClick={clear}>Καθαρισμός</Button>}
      </div>
      <div className="flex min-h-0 flex-1 gap-4">
        {dense && <aside className="flex w-44 shrink-0 flex-col gap-1 overflow-y-auto xl:w-52">
          <h2 className="micro-label mb-1 flex items-center gap-2 px-2 py-2 text-cm-muted"><Layers className="size-4" />Crates</h2>
          {[{ name: "Όλα τα αρχεία", query: "", count: tracks.length }, ...crates].map(c =>
            <Button key={c.name} size="sm" className="justify-start px-2 text-ui" aria-pressed={crate === c.query}
              variant={crate === c.query ? "soft" : "ghost"} onClick={() => toggleCrate(c.query)}>
              {c.query ? <ListMusic /> : <Disc3 />}<span className="truncate">{c.name}</span><span className="ml-auto text-xs">{c.count}</span>
            </Button>)}
          <div className="mt-4 border-t border-cm-border px-2 pt-4">
            <h2 className="micro-label mb-3 text-cm-muted">Επιλογή</h2>
            {selected && <>
              <div className="truncate text-ui font-semibold" title={selected.title ?? ""}>{selected.title}</div>
              <p className="mb-3 truncate text-xs text-cm-muted">{selected.artist}</p>
              <SubstylePill value={selected.psy_substyle!} />
              <div className="mt-3 flex items-center gap-2 text-xs"><KeyPill track={selected} />{selected.bpm ?? "—"} BPM</div>
            </>}
          </div>
        </aside>}
        <div ref={list} tabIndex={0} role="region" aria-label="Λίστα αρχείων"
          className="min-w-0 flex-1 rounded-xl outline-none focus-visible:ring-1 focus-visible:ring-cm-cyan">
          {rows.length ? <Table ref={table} tracks={rows} density={dense ? "compact" : audition ? "roomy" : "normal"}
            selectedId={selected.id} onSelect={id => { select(id); list.current?.focus({ preventScroll: true }); }}
            onPlay={track => play(track)} onPlayAt={play} playedIds={played} matchKey={deck.track.key_text}
            sortKey={sort?.key} sortDir={sort?.dir} onSort={key => setSort({ key, dir: sort?.key === key && sort.dir === "asc" ? "desc" : "asc" })} />
            : <EmptyState className="h-full" icon={ListFilter} title="Δεν βρέθηκαν κομμάτια"
              action={<Button variant="soft" size="sm" onClick={clear}>Καθαρισμός φίλτρων</Button>} />}
        </div>
        {layout === "balanced" && selected && <Inspector track={selected} play={() => play(selected)} />}
      </div>
      <footer className="flex items-center gap-2 pb-3 text-xs text-cm-muted">
        <Kbd>J ↓</Kbd><Kbd>K ↑</Kbd> πλοήγηση <Kbd className="ml-3">Enter</Kbd> ακρόαση <Kbd className="ml-3">Space</Kbd> αναπαραγωγή / παύση
        <span className="ml-auto">Κλικ στην κυματομορφή για ακρόαση από το σημείο</span>
      </footer>
    </main>
    {!audition && player}
  </>;
}
