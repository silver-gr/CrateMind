import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { api } from "../lib/api";
import { ANALYSIS_FINISHED, BPM_UPDATED, queryHasBpmFilter } from "../lib/bpmUpdates";
import { cn } from "../lib/cn";
import { FACETS_CHANGED, tagQuery, useFacets } from "../lib/facets";
import { ChevronDown } from "../lib/icons";
import { axisLabel, type Axis } from "../lib/labels";
import { usePref, type LibraryProfile, type Prefs } from "../lib/prefs";
import { ChoiceSwitch } from "./ui/ChoiceSwitch";
import {
  boundsFromQuery, facetTokenActive, foldText, setRangeToken, toggleFacetToken, tokenizeQuery,
} from "../lib/queryGrammar";
import { termsActive, toggleTerms } from "../lib/libraryExtras";
import { clearTasteTokens, hasTasteTokens } from "../lib/tasteFilters";
import { FLOOR_RISK_LABEL } from "../lib/tasteProfile";
import { BandFilter, KeyFilter, RoleFilter, StatusFilter, VoiceRiskFilter } from "./TasteFilters";
import type { Facet, Tag } from "../lib/types";
import { nextRadioIndex } from "./FacetEditor";
import { TagCloudBody, useTagList } from "./TagCloudBody";
import { Slider } from "./ui/slider";

/** Runs `fetch` per call and hands only the newest call's result to `apply`; older responses are dropped. */
export function createLatestLoader<A, T>(fetch: (arg: A) => Promise<T>, apply: (result: T) => void, fail?: () => void) {
  let sequence = 0;
  return {
    load(arg: A) {
      const mine = ++sequence;
      fetch(arg).then(
        result => { if (mine === sequence) apply(result); },
        () => { if (mine === sequence) fail?.(); },
      );
    },
    cancel() { sequence += 1; },
  };
}

interface RangeSpec {
  field: "bpm" | Axis;
  label: string;
  min: number;
  max: number;
  thumbLabels: [string, string];
}

function rangeSpecs(profile: LibraryProfile): RangeSpec[] {
  const [bpmMin, bpmMax] = profile === "therapy" ? [40, 240] : [60, 300];
  // A DJ rates energy and darkness in bands, so the panel filters them with band buttons (`BandFilter`), not a 1-10 slider.
  const axes: Axis[] = profile === "therapy" ? ["energy", "valence"] : [];
  return [
    { field: "bpm", label: "BPM", min: bpmMin, max: bpmMax, thumbLabels: ["Ελάχιστο BPM", "Μέγιστο BPM"] },
    ...axes.map(axis => {
      const label = axisLabel(axis, profile);
      return { field: axis, label, min: 1, max: 10, thumbLabels: [`${label}: ελάχιστο`, `${label}: μέγιστο`] as [string, string] };
    }),
  ];
}

/**
 * The BPM row also stands for a `tempo:` band (the one a «Κενά συλλογής» cell writes): it shows that band while no
 * `bpm:` token is there, and a move or a clear drops it, so the two never filter one list at once.
 */
const ALSO_READS: Partial<Record<RangeSpec["field"], string>> = { bpm: "tempo" };

function rangeBounds(query: string, spec: RangeSpec): [number, number] | null {
  const other = ALSO_READS[spec.field];
  return boundsFromQuery(query, spec.field, spec.min, spec.max)
    ?? (other ? boundsFromQuery(query, other, spec.min, spec.max) : null);
}

function writeRange(query: string, field: RangeSpec["field"], range: [number, number] | null): string {
  const other = ALSO_READS[field];
  const base = other && tokenizeQuery(query).some(t => !t.neg && t.field?.toLowerCase() === other) ? setRangeToken(query, other, null) : query;
  return setRangeToken(base, field, range);
}

/** The query without the tokens this panel writes: positive facet values, the slider ranges and the «Ετικέτες» chips' tags. */
export function clearPanelTokens(query: string, facets: readonly Facet[], specs: readonly RangeSpec[], tagQueries: readonly string[] = []): string {
  let next = query;
  for (const q of tagQueries) if (termsActive(next, [q])) next = toggleTagTerm(next, q);
  for (const facet of facets) {
    for (const value of facet.values) {
      if (facetTokenActive(next, facet.key, value.value)) {
        next = toggleFacetToken(next, facet.key, value.value, { single: false, siblings: [] });
      }
    }
  }
  // Every token the slider shows (`lo-hi`, `N`, `N+`, `N-`) is the panel's own.
  for (const spec of specs) if (rangeBounds(next, spec)) next = writeRange(next, spec.field, null);
  return next;
}

function hasPanelTokens(query: string, facets: readonly Facet[], specs: readonly RangeSpec[], tagQueries: readonly string[]): boolean {
  return facets.some(facet => facet.values.some(value => facetTokenActive(query, facet.key, value.value)))
    || specs.some(spec => rangeBounds(query, spec) !== null)
    || tagQueries.some(q => termsActive(query, [q]));
}

/** Arrow keys move focus within a radio group; Space or Enter then chooses. */
function onRadioKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
  const radios = [...(event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="radio"]:not([aria-disabled="true"])') ?? [])];
  const next = nextRadioIndex(event.key, radios.indexOf(event.currentTarget), radios.length);
  if (next === null) return;
  event.preventDefault();
  event.stopPropagation();
  radios[next].focus();
}

function Section({ id, title, open, onToggle, children }: {
  id: string; title: string; open: boolean; onToggle(): void; children: ReactNode;
}) {
  const bodyId = `facet-panel-${id}`;
  return (
    // Each section is a rounded container of its own (the owner, 2026-12-12: "use the modern containers").
    <section data-filter-section={id} className="rounded-xl border border-cm-border bg-cm-contrast/[0.025] px-1.5 py-1">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={onToggle}
        className="flex w-full cursor-pointer items-center gap-1.5 rounded-lg px-1.5 py-1.5 text-left micro-label text-cm-faint hover:text-cm-text"
      >
        <ChevronDown aria-hidden="true" className={cn("h-3 w-3 shrink-0 transition-transform", !open && "-rotate-90")} />
        <span className="min-w-0 truncate">{title}</span>
      </button>
      <div id={bodyId} hidden={!open} className="mt-0.5 px-0.5 pb-1.5">{children}</div>
    </section>
  );
}

function FacetValues({ facet, counts, draft, onApply }: {
  facet: Facet; counts: Record<string, number> | null; draft: string; onApply(next: string): void;
}) {
  const single = !facet.multi;
  const siblings = facet.values.map(v => v.value);
  const tokens = tokenizeQuery(draft).filter(t => t.field?.toLowerCase() === facet.key);
  const excluded = new Set(tokens.filter(t => t.neg && t.value !== "*").map(t => foldText(t.value)));
  const any = tokens.find(t => t.value === "*");
  const active = facet.values.map(v => facetTokenActive(draft, facet.key, v.value));
  const anyActive = active.some(Boolean);

  return (
    <>
      {any && (
        <p className="mb-1 px-1 text-2xs text-cm-muted">{any.neg ? "εκτός · οποιαδήποτε τιμή" : "οποιαδήποτε τιμή"}</p>
      )}
      {facet.values.length === 0 && <p className="px-1 text-xs text-cm-faint">Καμία τιμή ακόμη</p>}
      <div role={single ? "radiogroup" : "group"} aria-label={facet.label} className="space-y-0.5">
        {facet.values.map((value, index) => {
          const on = active[index];
          const out = excluded.has(foldText(value.value));
          const count = counts ? counts[String(value.id)] ?? 0 : null;
          // A zero count only means "no results" when the click would narrow the query;
          // replacing the selection of a single-value facet can still give results.
          const disabled = out || (count === 0 && !on && !(single && anyActive));
          // aria-disabled, not `disabled`: the value stays focusable, so the radiogroup's
          // tab stop and the focus on a just-removed value survive a zero count.
          const tabStop = on || (index === 0 && !anyActive);
          const a11y = single
            ? { role: "radio" as const, "aria-checked": on, tabIndex: tabStop ? 0 : -1, onKeyDown: onRadioKeyDown }
            : { role: "checkbox" as const, "aria-checked": on };
          return (
            <button
              key={value.id}
              type="button"
              {...a11y}
              aria-disabled={disabled || undefined}
              onClick={() => { if (!disabled) onApply(toggleFacetToken(draft, facet.key, value.value, { single, siblings })); }}
              className={cn(
                "flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-left text-xs transition hover:bg-cm-line/5 aria-disabled:cursor-not-allowed aria-disabled:opacity-45 dark:hover:bg-white/5",
                on ? "bg-cm-violet/15 text-cm-text ring-1 ring-cm-violet/40" : "text-cm-muted",
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "h-2.5 w-2.5 shrink-0 border border-cm-violet/60",
                  single ? "rounded-full" : "rounded-sm",
                  on && "bg-cm-violet",
                )}
              />
              <span className="min-w-0 flex-1 truncate">{value.value}</span>
              {out ? (
                <span className="shrink-0 text-2xs text-cm-rose">εκτός</span>
              ) : count !== null && (
                <span className="shrink-0 font-mono text-2xs tabular-nums text-cm-faint">{count.toLocaleString("el-GR")}</span>
              )}
            </button>
          );
        })}
      </div>
    </>
  );
}

/** The «Ετικέτες» section's id in the folded-sections pref: no vocabulary key can be it (keys are slugs without spaces). */
const TAGS_SECTION = "tags list";

/** Keyboard steps commit one by one (Radix), so they apply once the keys rest; a pointer release applies at once. */
const KEYBOARD_COMMIT_MS = 400;

function RangeControl({ spec, draft, onApply }: { spec: RangeSpec; draft: string; onApply(next: string): void }) {
  // `energy:7`, `energy:8+` and `bpm:150-` show what they filter, not «όλα».
  const current = rangeBounds(draft, spec);
  const clamp = (n: number) => Math.min(spec.max, Math.max(spec.min, n));
  const lo = current ? clamp(current[0]) : spec.min;
  const hi = current ? clamp(current[1]) : spec.max;
  const [value, setValue] = useState<[number, number]>([lo, hi]);
  useEffect(() => setValue([lo, hi]), [lo, hi]);
  const keyboard = useRef(false);
  const pendingCommit = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(pendingCommit.current), []);

  return (
    <div className="px-1 pb-1">
      <div className="mb-2 flex justify-end font-mono text-2xs tabular-nums text-cm-muted">
        {value[0] === spec.min && value[1] === spec.max ? "όλα" : `${value[0]}–${value[1]}`}
      </div>
      <Slider
        min={spec.min}
        max={spec.max}
        step={1}
        minStepsBetweenThumbs={0}
        value={value}
        thumbLabels={spec.thumbLabels}
        onKeyDown={() => { keyboard.current = true; }}
        onPointerDown={() => { keyboard.current = false; }}
        onValueChange={next => setValue([next[0], next[1]])}
        onValueCommit={([a, b]) => {
          // The full range is no filter, so it writes no token.
          const range: [number, number] | null = a <= spec.min && b >= spec.max ? null : [a, b];
          const apply = () => onApply(writeRange(draft, spec.field, range));
          clearTimeout(pendingCommit.current);
          if (keyboard.current) pendingCommit.current = setTimeout(apply, KEYBOARD_COMMIT_MS);
          else apply();
        }}
      />
    </div>
  );
}

/** The tags the «Ετικέτες» section lists: a vocabulary's values have their own sections below it, so they are left out. */
export function plainTags(tags: readonly Tag[], facets: readonly Facet[]): Tag[] {
  const keys = new Set(facets.map(facet => facet.key));
  return tags.filter(tag => !tag.category || !keys.has(tag.category));
}

/** A tag chip in the panel adds its tag to the query, or removes it when the query holds it; nothing else changes. */
export function toggleTagTerm(draft: string, tagQuery: string): string {
  return toggleTerms(draft, [tagQuery], []);
}

/** The «Ετικέτες» section: the chips of the Library's «Ετικέτες» drawer, toggling their tag in the query. */
function TagValues({ tags, loading, draft, mode, onMode, onApply }: {
  tags: readonly Tag[]; loading: boolean; draft: string; mode: TagPick; onMode(mode: TagPick): void; onApply(next: string): void;
}) {
  if (loading) return <p role="status" className="px-1 text-xs text-cm-faint">Φόρτωση ετικετών…</p>;
  if (tags.length === 0) return <p className="px-1 text-xs text-cm-faint">Δεν υπάρχουν ετικέτες ακόμη.</p>;
  // «Μόνο αυτή» is the old «Ετικέτες» drawer's way: a tag becomes the whole search, and a second press clears it.
  const only = mode === "only";
  return (
    <div className="px-1 pb-1">
      <ChoiceSwitch size="xs" value={mode} onChange={next => { if (next) onMode(next as TagPick); }} ariaLabel="Πάτημα σε ετικέτα"
        className="mb-2" options={[
          { value: "add", label: "Προσθήκη στην αναζήτηση" },
          { value: "only", label: "Μόνο αυτή" },
        ]} />
      <TagCloudBody bare tags={[...tags]} loading={false}
        isActive={q => (only ? draft.trim() === q.trim() : termsActive(draft, [q]))}
        onPick={q => onApply(only ? (draft.trim() === q.trim() ? "" : q) : toggleTagTerm(draft, q))} />
    </div>
  );
}

type TagPick = Prefs["libraryTagPick"];
/** The sections folded when «Φίλτρα» opens (the owner, 2026-12-12): BPM, «Φωνή · Ρίσκο», «Ετικέτες». */
export const DEFAULT_FOLDED: readonly string[] = ["bpm", "voice", TAGS_SECTION];

/** The panel body, without data fetching (rendered directly by tests). */
export function FacetFilterView({ facets, counts, draft, profile, collapsed, onToggleSection, onApply, tags = [], tagsLoading = false, tagPick = "add", onTagPick = () => {} }: {
  facets: readonly Facet[];
  counts: Record<string, number> | null;
  draft: string;
  profile: LibraryProfile;
  collapsed: readonly string[];
  onToggleSection(id: string): void;
  onApply(next: string): void;
  /** Every tag (the drawer's list); the vocabularies' values are dropped here. */
  tags?: readonly Tag[];
  tagsLoading?: boolean;
  tagPick?: TagPick;
  onTagPick?(mode: TagPick): void;
}) {
  const specs = rangeSpecs(profile);
  const shownTags = plainTags(tags, facets);
  const tagQueries = shownTags.map(tagQuery);
  const dj = profile === "dj";
  const clearable = hasPanelTokens(draft, facets, specs, tagQueries) || (dj && hasTasteTokens(draft));
  const section = (id: string, title: string, body: ReactNode) => (
    <Section key={id} id={id} title={title} open={!collapsed.includes(id)} onToggle={() => onToggleSection(id)}>{body}</Section>
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="panel-head-edge flex shrink-0 justify-end border-b-0 px-3 pt-2 pb-1.5 shadow-none">
        {/* aria-disabled, not `disabled`: clearing empties the panel, and a natively disabled button would drop focus. */}
        <button
          type="button"
          aria-disabled={!clearable || undefined}
          onClick={() => {
            if (!clearable) return;
            const cleared = clearPanelTokens(draft, facets, specs, tagQueries);
            onApply(dj ? clearTasteTokens(cleared) : cleared);
          }}
          className="min-h-6 cursor-pointer rounded px-1.5 py-0.5 text-2xs text-cm-cyan transition-[background-color,opacity] duration-150 hover:bg-cm-cyan/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cm-cyan/60 aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:bg-transparent"
        >
          Καθαρισμός φίλτρων
        </button>
      </div>
      <div className="scroll-fade-y min-h-0 flex-1 space-y-2 cm-no-scrollbar overflow-y-auto overscroll-contain px-3 pt-1 pb-[calc(0.75rem+var(--cm-dock-clearance,0px))]">
        {specs.map(spec => (
          <Section key={spec.field} id={spec.field} title={spec.label}
            open={!collapsed.includes(spec.field)} onToggle={() => onToggleSection(spec.field)}>
            <RangeControl spec={spec} draft={draft} onApply={onApply} />
          </Section>
        ))}
        {/* The taste profile's controls as where a track is rated, here as filters; then the key wheel (both profiles). */}
        {dj && section("status", "Κατάσταση", <StatusFilter draft={draft} onApply={onApply} />)}
        {dj && section("energy", "Ενέργεια", <BandFilter scale="energy" label="Ενέργεια" draft={draft} onApply={onApply} />)}
        {dj && section("darkness", "Σκοτεινότητα", <BandFilter scale="darkness" label="Σκοτεινότητα" draft={draft} onApply={onApply} />)}
        {dj && section("melody", "Μελωδία", <BandFilter scale="melody" label="Μελωδία" draft={draft} onApply={onApply} />)}
        {dj && section("role", "Ρόλος στο set", <RoleFilter draft={draft} onApply={onApply} />)}
        {dj && section("voice", `Φωνή · ${FLOOR_RISK_LABEL}`, <VoiceRiskFilter draft={draft} onApply={onApply} />)}
        {section("key", "Key", <KeyFilter draft={draft} onApply={onApply} />)}
        <Section id="tags" title="Ετικέτες" open={!collapsed.includes(TAGS_SECTION)} onToggle={() => onToggleSection(TAGS_SECTION)}>
          <TagValues tags={shownTags} loading={tagsLoading} draft={draft} mode={tagPick} onMode={onTagPick} onApply={onApply} />
        </Section>
        {facets.length === 0 && <p className="px-1 py-2 text-xs text-cm-faint">Δεν υπάρχουν λεξιλόγια ακόμη.</p>}
        {facets.map(facet => (
          <Section key={facet.id} id={`v${facet.id}`} title={facet.label}
            open={!collapsed.includes(facet.key)} onToggle={() => onToggleSection(facet.key)}>
            <FacetValues facet={facet} counts={counts} draft={draft} onApply={onApply} />
          </Section>
        ))}
      </div>
    </div>
  );
}

/**
 * The «Φίλτρα» tab of the Library side panel. The text query stays the single source of truth: every
 * click rebuilds it from the draft input and applies it. Counts follow the applied query while the tab shows.
 */
export function FacetFilterPanel({ active, draft, applied, onApply }: {
  active: boolean;
  draft: string;
  applied: string;
  onApply(next: string): void;
}) {
  const { facets } = useFacets();
  const { tags, loading: tagsLoading } = useTagList(active);
  const [profile] = usePref("libraryProfile");
  const [tagPickPref, setTagPick] = usePref("libraryTagPick");
  // «Φίλτρα» opens with the same sections folded each time (the owner, 2026-12-12), so a fold is kept only while it shows.
  const [collapsed, setCollapsed] = useState<readonly string[]>(DEFAULT_FOLDED);
  useEffect(() => { if (active) setCollapsed(DEFAULT_FOLDED); }, [active]);
  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  const loader = useMemo(
    () => createLatestLoader((q: string) => api.facetCounts(q), result => setCounts(result.counts), () => setCounts(null)),
    [],
  );

  // While the tab shows: refetch on an applied-query change and after every vocabulary or bulk write
  // (FACETS_CHANGED); under a `bpm:` filter also after a BPM change or a finished analysis.
  useEffect(() => {
    if (!active) return;
    loader.load(applied);
    const onChange = () => loader.load(applied);
    const bpmEvents = queryHasBpmFilter(applied) ? [BPM_UPDATED, ANALYSIS_FINISHED] : [];
    for (const name of [FACETS_CHANGED, ...bpmEvents]) window.addEventListener(name, onChange);
    return () => {
      for (const name of [FACETS_CHANGED, ...bpmEvents]) window.removeEventListener(name, onChange);
      loader.cancel();
    };
  }, [loader, applied, active]);

  function toggleSection(id: string) {
    setCollapsed(current => (current.includes(id) ? current.filter(c => c !== id) : [...current, id]));
  }

  return (
    <FacetFilterView
      facets={facets}
      counts={counts}
      draft={draft}
      profile={profile}
      collapsed={collapsed}
      onToggleSection={toggleSection}
      onApply={onApply}
      tags={tags}
      tagsLoading={tagsLoading}
      tagPick={tagPickPref === "only" ? "only" : "add"}
      onTagPick={setTagPick}
    />
  );
}
