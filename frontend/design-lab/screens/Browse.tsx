import { useEffect, useMemo, useRef, useState } from "react";
import type { TrackTableHandle } from "@/components/TrackTable";
import { TableSizeButton } from "@/components/library/TableSizeButton";
import { Artwork } from "@/components/ui/Artwork";
import { Button } from "@/components/ui/button";
import { ChoiceSwitch } from "@/components/ui/ChoiceSwitch";
import { EmptyState } from "@/components/ui/EmptyState";
import { KeyPill } from "@/components/ui/KeyBadge";
import { Kbd } from "@/components/ui/KeyboardHint";
import { SearchField } from "@/components/ui/SearchField";
import { SpectralOverview } from "@/components/ui/SpectralOverview";
import { StatusFilter } from "@/components/TasteFilters";
import { cn } from "@/lib/cn";
import {
  ArrowRight,
  Boxes,
  Check,
  ClipboardCheck,
  FileAudio,
  Headphones,
  Link2,
  ListMusic,
  ListPlus,
  Play,
  Plus,
  Upload,
} from "@/lib/icons";
import { isTypingTarget } from "@/lib/keyboardGuard";
import { deckMatchTerms, termsActive, toggleTerms, totalDurationLabel } from "@/lib/libraryExtras";
import { playlistCounts, playlistMatched, PLAYLIST_STATUS, type PlaylistPreview } from "@/lib/playlistImport";
import { usePref } from "@/lib/prefs";
import { sortTracks, type SortState } from "@/lib/trackSort";
import type { Track } from "@/lib/types";
import { spectrum } from "../fixtures";
import { crates, results } from "../search";
import { Table } from "../Table";
import type { StudioProps } from "../studio";

type Props = StudioProps & { filter: string; setFilter: (query: string) => void };

function Library(p: Props) {
  const [density] = usePref("libraryRowSize");
  const [sort, sortBy] = useState<SortState | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const table = useRef<TrackTableHandle>(null);
  const subset = p.filter.match(/^id:[\d,]+(?: |$)/)?.[0] ?? "";
  const visibleQuery = p.filter.slice(subset.length);
  const rows = useMemo(() => sortTracks(results(p.filter, p.tracks), sort), [p.filter, p.tracks, sort]);
  const selected = rows.find((t) => t.id === p.selected.id) ?? rows[0];
  const index = rows.indexOf(selected);
  const match = deckMatchTerms(p.current);
  const inSet = selected && p.setTracks.some((t) => t.id === selected.id);
  useEffect(() => {
    if (index >= 0) table.current?.scrollToIndex(index);
  }, [index, rows]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
      if (e.target === input.current) {
        if (e.key === "Enter" || e.key === "ArrowDown" || e.key === "Escape") {
          e.preventDefault();
          list.current?.focus();
          if (selected) p.select(selected);
        }
        return;
      }
      if (isTypingTarget(e.target)) return;
      if (e.key === "/") {
        e.preventDefault();
        input.current?.focus();
        return;
      }
      if (!selected) return;
      const step = ["j", "ArrowDown"].includes(e.key) ? 1 : ["k", "ArrowUp"].includes(e.key) ? -1 : 0;
      if (step) {
        e.preventDefault();
        list.current?.focus();
        p.select(rows[Math.min(rows.length - 1, Math.max(0, index + step))]);
      }
      if (e.target === list.current && e.key === "Enter") p.play(selected);
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  return (
    <div className="flex h-full min-h-[408px] flex-col gap-3">
      <div className="flex items-center gap-2">
        <SearchField
          type="search"
          wrapperClassName="flex-1"
          ref={input}
          value={visibleQuery}
          aria-label="Αναζήτηση στα Αρχεία"
          placeholder="Τίτλος, καλλιτέχνης, BPM ή key  ·  /"
          onChange={(event) => p.setFilter((subset ? subset.trim() + " " : "") + event.target.value)}
          onClear={() => p.setFilter(subset.trim())}
        />
        {subset && (
          <Button variant="soft" onClick={() => p.setFilter(visibleQuery)}>
            Επιλογή · {subset.trim().slice(3).split(",").length} ×
          </Button>
        )}
        {match.length > 0 && (
          <Button
            variant={termsActive(p.filter, match) ? "soft" : "outline"}
            aria-pressed={termsActive(p.filter, match)}
            onClick={() => p.setFilter(toggleTerms(p.filter, match))}
          >
            <Link2 />
            Ταιριάζουν με το deck
          </Button>
        )}
        <Button variant="outline" onClick={() => p.go("crates")}>
          <Boxes />
          Crates
        </Button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <StatusFilter draft={p.filter} onApply={p.setFilter} />
        <span className="flex items-center gap-1.5 text-xs text-cm-muted">
          <Kbd>J ↓</Kbd>
          <Kbd>K ↑</Kbd> Επιλογή <Kbd className="ml-2">Enter</Kbd> Ακρόαση
        </span>
      </div>
      <div
        ref={list}
        role="region"
        aria-label="Κομμάτια"
        tabIndex={0}
        className="min-h-0 flex-1 rounded-t-xl outline-none focus-visible:ring-1 focus-visible:ring-cm-cyan"
      >
        <Table
          ref={table}
          tracks={rows}
          density={density}
          selectedId={selected?.id}
          matchKey={p.current.key_text}
          headTools={<TableSizeButton />}
          onSelect={(id) => {
            p.select(rows.find((t) => t.id === id)!);
            list.current?.focus();
          }}
          onPlay={(t) => {
            p.select(t);
            p.play(t);
          }}
          onPlayAt={(t, seconds) => {
            p.select(t);
            p.play(t, seconds);
          }}
          trackHeadNote={
            <span role="status" className="ml-2 truncate font-normal text-cm-muted">
              {rows.length} {rows.length === 1 ? "κομμάτι" : "κομμάτια"} ·{" "}
              {totalDurationLabel(rows.reduce((sum, t) => sum + t.duration!, 0))}
            </span>
          }
          onClearSearch={() => p.setFilter("")}
          sortKey={sort?.key}
          sortDir={sort?.dir}
          onSort={(key) => sortBy({ key, dir: sort?.key === key && sort.dir === "asc" ? "desc" : "asc" })}
        />
      </div>
      {selected && (
        <div className="flex items-center gap-2">
          <Artwork seed={selected.id} className="size-10" />
          <div className="mr-auto min-w-0">
            <span className="micro-caption text-cm-muted">Επιλογή · {selected.artist}</span>
            <div className="truncate font-semibold" title={selected.title ?? ""}>
              {selected.title}
            </div>
          </div>
          <Button variant="ghost" size="sm" onClick={() => p.play(selected)}>
            <Headphones />
            Ακρόαση
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              p.select(selected);
              p.go("tag");
            }}
          >
            <ClipboardCheck />
            Αξιολόγηση
          </Button>
          <Button
            variant={inSet ? "soft" : "default"}
            size="sm"
            onClick={() => {
              p.select(selected);
              if (inSet) p.go("sets");
              else p.add(selected);
            }}
          >
            {inSet ? (
              <>
                <Check />
                Στο set <ArrowRight />
              </>
            ) : (
              <>
                <ListPlus />
                Στο set
              </>
            )}
          </Button>
        </div>
      )}
    </div>
  );
}

function Queue({ items, p }: { items: Track[]; p: StudioProps }) {
  return (
    <div className="divide-y divide-cm-border rounded-xl border border-cm-border bg-cm-panel">
      {items.map((t) => (
        <div key={t.id} className="flex items-center gap-3 px-3 py-2.5">
          <Artwork seed={t.id} className="size-9" />
          <button
            className="min-w-0 flex-1 text-left hover:text-cm-cyan"
            onClick={() => {
              p.select(t);
              p.go("tag");
            }}
          >
            <span className="block truncate text-ui font-semibold">{t.title}</span>
            <span className="text-xs text-cm-muted">{t.artist}</span>
          </button>
          <span className="font-mono text-xs text-cm-muted">{t.bpm ?? "—"} BPM</span>
          <KeyPill track={t} />
          <Button variant="ghost" size="icon-sm" aria-label={"Ακρόαση " + t.title} onClick={() => p.play(t)}>
            <Play />
          </Button>
          <Button
            variant="outline"
            size="icon-sm"
            aria-label={"Προσθήκη " + t.title}
            disabled={p.setTracks.some((x) => x.id === t.id)}
            onClick={() => p.add(t)}
          >
            {p.setTracks.some((x) => x.id === t.id) ? <Check /> : <Plus />}
          </Button>
        </div>
      ))}
      {!items.length && (
        <EmptyState title="Κανένα κομμάτι" action={<Button onClick={() => p.browse("")}>Άνοιγμα συλλογής</Button>} />
      )}
    </div>
  );
}

function Crates(p: Props) {
  const [query, change] = useState(crates[0].query);
  const list = [...crates, { name: "Για ακρόαση", query: "status:testing" }, { name: "Χωρίς αξιολόγηση", query: "untagged" }];
  return (
    <div className="grid grid-cols-[minmax(210px,1fr)_2.3fr] gap-5">
      <section>
        <h2 className="micro-label mb-3 text-cm-muted">Αποθηκευμένες αναζητήσεις</h2>
        {list.map((c) => (
          <button
            key={c.query}
            aria-pressed={query === c.query}
            onClick={() => change(c.query)}
            className="mb-1 flex w-full items-center gap-2 rounded-lg px-3 py-3 text-left hover:bg-cm-contrast/5 aria-pressed:bg-cm-cyan/10 aria-pressed:text-cm-cyan"
          >
            <Boxes className="size-4" />
            {c.name}
            <span className="ml-auto text-xs">{results(c.query, p.tracks).length}</span>
          </button>
        ))}
        <Button variant="outline" className="mt-4 w-full" onClick={() => p.go("import")}>
          <Upload />
          Εισαγωγή λίστας
        </Button>
      </section>
      <section>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-semibold">{list.find((c) => c.query === query)?.name}</h2>
          <Button size="sm" variant="soft" onClick={() => p.browse(query)}>
            Στα Αρχεία <ArrowRight />
          </Button>
        </div>
        <Queue items={results(query, p.tracks)} p={p} />
      </section>
    </div>
  );
}

function Flow(p: Props) {
  const [direction, change] = useState("steady");
  const t = p.current;
  const data = useMemo(() => spectrum(t), [t]);
  const target = (t.energy ?? 5) + (direction === "up" ? 2 : direction === "down" ? -2 : 0);
  const matches = results(deckMatchTerms(t).join(" "), p.tracks)
    .filter((x) => x.id !== t.id && !["avoid", "retired"].includes(x.personal_status ?? ""))
    .sort((a, b) => Math.abs((a.energy ?? 5) - target) - Math.abs((b.energy ?? 5) - target));
  return (
    <div className="space-y-5">
      <div className="flex items-center gap-4 rounded-xl border border-cm-border bg-cm-panel p-4">
        <Artwork seed={t.id} size={80} className="size-20" />
        <div className="min-w-0 max-w-[42%]">
          <p className="micro-label text-cm-cyan">Στο deck</p>
          <h2 className="truncate text-lg font-semibold">{t.title}</h2>
          <p className="text-cm-muted">
            {t.artist} · {t.bpm ?? "—"} BPM
          </p>
        </div>
        <div className="h-20 min-w-0 flex-1">
          <SpectralOverview data={data} />
        </div>
        <KeyPill track={t} />
      </div>
      <div className="flex items-center justify-between gap-4">
        <h2 className="font-semibold">
          {matches.length} επιλογές μετά το «{t.title}»
        </h2>
        <ChoiceSwitch
          ariaLabel="Ενέργεια"
          value={direction}
          onChange={change}
          options={[
            { value: "down", label: "Ανάσα" },
            { value: "steady", label: "Σταθερά" },
            { value: "up", label: "Άνοδος" },
          ]}
        />
      </div>
      <Queue items={matches} p={p} />
      <p className="text-ui text-cm-muted">
        Πρώτα εφαρμόζονται τα φίλτρα του deck για BPM και key. Η σειρά ακολουθεί την ενέργεια που διάλεξες.
      </p>
    </div>
  );
}

function Playlist(p: Props) {
  const [target, change] = useState("set");
  const preview: PlaylistPreview = {
    token: "lab",
    entries: [0, 3, 5, -1, 10, 13].map((n, i) => ({
      line: i + 1,
      path: p.tracks[n]?.file_name ?? "Lost Sunrise.flac",
      track_id: p.tracks[n]?.id ?? null,
      status: n < 0 ? "missing" : i === 1 ? "relative" : "exact",
      matched_path: p.tracks[n]?.file_name ?? null,
    })),
  };
  const counts = playlistCounts(preview);
  const matches = p.tracks.filter((t) => preview.entries.some((e) => e.track_id === t.id));
  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold">Sunrise.m3u8</h2>
          <p className="text-ui text-cm-muted">
            Βρέθηκαν {counts.matched} από {counts.total} κομμάτια · Εικονική λίστα
          </p>
        </div>
        <ChoiceSwitch
          value={target}
          onChange={change}
          ariaLabel="Προορισμός"
          options={[
            { value: "set", label: "Στο set" },
            { value: "list", label: "Στα Αρχεία" },
          ]}
        />
      </div>
      <div className="divide-y divide-cm-border rounded-xl border border-cm-border bg-cm-panel">
        {preview.entries.map((e) => (
          <div key={e.line} className="flex items-center gap-3 px-4 py-3">
            <span className="w-5 text-xs text-cm-faint">{e.line}</span>
            <FileAudio className="size-4" />
            {e.path}
            <span className={cn("ml-auto text-xs", playlistMatched(e) ? "text-cm-muted" : "text-cm-amber")}>
              {PLAYLIST_STATUS[e.status]}
            </span>
          </div>
        ))}
      </div>
      <div className="flex items-center justify-between gap-4">
        <p className="text-ui text-cm-muted">Το κομμάτι που λείπει θα παραλειφθεί.</p>
        <Button
          onClick={() => {
            if (target === "set") {
              p.arrange([...p.setTracks, ...matches.filter((t) => !p.setTracks.some((x) => x.id === t.id))]);
              p.go("sets");
            } else p.browse("id:" + matches.map((t) => t.id).join(","));
          }}
        >
          {target === "set" ? "Προσθήκη στο set" : "Προβολή στα Αρχεία"} <ArrowRight />
        </Button>
      </div>
    </div>
  );
}

function Export(p: Props) {
  const [format, change] = useState("M3U8");
  const text =
    format === "M3U8"
      ? ["#EXTM3U", ...p.setTracks.map((t) => t.file_name)].join("\n")
      : format === "JSON"
        ? JSON.stringify(
            p.setTracks.map(({ title, artist, bpm, key_text }) => ({ title, artist, bpm, key_text })),
            null,
            2,
          )
        : p.setTracks.map((t, i) => [i + 1, t.artist, t.title, t.bpm].join(", ")).join("\n");
  return (
    <section className="mx-auto max-w-4xl space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold">{p.setTitle}</h2>
          <p className="text-cm-muted">{p.setTracks.length} κομμάτια</p>
        </div>
        <ChoiceSwitch
          ariaLabel="Μορφή"
          value={format}
          onChange={change}
          options={["M3U8", "CSV", "JSON"].map((value) => ({ value, label: value }))}
        />
      </div>
      <pre className="max-h-80 overflow-auto rounded-xl border border-cm-border bg-cm-bg-2 p-5 text-ui leading-6">{text}</pre>
      <div className="flex items-center justify-between">
        <p className="text-ui text-cm-muted">Μόνο προεπισκόπηση. Δεν γράφεται αρχείο.</p>
        <Button variant="soft" onClick={() => p.go("sets")}>
          <ListMusic />
          Επιστροφή στο set
        </Button>
      </div>
    </section>
  );
}

export function Browse(p: Props) {
  switch (p.screen) {
    case "crates":
      return <Crates {...p} />;
    case "flow":
      return <Flow {...p} />;
    case "import":
      return <Playlist {...p} />;
    case "export":
      return <Export {...p} />;
    default:
      return <Library {...p} />;
  }
}
