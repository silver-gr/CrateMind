import { useEffect, useState, type ReactNode } from "react";
import { api } from "../lib/api";
import { TRACKS_REMOVED } from "../lib/libraryRemoval";
import { PROFILE_UPDATED } from "../lib/profileUpdates";
import { BPM_UPDATED } from "../lib/bpmUpdates";
import { EmptyLibraryGate } from "../components/EmptyLibrary";
import type { CollectionGaps as Report, GapCell, GapTrack } from "../lib/types";
import { GlassPanel } from "../components/ui/GlassPanel";
import { SectionHeader } from "../components/ui/SectionHeader";
import { EmptyState } from "../components/ui/EmptyState";
import { StatusBadge } from "../components/ui/StatusBadge";
import { Button } from "../components/ui/button";
import { LoadingLine } from "../components/ui/LoadingLine";
import { ViewHead } from "../components/library/ViewHead";
import { ArrowRight, ChartGridDots, Diamond, Flame, RefreshCw, SUBSTYLE_ICON, TriangleAlert, substyleColor } from "../lib/icons";
import { keyColor } from "../lib/camelot";
import { cn } from "../lib/cn";
import { valueLabel } from "../lib/labels";
import { LIMIT_NOTE, narrowQuery, queryHasLimit, type LibraryViewProps } from "../lib/libraryViews";
import {
  cellId, cellQuery, cellText, cellsById, energyColLabel, heat, keyRowsInOrder, rankedGaps, shownTempoCols, sinceText,
  tempoLabel, tracksText,
} from "../lib/collectionGaps";

const fmt = (n: number) => n.toLocaleString("el-GR");

interface Axis { id: string | number; label: ReactNode; text: string; term: string }

/** One heat map: rows by columns, each cell its count. A cell played most is outlined in cyan; a gap is dashed amber.
 *  A cell with tracks is a button that narrows the search to it; an empty one only explains itself. */
function GapGrid({ label, rows, cols, cells, query, report, onQuery, hue, compact }: {
  label: string;
  rows: Axis[];
  cols: Axis[];
  cells: Map<string, GapCell>;
  query: string;
  report: Report;
  onQuery: (q: string) => void;
  hue: (col: number) => number;
  compact?: boolean;
}) {
  let max = 0;
  for (const cell of cells.values()) max = Math.max(max, cell.count);
  const rowName = (id: string) => rows.find(row => row.id === id)?.text ?? id;
  return (
    <div className="overflow-x-auto pb-1">
      <table className="border-separate border-spacing-1" aria-label={label}>
        <thead>
          <tr>
            <th aria-hidden className="w-12" />
            {cols.map(col => (
              <th key={col.id} scope="col" className={cn("micro-caption text-cm-faint text-center font-mono tabular-nums align-bottom", compact ? "min-w-16" : "min-w-9")}>
                {col.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <tr key={row.id}>
              <th scope="row" className="pr-1 text-right text-xs font-semibold whitespace-nowrap">{row.label}</th>
              {cols.map((col, ci) => {
                const cell = cells.get(cellId(String(row.id), col.id));
                const count = cell?.count ?? 0;
                const intensity = heat(count, max);
                const where = `${row.text} · ${col.text}`;
                const text = cellText(where, cell, cell?.gap ? `${rowName(cell.gap.row)} · ${cols.find(c => c.id === cell.gap!.col)?.text ?? ""}` : undefined);
                const fill = count > 0
                  ? `oklch(calc(var(--cm-heat-l0) + var(--cm-heat-l1) * ${intensity.toFixed(3)}) ${(0.06 + 0.13 * intensity).toFixed(3)} ${hue(ci)} / calc(var(--cm-heat-a0) + var(--cm-heat-a1) * ${intensity.toFixed(3)}))`
                  : undefined;
                const look = cn(
                  "grid h-8 w-full place-items-center rounded-md border font-mono text-xs tabular-nums",
                  count > 0 ? "border-[var(--cm-heat-line)] text-[var(--cm-heat-ink)]" : "border-cm-border/40 text-cm-faint",
                  cell?.gap && "border-dashed border-cm-amber",
                  cell?.core && "ring-2 ring-cm-cyan ring-inset",
                );
                return (
                  <td key={col.id} className="p-0" data-gap-cell={cell?.gap ? "" : undefined} data-core-cell={cell?.core ? "" : undefined}>
                    {count > 0 ? (
                      <button type="button" title={text} aria-label={text} style={{ background: fill }}
                        onClick={() => onQuery(narrowQuery(query, cellQuery(report, row.term, col.term)))}
                        className={cn(look, "transition hover:brightness-150 light:hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cm-cyan/60")}>
                        {count}
                      </button>
                    ) : cell?.gap ? (
                      <span role="img" title={text} aria-label={text} className={look}>·</span>
                    ) : (
                      <span aria-hidden className={look} />
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Legend() {
  return (
    <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-cm-muted">
      <span className="inline-flex items-center gap-1.5"><span aria-hidden className="size-3 rounded-sm ring-2 ring-cm-cyan ring-inset" />Εδώ παίζεις πολύ</span>
      <span className="inline-flex items-center gap-1.5"><span aria-hidden className="size-3 rounded-sm border border-dashed border-cm-amber" />Λίγα κομμάτια εδώ, δίπλα σε γεμάτο κελί</span>
    </div>
  );
}

/** The gaps in words, the fullest neighbour first. */
function GapList({ cells, name, onShow }: { cells: GapCell[]; name: (row: string, col: number | string) => string; onShow: (cell: GapCell) => void }) {
  if (!cells.length) return <p className="mt-3 text-xs text-cm-muted">Κανένα κενό δίπλα σε γεμάτο κελί.</p>;
  return (
    <ul className="mt-3 divide-y divide-cm-border rounded-lg border border-cm-border">
      {cells.map(cell => (
        <li key={cellId(cell.row, cell.col)} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
          <span className="min-w-0 flex-1">
            <span className="font-medium text-cm-text">{name(cell.row, cell.col)}</span>
            <span className="text-cm-muted"> · {cell.count === 0 ? "κανένα κομμάτι" : tracksText(cell.count)}, δίπλα σε {name(cell.gap!.row, cell.gap!.col)} με {tracksText(cell.gap!.count)}</span>
          </span>
          {cell.count > 0 && (
            <Button size="xs" variant="outline" onClick={() => onShow(cell)}>Προβολή <ArrowRight aria-hidden /></Button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** The first LIST_SHOWN rows of a list, and a button for the rest the report sent (which can be fewer than `total`). */
export const LIST_SHOWN = 12;

/** The list's toggle: «Όλα τα 30», or «Τα πρώτα 60 από 240» when the report sent only the first ones. */
export const moreText = (sent: number, total: number) => total > sent ? `Τα πρώτα ${sent} από ${total.toLocaleString("el-GR")}` : `Όλα τα ${sent}`;

function TrackList({ tracks, total, detail, onOpen, empty }: { tracks: GapTrack[]; total: number; detail: (track: GapTrack) => ReactNode; onOpen: (id: number) => void; empty: string }) {
  const [all, setAll] = useState(false);
  if (!tracks.length) return <p className="text-sm text-cm-muted">{empty}</p>;
  const shown = all ? tracks : tracks.slice(0, LIST_SHOWN);
  return (
    <>
    <ul className="divide-y divide-cm-border rounded-lg border border-cm-border">
      {shown.map(track => (
        <li key={track.id}>
          <button type="button" onClick={() => onOpen(track.id)} data-gap-track={track.id}
            className="flex w-full items-center gap-3 px-3 py-2 text-left transition-colors hover:bg-cm-cyan/5 focus-visible:outline-2 focus-visible:outline-cm-cyan">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm text-cm-text">{track.title || "Χωρίς τίτλο"}</span>
              <span className="block truncate text-xs text-cm-muted">{track.artist || "Άγνωστος καλλιτέχνης"}</span>
            </span>
            <span className="shrink-0 text-right text-xs tabular-nums text-cm-muted">{detail(track)}</span>
          </button>
        </li>
      ))}
    </ul>
    {tracks.length > LIST_SHOWN && (
      <Button size="xs" variant="ghost" className="mt-2" aria-expanded={all} onClick={() => setAll(value => !value)}>
        {all ? "Λιγότερα" : moreText(tracks.length, total)}
      </Button>
    )}
    </>
  );
}

/** The view's body for a report in hand (the render tests draw it without the fetch). */
export function CollectionGapsReport({ report, query, onQuery, onOpenTrack, now }: {
  report: Report;
  query: string;
  onQuery: (q: string) => void;
  onOpenTrack: (id: number) => void;
  now?: number;
}) {
  const km = report.key_map;
  const em = report.energy_map;
  const keyCells = cellsById(km);
  const energyCells = cellsById(em);
  const tempoCols: Axis[] = shownTempoCols(km).map(col => ({ id: col.id, label: tempoLabel(col), text: `${tempoLabel(col)} BPM`, term: col.term }));
  const keyRows: Axis[] = keyRowsInOrder(km.rows).map(row => ({
    id: row.id, text: row.id, term: row.term,
    label: <span style={{ color: keyColor(row.id) }} className="font-mono">{row.id}</span>,
  }));
  const energyCols: Axis[] = em.cols.map(col => ({ id: col.id, label: energyColLabel(col.id), text: `ενέργεια ${energyColLabel(col.id)}`, term: col.term }));
  const energyRows: Axis[] = em.rows.map(row => {
    const Icon = SUBSTYLE_ICON[row.id];
    return {
      id: row.id, text: valueLabel(row.id), term: row.term,
      label: (
        <span className="inline-flex items-center gap-1.5" style={{ color: substyleColor(row.id) }}>
          {Icon && <Icon aria-hidden className="size-4 shrink-0" />}{valueLabel(row.id)}
        </span>
      ),
    };
  });
  const keyName = (row: string, col: number | string) => {
    const band = km.cols.find(c => c.id === col);
    return `${row} · ${band ? tempoLabel(band) : col} BPM`;
  };
  const energyName = (row: string, col: number | string) => `${valueLabel(row)} · ${energyColLabel(col)}`;
  const show = (q: string) => onQuery(narrowQuery(query, q));
  const keyGaps = rankedGaps(km);
  const energyGaps = rankedGaps(em);
  const coreCount = km.cells.filter(cell => cell.core).length;

  return (
    <>
      <GlassPanel strong className="min-w-0 p-4 @xl/view:p-5">
        <SectionHeader right={<span className="text-xs text-cm-muted">{fmt(km.cells.filter(c => c.gap).length)} κενά · {fmt(coreCount)} κελιά που παίζεις πολύ</span>}>
          Key και tempo
        </SectionHeader>
        <p className="mb-3 text-sm text-cm-muted">
          Πόσα κομμάτια έχεις σε κάθε key και ζώνη tempo. Ένα BPM κάτω από 100 μετράει διπλό. Γεμάτο κελί: από {tracksText(km.busy)}· κενό: έως {km.thin}, δίπλα σε γεμάτο κελί ή κελί που παίζεις πολύ, ένα βήμα πιο πέρα στον τροχό (8A: 7A, 9A) στο ίδιο tempo.
        </p>
        {tempoCols.length ? (
          <GapGrid label="Tracks ανά key και tempo" rows={keyRows} cols={tempoCols} cells={keyCells} query={query} report={report} onQuery={onQuery}
            hue={ci => 200 + (ci / Math.max(1, tempoCols.length - 1)) * 90} />
        ) : <p className="text-sm text-cm-muted">Κανένα κομμάτι με key και BPM.</p>}
        <Legend />
        {(km.no_key > 0 || km.no_tempo > 0) && (
          <p className="mt-2 text-xs text-cm-muted">Εκτός χάρτη: {fmt(km.no_key)} χωρίς key, {fmt(km.no_tempo)} χωρίς BPM.</p>
        )}
        <h3 className="mt-5 text-ui leading-5 font-semibold text-cm-text">Τα μεγαλύτερα κενά</h3>
        <GapList cells={keyGaps} name={keyName} onShow={cell => {
          const col = km.cols.find(c => c.id === cell.col);
          if (col) show(cellQuery(report, `key:${cell.row}`, col.term));
        }} />
      </GlassPanel>

      <GlassPanel className="min-w-0 p-4 @xl/view:p-5">
        <SectionHeader right={<span className="text-xs text-cm-muted">{fmt(em.cells.filter(c => c.gap).length)} κενά</span>}>Ενέργεια και υποείδος</SectionHeader>
        <p className="mb-3 text-sm text-cm-muted">
          Η ενέργεια που έχεις δώσει, ανά υποείδος (το δικό του ή το επιβεβαιωμένο είδος του καλλιτέχνη). Κενό: λίγα κομμάτια σε μια ζώνη, δίπλα σε γεμάτη ζώνη του ίδιου υποείδους.
        </p>
        {energyRows.length ? (
          <GapGrid label="Tracks ανά υποείδος και ενέργεια" rows={energyRows} cols={energyCols} cells={energyCells} query={query} report={report} onQuery={onQuery}
            hue={ci => 120 + ci * 25} compact />
        ) : <p className="text-sm text-cm-muted">Κανένα κομμάτι με υποείδος.</p>}
        {(em.no_substyle > 0 || em.other_substyle > 0) && (
          <p className="mt-2 text-xs text-cm-muted">Εκτός χάρτη: {fmt(em.no_substyle)} χωρίς υποείδος{em.other_substyle > 0 ? `, ${fmt(em.other_substyle)} με άλλο υποείδος` : ""}.</p>
        )}
        {energyGaps.length > 0 && <GapList cells={energyGaps} name={energyName} onShow={cell => {
          const row = em.rows.find(r => r.id === cell.row);
          const col = em.cols.find(c => c.id === cell.col);
          if (row && col) show(cellQuery(report, row.term, col.term));
        }} />}
      </GlassPanel>

      <div className="grid items-start gap-5 @4xl/view:grid-cols-2">
        <GlassPanel className="min-w-0 p-4 @xl/view:p-5">
          <SectionHeader right={report.gems.total > 0 ? (
            <Button size="xs" variant="outline" onClick={() => show(report.gems.query)}>Όλα στα Αρχεία <ArrowRight aria-hidden /></Button>
          ) : undefined}>
            <span className="inline-flex items-center gap-1.5"><Diamond aria-hidden className="size-4 text-cm-cyan" />Ξεχασμένα διαμάντια</span>
          </SectionHeader>
          <p className="mb-3 text-sm text-cm-muted">
            {fmt(report.gems.total)} εγκεκριμένα και bangers που δεν έχεις παίξει {report.gems.days} μέρες ή ποτέ. Πρώτα τα bangers, μετά όσα έπαιζες πιο συχνά.
          </p>
          <TrackList tracks={report.gems.tracks} total={report.gems.total} onOpen={onOpenTrack} empty="Τα έχεις παίξει όλα πρόσφατα."
            detail={track => (
              <span className="flex flex-col items-end gap-0.5">
                <StatusBadge status={track.status} />
                <span>{sinceText(track.last_played_at, now)}</span>
              </span>
            )} />
        </GlassPanel>
        <GlassPanel className="min-w-0 p-4 @xl/view:p-5">
          <SectionHeader>
            <span className="inline-flex items-center gap-1.5"><Flame aria-hidden className="size-4 text-cm-amber" />Πολυπαιγμένα</span>
          </SectionHeader>
          <p className="mb-3 text-sm text-cm-muted">
            {tracksText(report.most_played.total)} που έπαιξες σε {report.most_played.min_sessions} ή περισσότερα sessions τις τελευταίες {report.most_played.days} μέρες.
          </p>
          <TrackList tracks={report.most_played.tracks} total={report.most_played.total} onOpen={onOpenTrack} empty="Κανένα κομμάτι σε περισσότερα από ένα session."
            detail={track => (
              <span className="flex flex-col items-end gap-0.5">
                <span className="font-semibold text-cm-text">{track.sessions} sessions</span>
                <span>{track.recent_plays} παιξίματα</span>
              </span>
            )} />
        </GlassPanel>
      </div>
    </>
  );
}

/** «Κενά συλλογής», a view of the Library: where the tracks of its search that you can play are thin or thick, and
 *  the tracks you have forgotten or play most. */
export default function CollectionGaps({ query, onQuery, onOpenTrack }: LibraryViewProps) {
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(false);
    api.collectionGaps(controller.signal, query).then(data => {
      if (!controller.signal.aborted) setReport(data);
    }).catch(() => {
      if (!controller.signal.aborted) setError(true);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [revision, query]);

  // Count again after a write that can move a track: a removal (its rows would open nothing, or another track once
  // the id is given out again), a status, energy or sub-genre written in the inspector beside the view (a retired gem
  // leaves the list) and a BPM change (another tempo band). A bulk edit's events land in one render, so one count.
  useEffect(() => {
    const again = () => setRevision(r => r + 1);
    const events = [TRACKS_REMOVED, PROFILE_UPDATED, BPM_UPDATED];
    for (const name of events) window.addEventListener(name, again);
    return () => { for (const name of events) window.removeEventListener(name, again); };
  }, []);

  const scoped = query.trim() !== "";
  const cold = loading && report === null;

  return (
    <div className="flex min-h-0 flex-1 flex-col" aria-busy={loading}>
      <ViewHead
        className="mx-auto w-full max-w-7xl"
        title="Κενά συλλογής"
        count={report ? tracksText(report.total) : undefined}
        subtitle={`Τα κομμάτια που μπορείς να παίξεις (εγκεκριμένα, bangers, δοκιμή)${scoped ? " της αναζήτησης" : ""}: πού είναι λίγα και πού πολλά.${scoped && queryHasLimit(query) ? ` ${LIMIT_NOTE}` : ""}`}
        actions={
          <Button variant="outline" size="sm" aria-label="Ανανέωση δεδομένων" disabled={loading} onClick={() => setRevision(r => r + 1)}>
            <RefreshCw aria-hidden="true" className={loading ? "motion-safe:animate-spin" : ""} /><span>Ανανέωση</span>
          </Button>
        }
      />
      {/* One scroller of its own; its bottom padding keeps the last row clear of the Library's floating buttons. */}
      <div className="scroll-fade-y min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-7xl space-y-5 px-6 pt-5 pb-28">
          {error ? (
            <div role="alert">
              <EmptyState icon={TriangleAlert} title="Δεν φορτώθηκαν τα κενά της συλλογής" action={
                <Button variant="outline" onClick={() => setRevision(r => r + 1)}>Δοκίμασε ξανά</Button>
              }>
                Δεν ήταν δυνατή η σύνδεση με τη συλλογή. Δοκίμασε ξανά.
              </EmptyState>
            </div>
          ) : cold ? (
            <LoadingLine label="Μέτρηση της συλλογής…" />
          ) : report && report.total === 0 && scoped ? (
            <EmptyState icon={ChartGridDots} title="Κανένα κομμάτι για παίξιμο στην αναζήτηση">
              Άλλαξε ή καθάρισε την αναζήτηση. Ο χάρτης μετρά μόνο εγκεκριμένα, bangers και κομμάτια σε δοκιμή.
            </EmptyState>
          ) : report && report.total === 0 ? (
            // No track at all: how to add music (the gate); tracks but none rated playable: how to rate them.
            <EmptyLibraryGate>
              <EmptyState icon={ChartGridDots} title="Κανένα κομμάτι για παίξιμο ακόμη">
                Ο χάρτης μετρά τα εγκεκριμένα, τα bangers και τα κομμάτια σε δοκιμή. Δώσε κατάσταση στα κομμάτια σου στο «Αξιολόγηση» ή στα Αρχεία.
              </EmptyState>
            </EmptyLibraryGate>
          ) : report && (
            <CollectionGapsReport report={report} query={query} onQuery={onQuery} onOpenTrack={onOpenTrack} />
          )}
        </div>
      </div>
    </div>
  );
}
