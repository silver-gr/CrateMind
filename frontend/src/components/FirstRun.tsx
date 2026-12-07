import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import { reanalysisDuration } from "../lib/analysisRun";
import { isDesktopRuntime, nativeAction, newLibraryRoot, stopMediaPlayback, type DesktopConfig } from "../lib/desktopRuntime";
import { apiMessage } from "../lib/facets";
import {
  analysingCount,
  closeFirstRun,
  FIRST_RUN_RANGE,
  firstRunRecord,
  firstRunView,
  firstScanLine,
  firstScanPhase,
  saveFirstFolders,
  scanAdded,
  startFirstScan,
} from "../lib/firstRun";
import { openFirstSteps } from "../lib/firstSteps";
import { Folder, ShieldCheck, Signpost } from "../lib/icons";
import { jobMark, jobPercentText } from "../lib/jobMark";
import { pollJob } from "../lib/jobPolling";
import { jobActive, refreshLibraryState, useLibraryState } from "../lib/libraryState";
import { usePref } from "../lib/prefs";
import { TEMPO_RANGE_LABELS, type DjRangeKey } from "../lib/tempoRanges";
import type { Job } from "../lib/types";
import { SettingsLink } from "./SettingsLink";
import { Button, buttonVariants } from "./ui/button";
import { ChoiceSwitch } from "./ui/ChoiceSwitch";
import { GlassPanel } from "./ui/GlassPanel";
import { LoadingLine } from "./ui/LoadingLine";
import { StatusMark } from "./ui/StatusMark";

/** The step's ranges, the proposed one first. Each line says which styles it suits and what it gets wrong. */
const RANGES: readonly { value: DjRangeKey; styles: string }[] = [
  { value: "mixed", styles: "House, techno, trance, drum & bass και τα περισσότερα είδη. Αν δεν είσαι σίγουρος, κράτα αυτό. Κάτω από 118 BPM το tempo διαβάζεται διπλό." },
  { value: "psy", styles: "Psytrance, full-on, forest και hi-tech. Ένα house κομμάτι στα 124 BPM θα διαβαζόταν 248." },
  { value: "slow", styles: "Downtempo, chill out, hip-hop και reggae. Ό,τι είναι πάνω από 125 BPM διαβάζεται στο μισό." },
];

const FILES_STAY = "Τα αρχεία σου μένουν στη θέση τους: το CrateMind δεν τα μετακινεί, δεν τα σβήνει και δεν αλλάζει τα tags τους.";

function Shell({ title, lead, children }: { title: string; lead?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex h-full items-center justify-center overflow-auto p-6">
      <GlassPanel strong className="w-full max-w-2xl space-y-5 p-6">
        <div>
          <h1 className="text-xl font-semibold text-balance text-cm-text">{title}</h1>
          {lead && <p className="mt-1 text-sm leading-relaxed text-pretty text-cm-muted">{lead}</p>}
        </div>
        {children}
      </GlassPanel>
    </div>
  );
}

function Actions({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center justify-end gap-2 pt-1">{children}</div>;
}

/** Desktop, empty library: the folder, the BPM range, and what happens next. Nothing is saved before «Έναρξη σάρωσης». */
export function ChooseFolder() {
  const [profile] = usePref("libraryProfile");
  const dj = profile === "dj";
  const [config, setConfig] = useState<DesktopConfig | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [range, setRange] = useState<DjRangeKey>(FIRST_RUN_RANGE);
  const [busy, setBusy] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    api.desktopConfig().then(value => { if (active) setConfig(value); })
      .catch(reason => { if (active) setError(apiMessage(reason)); });
    return () => { active = false; };
  }, []);

  async function pick() {
    setBusy(true); setError("");
    try {
      const selected = await nativeAction<string[]>("pick_library_roots");
      if (!selected.canceled && selected.value?.length) setPicked(selected.value);
    } catch (reason) { setError(apiMessage(reason)); }
    finally { setBusy(false); }
  }

  // Saving the folder restarts the app (lib/firstRun.ts says why), so the scan is asked for first, in the
  // preferences that survive the restart: the new page starts it with no other click.
  async function begin() {
    if (!config || picked.length === 0) return;
    setBusy(true); setError("");
    try {
      await saveFirstFolders([...config.library_roots, ...picked.map(newLibraryRoot)], dj ? range : undefined, stopMediaPlayback);
      setRestarting(true);
    } catch (reason) {
      setError(apiMessage(reason));
      setBusy(false);
    }
  }

  const off = busy || restarting;
  return (
    <Shell title="Πρόσθεσε τη μουσική σου" lead={<>Δείξε στο CrateMind τον φάκελο με τη μουσική σου. {FILES_STAY}</>}>
      <section className="space-y-2">
        <h2 className="micro-label text-cm-faint">1 · Φάκελος μουσικής</h2>
        {picked.length > 0 && (
          <ul className="divide-y divide-cm-border rounded-lg border border-cm-border">
            {picked.map(path => <li key={path} className="break-all px-3 py-2 font-mono text-xs text-cm-text">{path}</li>)}
          </ul>
        )}
        <Button variant={picked.length > 0 ? "outline" : "soft"} size="sm" disabled={!config || off} onClick={() => void pick()}>
          <Folder />
          {picked.length > 0 ? "Αλλαγή φακέλου…" : "Επιλογή φακέλου…"}
        </Button>
      </section>

      {dj && (
        <section className="space-y-2">
          <h2 className="micro-label text-cm-faint">2 · Εύρος BPM</h2>
          <p className="text-xs leading-relaxed text-cm-muted">
            Όταν ένα κομμάτι δεν έχει BPM γραμμένο στα tags του, το CrateMind το μετράει μέσα σε αυτό το εύρος.
            Το αλλάζεις όποτε θέλεις από Ρυθμίσεις › «Συλλογή».
          </p>
          <ChoiceSwitch
            ariaLabel="Εύρος BPM για τον φάκελο"
            value={range}
            onChange={setRange}
            disabled={off}
            options={RANGES.map(item => ({ value: item.value, label: TEMPO_RANGE_LABELS[item.value] }))}
          />
          <p className="text-xs leading-relaxed text-cm-text">{RANGES.find(item => item.value === range)?.styles}</p>
        </section>
      )}

      <section className="space-y-2">
        <h2 className="micro-label text-cm-faint">{dj ? "3" : "2"} · Τι θα γίνει</h2>
        <p className="text-xs leading-relaxed text-cm-muted">
          Με το «Έναρξη σάρωσης» το CrateMind κλείνει για λίγα δευτερόλεπτα και ξανανοίγει με τον φάκελό σου. Η σάρωση
          ξεκινά μόνη της και μετά ακολουθεί η ανάλυση (BPM, key, beatgrid), που σε μεγάλη συλλογή κρατά ώρες. Στο
          μεταξύ μπορείς ήδη να βλέπεις και να ακούς τα κομμάτια σου.
        </p>
      </section>

      {error && <p role="alert" className="text-sm text-cm-rose">{error}</p>}
      {restarting && <p role="status" className="text-sm text-cm-cyan">Το CrateMind ξανανοίγει με τον φάκελό σου…</p>}
      <Actions>
        <p className="mr-auto max-w-xs text-xs leading-relaxed text-cm-faint">
          Με το «Αργότερα» το βρίσκεις ξανά από τον Πίνακα και τα Αρχεία, όσο η συλλογή σου είναι άδεια.
        </p>
        <Button variant="ghost" size="sm" disabled={off} onClick={() => closeFirstRun(true)}>Αργότερα</Button>
        <Button size="sm" disabled={!config || picked.length === 0 || off} onClick={() => void begin()}>Έναρξη σάρωσης</Button>
      </Actions>
    </Shell>
  );
}

/** The web development runner has no folder picker: its folders come from the backend's environment. */
export function WebHint() {
  return (
    <Shell title="Πρόσθεσε τη μουσική σου" lead="Αυτή είναι η έκδοση ανάπτυξης (web). Εδώ οι φάκελοι μουσικής ορίζονται στο περιβάλλον του backend, όχι μέσα από την εφαρμογή.">
      <ol className="list-decimal space-y-1.5 pl-5 text-sm leading-relaxed text-cm-text">
        <li>Γράψε τη διαδρομή του φακέλου στο <code className="rounded bg-cm-contrast/5 px-1 font-mono text-xs">CRATEMIND_LIBRARY_ROOTS</code>, στο <code className="rounded bg-cm-contrast/5 px-1 font-mono text-xs">backend/.env</code>.</li>
        <li>Ξεκίνα ξανά το backend.</li>
        <li>Τρέξε τη σάρωση από Ρυθμίσεις › «Συλλογή».</li>
      </ol>
      <p className="text-xs leading-relaxed text-cm-muted">Στην εφαρμογή για υπολογιστή διαλέγεις τον φάκελο από αυτή την οθόνη. {FILES_STAY}</p>
      <Actions>
        <Button variant="ghost" size="sm" onClick={() => closeFirstRun(true)}>Κλείσιμο</Button>
        <SettingsLink to="/settings?section=folders" className={buttonVariants({ variant: "outline", size: "sm" })}>Άνοιγμα ρυθμίσεων</SettingsLink>
      </Actions>
    </Shell>
  );
}

function Unplugged() {
  return (
    <Shell title="Ο φάκελος μουσικής δεν είναι συνδεδεμένος" lead="Το CrateMind ξέρει τον φάκελό σου, αλλά δεν τον βρίσκει αυτή τη στιγμή. Αν είναι σε εξωτερικό δίσκο, σύνδεσέ τον και δοκίμασε ξανά.">
      <Actions>
        <Button variant="ghost" size="sm" onClick={() => closeFirstRun()}>Κλείσιμο</Button>
        <SettingsLink to="/settings?section=folders" className={buttonVariants({ variant: "outline", size: "sm" })}>Φάκελοι μουσικής</SettingsLink>
        <Button size="sm" onClick={() => void refreshLibraryState()}>Έλεγχος ξανά</Button>
      </Actions>
    </Shell>
  );
}

/**
 * The scan: started here (after the restart, or from «Σάρωση τώρα»), followed to its end, with what happens next in
 * plain words. `autoStart` starts it with no click. `running` is a scan that was already under way when the step opened.
 */
export function ScanProgress({ autoStart, running }: { autoStart: boolean; running: Job | null }) {
  const navigate = useNavigate();
  const [job, setJob] = useState<Job | null>(running);
  // Decided once, when the panel opens: a scan that already runs is followed, never started a second time.
  const [auto] = useState(autoStart && !running);
  const [starting, setStarting] = useState(auto);
  const [error, setError] = useState("");

  const start = useCallback(() => {
    setStarting(true); setError("");
    startFirstScan().then(setJob, reason => setError(apiMessage(reason))).finally(() => setStarting(false));
  }, []);
  useEffect(() => { if (auto) start(); }, [auto, start]);

  const jobId = job?.id;
  useEffect(() => {
    if (jobId === undefined) return undefined;
    const controller = new AbortController();
    void pollJob({ jobId, signal: controller.signal, read: api.scanStatus, onJob: setJob, onConnection: () => {} });
    return () => controller.abort();
  }, [jobId]);

  // The number of tracks to analyse shows in the job only for a moment: keep it once seen, for the estimate.
  const [toAnalyse, setToAnalyse] = useState<number | null>(null);
  const seen = analysingCount(job);
  useEffect(() => { if (seen !== null) setToAnalyse(seen); }, [seen]);

  const phase = job ? firstScanPhase(job) : null;
  const added = job ? scanAdded(job) : null;
  const percent = job && phase === "analysing" ? jobPercentText(job) : null;
  const mark = job ? jobMark(job) : null;
  const title = error ? "Η σάρωση δεν ξεκίνησε"
    : !job ? (starting ? "Η σάρωση ξεκινά…" : "Ο φάκελός σου είναι έτοιμος για σάρωση")
    : phase === "failed" ? "Η σάρωση σταμάτησε"
    : phase === "done" ? (added === 0 ? "Η σάρωση δεν βρήκε κομμάτια" : "Η σάρωση και η ανάλυση τελείωσαν")
    : phase === "analysing" ? "Η ανάλυση τρέχει" : "Η σάρωση τρέχει";

  return (
    <Shell title={title}>
      <div role="status" className="flex min-h-5 items-center gap-2 text-sm text-cm-text">
        {error ? <span className="text-cm-rose">{error}</span>
          : job && mark ? <>
            {/* The words beside the ring say the state, so the ring is decoration (srText ""). */}
            <StatusMark status={mark.status} progress={phase === "analysing" ? mark.progress : null} srText="" size={16} />
            <span className="min-w-0 break-words">{firstScanLine(job)}{percent ? ` · ${percent}` : ""}</span>
          </>
          : starting ? <><StatusMark status="pending" srText="" size={16} /><span>Ετοιμάζεται…</span></>
          : null}
      </div>

      {phase === "done" && added === 0 ? (
        <p className="text-sm leading-relaxed text-cm-muted">
          Ο φάκελος δεν έχει αρχεία ήχου που διαβάζει το CrateMind, ή δεν είναι ο φάκελος που ήθελες. Δες τον στις{" "}
          <SettingsLink to="/settings?section=folders" className="text-cm-cyan hover:underline">Ρυθμίσεις › «Συλλογή»</SettingsLink>.
        </p>
      ) : phase === "done" ? (
        <p className="text-sm leading-relaxed text-cm-muted">
          Τα κομμάτια σου είναι στα Αρχεία. Η γραμμή παραπάνω λέει πόσα προστέθηκαν και πόσα αναλύθηκαν. Τα αρχεία ήχου δεν άλλαξαν.
        </p>
      ) : phase === "failed" ? (
        <p className="text-sm leading-relaxed text-cm-muted">
          Όσα κομμάτια βρέθηκαν ως εκεί μένουν στη συλλογή. Τρέξε ξανά τη σάρωση από{" "}
          <SettingsLink to="/settings?section=scan" className="text-cm-cyan hover:underline">Ρυθμίσεις › «Συλλογή»</SettingsLink>.
        </p>
      ) : <>
        <ol className="space-y-3 text-sm leading-relaxed text-cm-text">
          <li>
            <span className="font-semibold">Πρώτα η σάρωση.</span>{" "}
            <span className="text-cm-muted">Το CrateMind βρίσκει τα κομμάτια του φακέλου και διαβάζει τα tags τους. Είναι το γρήγορο μέρος.</span>
          </li>
          <li>
            <span className="font-semibold">Μετά η ανάλυση.</span>{" "}
            <span className="text-cm-muted">
              Μετράει BPM, key, beatgrid, δομή και ένταση για κάθε κομμάτι. Σε μεγάλη συλλογή κρατά ώρες.
              {toAnalyse !== null && toAnalyse > 0 ? ` Για τα ${toAnalyse.toLocaleString("el-GR")} κομμάτια σου: ${reanalysisDuration(toAnalyse)} (εκτίμηση).` : ""}
            </span>
          </li>
          <li>
            <span className="font-semibold">Δεν χρειάζεται να περιμένεις.</span>{" "}
            <span className="text-cm-muted">
              Τα κομμάτια εμφανίζονται στα Αρχεία όσο προχωρά η σάρωση: μπορείς ήδη να τα δεις, να τα ακούσεις και να τα
              χαρακτηρίσεις. Το BPM και το key τους συμπληρώνονται όσο προχωρά η ανάλυση.
            </span>
          </li>
        </ol>
        <p className="text-xs leading-relaxed text-cm-muted">
          Άφησε το CrateMind ανοιχτό μέχρι να τελειώσει. Αν το κλείσεις νωρίτερα, όσα κομμάτια βρέθηκαν μένουν στη
          συλλογή: τα υπόλοιπα του φακέλου μπαίνουν με το «Έλεγχος αλλαγών» στις{" "}
          <SettingsLink to="/settings?section=scan" className="text-cm-cyan hover:underline">Ρυθμίσεις › «Συλλογή»</SettingsLink>{" "}
          και η ανάλυση συνεχίζεται από Ρυθμίσεις › «Ανάλυση» › «BPM + Key · μόνο νέα». Την πρόοδο τη βλέπεις και στις{" "}
          <SettingsLink to="/settings?section=status" className="text-cm-cyan hover:underline">Ρυθμίσεις › «Σύστημα»</SettingsLink>.
        </p>
        <p className="flex items-center gap-1.5 text-xs text-cm-muted">
          <ShieldCheck aria-hidden className="size-3.5 shrink-0 text-cm-chartreuse" />
          Τα αρχεία ήχου δεν τροποποιούνται.
        </p>
      </>}

      <Actions>
        {error ? <>
          <Button variant="ghost" size="sm" onClick={() => closeFirstRun(true)}>Αργότερα</Button>
          <SettingsLink to="/settings?section=folders" className={buttonVariants({ variant: "outline", size: "sm" })}>Φάκελοι μουσικής</SettingsLink>
          <Button size="sm" disabled={starting} onClick={start}>Δοκίμασε ξανά</Button>
        </> : !job && !starting ? <>
          <Button variant="ghost" size="sm" onClick={() => closeFirstRun(true)}>Αργότερα</Button>
          <Button size="sm" onClick={start}>Έναρξη σάρωσης</Button>
        </> : <>
          <Button variant="ghost" size="sm" onClick={() => closeFirstRun(true)}>Κλείσιμο</Button>
          {/* What to do next, in the guide's window over this step; the step stays as it is behind it. */}
          <Button variant="outline" size="sm" onClick={openFirstSteps}><Signpost />Πρώτα βήματα</Button>
          <Button size="sm" disabled={!job} onClick={() => { closeFirstRun(true); navigate("/library"); }}>Άνοιγμα των Αρχείων</Button>
        </>}
      </Actions>
    </Shell>
  );
}

/**
 * The step between the first-launch question and the user's music. It shows in the pages' place (App.tsx) while
 * lib/firstRun.ts says it is open: by itself after the question, and again from any page that is empty because the
 * library is. A library that has tracks closes it at once, so an existing library never sees it.
 */
export function FirstRun() {
  const desktop = isDesktopRuntime();
  const library = useLibraryState();
  // The stage as it was when the step opened: «scan» means start one now. (Arming the scan just before the restart
  // must not switch this page to the scan's panel, so the stage is not followed live.)
  const [autoStart] = useState(() => firstRunRecord()?.stage === "scan");
  // A scan that was asked for starts only on a fresh read of the library: a library that has tracks by now closes
  // the step instead (a leftover stage), and a scan that already runs is followed.
  const [fresh, setFresh] = useState(!autoStart);
  useEffect(() => { if (autoStart) void refreshLibraryState().then(() => setFresh(true)); }, [autoStart]);
  const [scanning, setScanning] = useState(false);
  const view = firstRunView(scanning, fresh ? library : undefined, desktop);

  useEffect(() => { if (view === "scan") setScanning(true); }, [view]);
  useEffect(() => { if (view === "none") closeFirstRun(true); }, [view]);

  // Going to another page (the sidebar, the command palette) leaves the step for now; it is back at the next launch
  // while the library is still empty, unless «Αργότερα» was pressed.
  const location = useLocation();
  const opened = useRef(location.key);
  useEffect(() => { if (location.key !== opened.current) closeFirstRun(); }, [location.key]);

  switch (view) {
    case "loading": return <LoadingLine label="Έλεγχος συλλογής…" className="h-full" />;
    case "failed":
      return (
        <Shell title="Δεν ήταν δυνατή η ανάγνωση της συλλογής" lead="Το CrateMind δεν πήρε απάντηση για τους φακέλους και τα κομμάτια σου, οπότε δεν ξέρει αν η συλλογή είναι άδεια.">
          <Actions>
            <Button variant="ghost" size="sm" onClick={() => closeFirstRun()}>Κλείσιμο</Button>
            <Button size="sm" onClick={() => void refreshLibraryState()}>Δοκίμασε ξανά</Button>
          </Actions>
        </Shell>
      );
    case "choose": return <ChooseFolder />;
    case "web": return <WebHint />;
    case "unplugged": return <Unplugged />;
    case "scan": return <ScanProgress autoStart={autoStart} running={jobActive(library?.job) ? library!.job : null} />;
    case "none": return null;
  }
}
