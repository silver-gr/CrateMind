import { LoadingLine } from "../components/ui/LoadingLine";
import { ReadFailure } from "../components/ui/ReadFailure";
import { collectionOriginLabel, relationshipLabels } from "../lib/collectionLabels";
import { invalidateCollectionOptions } from "../lib/collectionOptions";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "../components/ui/tabs";
import { usePlayer } from "../lib/player";
import { api } from "../lib/api";
import { CloudDownload, ListMusic, Play, Plus, Upload } from "../lib/icons";
import { EmptyState } from "../components/ui/EmptyState";
import { cn } from "../lib/cn";
import { PROVIDER_LABELS } from "../lib/providers";
import { LINK, PAGE, PAGE_SHELL, PANEL, PANEL_BAR, PageHeader, Pager, fmt } from "../components/collections/kit";
import { Switch } from "../components/ui/switch";
import { CollectionSources, ConsolidationReview } from "../components/CollectionConsolidation";
import { CollectionLineagePanel } from "./CollectionProvenance";
import CollectionAlgebra from "../components/CollectionAlgebra";
import { Choice, ProviderCounts, type Recording } from "../components/CompletenessControls";
import { useCallback, useEffect, useState } from "react";
import { useVerifiedRead } from "../lib/useVerifiedRead";
import { verifiedCount, verifiedList } from "../lib/readWithTimeout";
import { Link, useSearchParams } from "react-router-dom";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { SearchField } from "../components/ui/SearchField";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "../components/ui/select";
import { Dialog, DialogContent, DialogTitle, DialogDescription, DialogHeader } from "../components/ui/dialog";
import { ActivateSources } from "../components/collections/ActivateSources";
import { ImportFileDialog } from "../components/collections/ImportFileDialog";
import { useCapabilities } from "../lib/capabilities";

type Availability = { playable_local: number; remote_only: number; local_unavailable: number; unresolved?: number };
type Collection = {
  aliases?: string[];
  source_services?: string[];
  source_accounts?: string[];
  related_variants?: Collection[];
  relationship_kind?: string;
  id: string;
  name: string;
  service: string;
  kind: string;
  track_count: number;
  editable: boolean;
  availability: Availability;
  provenance: { account?: string; origin_collection?: string; relationships?: string[] };
  superseded_by?: string[];   // the newer imported lists that continue this one
};
type Entry = {
  collection_family_count: number;
  raw_collection_occurrences: number;
  collection_count: number;
  unique_to_collection: boolean;
  providers: Recording["providers"];
  position: number;
  id: string;
  recording_id: string;
  title: string;
  artist: string;
  source_title: string;
  source_artist: string;
  service: string;
  permalink: string;
  availability: string;
  local_assets: { local_track_id: number; playable: boolean; audio_url: string | null }[];
};
type Detail = Collection & { entries: Entry[] };
type CollectionPage = { items: Collection[]; total: number; collection_total?: number };
const PAGE_SIZE = 100;
const sources: Record<string, string> = { cratemind: "CrateMind", ...PROVIDER_LABELS };
const availability: Record<string, string> = {
  playable_local: "Διαθέσιμο τοπικά",
  remote_only: "Μόνο στην πηγή",
  local_unavailable: "Τοπικό αρχείο μη διαθέσιμο",
};
async function request<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const r = await fetch(
    `/api/identity/${path}`,
    body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { signal },
  );
  if (!r.ok) {
    const err = await r.json();
    throw Error(err.detail || "Αποτυχία φόρτωσης");
  }
  return r.json();
}
function CollectionListRow({
  collection: c,
  selected,
  onSelect,
}: {
  collection: Collection;
  selected: string;
  onSelect: (id: string) => void;
}) {
  const variants = c.related_variants || [];
  const active = c.id === selected || variants.some((variant) => variant.id === selected);
  return (
    <li>
      <Button
        variant="ghost"
        title={c.name}
        className={cn(
          "h-auto min-h-12 w-full justify-start gap-3 rounded-none border-l-2 border-transparent px-4 py-2.5 text-left hover:bg-cm-line/5",
          active && "border-cm-cyan bg-cm-cyan/10 hover:bg-cm-cyan/10",
        )}
        onClick={() => onSelect(c.id)}
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{c.name}</span>
          <span className="block truncate text-xs font-normal text-cm-muted">{collectionOriginLabel(c)}</span>
        </span>
        <span className="shrink-0 text-right text-xs font-normal tabular-nums">
          <span className="block font-medium text-cm-text">{fmt(c.track_count)} θέσεις</span>
          <span className="text-cm-chartreuse">{fmt(c.availability.playable_local)} τοπικά</span>
          <span className="text-cm-muted"> · {fmt(c.availability.remote_only)} στην πηγή</span>
          {c.availability.local_unavailable > 0 && (
            <span className="block text-cm-muted">{fmt(c.availability.local_unavailable)} μη διαθέσιμα</span>
          )}
          {(c.availability.unresolved || 0) > 0 && (
            <span
              className="block text-cm-muted"
              title="Αναγνωριστικά χωρίς τίτλο ή άλλα στοιχεία κομματιού. Κρατούν τη θέση τους σε μια λίστα ή στα Likes, αλλά δεν μετρούν ως γνωστές ηχογραφήσεις."
            >
              {fmt(c.availability.unresolved)} ανεπίλυτες αναφορές
            </span>
          )}
        </span>
      </Button>
      {variants.length > 0 && (
        <details className="group px-4 pb-2" open={variants.some((variant) => variant.id === selected) || undefined}>
          <summary className="flex cursor-pointer items-center gap-1.5 text-xs text-cm-cyan">
            {variants.length + 1} σχετικές λίστες ·{" "}
            {c.relationship_kind === "exact"
              ? "ίδιο περιεχόμενο και σειρά"
              : c.relationship_kind === "subset"
                ? "διαφορές στη σειρά ή στις προσθήκες"
                : "κοινά tracks"}
          </summary>
          <ul className="mt-2 divide-y divide-cm-border overflow-hidden rounded-lg border border-cm-border">
            {variants.map((variant) => (
              <CollectionListRow key={variant.id} collection={variant} selected={selected} onSelect={onSelect} />
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}

export default function Collections() {
  const { play } = usePlayer();
  // Without an identity library the page offers «Ενεργοποίηση» and reads nothing from /api/identity.
  const { identity } = useCapabilities();
  const [sourceCount, setSourceCount] = useState<number | null>(null),
    [lineageCount, setLineageCount] = useState<number | null>(null);
  const [loadingTrack, setLoadingTrack] = useState<number | null>(null);
  async function playLocal(id: number) {
    setLoadingTrack(id);
    setError("");
    try {
      const result = await api.getTrack(id);
      play(result.track);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoadingTrack(null);
    }
  }
  const [entryFilter, setEntryFilter] = useState(""),
    [unique, setUnique] = useState(false);
  const [params, setParams] = useSearchParams();
  const selected = params.get("id") || "";
  const original = params.get("original") === "1";
  const [allSources, setAllSources] = useState(params.get("all_sources") === "true");
  const [groupRelated, setGroupRelated] = useState(true);
  const [q, setQ] = useState(""),
    [service, setService] = useState("all"),
    [offset, setOffset] = useState(0),
    [revision, setRevision] = useState(0);
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false),
    [importing, setImporting] = useState(false),
    [name, setName] = useState(""),
    [copy, setCopy] = useState<string | null>(null),
    [trackQuery, setTrackQuery] = useState(""),
    [tracks, setTracks] = useState<{ id: string; title: string; artist: string }[]>([]);
  const listPath = `collection-browser?${new URLSearchParams({ q, service: service === "all" ? "" : service, offset: String(offset), all_sources: String(allSources), grouped: String(groupRelated) })}`;
  const detailPath = `collection?id=${encodeURIComponent(selected)}&original=${original}`;
  const readList = useCallback(async (signal: AbortSignal) => {
    const result = await request<CollectionPage>(listPath, undefined, signal);
    verifiedList(result?.items);
    verifiedCount({ count: result.total });
    return result;
  }, [listPath]);
  const readDetail = useCallback(async (signal: AbortSignal) => {
    const result = await request<Detail>(detailPath, undefined, signal);
    verifiedList(result?.entries);
    if (!result.availability || !result.provenance) throw new Error("Δεν φορτώθηκε η λίστα.");
    const { playable_local, remote_only, local_unavailable } = result.availability;
    for (const count of [playable_local, remote_only, local_unavailable]) verifiedCount({ count });
    return result;
  }, [detailPath]);
  const list = useVerifiedRead(readList, { key: listPath, delay: 180, revision, enabled: identity });
  const current = useVerifiedRead(readDetail, { key: detailPath, enabled: identity && Boolean(selected), revision });
  const { data: rows, state: listState, reload: reloadList } = list;
  const { data: detail, state: detailState, reload: reloadDetail } = current;
  const listLoading = listState === "loading";
  const listFailed = listState === "failed";
  const detailLoading = Boolean(selected) && detailState === "loading";
  const detailFailed = Boolean(selected) && detailState === "failed";
  useEffect(() => {
    setEntryFilter("");
    setUnique(false);
    setSourceCount(null);
    setLineageCount(null);
  }, [selected]);
  useEffect(() => {
    let active = true;
    setTracks([]);
    if (!detail?.editable || !trackQuery.trim()) return;
    const timer = setTimeout(
      () =>
        request<{ items: typeof tracks }>(`items?limit=10&q=${encodeURIComponent(trackQuery)}`)
          .then((v) => {
            if (active) setTracks(v.items);
          })
          .catch((e) => {
            if (active) setError(e.message);
          }),
      200,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [trackQuery, detail?.editable]);
  async function create() {
    setBusy(true);
    setError("");
    try {
      const c = await request<Detail>("collections/native", { name, source_id: copy });
      invalidateCollectionOptions();
      setParams({ id: c.id });
      setOpen(false);
      setRevision((v) => v + 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function add(id: string) {
    if (!detail) return;
    setBusy(true);
    try {
      await request(`collections/native/${encodeURIComponent(detail.id)}/entries`, { entity_ids: [id] });
      invalidateCollectionOptions();
      setTrackQuery("");
      setRevision((v) => v + 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const groups = Array.from(
    (rows?.items ?? [])
      .reduce((map, c) => {
        const label = collectionOriginLabel(c);
        const group = map.get(label) || { label, items: [] as Collection[] };
        group.items.push(c);
        map.set(label, group);
        return map;
      }, new Map<string, { label: string; items: Collection[] }>())
      .values(),
  );
  const changed = () => setRevision((value) => value + 1);
  if (!identity) return (
    <div className={PAGE_SHELL}>
      <PageHeader icon={CloudDownload} title="Πηγές">Playlists και Likes, με την αρχική σειρά και τις πηγές τους.</PageHeader>
      <div className={PAGE}><ActivateSources /></div>
    </div>
  );
  return (
    <div className={PAGE_SHELL}>
      <PageHeader
        icon={CloudDownload}
        title="Πηγές"
        actions={
          <>
            {/* Fixed widths, content from the left: text-sized buttons put both on fractions (whole-pixels.md). */}
            <Button variant="soft" size="sm" className="w-48 justify-start" onClick={() => setImporting(true)} data-import-file-open>
              <Upload className="size-3.5" />
              Εισαγωγή αρχείου…
            </Button>
            <Button
              variant="soft"
              size="sm"
              className="w-52 justify-start"
              onClick={() => {
                setName("");
                setCopy(null);
                setOpen(true);
              }}
            >
              <Plus className="size-3.5" />
              Νέα λίστα CrateMind
            </Button>
          </>
        }
      >
        Playlists και Likes, με την αρχική σειρά και τις πηγές τους.
      </PageHeader>
      <div className={PAGE}>
        {error && (
          <p role="alert" className="rounded-xl border border-cm-rose/30 bg-cm-rose/10 p-3 text-sm text-cm-rose">
            {error}
          </p>
        )}
        {(listFailed || detailFailed) && <ReadFailure
          message={listFailed && detailFailed ? "Δεν φορτώθηκαν ο κατάλογος και η επιλεγμένη λίστα."
            : listFailed ? "Δεν φορτώθηκε ο κατάλογος λιστών." : "Δεν φορτώθηκε η επιλεγμένη λίστα."}
          stale={(listFailed && rows !== null) || (detailFailed && detail !== null)}
          onRetry={() => {
            if (listFailed) void reloadList();
            if (detailFailed) void reloadDetail();
          }} />}
        <ConsolidationReview onChanged={changed} />
        <div className="flex flex-wrap items-center gap-3">
          <SearchField
            aria-label="Αναζήτηση λιστών"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setOffset(0);
            }}
            placeholder="Αναζήτηση λίστας…"
            wrapperClassName="min-w-52 flex-1"
          />
          <Select
            value={service}
            onValueChange={(v) => {
              setService(v);
              setOffset(0);
            }}
          >
            <SelectTrigger aria-label="Πηγή λιστών">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Όλες οι πηγές</SelectItem>
              {Object.entries(sources).map(([id, label]) => (
                <SelectItem key={id} value={id}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-cm-muted">
            <label className="flex cursor-pointer items-center gap-2">
              <Switch
                size="sm"
                checked={allSources}
                onCheckedChange={(value) => {
                  setAllSources(value);
                  setOffset(0);
                }}
              />
              Όλες οι αρχικές παρατηρήσεις (ιστορικό)
            </label>
            {!allSources && (
              <label className="flex cursor-pointer items-center gap-2">
                <Switch
                  size="sm"
                  checked={groupRelated}
                  onCheckedChange={(value) => {
                    setGroupRelated(value);
                    setOffset(0);
                  }}
                />
                Σχετικές παραλλαγές στην ίδια γραμμή
              </label>
            )}
          </div>
        </div>
        {/* Two columns of an odd width put the second on half a pixel: the first is rounded down (whole-pixels.md). */}
        <div className="grid items-start gap-5 xl:grid-cols-[round(down,calc((100%_-_20px)/2),1px)_minmax(0,1fr)]">
          <section aria-label="Κατάλογος λιστών" className={cn(PANEL, "min-w-0 overflow-hidden")}>
            <div className={PANEL_BAR}>
              <span>
                {listLoading ? (
                  "Φόρτωση λιστών…"
                ) : rows ? (
                  <>
                    <span className="font-medium tabular-nums text-cm-text">{fmt(rows.total)}</span> εγγραφές
                    {rows.collection_total && rows.collection_total !== rows.total ? ` από ${fmt(rows.collection_total)} λίστες` : ""}
                  </>
                ) : "Σύνολο εγγραφών άγνωστο"}
              </span>
              {rows && <Pager offset={offset} limit={PAGE_SIZE} total={rows.total} onChange={setOffset} disabled={listLoading || listFailed} />}
            </div>
            <div className="overflow-x-auto" aria-busy={listLoading}>
              {listLoading ? (
                <LoadingLine label="Φόρτωση λιστών…" />
              ) : (
                groups.map((group) => (
                  <section key={group.label} aria-label={group.label}>
                    <h2 className="border-b border-cm-border bg-cm-line/5 px-4 py-1.5 micro-label text-cm-faint">
                      {group.label}
                    </h2>
                    <ul className="divide-y divide-cm-border border-b border-cm-border">
                      {group.items.map((c) => (
                        <CollectionListRow
                          key={c.id}
                          collection={c}
                          selected={selected}
                          onSelect={(id) => setParams(allSources ? { id, original: "1" } : { id })}
                        />
                      ))}
                    </ul>
                  </section>
                ))
              )}
            </div>
          </section>
          <section className={cn(PANEL, "min-w-0 space-y-4 p-4")}>
            {detailLoading ? (
              <LoadingLine label="Φόρτωση λίστας…" />
            ) : !detail ? (
              detailFailed || listFailed ? (
                <EmptyState icon={ListMusic} title="Οι πληροφορίες λίστας δεν είναι διαθέσιμες" className="border-none bg-none py-16" />
              ) : listLoading ? (
                <LoadingLine label="Φόρτωση λιστών…" />
              ) : rows?.total === 0 ? (
                <EmptyState icon={ListMusic} title="Δεν βρέθηκαν λίστες" className="border-none bg-none py-16" />
              ) : (
                <EmptyState icon={ListMusic} title="Διάλεξε λίστα" className="border-none bg-none py-16">Θα δεις τα περιεχόμενά της και τι από αυτά υπάρχει τοπικά.</EmptyState>
              )
            ) : (
              <>
                <header className="space-y-2">
                  <div>
                    <h2 className="text-lg font-semibold leading-snug">{detail.name}</h2>
                    <p className="mt-0.5 text-xs text-cm-muted">
                      {collectionOriginLabel(detail)} · {detail.editable ? "Επεξεργάσιμη στο CrateMind" : "Αμετάβλητο στιγμιότυπο πηγής"}
                    </p>
                    {detail.superseded_by?.[0] && (
                      <p className="mt-0.5 text-xs">
                        <Link className={cn(LINK, "block")} to={`/collections?id=${encodeURIComponent(detail.superseded_by[0])}`}>Συνεχίζεται από νεότερη εισαγωγή</Link>
                      </p>
                    )}
                  </div>
                  <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-cm-muted">
                    <span>
                      <span className="font-semibold tabular-nums text-cm-chartreuse">{fmt(detail.availability.playable_local)}</span>
                      <span className="tabular-nums"> / {fmt(detail.entries.length)}</span> διαθέσιμα τοπικά
                    </span>
                    <span>
                      <span className="font-semibold tabular-nums text-cm-text">{fmt(detail.availability.remote_only)}</span> μόνο στην πηγή
                    </span>
                    <span>
                      <span className="font-semibold tabular-nums text-cm-text">{fmt(detail.availability.local_unavailable)}</span> λείπουν
                      αρχεία
                    </span>
                    <span>
                      <span className="font-semibold tabular-nums text-cm-text">{detail.availability.unresolved == null ? "άγνωστο" : fmt(detail.availability.unresolved)}</span> ανεπίλυτες
                    </span>
                  </p>
                  {relationshipLabels(detail.provenance.relationships) && (
                    <p className="text-xs text-cm-faint">{relationshipLabels(detail.provenance.relationships)}</p>
                  )}
                </header>
                <Tabs key={selected} defaultValue="tracks" className="gap-0 overflow-hidden rounded-xl border border-cm-border">
                  <TabsList
                    className="!h-auto w-full flex-wrap justify-start gap-1 rounded-none border-b border-cm-border bg-transparent p-2"
                    aria-label="Πληροφορίες λίστας"
                  >
                    <TabsTrigger value="tracks" className="flex-none text-xs">
                      Tracks ({fmt(detail.entries.length)})
                    </TabsTrigger>
                    <TabsTrigger value="sources" className="flex-none text-xs">
                      Πηγές & ιστορικό{sourceCount !== null ? ` (${fmt(sourceCount)})` : ""}
                    </TabsTrigger>
                    <TabsTrigger value="lineage" className="flex-none text-xs">
                      Προέλευση λίστας{lineageCount !== null ? ` (${fmt(lineageCount)})` : ""}
                    </TabsTrigger>
                    <TabsTrigger value="compare" className="flex-none text-xs">
                      Σύγκριση & πράξεις λιστών
                    </TabsTrigger>
                  </TabsList>
                  <TabsContent value="sources" className="p-4 data-[state=inactive]:hidden">
                    <CollectionSources
                      key={`${selected}:${revision}`}
                      embedded
                      onCount={setSourceCount}
                      id={selected || detail.id}
                      onChanged={changed}
                    />
                  </TabsContent>
                  <TabsContent value="lineage" className="p-4 data-[state=inactive]:hidden">
                    <CollectionLineagePanel embedded onCount={setLineageCount} id={detail.id} />
                  </TabsContent>
                  <TabsContent value="compare" className="p-4">
                    <CollectionAlgebra
                      embedded
                      left={detail.id}
                      onSaved={(id) => {
                        setParams({ id });
                        changed();
                      }}
                    />
                  </TabsContent>
                  <TabsContent value="tracks" className="space-y-4 p-4">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                      <Choice
                        label="Διαθεσιμότητα θέσεων"
                        value={entryFilter}
                        onChange={setEntryFilter}
                        options={{
                          "": `Όλες (${fmt(detail.entries.length)})`,
                          playable_local: `Τοπικά (${fmt(detail.availability.playable_local)})`,
                          remote_only: `Μόνο στην πηγή (${fmt(detail.availability.remote_only)})`,
                          local_unavailable: `Λείπουν αρχεία (${fmt(detail.availability.local_unavailable)})`,
                          unresolved: `Ανεπίλυτες (${detail.availability.unresolved == null ? "άγνωστο" : fmt(detail.availability.unresolved)})`,
                        }}
                      />
                      <label className="flex cursor-pointer items-center gap-2 text-xs text-cm-muted">
                        <Switch size="sm" checked={unique} onCheckedChange={setUnique} />
                        Μόνο σε αυτή τη λίστα
                      </label>
                      <Link className={cn("text-xs", LINK)} to={`/recovery?collection=${encodeURIComponent(detail.id)}`}>
                        Ανάκτηση ελλείψεων
                      </Link>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setName(`${detail.name} — CrateMind`);
                        setCopy(detail.id);
                        setOpen(true);
                      }}
                    >
                      Αντιγραφή σε νέα λίστα CrateMind
                    </Button>
                    {detail.editable && (
                      <div className="space-y-2">
                        <Input
                          aria-label="Προσθήκη track"
                          placeholder="Αναζήτηση για προσθήκη track…"
                          value={trackQuery}
                          onChange={(e) => setTrackQuery(e.target.value)}
                        />
                        {tracks.map((t) => (
                          <Button
                            key={t.id}
                            variant="outline"
                            className="h-auto w-full justify-start whitespace-normal text-left"
                            disabled={busy}
                            onClick={() => add(t.id)}
                          >
                            + {t.artist} — {t.title}
                          </Button>
                        ))}
                      </div>
                    )}
                    <ol className="divide-y divide-cm-border">
                      {detail.entries
                        .filter((e) => (!entryFilter || e.availability === entryFilter) && (!unique || e.unique_to_collection))
                        .map((e) => (
                          <li key={e.position} className="grid grid-cols-[2rem_minmax(0,1fr)_auto] items-start gap-3 py-3">
                            <span className="pt-0.5 text-right font-mono text-2xs tabular-nums text-cm-faint">{e.position + 1}</span>
                            <div className="min-w-0">
                              <Link
                                className="text-sm transition-colors hover:text-cm-cyan"
                                to={`/canonical?id=${encodeURIComponent(e.recording_id)}`}
                              >
                                {e.artist || "Άγνωστος καλλιτέχνης"} — {e.title || e.source_title || "Μη διαθέσιμο track"}
                              </Link>
                              <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-1 text-xs">
                                <span className={e.availability === "playable_local" ? "text-cm-chartreuse" : "text-cm-muted"}>
                                  {availability[e.availability] || "Ανεπίλυτο"} · {fmt(e.collection_count)} πηγές /{" "}
                                  {fmt(e.collection_family_count)} οικογένειες
                                </span>
                                <ProviderCounts inline providers={e.providers || []} />
                              </div>
                              <details className="group mt-1 text-xs text-cm-muted">
                                <summary className="flex w-fit cursor-pointer items-center gap-1 text-cm-faint hover:text-cm-muted">
                                  Αρχικά στοιχεία {sources[e.service] || "τοπικού αρχείου"}
                                </summary>
                                <div className="mt-1 pl-4">
                                  {e.source_artist} — {e.source_title}
                                  {e.permalink && (
                                    <a href={e.permalink} target="_blank" rel="noreferrer" className={cn("ml-2", LINK)}>
                                      Πηγή ↗
                                    </a>
                                  )}
                                </div>
                              </details>
                            </div>
                            <div className="flex flex-col items-end gap-2 self-center">
                              {e.local_assets
                                .filter((a) => a.playable)
                                .map((a) => (
                                  <Button
                                    key={a.local_track_id}
                                    className="cursor-pointer disabled:cursor-not-allowed"
                                    variant="outline"
                                    size="sm"
                                    aria-label={`Αναπαραγωγή θέσης ${e.position + 1} στο κάτω player${e.local_assets.filter((a) => a.playable).length > 1 ? ` · αρχείο ${a.local_track_id}` : ""}`}
                                    disabled={loadingTrack !== null}
                                    onClick={() => playLocal(a.local_track_id)}
                                  >
                                    <Play className="h-4 w-4" />
                                    {loadingTrack === a.local_track_id ? "Φόρτωση…" : "Αναπαραγωγή"}
                                    {e.local_assets.filter((a) => a.playable).length > 1 ? ` · ${a.local_track_id}` : ""}
                                  </Button>
                                ))}
                            </div>
                          </li>
                        ))}
                    </ol>
                    {!detail.entries.length && (
                      <p className="text-sm text-cm-muted">Η λίστα είναι κενή. Ψάξε ένα κομμάτι για να το προσθέσεις.</p>
                    )}
                  </TabsContent>
                </Tabs>
              </>
            )}
          </section>
        </div>
        <ImportFileDialog open={importing} onOpenChange={setImporting} onImported={() => {
          invalidateCollectionOptions();
          setOffset(0);   // the list can be shorter now: back to its first page
          changed();
        }} />
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Νέα λίστα CrateMind</DialogTitle>
              <DialogDescription>
                {copy ? "Αντιγράφει όλες τις θέσεις με την ίδια σειρά και διατηρεί την προέλευση." : "Δημιουργεί μια κενή προσωπική λίστα."}{" "}
                Αποθηκεύεται μόνο στο CrateMind.
              </DialogDescription>
            </DialogHeader>
            <Input
              aria-label="Όνομα νέας λίστας"
              placeholder="Όνομα λίστας"
              value={name}
              maxLength={200}
              onChange={(e) => setName(e.target.value)}
            />
            <Button disabled={busy || !name.trim()} onClick={create}>
              Δημιουργία
            </Button>
          </DialogContent>
        </Dialog>
      </div>
    </div>
  );
}
