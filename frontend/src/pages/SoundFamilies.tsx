import { useMemo } from "react";
import { SettingsLink } from "../components/SettingsLink";
import { ViewHead } from "../components/library/ViewHead";
import { GlassPanel } from "../components/ui/GlassPanel";
import { EmptyState } from "../components/ui/EmptyState";
import { LoadingLine } from "../components/ui/LoadingLine";
import { Button, buttonVariants } from "../components/ui/button";
import { Tip } from "../components/ui/tooltip";
import { cn } from "../lib/cn";
import { usePref } from "../lib/prefs";
import { ArrowRight, Clusters, RefreshCw, TriangleAlert, SUBSTYLE_ICON, substyleColor } from "../lib/icons";
import { valueLabel } from "../lib/labels";
import { LIMIT_NOTE, narrowQuery, queryHasLimit, type LibraryViewProps } from "../lib/libraryViews";
import {
  TRAIT_WORDS, countAmong, familyEnergy, familyToken, namesOf, useSoundFamilies,
  type SoundFamiliesResult, type SoundFamily,
} from "../lib/soundFamilies";

const fmt = (n: number) => n.toLocaleString("el-GR");
const pct = (share: number) => `${Math.round(share * 100)}%`;
const tracksWord = (n: number) => (n === 1 ? "track" : "tracks");

/** The sub-genre mix of a family: one bar in the sub-genres' colours, then the three largest with their glyphs. */
export function SubstyleMix({ family }: { family: Pick<SoundFamily, "substyles" | "substyle_known"> }) {
  const known = family.substyle_known;
  const listed = family.substyles.reduce((sum, s) => sum + s.share, 0);
  if (!family.substyles.length) return <p className="text-xs text-cm-faint">Χωρίς υποείδος στα κομμάτια της.</p>;
  return (
    <div data-substyle-mix>
      <div className="flex h-1.5 overflow-hidden rounded-full bg-cm-contrast/10" aria-hidden="true">
        {family.substyles.map(s => <span key={s.key} style={{ width: pct(s.share), backgroundColor: substyleColor(s.key) }} />)}
        {known - listed > 0.005 && <span className="bg-cm-contrast/30" style={{ width: pct(known - listed) }} />}
      </div>
      <ul className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-cm-muted">
        {family.substyles.slice(0, 3).map(s => {
          const Mark = SUBSTYLE_ICON[s.key];
          return (
            <li key={s.key} className="inline-flex items-center gap-1">
              {Mark && <span className="inline-flex shrink-0" style={{ color: substyleColor(s.key) }}><Mark aria-hidden="true" color="inherit" className="size-3.5" /></span>}
              <span className="text-cm-text">{valueLabel(s.key)}</span>
              <span className="tabular-nums">{pct(s.share)}</span>
            </li>
          );
        })}
        {known < 0.995 && <li className="tabular-nums text-cm-faint">χωρίς υποείδος {pct(1 - known)}</li>}
      </ul>
    </div>
  );
}

export function FamilyTile({ family, name, among, scoped, showEnergy = true, onShow, onOpenTrack }: {
  family: SoundFamily;
  name: string;
  /** How many of its tracks the Library's search shows (only with a search). */
  among: number | null;
  scoped: boolean;
  /** The DJ profile's energy band (therapy rates another scale). */
  showEnergy?: boolean;
  onShow: () => void;
  onOpenTrack: (id: number) => void;
}) {
  const energy = showEnergy ? familyEnergy(family) : null;
  const shown = among ?? family.count;
  return (
    <GlassPanel data-family={family.id} className={cn("flex min-w-0 flex-col p-4", scoped && among === 0 && "opacity-60")}>
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="min-w-0 text-ui leading-5 font-semibold text-pretty text-cm-text">{name}</h2>
        <span className="shrink-0 font-mono text-xs tabular-nums text-cm-faint">#{family.id}</span>
      </div>
      <p className="mt-1 text-xs leading-5 text-cm-muted">
        <span className="tabular-nums text-cm-text">{fmt(family.count)}</span> {family.count === 1 ? "κομμάτι" : "κομμάτια"}
        {scoped && among !== null && <> · <span className="tabular-nums text-cm-text">{fmt(among)}</span> στην αναζήτηση</>}
        {family.bpm_median !== null && <> · διάμεσο <span className="tabular-nums text-cm-text">{Math.round(family.bpm_median)}</span> BPM</>}
        {energy && <> · ενέργεια <span className="text-cm-text">{energy}</span></>}
      </p>
      {family.traits.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {family.traits.map(code => TRAIT_WORDS[code] && (
            <Tip key={code} text={TRAIT_WORDS[code].tip}>
              <span data-trait={code} className="rounded-md border border-cm-violet/40 bg-cm-violet/10 px-1.5 text-xs leading-5 text-cm-violet">{TRAIT_WORDS[code].word}</span>
            </Tip>
          ))}
        </div>
      )}
      <div className="mt-3"><SubstyleMix family={family} /></div>
      {family.artists.length > 0 && (
        <p className="mt-2 truncate text-xs text-cm-muted">
          <span className="text-cm-faint">Συχνά: </span>
          {family.artists.map((a, i) => <span key={a.name}>{i > 0 && ", "}<span className="text-cm-text">{a.name}</span> <span className="tabular-nums">({a.count})</span></span>)}
        </p>
      )}
      {family.examples.length > 0 && (
        <>
          <h3 className="micro-caption mt-3 mb-1 text-cm-faint">Ακούγεται σαν</h3>
          <ul className="divide-y divide-cm-border rounded-lg border border-cm-border">
            {family.examples.map(ex => (
              <li key={ex.track_id}>
                <button type="button" onClick={() => onOpenTrack(ex.track_id)} title={[ex.artist, ex.title || ex.file_name].filter(Boolean).join(" — ")}
                  className="flex w-full min-w-0 items-baseline gap-2 px-2.5 py-1.5 text-left text-xs hover:bg-cm-contrast/5 focus-visible:outline-2 focus-visible:outline-cm-cyan">
                  <span className="min-w-0 flex-1 truncate"><span className="text-cm-text">{ex.title || ex.file_name || "χωρίς τίτλο"}</span>
                    {ex.artist && <span className="text-cm-muted"> · {ex.artist}</span>}</span>
                  {ex.bpm ? <span className="shrink-0 font-mono tabular-nums text-cm-faint">{Math.round(ex.bpm)}</span> : null}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="mt-auto pt-3">
        <Button size="sm" variant="outline" className="w-full" disabled={shown === 0} onClick={onShow}>
          Προβολή {fmt(shown)} {tracksWord(shown)} <ArrowRight aria-hidden="true" />
        </Button>
      </div>
    </GlassPanel>
  );
}

/** What the view says when there are no families to show; null when there are. */
export function familiesNotice(data: SoundFamiliesResult): { title: string; body: string } | null {
  if (data.families.length) return null;
  if (data.measured === 0) {
    return { title: "Ο ήχος των κομματιών δεν έχει μετρηθεί ακόμη",
      body: "Οι οικογένειες βγαίνουν από την ανάλυση ήχου. Τρέξε «BPM + Key · μόνο νέα» στις Ρυθμίσεις › «Ανάλυση»: μετρά τον ήχο κάθε κομματιού και μετά τα ομαδοποιεί." };
  }
  if (data.measured < data.min_tracks) {
    return { title: "Λίγα κομμάτια για οικογένειες",
      body: `Χρειάζονται τουλάχιστον ${fmt(data.min_tracks)} κομμάτια με μετρημένο ήχο· τώρα είναι ${fmt(data.measured)}.` };
  }
  return { title: "Οι οικογένειες δεν έχουν φτιαχτεί ακόμη",
    body: "Ο ήχος έχει μετρηθεί, αλλά τα κομμάτια δεν έχουν ομαδοποιηθεί. Τρέξε «BPM + Key · μόνο νέα» στις Ρυθμίσεις › «Ανάλυση»." };
}

export default function SoundFamilies({ query, rows, onQuery, onOpenTrack }: LibraryViewProps) {
  const { data, failed, reload } = useSoundFamilies();
  const scoped = query.trim() !== "";
  const rowIds = useMemo(() => new Set(rows.map(r => r.id)), [rows]);
  const names = useMemo(() => (data ? namesOf(data) : new Map<number, string>()), [data]);
  const [profile] = usePref("libraryProfile");
  const notice = data ? familiesNotice(data) : null;
  const waiting = data && data.families.length ? data.measured - data.assigned : 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col" aria-busy={!data && !failed}>
      <ViewHead
        className="mx-auto w-full max-w-7xl"
        title="Οικογένειες ήχου"
        count={data?.families.length ? `${fmt(data.families.length)} οικογένειες` : undefined}
        subtitle={<>
          Κομμάτια που ακούγονται παρόμοια (ηχόχρωμα, groove και tempo), από την ανάλυση ήχου. Το όνομα λέει τι έχουν κοινό: υποείδος, BPM και ένα χαρακτηριστικό του ήχου.
          {scoped && ` Ο αριθμός «στην αναζήτηση» μετρά όσα δείχνει τώρα η αναζήτηση.${queryHasLimit(query) ? ` ${LIMIT_NOTE}` : ""}`}
        </>}
        actions={
          <Button variant="outline" size="sm" aria-label="Ανανέωση δεδομένων" onClick={reload}>
            <RefreshCw aria-hidden="true" /><span>Ανανέωση</span>
          </Button>
        }
      />
      <div className="scroll-fade-y min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-7xl space-y-4 px-6 pt-5 pb-28">
          {failed && !data ? (
            <div role="alert">
              <EmptyState icon={TriangleAlert} title="Δεν φορτώθηκαν οι οικογένειες ήχου" action={<Button variant="outline" onClick={reload}>Δοκίμασε ξανά</Button>}>
                Δεν ήταν δυνατή η σύνδεση με τη συλλογή.
              </EmptyState>
            </div>
          ) : !data ? (
            <LoadingLine label="Φόρτωση οικογενειών ήχου…" />
          ) : notice ? (
            <EmptyState icon={Clusters} title={notice.title} action={
              <SettingsLink to="/settings?section=analysis" className={buttonVariants({ variant: "outline" })}>Άνοιγμα ρυθμίσεων</SettingsLink>
            }>{notice.body}</EmptyState>
          ) : (
            <>
              {failed && (
                <p role="alert" className="text-xs text-cm-rose">Η ανανέωση δεν έγινε· δείχνονται οι οικογένειες που φορτώθηκαν πριν.</p>
              )}
              {waiting > 0 && (
                <p data-families-waiting className="text-xs text-cm-muted">
                  {waiting === 1
                    ? "1 κομμάτι περιμένει οικογένεια: θα μπει στην επόμενη «BPM + Key · μόνο νέα»."
                    : `${fmt(waiting)} κομμάτια περιμένουν οικογένεια: θα μπουν στην επόμενη «BPM + Key · μόνο νέα».`}
                </p>
              )}
              <div className="grid items-stretch gap-3 @2xl/view:grid-cols-2 @6xl/view:grid-cols-3">
                {data.families.map(family => (
                  <FamilyTile key={family.id} family={family} name={names.get(family.id) ?? `Οικογένεια ${family.id}`}
                    among={scoped ? countAmong(family, rowIds) : null} scoped={scoped} showEnergy={profile === "dj"}
                    onShow={() => onQuery(narrowQuery(query, familyToken(family.id)))} onOpenTrack={onOpenTrack} />
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
