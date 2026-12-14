import { useEffect, useId, useRef, useState, type Ref } from "react";
import { createPortal } from "react-dom";
import { hasProviderWorkflows, useCapabilities } from "../lib/capabilities";
import { nativeAction } from "../lib/desktopRuntime";
import { toast } from "sonner";
import { api } from "../lib/api";
import { cn } from "../lib/cn";
import { usePlayer } from "../lib/player";
import type { Facet, FacetValue, Profile, SoundCloudTrackDetail } from "../lib/types";
import { editorStatus, statusLabel, statusValues } from "../lib/labels";
import { apiMessage, notifyFacetsChanged, tagDisplayName, useFacets } from "../lib/facets";
import { changedProfileFields, numFields, type NumField } from "../lib/profileFields";
import { profileDraftKey, restoreProfileDraft, stashProfileDraft } from "../lib/profileDrafts";
import { preferenceStorage } from "../lib/preferenceStorage";
import { getPref } from "../lib/prefs";
import { STATUS_LOOK } from "../lib/roleLook";
import { FacetEditor } from "./FacetEditor";
import { Artwork } from "./ui/Artwork";
import { GlassPanel } from "./ui/GlassPanel";
import { SectionHeader } from "./ui/SectionHeader";
import { SmartChip } from "./ui/SmartChip";
import { KeyLabel, KeyPill } from "./ui/KeyBadge";
import { InspectorSection } from "./InspectorSection";
import { SoundCloudCard } from "./SoundCloudCard";
import CanonicalTrackCard from "./CanonicalTrackCard";
import { TrackNotes } from "./TrackNotes";
import { DjOptionalPanel, DjRatingPanel } from "./DjRatingPanel";
import { MeasuredFactChips } from "./MeasuredFacts";
import { SoundFamilyChip } from "./SoundFamilyChip";
import { usePref } from "../lib/prefs";
import { keyColor, keyFromAnalysis, keySourceText, shownKey } from "../lib/camelot";
import { KeyPicker } from "./KeyPicker";
import { bpmColor } from "../lib/bpmColor";
import { BpmOctaveButtons } from "./BpmOctaveButtons";
import { effectiveBpm, bpmSource, bpmDescription } from "../lib/tempo";
import { Slider } from "@/components/ui/slider";
import { Button } from "@/components/ui/button";
import { Tip } from "./ui/tooltip";
import SpecularButton from "./ui/SpecularButton";
import { NameWhy } from "./NameWhy";
import { Badge } from "@/components/ui/badge";
import {
  Play,
  Plus,
  Save,
  Loader2,
  X,
  ChevronRight,
  Workflow,
  Ear,
} from "../lib/icons";

/** The track card's buttons under the pointer (the owner, 2026-12-10, "our recent go-to"): the small icon buttons fill
 *  with cyan and their icon is knocked out in the panel's ink, with no outline; an open drawer keeps that fill, as the
 *  Library's floating buttons do. «→ A» / «→ B» fill with their deck's colour. Dark ink on the dark theme's light
 *  fills, white on the light theme's darker ones. */
const FILL_CYAN = "hover:border-transparent hover:bg-cm-cyan hover:text-black/85 light:hover:text-white aria-expanded:border-transparent aria-expanded:bg-cm-cyan aria-expanded:text-black/85 light:aria-expanded:text-white";
const FILL_DECK = {
  A: "hover:border-transparent hover:bg-cm-deck-a hover:text-black/85 light:hover:text-white",
  B: "hover:border-transparent hover:bg-cm-deck-b hover:text-black/85 light:hover:text-white",
} as const;

// The artist genres in the substyle vocabulary (backend/tests/test_psytrance_genre.py compares them).

export const SUBSTYLES = [
  "goa", "psytrance", "prog-psy", "full-on", "morning-full-on", "night-full-on", "twilight",
  "darkpsy", "forest", "hi-tech", "psycore", "zenonesque",
];

/** Typical BPM range and a short description per substyle, shown in the picker's tooltips. Psytrance, Prog-psy, Full-On,
 *  Twilight, Darkpsy, Forest and Hi-Tech were rewritten from sources on 2026-12-04 (.omc/research/subgenres-2026-12-04);
 *  the other five wait for the owner (he holds little of that music). The ranges are typical, not limits. */
export const SUBSTYLE_INFO: Record<string, { bpm: string; description: string }> = {
  "goa": { bpm: "135–150", description: "Η ρίζα του psytrance: μελωδικά, ψυχεδελικά leads, ανατολίτικες κλίμακες, acid γραμμές." },
  "psytrance": { bpm: "138–150", description: "Ο κεντρικός ήχος των festival, ανάμεσα σε prog και full-on: ίσιο, οδηγό μπάσο και φουτουριστικοί FM ήχοι. Εδώ και ό,τι δεν έχει πιο συγκεκριμένο υποείδος." },
  "prog-psy": { bpm: "130–140", description: "Πιο αργό και υπνωτικό: μετράνε το groove και η ροή που χτίζεται σταδιακά, με βαθύ μπάσο αντί για μεγάλες μελωδίες. Εδώ και το offbeat μπάσο." },
  "full-on": { bpm: "140–148", description: "Ενεργητικό και μελωδικό, για τις ώρες αιχμής: μπάσο που «κυλάει» και αλλάζει νότες, δυνατά leads, θετική διάθεση. Η σχολή του Ισραήλ." },
  "morning-full-on": { bpm: "140–148", description: "Φωτεινό, ευφορικό full-on για πρωινά set." },
  "night-full-on": { bpm: "145–152", description: "Πιο σκοτεινό και επιθετικό full-on, βαρύτερα effects, για νυχτερινά set." },
  "twilight": { bpm: "145–150", description: "Ο σκοτεινός δίδυμος του full-on: το ίδιο γρήγορο μπάσο και leads, με πιο χαμηλές νότες και στριφνούς, συνθετικούς ήχους. Για τις νυχτερινές ώρες· η σχολή της Νότιας Αφρικής." },
  "darkpsy": { bpm: "145–160+", description: "Το βαρύ άκρο: σκοτεινό και ψυχρό, με τεχνητούς, «εξωγήινους» ήχους, παραφωνίες και δείγματα από ταινίες τρόμου· ελάχιστη μελωδία. Γερμανία και Ρωσία, μετά το 2003." },
  "forest": { bpm: "148–160", description: "Συγγενές με το darkpsy, αλλά οργανικό: ήχοι φύσης, ατμόσφαιρα σκοτεινού δάσους, εφέ που βουίζουν σαν σμήνος. Κυλάει σχεδόν χωρίς breaks. Σκανδιναβική σχολή." },
  "hi-tech": { bpm: "170–200+", description: "Πολύ γρήγορο και υπερκινητικό: μεταλλικοί, glitchy ήχοι που αλλάζουν συνεχώς πάνω σε ασταμάτητο μπάσο. Πιο παιχνιδιάρικο από το psycore." },
  "psycore": { bpm: "180–250+", description: "Ακραίο tempo και ένταση: θορυβώδες, βίαιο, πειραματικό." },
  "zenonesque": { bpm: "125–140", description: "Minimal και groovy: funky μπάσα, λεπτομερείς υφές (από το ύφος της Zenon Records)." },
};

export { ProfileSelect } from "./ProfileSelect";

const countFormat = new Intl.NumberFormat("el-GR");
const TRACK_DETAILS_KEY = "cm:track-details-open";

/** The key's pencil and the BPM's buttons on the track card (the owner, 2026-12-10): invisible (opacity only, so Tab still
 *  reaches them and screen readers always have them) and taking no pointer, until the pointer is on that side's pill or its
 *  shown buttons (each pill its own), keyboard focus is in the row and :focus-visible (never focus-within: a mouse click on
 *  «×2» leaves the focus there), the key wheel is open (its trigger's aria-expanded), or the device cannot hover. A 150 ms
 *  fade, none under reduced motion. */
const KB_SHOWN = "group-has-[:focus-visible]/kb:pointer-events-auto group-has-[:focus-visible]/kb:opacity-100 group-has-[[aria-expanded=true]]/kb:pointer-events-auto group-has-[[aria-expanded=true]]/kb:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100";
const KB_BASE = "pointer-events-none inline-flex items-center opacity-0 motion-safe:transition-opacity motion-safe:duration-150 hover:pointer-events-auto hover:opacity-100";
const KEY_TOOLS = `${KB_BASE} group-has-[[data-kb-key]:hover]/kb:pointer-events-auto group-has-[[data-kb-key]:hover]/kb:opacity-100 ${KB_SHOWN}`;
const BPM_TOOLS = `${KB_BASE} group-has-[[data-kb-bpm]:hover]/kb:pointer-events-auto group-has-[[data-kb-bpm]:hover]/kb:opacity-100 ${KB_SHOWN}`;

export default function ProfileEditor({
  detail,
  onSaved,
  onLoadDeck,
  onReviewSoundCloud,
  footerTarget,
  flowFinder,
  similarSound,
  onSoundFamily,
}: {
  detail: SoundCloudTrackDetail;
  onSaved: () => void | Promise<void>;
  /** Add the current track to the Library's active set. Undefined when no set is selected. */
  onLoadDeck?: (deck: "A" | "B") => void;
  onReviewSoundCloud?: () => void;
  /** Where therapy's «Αποθήκευση προφίλ» is portalled; the DJ profile has no save button. */
  footerTarget?: HTMLElement | null;
  /** The Library's «Flow Finder» drawer (DJ profile): a button among the track's own, with this track as track A. */
  flowFinder?: { open: boolean; controls: string; onToggle(): void; buttonRef: Ref<HTMLButtonElement> };
  /** The Library's «Παρόμοιος ήχος» drawer (both profiles): the tracks that sound like this one. */
  similarSound?: { open: boolean; controls: string; onToggle(): void; buttonRef: Ref<HTMLButtonElement> };
  /** «Οικογένειες ήχου»: shows the tracks of the family whose chip was pressed. */
  onSoundFamily?: (family: number) => void;
}) {
  const capabilities = useCapabilities();
  const [keyFormat] = usePref("keyFormat");
  const [fileGenreChip] = usePref("fileGenreChip");
  const detailsId = useId();
  const [detailsOpen, setDetailsOpen] = useState(() => preferenceStorage.getItem(TRACK_DETAILS_KEY) === "1");
  // NameWhy loads when mounted outside <details>. Defer its read until the first reveal and keep its form thereafter.
  const [nameWhyReady, setNameWhyReady] = useState(detailsOpen);
  // Unsaved edits are kept per profile and track (lib/profileDrafts.ts): another track, a layout switch or leaving the
  // page no longer drops a note typed but not saved.
  const draftKey = profileDraftKey(getPref("libraryProfile"), detail.track.id);
  const [draft, setDraft] = useState<Partial<Profile>>(() => restoreProfileDraft(draftKey, detail.profile).draft);
  // The profile as it was loaded with this track. A save sends only what differs from it: the Library
  // patches detail.profile when a deck or a pad writes, and a diff against that would send the
  // editor's older value back over the deck's write.
  const [base, setBase] = useState<Partial<Profile>>(() => restoreProfileDraft(draftKey, detail.profile).base);
  const latest = useRef({ draft, base });
  latest.current = { draft, base };
  const [saving, setSaving] = useState(false);
  const [newTag, setNewTag] = useState("");
  const [facetBusy, setFacetBusy] = useState(false);
  const { facets } = useFacets();
  const facetKeys = new Set(facets.map(f => f.key));
  // The page remounts on a profile switch, so reading the pref here is enough.
  const therapy = getPref("libraryProfile") === "therapy";
  const shownStatus = editorStatus(draft.personal_status, "therapy");
  const { play } = usePlayer();
  const title = detail.track.title || detail.track.file_name;
  const artist = detail.track.artist || "Άγνωστος καλλιτέχνης";
  const bpm = effectiveBpm(detail.track);
  const tempoSource = bpmSource(detail.track);
  const axes = numFields();
  const secondaryAxes = axes.slice(4);
  const tagCount = detail.tags.length;

  useEffect(() => {
    const start = restoreProfileDraft(draftKey, detail.profile);
    setDraft(start.draft);
    setBase(start.base);
    // On a track change or an unmount, keep what was typed and not saved for this track.
    return () => stashProfileDraft(draftKey, latest.current.draft, latest.current.base);
  }, [draftKey]);
  const unsaved = therapy && Object.keys(changedProfileFields(draft, base)).length > 0;

  const set = (patch: Partial<Profile>) => setDraft((d) => ({ ...d, ...patch }));

  function toggleDetails() {
    const next = !detailsOpen;
    setDetailsOpen(next);
    if (next) setNameWhyReady(true);
    preferenceStorage.setItem(TRACK_DETAILS_KEY, next ? "1" : "0");
  }

  async function save(patch?: Partial<Profile>): Promise<boolean> {
    const body = patch ?? changedProfileFields(draft, base);
    if (Object.keys(body).length === 0) return true;  // nothing changed: no request
    setSaving(true);
    try {
      await api.updateProfile(detail.track.id, body);
      setBase((b) => ({ ...b, ...body }));
      await onSaved();
      return true;
    } catch (error) {
      toast.error(apiMessage(error));
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function quickStatus(status: string) {
    const next = shownStatus === status ? "unknown" : status;
    set({ personal_status: next });
    await save({ personal_status: next });
  }

  async function toggleFacet(_facet: Facet, value: FacetValue, next: boolean) {
    setFacetBusy(true);
    try {
      await api.batchEdit({ track_ids: [detail.track.id], ...(next ? { add_tag_ids: [value.id] } : { remove_tag_ids: [value.id] }) });
      notifyFacetsChanged();
      await onSaved();
    } catch (error) {
      toast.error(apiMessage(error));
    } finally {
      setFacetBusy(false);
    }
  }

  function renderAxis(field: NumField) {
    const value = draft[field.key] as number | undefined;
    return (
      <div key={field.key} className="min-w-0">
        <div className="flex items-baseline justify-between gap-1.5">
          <span className="min-w-0 wrap-anywhere text-xs text-cm-muted">{field.label}</span>
          <span className="font-mono text-xs tabular-nums text-cm-text">{value ?? "—"}</span>
        </div>
        <Slider
          aria-label={field.label}
          className="mt-2"
          min={field.min ?? 0}
          max={field.max}
          step={1}
          value={[value ?? field.min ?? 0]}
          onValueChange={([next]) => set({ [field.key]: next } as Partial<Profile>)}
        />
      </div>
    );
  }

  const saveAction = (
    <SpecularButton
      size="lg"
      onClick={async () => {
        if (await save()) toast.success("Το προφίλ αποθηκεύτηκε");
      }}
      disabled={saving}
      className="w-full min-w-0 cursor-pointer gap-2 font-semibold disabled:cursor-not-allowed"
    >
      {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
      {saving ? "Αποθήκευση…" : "Αποθήκευση προφίλ"}
    </SpecularButton>
  );
  const saveBlock = (
    <div className="min-w-0 space-y-1.5">
      {unsaved && (
        <div role="status" className="flex items-center justify-between gap-2 text-xs text-cm-amber">
          <span className="min-w-0">Μη αποθηκευμένες αλλαγές</span>
          <Button type="button" size="xs" variant="ghost" onClick={() => setDraft(base)} disabled={saving}>Απόρριψη</Button>
        </div>
      )}
      {saveAction}
    </div>
  );

  // The track's vocabularies and free tags: in the «Προαιρετικά» card for a DJ, in the folding panel in therapy.
  const tagsBlock = (
    <>
          {facets.length > 0 && (
            <div className="mb-3 wrap-anywhere border-b border-cm-line/15 pb-3 [&_button]:max-w-full [&_button]:wrap-anywhere">
              <FacetEditor
                facets={facets}
                selected={new Set(detail.tags.map(t => t.id))}
                onToggle={(facet, value, next) => void toggleFacet(facet, value, next)}
                disabled={facetBusy}
              />
            </div>
          )}
          <div className="flex flex-wrap items-center gap-1.5">
            {detail.tags.filter(t => !t.category || !facetKeys.has(t.category)).map((t) => (
              <Badge
                key={t.id}
                variant="outline"
                className="max-w-full min-w-0 gap-1 border-cm-contrast/10 bg-cm-contrast/5 px-2.5 py-1 text-xs font-normal whitespace-normal text-cm-text"
              >
                <span className="min-w-0 wrap-anywhere">{tagDisplayName(t)}</span>
                <button
                  className="shrink-0 cursor-pointer text-cm-faint transition hover:text-cm-rose"
                  title="Αφαίρεση tag"
                  aria-label={`Αφαίρεση tag ${tagDisplayName(t)}`}
                  onClick={async () => {
                    try {
                      await api.removeTag(detail.track.id, t.id);
                    } catch (error) {
                      toast.error(apiMessage(error));
                      return;
                    }
                    await onSaved();
                  }}
                >
                  <X className="h-3 w-3" />
                </button>
              </Badge>
            ))}
            <div className="inline-flex items-center gap-1 rounded-full border surface-field px-2 py-1 transition focus-within:border-cm-cyan/40">
              <Plus className="h-3 w-3 text-cm-faint" />
              <input
                value={newTag}
                onChange={(e) => setNewTag(e.target.value)}
                onKeyDown={async (e) => {
                  if (e.key === "Enter" && newTag.trim()) {
                    try {
                      await api.assignTag(detail.track.id, newTag.trim());
                    } catch (error) {
                      toast.error(apiMessage(error));
                      return;
                    }
                    setNewTag("");
                    await onSaved();
                  }
                }}
                placeholder="tag"
                aria-label="Προσθήκη tag"
                className="w-20 bg-transparent text-xs text-cm-text outline-none placeholder:text-cm-faint"
              />
            </div>
          </div>
    </>
  );

  return (
    <div className="min-w-0 space-y-3 pb-3 text-sm">
      <GlassPanel strong className="min-w-0 p-3">
        <div className="flex items-center gap-3">
          <Artwork
            seed={detail.track.id}
            trackId={detail.track.id}
            revision={detail.track.modified_time}
            size={64}
            circle
            className="size-16"
          />
          <div className="min-w-0 text-left wrap-anywhere">
            <h2 title={title} className="line-clamp-2 text-base leading-tight font-semibold text-cm-text">{title}</h2>
            <p title={artist} className="mt-1 line-clamp-2 text-sm leading-snug text-cm-muted">{artist}</p>
          </div>
        </div>

        {/* The key first, so the two filled pills stand together and the BPM's buttons stay beside the BPM (the owner, 2026-12-05).
            The key picked by hand: the pencil opens the key wheel (the owner, 2026-12-06). Since 2026-12-10 (the owner: "the pencil
            icons and halve/double should only show on key & BPM pills hover") each pill's buttons fade in only while the pointer is
            on that pill or its buttons, keyboard focus is in the row, the key wheel is open or the device cannot hover. A
            three-column grid with equal side columns keeps the buttons' room, so the pills stand on the card's centre line and
            never move under the pointer. The grid takes no pointer; each tools wrapper touches its pill (the gaps are the
            wrappers' own padding), so moving from a pill onto its shown buttons never leaves the hover area. */}
        <div data-key-bpm className="group/kb pointer-events-none -mx-2 mt-3 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center font-mono text-xs">
          <span data-kb-tools className={cn(KEY_TOOLS, "justify-self-end pr-1")}>
            <KeyPicker track={detail.track} format={keyFormat} />
          </span>
          <span data-kb-pills className="pointer-events-auto inline-flex min-w-0 items-center gap-1.5">
            <span data-kb-key className="inline-flex min-w-0">
              {keyColor(shownKey(detail.track))
                ? <KeyPill track={detail.track} format={keyFormat} title={keySourceText(detail.track)} tip className="rounded-md px-2 leading-[22px]" />
                : (
                  <span className="min-w-0 max-w-full wrap-anywhere rounded-md border border-cm-contrast/10 bg-cm-contrast/5 px-2 py-0.5 text-cm-muted" title={keySourceText(detail.track)}>
                    <KeyLabel track={detail.track} format={keyFormat} />
                  </span>
                )}
            </span>
            <span data-kb-bpm className="inline-flex min-w-0">
              {bpm != null && bpmColor(bpm)
                ? <span data-bpm-pill style={{ backgroundColor: bpmColor(bpm) }} title={bpmDescription(detail.track)} className="rounded-md px-2 font-bold leading-[22px] tabular-nums text-black/85 light:text-white">{bpm.toFixed(0)} BPM</span>
                : <span className="rounded-md border border-cm-contrast/10 bg-cm-contrast/5 px-2 py-0.5 text-cm-muted" title={bpmDescription(detail.track)}>χωρίς BPM</span>}
            </span>
          </span>
          <span data-kb-tools className={cn(BPM_TOOLS, "justify-self-start pl-1")}>
            <BpmOctaveButtons track={detail.track} />
          </span>
        </div>
        {/* The genre written in the file's own tags, only when asked for in Settings and only when there is one (the
            owner, 2026-12-05: it stood here always, with a placeholder when the file had none; the sub-genre is what matters).
            A line of its own under the key and BPM since 2026-12-10, so that row keeps its three columns. */}
        {fileGenreChip && detail.track.genre && (
          <div className="mt-1.5 flex justify-center font-mono text-xs">
            <span data-file-genre className="min-w-0 max-w-full wrap-anywhere rounded-md border border-cm-contrast/10 bg-cm-contrast/5 px-2 py-0.5 text-cm-muted">
              {detail.track.genre}
            </span>
          </div>
        )}
        {/* Loudness, mix readiness and the longest break, as chips under the pills (DJ profile; the owner, 2026-12-05). */}
        {!therapy && <MeasuredFactChips track={detail.track} />}
        {/* «Οικογένειες ήχου» (both profiles): the family the track's sound fell into. */}
        <SoundFamilyChip trackId={detail.track.id} onShow={onSoundFamily} />

        {(() => {
          const playButton = (
            <Tip text="Αναπαραγωγή">
              <Button type="button" size={therapy ? "icon-sm" : "sm"} variant="soft" className={cn(FILL_CYAN, !therapy && "w-full px-0")} onClick={() => play(detail.track)} aria-label="Αναπαραγωγή">
                <Play />
              </Button>
            </Tip>
          );
          const deckButton = (deck: "A" | "B") => onLoadDeck && (
            <Tip text={`Φόρτωση στο Deck ${deck}`}>
              <Button type="button" size="sm" variant="outline" className={cn(FILL_DECK[deck], !therapy && "w-full px-0")} onClick={() => onLoadDeck(deck)} aria-label={`Φόρτωση στο Deck ${deck}`}>→ {deck}</Button>
            </Tip>
          );
          // «Παρόμοιος ήχος» (both profiles): the drawer of the tracks that sound like this one.
          const soundButton = similarSound && (
            <Tip text="Παρόμοιος ήχος: κομμάτια που ακούγονται σαν αυτό">
              <Button ref={similarSound.buttonRef} type="button" size={therapy ? "icon-sm" : "sm"} variant="outline" aria-label="Παρόμοιος ήχος" data-tour="similar-sound"
                aria-expanded={similarSound.open} aria-controls={similarSound.controls} onClick={similarSound.onToggle}
                className={cn("text-cm-cyan", FILL_CYAN, !therapy && "w-full px-0")}>
                <Ear />
              </Button>
            </Tip>
          );
          if (therapy) return <div className="mt-3 flex items-center justify-center gap-1.5">{playButton}{soundButton}{deckButton("A")}{deckButton("B")}</div>;
          return (
            <div data-track-actions className="mt-3 grid grid-cols-5 gap-1.5">
              {playButton}
              {flowFinder ? (
                <Tip text="Προτάσεις για το επόμενο track, με αυτό ως Track A">
                  <Button ref={flowFinder.buttonRef} type="button" size="sm" variant="outline" aria-label="Προτάσεις για το επόμενο track"
                    aria-expanded={flowFinder.open} aria-controls={flowFinder.controls} onClick={flowFinder.onToggle}
                    className={cn("w-full px-0 text-cm-cyan", FILL_CYAN)}>
                    <Workflow />
                  </Button>
                </Tip>
              ) : <span />}
              {soundButton || <span />}
              {deckButton("A")}
              {deckButton("B")}
            </div>
          );
        })()}
      </GlassPanel>

      {/* The DJ profile rates in its own panel, whose rows save at once (no draft, no save button); therapy keeps the
          sliders and «Αποθήκευση προφίλ». */}
      {therapy ? (
        <GlassPanel className="min-w-0 space-y-3 p-3">
          <div>
            <SectionHeader className="mb-2">Αξιολόγηση track</SectionHeader>
            <fieldset>
              <legend className="mb-1.5 text-xs text-cm-muted">Κατάσταση</legend>
              <div className="flex flex-wrap gap-1.5">
                {statusValues("therapy").map((s) => (
                  <SmartChip
                    key={s}
                    tone={STATUS_LOOK[s].tone}
                    active={shownStatus === s}
                    pressed={shownStatus === s}
                    onClick={() => quickStatus(s)}
                  >
                    {statusLabel(s, "therapy")}
                  </SmartChip>
                ))}
              </div>
            </fieldset>
            <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3">
              {axes.slice(0, 4).map(renderAxis)}
            </div>
          </div>
          <TrackNotes track={detail.track} notes={draft.notes ?? ""} onChange={(notes) => set({ notes })} />
        </GlassPanel>
      ) : (
        <DjRatingPanel detail={detail} substyles={SUBSTYLES} substyleInfo={SUBSTYLE_INFO} />
      )}

      <GlassPanel className="min-w-0">
        <Button type="button" variant="ghost" size="sm" className="group/details w-full justify-start rounded-2xl"
          aria-expanded={detailsOpen} aria-controls={detailsId} data-local-space onClick={toggleDetails}>
          <ChevronRight aria-hidden="true" className="size-3.5 text-cm-faint group-aria-expanded/details:rotate-90 motion-safe:transition-transform motion-safe:duration-150" />
          <span className="micro-label text-cm-muted">Λεπτομέρειες</span>
        </Button>
      </GlassPanel>
      {/* Keep the editors mounted so their drafts survive folding. */}
      <div id={detailsId} hidden={!detailsOpen} className="space-y-3">
        {therapy ? (
          <GlassPanel className="min-w-0 divide-y divide-cm-line/15 [&>details:has(>summary:hover)]:border-transparent [&>details:has(+details>summary:hover)]:border-transparent [&>details:has(>summary:hover)+details]:border-transparent">
            {secondaryAxes.length > 0 && (
              <InspectorSection title="Λεπτομέρειες αξιολόγησης" description={secondaryAxes.map((field) => field.label).join(" · ")}>
                <div className="grid grid-cols-2 gap-x-4 gap-y-3">
                  {secondaryAxes.map(renderAxis)}
                </div>
              </InspectorSection>
            )}
            <InspectorSection title="Tags και λεξιλόγια" description={tagCount > 0 ? `${countFormat.format(tagCount)} ${tagCount === 1 ? "tag" : "tags"}` : "Χωρίς tags"}>
              {tagsBlock}
            </InspectorSection>
          </GlassPanel>
        ) : (
          <DjOptionalPanel detail={detail}>{tagsBlock}</DjOptionalPanel>
        )}

        <GlassPanel className="min-w-0 space-y-3 p-3 text-xs text-cm-muted">
          <SectionHeader className="mb-0">Στοιχεία αρχείου</SectionHeader>
          <dl className="space-y-1 wrap-anywhere">
            {((tempoSource != null && tempoSource !== "metadata") || keyFromAnalysis(detail.track)) && (
              <div>
                <dt className="text-cm-faint">Προέλευση</dt>
                <dd>
                  {tempoSource && tempoSource !== "metadata" && tempoSource !== "local" ? bpmDescription(detail.track) : "Ανάλυση ήχου"}
                  {tempoSource === "local" && detail.track.bpm_analyzed_confidence
                    ? ` (${Math.round(detail.track.bpm_analyzed_confidence * 100)}% βεβαιότητα)`
                    : ""}
                </dd>
              </div>
            )}
            <div>
              <dt className="text-cm-faint">Όνομα αρχείου</dt>
              <dd>{detail.track.file_name}</dd>
            </div>
            {detail.track.original_title && (
              <div>
                <dt className="text-cm-faint">Αρχικός τίτλος</dt>
                <dd>{detail.track.original_title}</dd>
              </div>
            )}
            {detail.track.original_artist && (
              <div>
                <dt className="text-cm-faint">Αρχικός καλλιτέχνης</dt>
                <dd>{detail.track.original_artist}</dd>
              </div>
            )}
          </dl>
          {nameWhyReady && <NameWhy trackId={detail.track.id} onChanged={() => void onSaved()} />}
          {capabilities.native_dialogs && <Button variant="outline" size="sm" className="w-full" onClick={() => {
            void nativeAction("reveal_path", { track_id: detail.track.id }).catch(error => toast.error((error as Error).message));
          }}>Εμφάνιση στον φάκελο</Button>}
          {detail.canonical && <CanonicalTrackCard value={detail.canonical} soundcloud={detail.soundcloud} />}
          <SoundCloudCard
            embedded
            soundcloud={detail.soundcloud}
            candidates={detail.soundcloud_candidates}
            fallbackSeed={detail.track.id}
            onReview={hasProviderWorkflows(capabilities) ? onReviewSoundCloud : undefined}
          />
        </GlassPanel>
      </div>
      {therapy && (footerTarget ? createPortal(saveBlock, footerTarget) : <div className="pt-1">{saveBlock}</div>)}
    </div>
  );
}
