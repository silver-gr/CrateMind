import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { api } from "../lib/api";
import { BULK_UNDO_MS, bulkAppliedText, undoBulkEdit } from "../lib/bulkUndo";
import { bulkFieldEntries, bulkPatchParts, bulkValueText, type BulkField, type BulkFieldKey } from "../lib/bulkFields";
import { captureDialogOpener } from "../lib/dialogFocus";
import { apiMessage, notifyFacetsChanged, useFacets } from "../lib/facets";
import { Check, Plus, X } from "../lib/icons";
import { axisLabel, type Axis } from "../lib/labels";
import { getPref } from "../lib/prefs";
import { BANDS, bandCaption, bandValue, type BandScale } from "../lib/tasteProfile";
import { buildBatchRequest, bulkFacets, changeSummary, confirmText, switchMode, withDryRun, type BatchScope } from "../lib/selection";
import type { BatchEditRequest, Facet, FacetValue, Profile } from "../lib/types";
import { AnalyzeBpmDialog } from "./AnalyzeBpmDialog";
import { FacetEditor } from "./FacetEditor";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuEntries, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ChoiceSwitch } from "@/components/ui/ChoiceSwitch";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const SCALE = Array.from({ length: 10 }, (_, i) => String(i + 1));

/**
 * The values an axis offers: the five band names in the DJ profile, each storing its band's value (2, 4, 6, 8, 10), and
 * 1–10 in therapy. A bulk edit sets a rating; it does not clear one.
 */
export function bulkAxisOptions(axis: Axis, dj: boolean): { value: string; label: string }[] {
  if (!dj || axis === "valence") return SCALE.map(value => ({ value, label: value }));
  return BANDS[axis].map((band, i) => ({ value: String(bandValue(axis, i + 1)), label: band.name }));
}

/** How the confirmation names an axis value: the band's name in the DJ profile, the number in therapy. */
export function bulkAxisText(axis: Axis, value: number, dj: boolean): string | number {
  return dj && axis !== "valence" ? bandCaption(axis as BandScale, value) : value;
}

/**
 * Library bulk bar: on the selected rows or on every result of the applied query. In therapy it adds or removes
 * vocabulary values and sets the two axes; in the DJ profile (with `fields`, the owner's of 2026-12-10) it sets the
 * standard fields of lib/bulkFields.ts instead, picked from one «Τιμή» menu into chips. The server's dry-run count is
 * confirmed before anything is written.
 */
export function BulkTagBar({
  selectedIds,
  query,
  onApplied,
  canAnalyze = false,
  scopeSelectedRequest = 0,
  fields,
}: {
  selectedIds: ReadonlySet<number>;
  /** The submitted query that drives the shown rows (never the draft input). */
  query: string;
  /** After a write: reload the list. An «Αναίρεση» passes the rows that were selected when the edit was made, to be
   *  selected again where the reloaded list still shows them. */
  onApplied: (reselect?: readonly number[]) => void | Promise<void>;
  /** `capabilities.analysis`: shows «Ανάλυση tracks» on the same scope. */
  canAnalyze?: boolean;
  /** Raised by the selection menu's «Μαζική επεξεργασία…»: the bar acts on «Επιλεγμένα» again. */
  scopeSelectedRequest?: number;
  /** The DJ profile's bulk fields (lib/bulkFields.ts `djBulkFields`): the bar sets them in place of the vocabularies. */
  fields?: readonly BulkField[];
}) {
  const { facets } = useFacets();
  // The page remounts on a profile switch, so reading the pref here is enough.
  const dj = getPref("libraryProfile") === "dj";
  const axes: Axis[] = dj ? ["energy", "darkness"] : ["energy", "valence"];
  const djFields = dj && fields?.length ? fields : null;
  const [scope, setScope] = useState<BatchScope>("selected");
  const [mode, setMode] = useState<"add" | "remove">("add");
  const [pending, setPending] = useState<Set<number>>(new Set());
  const [profile, setProfile] = useState<Partial<Profile>>({});
  const [allCount, setAllCount] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ request: BatchEditRequest; text: string; opener: HTMLElement | null } | null>(null);
  const [analyzing, setAnalyzing] = useState(false);

  // «Αναίρεση» is pressed seconds after the edit: it reloads through the page's callback of that moment.
  const applied = useRef(onApplied);
  applied.current = onApplied;

  const effectiveScope: BatchScope = selectedIds.size === 0 ? "all" : scope;

  useEffect(() => { if (scopeSelectedRequest) setScope("selected"); }, [scopeSelectedRequest]);

  useEffect(() => {
    let alive = true;
    setAllCount(null);
    api.trackCount(query).then(r => { if (alive) setAllCount(r.count); }).catch(() => {});
    return () => { alive = false; };
  }, [query]);

  function toggle(facet: Facet, value: FacetValue, next: boolean) {
    setPending(current => {
      const out = new Set(current);
      if (next && mode === "add" && !facet.multi) for (const v of facet.values) out.delete(v.id);
      if (next) out.add(value.id);
      else out.delete(value.id);
      return out;
    });
  }

  function chooseMode(next: "add" | "remove") {
    setMode(next);
    setPending(current => switchMode(current, facets, next));
  }

  function setAxis(axis: Axis, raw: string) {
    setProfile(current => {
      const out = { ...current };
      if (raw === "none") delete out[axis];
      else out[axis] = Number(raw);
      return out;
    });
  }

  function setField(key: BulkFieldKey, value: string | number | null) {
    setProfile(current => {
      const out: Partial<Profile> = { ...current };
      if (value === null) delete out[key];
      else (out as Record<string, unknown>)[key] = value;
      return out;
    });
  }

  const changes = pending.size + Object.keys(profile).length;

  async function preparePreview() {
    const opener = captureDialogOpener();
    const request = buildBatchRequest({
      scope: effectiveScope, selectedIds, query, mode, tagIds: [...pending], profile, dryRun: true,
    });
    setBusy(true);
    try {
      const result = await api.batchEdit(request);
      const values = facets.flatMap(f => f.values.filter(v => pending.has(v.id)).map(v => v.value));
      const axisChanges = djFields
        ? bulkPatchParts(djFields, profile)
        : axes.filter(axis => profile[axis] != null).map(axis => [axisLabel(axis), bulkAxisText(axis, profile[axis] as number, dj)] as const);
      setPreview({ request, text: `${changeSummary(mode, values, axisChanges)} ${confirmText(result)}`, opener });
    } catch (error) {
      toast.error(apiMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (!preview) return;
    setBusy(true);
    const picked = [...selectedIds]; // the edit clears the selection; its «Αναίρεση» brings these rows back
    try {
      const result = await api.batchEdit(withDryRun(preview.request, false));
      // A write that changed something is a batch, and its toast can take it back; one that changed nothing has none.
      const batchId = result.batch_id;
      toast.success(bulkAppliedText(result.changed ?? result.updated), batchId == null ? undefined : {
        duration: BULK_UNDO_MS,
        action: { label: "Αναίρεση", onClick: () => void undoBulkEdit(batchId, () => applied.current(picked)) },
      });
      setPreview(null);
      setPending(new Set());
      setProfile({});
      notifyFacetsChanged();
      await onApplied();
      api.trackCount(query).then(r => setAllCount(r.count)).catch(() => {});
    } catch (error) {
      toast.error(apiMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div role="group" className="flex flex-wrap items-center gap-2 text-xs" aria-label="Μαζική αλλαγή">
      {/* The lit box slides between the options. The editor stays mounted while its section is closed: the switch
          measures itself again when the section shows, so the box is in place without a slide. */}
      <ChoiceSwitch<BatchScope>
        size="xs"
        ariaLabel="Εύρος αλλαγής"
        value={effectiveScope}
        onChange={setScope}
        disabled={busy}
        options={[
          { value: "selected", label: `Επιλεγμένα (${selectedIds.size.toLocaleString("el-GR")})`, disabled: selectedIds.size === 0 },
          { value: "all", label: `Όλα τα αποτελέσματα (${allCount === null ? "…" : allCount.toLocaleString("el-GR")})` },
        ]}
      />
      {djFields ? <>
        <span aria-hidden="true" data-bulk-divider className="h-5 w-px shrink-0 bg-cm-border" />
        <div data-bulk-values className="flex flex-wrap items-center gap-1.5">
          {djFields.map(field => {
            const hit = bulkValueText(djFields, field.key, profile[field.key]);
            if (!hit) return null;
            const Icon = hit.option.icon ?? field.icon;
            return (
              <span key={field.key} data-bulk-chip={field.key}
                className="inline-flex h-7 items-center gap-1.5 rounded-md border border-cm-border bg-cm-contrast/5 pr-0.5 pl-2 text-xs">
                <Icon aria-hidden="true" className="size-3.5 shrink-0" />
                <span className="text-cm-faint">{field.label}</span>
                <span className="font-medium text-cm-text">{hit.option.label}</span>
                <button type="button" aria-label={`Χωρίς «${field.label}: ${hit.option.label}»`} disabled={busy} onClick={() => setField(field.key, null)}
                  className="flex size-6 cursor-pointer items-center justify-center rounded text-cm-muted transition-colors hover:bg-cm-contrast/10 hover:text-cm-text focus-visible:outline-2 focus-visible:outline-cm-cyan disabled:cursor-default disabled:opacity-50">
                  <X aria-hidden="true" className="size-3.5" />
                </button>
              </span>
            );
          })}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="outline" size="sm" className="h-7 gap-1 px-2 text-xs" disabled={busy}>
                <Plus aria-hidden="true" className="size-3.5" />
                {changes > 0 ? "Τιμή" : "Ορισμός τιμής"}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" align="start" className="cm-dense min-w-48">
              <DropdownMenuEntries entries={bulkFieldEntries(djFields, (field, option) => setField(field.key, option.value), profile)} />
            </DropdownMenuContent>
          </DropdownMenu>
          <Button type="button" size="sm" className="h-7 gap-1 px-3 text-xs" disabled={busy || changes === 0} onClick={() => void preparePreview()}>
            <Check aria-hidden="true" className="size-3.5" />
            Εφαρμογή
          </Button>
        </div>
        {canAnalyze && <>
          <span aria-hidden="true" data-bulk-divider className="h-5 w-px shrink-0 bg-cm-border" />
          <Button type="button" variant="outline" size="sm" className="h-7 px-2 text-xs" disabled={busy} onClick={() => setAnalyzing(true)}>
            Ανάλυση tracks
          </Button>
          <AnalyzeBpmDialog
            scope={effectiveScope === "selected" ? { trackIds: [...selectedIds] } : { query }}
            open={analyzing}
            onOpenChange={setAnalyzing}
            onDone={() => onApplied()}
          />
        </>}
      </> : <>
        <ChoiceSwitch<"add" | "remove">
          size="xs"
          ariaLabel="Τύπος αλλαγής"
          value={mode}
          onChange={chooseMode}
          disabled={busy}
          options={[
            { value: "add", label: "Προσθήκη τιμών", tone: "violet" },
            { value: "remove", label: "Αφαίρεση τιμών", tone: "rose" },
          ]}
        />
        <Popover>
          <PopoverTrigger asChild>
            <Button type="button" variant="outline" size="sm" className="h-7 px-2 text-xs" disabled={busy}>
              Τιμές{changes > 0 ? ` (${changes})` : ""}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="cm-dense max-h-[70vh] w-96 space-y-4 overflow-y-auto p-3">
            {facets.length > 0
              ? <FacetEditor facets={bulkFacets(facets, mode)} selected={pending} onToggle={toggle} disabled={busy} />
              : <p className="text-xs text-cm-faint">Δεν υπάρχουν λεξιλόγια ακόμη. Φτιάξε ένα από τις Ρυθμίσεις.</p>}
            <div className="grid grid-cols-2 gap-3">
              {axes.map(axis => (
                <label key={axis} className="block space-y-1 micro-caption text-cm-faint">
                  {axisLabel(axis)}
                  <Select value={profile[axis] != null ? String(profile[axis]) : "none"} onValueChange={v => setAxis(axis, v)} disabled={busy}>
                    <SelectTrigger size="sm" className="w-full text-xs font-medium" aria-label={axisLabel(axis)}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Χωρίς αλλαγή</SelectItem>
                      {bulkAxisOptions(axis, dj).map(option => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </label>
              ))}
            </div>
          </PopoverContent>
        </Popover>
        <div className="ml-auto flex items-center gap-2">
          {canAnalyze && <>
            <Button type="button" variant="outline" size="sm" className="h-7 px-2 text-xs" disabled={busy} onClick={() => setAnalyzing(true)}>
              Ανάλυση tracks
            </Button>
            <AnalyzeBpmDialog
              scope={effectiveScope === "selected" ? { trackIds: [...selectedIds] } : { query }}
              open={analyzing}
              onOpenChange={setAnalyzing}
              onDone={() => onApplied()}
            />
          </>}
          <Button type="button" size="sm" className="h-7 px-3 text-xs" disabled={busy || changes === 0} onClick={() => void preparePreview()}>
            Εφαρμογή
          </Button>
        </div>

      </>}

      <Dialog open={preview !== null} returnFocus={preview?.opener} onOpenChange={open => { if (!open && !busy) setPreview(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Επιβεβαίωση μαζικής αλλαγής</DialogTitle>
            <DialogDescription>{preview?.text}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setPreview(null)}>Ακύρωση</Button>
            <Button disabled={busy} onClick={() => void confirm()}>{busy ? "Εφαρμογή…" : "Επιβεβαίωση"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
