import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useListMotion } from "../../lib/useListMotion";
import { toast } from "sonner";
import { api } from "../../lib/api";
import { cn } from "../../lib/cn";
import type { SavedSearch } from "../../lib/types";
import { parseQueryChips } from "../../lib/queryChips";
import { useFacets } from "../../lib/facets";
import { useCapabilities } from "../../lib/capabilities";
import { usePref } from "../../lib/prefs";
import { toggleMainCrate } from "../../lib/mainCrate";
import { crateDeleteLabel, crateMenuEntries, focusCrateDelete } from "../../lib/menus/crateMenu";
import { openAutomix } from "../../lib/automix";
import { exportForRekordbox } from "../../lib/rekordboxExport";
import { PlaylistImportDialog } from "../PlaylistImportDialog";
import { AnalyzeBpmDialog } from "../AnalyzeBpmDialog";
import { ActionContextMenu } from "../ui/context-menu";
import { GlassCard } from "../ui/GlassCard";
import { SectionHeader } from "../ui/SectionHeader";
import { EmptyState } from "../ui/EmptyState";
import { SmartChip } from "../ui/SmartChip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Archive, AudioWaveform, Boxes, Pin, Star, Trash2, Save, Loader2, Upload, Wrench } from "../../lib/icons";
import { Tip } from "../ui/tooltip";
import { HoldButton } from "../ui/HoldButton";
import { FAB, FAB_PLAIN, FAB_SMALL, FAB_TONE } from "./LibraryActionFabs";
import { BarIcon, useIconPlay } from "../layout/BarIcons";

function sortSearches(list: SavedSearch[]): SavedSearch[] {
  return [...list].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return a.sort_order - b.sort_order;
  });
}

/**
 * The set pane's «Crates» drawer: saved searches as a single-column list. Clicking a crate runs its query in the
 * Library (no navigation). The list refetches whenever the tab becomes active and on every `revision`
 * bump (a crate saved from the Library's name dialog), so new crates and fresh counts show without a remount.
 * `onChanged` tells the Library after a pin, edit or delete (its «Crates» grouping follows the crate list).
 */
export default function LibraryCrates({
  active,
  bare = false,
  revision,
  onOpen,
  canSave,
  onSave,
  onChanged,
  onImportedSet,
}: {
  active: boolean;
  bare?: boolean;
  revision: number;
  onOpen: (query: string) => void;
  canSave: boolean;
  onSave: () => void;
  onChanged?: () => void;
  onImportedSet: (id: number) => void;
}) {
  const crateList = useRef<HTMLElement>(null);
  const canAnalyze = useCapabilities().analysis;
  const [searches, setSearches] = useState<SavedSearch[]>([]);
  const [mainCrateId, setMainCrateId] = usePref("mainCrateId");
  const { facets } = useFacets();
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState(false);

  // Edit dialog
  const editId = useId();
  const [editTarget, setEditTarget] = useState<SavedSearch | null>(null);
  const [editName, setEditName] = useState("");
  const [editQuery, setEditQuery] = useState("");

  // «Ανάλυση» on one crate
  const [analyzeTarget, setAnalyzeTarget] = useState<SavedSearch | null>(null);
  // The dialog stays mounted once opened: hiding it mid-job only hides it, and reopening shows the job.
  const [analyzeOpen, setAnalyzeOpen] = useState(false);

  // Separate refs so each section animates its own items
  const saveGlyph = useIconPlay();
  const pinnedRef = useListMotion<HTMLDivElement>();
  const unpinnedRef = useListMotion<HTMLDivElement>();

  const load = useCallback(async () => {
    try {
      const data = await api.listSearches();
      setSearches(sortSearches(data));
    } catch {
      toast.error("Δεν φορτώθηκαν τα crates");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (active) void load();
  }, [active, revision, load]);

  function openAnalyze(s: SavedSearch) {
    setAnalyzeTarget(s);
    setAnalyzeOpen(true);
  }

  async function handlePin(s: SavedSearch) {
    try {
      const updated = await api.updateSearch(s.id, { pinned: !s.pinned });
      setSearches((prev) => sortSearches(prev.map((x) => (x.id === s.id ? updated : x))));
      onChanged?.();
    } catch {
      toast.error("Δεν άλλαξε το καρφίτσωμα");
    }
  }

  async function handleDelete(s: SavedSearch) {
    try {
      await api.deleteSearch(s.id);
      setSearches((prev) => prev.filter((x) => x.id !== s.id));
      if (mainCrateId === s.id) setMainCrateId(null);
      onChanged?.();
      toast.success(`Διαγράφηκε το crate «${s.name}»`);
    } catch {
      toast.error("Αποτυχία διαγραφής");
    }
  }

  function openEdit(s: SavedSearch) {
    setEditTarget(s);
    setEditName(s.name);
    setEditQuery(s.query);
  }

  async function handleSaveEdit() {
    if (!editTarget) return;
    try {
      const updated = await api.updateSearch(editTarget.id, {
        name: editName,
        query: editQuery,
      });
      setSearches((prev) => sortSearches(prev.map((x) => (x.id === editTarget.id ? updated : x))));
      setEditTarget(null);
      onChanged?.();
      toast.success("Το crate αποθηκεύτηκε");
    } catch {
      toast.error("Αποτυχία αποθήκευσης");
    }
  }

  // A right-click on a crate: the card's own buttons, as a list.
  const crateMenu = {
    entries: (s: SavedSearch) => crateMenuEntries(s, {
      mainCrateId,
      open: crate => onOpen(crate.query),
      automix: crate => openAutomix({ kind: "crate", crate }),
      pin: crate => void handlePin(crate),
      toggleMain: crate => setMainCrateId(toggleMainCrate(mainCrateId, crate.id)),
      edit: openEdit,
      analyze: canAnalyze ? openAnalyze : undefined,
      exportRekordbox: crate => void exportForRekordbox({ crate_ids: [crate.id] }),
      remove: crate => { if (crateList.current) focusCrateDelete(crate, crateList.current); },
    }),
  };

  const pinned = searches.filter((s) => s.pinned);
  const unpinned = searches.filter((s) => !s.pinned);

  return (
    <section ref={crateList} id={bare ? undefined : "library-crates"} aria-label="Crates" className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      <div data-tour="library-crates" className="panel-head-edge flex shrink-0 items-center justify-between border-b-0 px-3 py-1.5">
        {/* The list under this head starts under a cap that is round at both ends (as «Καλλιτέχνες» and «Φίλτρα»). */}
        <span aria-hidden data-list-top className="pointer-events-none absolute inset-x-0 top-full h-4 rounded-t-2xl border-x border-t border-cm-border" />
        {!bare && <h2 className="flex items-center gap-1.5 text-sm font-semibold">
          <Boxes aria-hidden="true" className="size-4 shrink-0 text-cm-muted" />
          Crates
        </h2>}
        <Button type="button" size="xs" variant="ghost" className="ml-auto text-cm-muted hover:text-cm-text"
          aria-label="Εισαγωγή M3U8 ή M3U ως set ή crate" onClick={() => setImporting(true)}>
          <Upload aria-hidden /> Εισαγωγή M3U8
        </Button>
      </div>
      <div className="scroll-fade-y min-h-0 flex-1 cm-no-scrollbar overflow-y-auto overscroll-contain px-3 pt-2">
        {loading ? (
          <div className="flex items-center justify-center py-6">
            <Loader2 className="h-6 w-6 animate-spin text-cm-faint" />
          </div>
        ) : searches.length === 0 ? (
          <EmptyState icon={Archive} title="Δεν υπάρχουν crates">
            Αποθήκευσε μια αναζήτηση ή εισήγαγε μια λίστα M3U8 ή M3U.
          </EmptyState>
        ) : (
          <ActionContextMenu menu={crateMenu} rowSelector="[data-crate-id]" pick={row => searches.find(s => s.id === Number(row.dataset.crateId))}>
          <div className="space-y-5">
            {pinned.length > 0 && (
              <section>
                <SectionHeader
                  right={
                    <span className="font-mono text-2xs tabular-nums text-cm-faint">
                      {pinned.length}
                    </span>
                  }
                >
                  Καρφιτσωμένα
                </SectionHeader>
                <div className="grid gap-2" ref={pinnedRef}>
                  {pinned.map((s) => (
                    <CrateCard
                      key={s.id}
                      s={s}
                      onOpen={() => onOpen(s.query)}
                      onPin={() => handlePin(s)}
                      mainCrateId={mainCrateId}
                      onToggleMain={() => setMainCrateId(toggleMainCrate(mainCrateId, s.id))}
                      onEdit={() => openEdit(s)}
                      onAnalyze={canAnalyze ? () => openAnalyze(s) : undefined}
                      onDelete={() => handleDelete(s)}
                    />
                  ))}
                </div>
              </section>
            )}
            {unpinned.length > 0 && (
              <section>
                {pinned.length > 0 && (
                  <SectionHeader
                    right={
                      <span className="font-mono text-2xs tabular-nums text-cm-faint">
                        {unpinned.length}
                      </span>
                    }
                  >
                    Υπόλοιπα
                  </SectionHeader>
                )}
                <div className="grid gap-2" ref={unpinnedRef}>
                  {unpinned.map((s) => (
                    <CrateCard
                      key={s.id}
                      s={s}
                      onOpen={() => onOpen(s.query)}
                      onPin={() => handlePin(s)}
                      mainCrateId={mainCrateId}
                      onToggleMain={() => setMainCrateId(toggleMainCrate(mainCrateId, s.id))}
                      onEdit={() => openEdit(s)}
                      onAnalyze={canAnalyze ? () => openAnalyze(s) : undefined}
                      onDelete={() => handleDelete(s)}
                    />
                  ))}
                </div>
              </section>
            )}
          </div>
          </ActionContextMenu>
        )}
      </div>
      {canSave && (
        <Tip text="Αποθήκευση αναζήτησης ως crate" side="top">
          <button type="button" {...saveGlyph.hover} onClick={() => { saveGlyph.play(); onSave(); }} aria-label="Αποθήκευση αναζήτησης ως crate"
            className={cn(FAB, FAB_PLAIN, FAB_TONE.magenta, FAB_SMALL, "absolute right-3 bottom-2 z-10 w-8")}>
            <BarIcon ref={saveGlyph.icon} icon={Save} className="size-4" />
          </button>
        </Tip>
      )}

      {importing && <PlaylistImportDialog defaultTarget="crate" onClose={() => setImporting(false)}
        onImported={result => {
          setImporting(false);
          if (result.target === "set") {
            onImportedSet(result.id);
          } else {
            void load();
            onChanged?.();
            if (result.query) onOpen(result.query);
          }
        }} />}

      {analyzeTarget && (
        <AnalyzeBpmDialog
          scope={{ query: analyzeTarget.query }}
          open={analyzeOpen}
          onOpenChange={setAnalyzeOpen}
          onDone={load}
        />
      )}

      {/* Edit dialog */}
      <Dialog
        open={!!editTarget}
        onOpenChange={(open) => {
          if (!open) setEditTarget(null);
        }}
      >
        <DialogContent className="glass border-cm-contrast/10">
          <DialogHeader>
            <DialogTitle className="text-cm-text">Επεξεργασία crate</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1">
              <label htmlFor={`${editId}-name`} className="block micro-caption text-cm-faint">Όνομα</label>
              <Input
                id={`${editId}-name`}
                placeholder="Όνομα…"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="text-cm-text placeholder:text-cm-faint"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor={`${editId}-query`} className="block micro-caption text-cm-faint">Αναζήτηση</label>
              <Input
                id={`${editId}-query`}
                placeholder="Αναζήτηση…"
                value={editQuery}
                onChange={(e) => setEditQuery(e.target.value)}
                className="text-cm-text placeholder:text-cm-faint"
              />
            </div>
            {editQuery.trim() && (
              <div className="flex flex-wrap gap-1.5">
                {parseQueryChips(editQuery, facets).map((c, i) => (
                  <SmartChip key={i} tone={c.tone} className="text-2xs">
                    {c.label}
                  </SmartChip>
                ))}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setEditTarget(null)}
              className="border-cm-contrast/10 bg-cm-contrast/5 text-cm-muted hover:bg-cm-contrast/10"
            >
              Ακύρωση
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handleSaveEdit}
              disabled={!editName.trim() || !editQuery.trim()}
              className="gap-1.5 border-cm-cyan/25 bg-cm-cyan/12 font-medium text-cm-cyan hover:bg-cm-cyan/20 hover:text-cm-cyan disabled:opacity-40"
            >
              Αποθήκευση
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

// ─── CrateCard ────────────────────────────────────────────────────────────────

interface CrateCardProps {
  s: SavedSearch;
  onOpen: () => void;
  onPin: () => void;
  /** The main crate's id (the dashboard hero), to show this card's star. */
  mainCrateId: number | null;
  onToggleMain: () => void;
  onEdit: () => void;
  /** Present only when the runtime can analyse audio. */
  onAnalyze?: () => void;
  onDelete: () => void;
}

/** What the crate card's trash button says on hover and after a quick tap. */
export const CRATE_DELETE_HINT = "Κράτα πατημένο για διαγραφή του crate";

function CrateCard({ s, onOpen, onPin, mainCrateId, onToggleMain, onEdit, onAnalyze, onDelete }: CrateCardProps) {
  const { facets } = useFacets();
  const chips = parseQueryChips(s.query, facets);

  return (
    <GlassCard
      interactive
      spotlight
      data-crate-id={s.id}
      className="flex cursor-default flex-col gap-2.5 p-3"
    >
      <button
        type="button"
        onClick={onOpen}
        data-menu-opener
        aria-label={`Άνοιγμα του crate «${s.name}», ${s.count.toLocaleString("el-GR")} κομμάτια`}
        className="flex cursor-pointer items-start justify-between gap-2 rounded-md text-left focus-visible:outline-2 focus-visible:outline-cm-cyan/60"
      >
        <span className="flex min-w-0 items-center gap-1.5">
          {s.pinned && (
            <Pin
              className="h-3.5 w-3.5 shrink-0 text-cm-amber"
              aria-label="Καρφιτσωμένο"
            />
          )}
          <span className="truncate font-medium text-cm-text">{s.name}</span>
        </span>
        <span className="shrink-0 rounded-full border border-cm-contrast/10 bg-cm-contrast/5 px-2 py-0.5 font-mono text-xs tabular-nums text-cm-muted">
          {s.count.toLocaleString("el-GR")}
        </span>
      </button>

      {chips.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {chips.slice(0, 5).map((c, i) => (
            <SmartChip key={i} tone={c.tone} className="text-2xs">
              {c.label}
            </SmartChip>
          ))}
          {chips.length > 5 && (
            <SmartChip tone="muted" className="text-2xs">
              +{chips.length - 5}
            </SmartChip>
          )}
        </div>
      )}

      {/* Action strip */}
      <div className="mt-auto flex items-center gap-2 border-t border-cm-contrast/8 pt-2.5">
        <Tip text={s.pinned ? "Ξεκαρφίτσωμα" : "Καρφίτσωμα"}>
        <button
          type="button"
          onClick={onPin}
          aria-label={`Καρφίτσωμα: ${s.name}`}
          aria-pressed={s.pinned}
          className={`relative flex size-8 items-center justify-center rounded-lg transition-[background-color,color,scale] duration-150 motion-safe:active:scale-[0.94] focus-visible:outline-none focus-visible:ring-2 after:absolute after:-inset-1.5 focus-visible:ring-cm-cyan/60 ${
            s.pinned
              ? "bg-cm-amber/12 text-cm-amber hover:bg-cm-amber/20 hover:text-cm-amber"
              : "text-cm-faint hover:bg-cm-contrast/8 hover:text-cm-text"
          }`}
        >
          <Pin className="size-4" />
        </button>
        </Tip>
        <Tip text={mainCrateId === s.id ? "Κύριο crate — πάτα για αφαίρεση" : "Ορισμός ως κύριο crate"}>
        <button
          type="button"
          onClick={onToggleMain}
          aria-label={mainCrateId === s.id ? "Κύριο crate" : "Ορισμός ως κύριο crate"}
          aria-pressed={mainCrateId === s.id}
          className={`relative flex size-8 items-center justify-center rounded-lg transition-[background-color,color,scale] duration-150 motion-safe:active:scale-[0.94] focus-visible:outline-none focus-visible:ring-2 after:absolute after:-inset-1.5 focus-visible:ring-cm-cyan/60 ${
            mainCrateId === s.id
              ? "bg-cm-amber/12 text-cm-amber hover:bg-cm-amber/20 hover:text-cm-amber"
              : "text-cm-faint hover:bg-cm-contrast/8 hover:text-cm-text"
          }`}
        >
          <Star className={`size-4 ${mainCrateId === s.id ? "fill-current" : ""}`} />
        </button>
        </Tip>
        <Tip text="Επεξεργασία">
        <button
          type="button"
          onClick={onEdit}
          aria-label={`Επεξεργασία: ${s.name}`}
          className="relative flex size-8 items-center justify-center rounded-lg transition-[background-color,color,scale] duration-150 motion-safe:active:scale-[0.94] focus-visible:outline-none focus-visible:ring-2 after:absolute after:-inset-1.5 text-cm-faint hover:bg-cm-contrast/8 hover:text-cm-text focus-visible:ring-cm-cyan/60"
        >
          <Wrench className="size-4" />
        </button>
        </Tip>
        {onAnalyze && (
          <Tip text="Ανάλυση">
          <button
            type="button"
            onClick={onAnalyze}
            aria-label={`Ανάλυση για ${s.name}`}
            className="relative flex size-8 items-center justify-center rounded-lg transition-[background-color,color,scale] duration-150 motion-safe:active:scale-[0.94] focus-visible:outline-none focus-visible:ring-2 after:absolute after:-inset-1.5 text-cm-faint hover:bg-cm-contrast/8 hover:text-cm-text focus-visible:ring-cm-cyan/60"
          >
            <AudioWaveform className="size-4" />
          </button>
          </Tip>
        )}
        {/* Held for a second instead of one click: a crate's delete has no undo. The same 32 px box and rose hover. */}
        <HoldButton
          size="icon-sm"
          onConfirm={onDelete}
          hint={CRATE_DELETE_HINT}
          armedText="Πάτησε ξανά για διαγραφή του crate"
          aria-label={crateDeleteLabel(s.name)}
          className="ml-auto rounded-lg text-cm-faint after:absolute after:-inset-1.5 hover:bg-cm-rose/12 hover:text-cm-rose focus-visible:ring-2 focus-visible:ring-cm-rose/60"
        >
          <Trash2 className="size-4" />
        </HoldButton>
      </div>
    </GlassCard>
  );
}
