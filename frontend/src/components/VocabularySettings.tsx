import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { api } from "../lib/api";
import { captureDialogOpener } from "../lib/dialogFocus";
import { apiMessage, notifyFacetsChanged, useFacets } from "../lib/facets";
import { errorStatus } from "../lib/labels";
import { usePref } from "../lib/prefs";
import type { Facet, FacetValue } from "../lib/types";
import { Button } from "@/components/ui/button";
import { HoldButton } from "@/components/ui/HoldButton";
import { Tip } from "@/components/ui/tooltip";
import { Pencil, Trash2 } from "../lib/icons";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

function tracksText(n: number): string {
  return n === 1 ? "1 κομμάτι" : `${n} κομμάτια`;
}

export function presetLoadedText(facets: number, values: number): string {
  const parts: string[] = [];
  if (facets) parts.push(facets === 1 ? "1 λεξιλόγιο" : `${facets} λεξιλόγια`);
  if (values) parts.push(values === 1 ? "1 τιμή" : `${values} τιμές`);
  if (!parts.length) return "Το προτεινόμενο λεξιλόγιο υπάρχει ήδη.";
  return `${facets + values === 1 ? "Προστέθηκε" : "Προστέθηκαν"} ${parts.join(" και ")}.`;
}

export function rewrittenSearchesText(n: number): string {
  return n === 1 ? "Ενημερώθηκε 1 αποθηκευμένη αναζήτηση." : `Ενημερώθηκαν ${n} αποθηκευμένες αναζητήσεις.`;
}

/** A 409 from a facet delete asks for confirmation; the busy-dataset 409 from any write does not. */
export function needsForce(error: unknown): boolean {
  return errorStatus(error) === 409 && (error as { code?: unknown }).code !== "dataset_busy";
}

/** Settings › «Metadata» › «Λεξιλόγια»: user vocabularies (facets) and their values. */
export function VocabularySettings() {
  const { facets, loaded } = useFacets();
  // Read live: the profile is switched in this same window, which stays mounted.
  const [profile] = usePref("libraryProfile");
  const [busy, setBusy] = useState(false);
  const [newLabel, setNewLabel] = useState("");
  const [newMulti, setNewMulti] = useState(true);
  const [confirm, setConfirm] = useState<{ message: string; run: () => Promise<unknown>; opener?: HTMLElement | null } | null>(null);

  /** Run one vocabulary write; a 409 that needs confirmation opens the dialog with the server's message. */
  async function write(action: () => Promise<unknown>, forced?: () => Promise<unknown>, button?: HTMLElement | null) {
    const opener = forced ? button ?? captureDialogOpener() : undefined;
    setBusy(true);
    try {
      await action();
      notifyFacetsChanged();
      return true;
    } catch (error) {
      const message = apiMessage(error);
      if (forced && needsForce(error)) setConfirm({ message, run: forced, opener });
      else toast.error(message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function confirmForced() {
    if (!confirm) return;
    const run = confirm.run;
    setConfirm(null);
    await write(run);
  }

  async function createFacet() {
    const label = newLabel.trim();
    if (!label) return;
    if (await write(() => api.createFacet({ label, multi: newMulti }))) setNewLabel("");
  }

  async function loadPreset(name: "therapy" | "dj") {
    setBusy(true);
    try {
      const result = await api.loadFacetPreset(name);
      notifyFacetsChanged();
      toast.success(presetLoadedText(result.created_facets, result.created_values));
    } catch (error) {
      toast.error(apiMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3 px-4 py-1.5">
      {loaded && facets.length === 0 && (
        <p className="text-xs text-cm-faint">Δεν υπάρχει λεξιλόγιο ακόμη. Φτιάξε ένα ή φόρτωσε το προτεινόμενο.</p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button variant="outline" size="sm" disabled={busy} onClick={() => void loadPreset("therapy")}>
          Φόρτωση προτεινόμενου λεξιλογίου (μουσικοθεραπεία)
        </Button>
        {profile === "dj" && (
          <Button variant="outline" size="sm" disabled={busy} onClick={() => void loadPreset("dj")}>
            Φόρτωση λεξιλογίου DJ («Χαρακτήρας»)
          </Button>
        )}
      </div>

      {/* The vocabularies sit between two hairlines that run to the section's edges: one under the preset buttons, one
          above the new-vocabulary fields. With no vocabulary there is one line between the two. */}
      <div data-facet-cards className={facets.length > 0
        ? "-mx-4 grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-3 border-y border-cm-border px-4 py-3"
        : "-mx-4 border-t border-cm-border"}>
        {facets.map(facet => (
          <FacetCard key={facet.id} facet={facet} busy={busy} write={write} ask={(message, run) => setConfirm({ message, run })} />
        ))}
      </div>

      <form
        className="flex items-center gap-3"
        onSubmit={event => { event.preventDefault(); void createFacet(); }}
      >
        <Input
          aria-label="Όνομα νέου λεξιλογίου"
          placeholder="Όνομα νέου λεξιλογίου…"
          value={newLabel}
          maxLength={80}
          disabled={busy}
          onChange={event => setNewLabel(event.target.value)}
          wrapperClassName="min-w-0 flex-1"
        />
        <label className="flex shrink-0 items-center gap-2 whitespace-nowrap text-xs text-cm-muted">
          <Switch size="sm" checked={newMulti} onCheckedChange={setNewMulti} aria-label="Πολλαπλή επιλογή" />
          Πολλαπλή επιλογή
        </label>
        <Button type="submit" size="sm" className="shrink-0" disabled={busy || !newLabel.trim()}>Νέο λεξιλόγιο</Button>
      </form>

      <Dialog open={confirm !== null} returnFocus={confirm?.opener} onOpenChange={open => { if (!open) setConfirm(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Επιβεβαίωση διαγραφής</DialogTitle>
            <DialogDescription>{confirm?.message}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(null)}>Ακύρωση</Button>
            {/* Held for a second, as every delete without an undo. */}
            <HoldButton variant="destructive" disabled={busy} hint="Κράτα πατημένο για διαγραφή" armedText="Πάτησε ξανά για διαγραφή"
              onConfirm={() => void confirmForced()}>
              <Trash2 className="size-3.5" />Διαγραφή
            </HoldButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** A delete button's rose outline, at rest too. */
const DELETE_OUTLINE = "border-cm-rose/45 text-cm-rose hover:border-cm-rose/70 hover:bg-cm-rose/12 hover:text-cm-rose";

/** The dialog's words for a vocabulary no track uses (with tracks, the server's 409 writes them). */
export function unusedFacetText(label: string, values: number): string {
  const count = values === 0 ? "Δεν έχει τιμές" : values === 1 ? "Έχει 1 τιμή" : `Έχει ${values.toLocaleString("el-GR")} τιμές`;
  return `Διαγραφή του λεξιλογίου «${label}»; ${count} και δεν το χρησιμοποιεί κανένα κομμάτι.`;
}

function FacetCard({
  facet,
  busy,
  write,
  ask,
}: {
  facet: Facet;
  busy: boolean;
  write: (action: () => Promise<unknown>, forced?: () => Promise<unknown>, button?: HTMLElement | null) => Promise<boolean>;
  /** Opens the delete dialog with these words; its held button runs the action. */
  ask: (message: string, run: () => Promise<unknown>) => void;
}) {
  const [label, setLabel] = useState(facet.label);
  const [newValue, setNewValue] = useState("");
  const [renaming, setRenaming] = useState<{ id: number; text: string } | null>(null);
  const valueDeleteButtons = useRef(new Map<number, HTMLButtonElement>());

  useEffect(() => setLabel(facet.label), [facet.label]);

  async function saveLabel() {
    const next = label.trim();
    if (!next || next === facet.label) { setLabel(facet.label); return; }
    if (!(await write(() => api.updateFacet(facet.id, { label: next })))) setLabel(facet.label);
  }

  async function addValue() {
    const value = newValue.trim();
    if (!value) return;
    if (await write(() => api.addFacetValue(facet.id, value))) setNewValue("");
  }

  async function rename(value: FacetValue) {
    const text = renaming?.text.trim() ?? "";
    setRenaming(null);
    if (!text || text === value.value) return;
    await write(async () => {
      const result = await api.renameFacetValue(value.id, text);
      if (result.rewritten_searches > 0) toast.success(rewrittenSearchesText(result.rewritten_searches));
    });
  }

  return (
    <div className="space-y-3 rounded-lg border border-cm-border p-3">
      <div className="flex items-center gap-2">
        <Input
          aria-label="Όνομα λεξιλογίου"
          value={label}
          maxLength={80}
          disabled={busy}
          onChange={event => setLabel(event.target.value)}
          onBlur={() => void saveLabel()}
          onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }}
          className="h-8 text-sm"
        />
        {/* Always through the dialog, whose button is held. With tracks the server's 409 brings its own count; an unused
            vocabulary gets the page's own words. The server refuses every delete without force, so the delete the
            dialog runs must carry it. */}
        <Tip text="Διαγραφή λεξιλογίου…">
          <Button
            variant="outline"
            size="icon-sm"
            disabled={busy}
            aria-label={`Διαγραφή λεξιλογίου: ${facet.label}`}
            className={DELETE_OUTLINE}
            onClick={() => {
              if (facet.values.some(value => value.count > 0)) void write(() => api.deleteFacet(facet.id), () => api.deleteFacet(facet.id, true));
              else ask(unusedFacetText(facet.label, facet.values.length), () => api.deleteFacet(facet.id, true));
            }}
          ><Trash2 /></Button>
        </Tip>
      </div>
      <label className="flex items-center justify-between gap-2 text-xs text-cm-muted">
        Πολλαπλή επιλογή
        <Switch
          size="sm"
          checked={facet.multi}
          disabled={busy}
          aria-label="Πολλαπλή επιλογή"
          onCheckedChange={multi => void write(() => api.updateFacet(facet.id, { multi }))}
        />
      </label>
      {/* The values sit between two hairlines that run to the card's edges; with no value there is one line. */}
      <ul data-facet-values className={facet.values.length > 0 ? "-mx-3 space-y-1 border-y border-cm-border px-3 py-3" : "-mx-3 border-t border-cm-border"}>
        {facet.values.map(value => (
          <li key={value.id} className="flex items-center gap-2 text-xs">
            {renaming?.id === value.id ? (
              <Input
                autoFocus
                aria-label="Νέο όνομα τιμής"
                value={renaming.text}
                onChange={event => setRenaming({ id: value.id, text: event.target.value })}
                onBlur={() => void rename(value)}
                onKeyDown={event => {
                  if (event.key === "Enter") event.currentTarget.blur();
                  if (event.key === "Escape") setRenaming(null);
                }}
                className="h-7 flex-1 text-xs"
              />
            ) : (
              <span className="min-w-0 flex-1 truncate text-cm-text">{value.value}</span>
            )}
            <span className="shrink-0 font-mono text-2xs tabular-nums text-cm-faint">{tracksText(value.count)}</span>
            <Tip text="Μετονομασία">
              <Button
                variant="outline"
                size="icon-xs"
                disabled={busy}
                aria-label={`Μετονομασία τιμής: ${value.value}`}
                onClick={() => setRenaming({ id: value.id, text: value.value })}
              ><Pencil /></Button>
            </Tip>
            {/* Held for a second: a value's delete has no undo. A value some tracks hold still asks in the dialog. */}
            <HoldButton
              ref={button => {
                if (button) valueDeleteButtons.current.set(value.id, button);
                else valueDeleteButtons.current.delete(value.id);
              }}
              variant="outline"
              size="icon-xs"
              disabled={busy}
              hint="Κράτα πατημένο για διαγραφή της τιμής"
              armedText="Πάτησε ξανά για διαγραφή της τιμής"
              aria-label={`Διαγραφή τιμής: ${value.value}`}
              className={DELETE_OUTLINE}
              onConfirm={() => void write(
                () => api.deleteFacetValue(value.id), () => api.deleteFacetValue(value.id, true), valueDeleteButtons.current.get(value.id),
              )}
            ><Trash2 /></HoldButton>
          </li>
        ))}
      </ul>
      <form
        className="flex items-center gap-2"
        onSubmit={event => { event.preventDefault(); void addValue(); }}
      >
        <Input
          aria-label={`Νέα τιμή για ${facet.label}`}
          placeholder="Νέα τιμή…"
          value={newValue}
          maxLength={80}
          disabled={busy}
          onChange={event => setNewValue(event.target.value)}
          className="h-8 text-xs"
        />
        <Button type="submit" size="sm" variant="outline" disabled={busy || !newValue.trim()}>Προσθήκη τιμής</Button>
      </form>
    </div>
  );
}
