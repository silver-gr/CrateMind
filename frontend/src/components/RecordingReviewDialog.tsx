import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { toast } from "sonner";
import { Dialog as DialogPrimitive } from "radix-ui";
import { Dialog, DialogContent } from "./ui/dialog";
import { Button } from "./ui/button";
import { ChoiceSwitch } from "./ui/ChoiceSwitch";
import { LoadingLine } from "./ui/LoadingLine";
import { StatusMark, type StatusMarkStatus } from "./ui/StatusMark";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { api } from "../lib/api";
import { cn } from "../lib/cn";
import { RecordingReport, StopSquare } from "../lib/icons";
import { panelDate } from "../lib/mixDebrief";
import {
  AAC_NOTE, axisLabel, bands, bySize, chartScale, curvePath, inFilter, isFlag, KIND_LABEL, kindTone, lengthText, momentDetail,
  momentTitle, momentTracks, peaksCutNote, playsAt, shareText, signed, stamp, startNote, timeTicks, unjudged, valueAt, verdict, worstLabel,
  type MomentFilter, type RecordingReview, type RecordingReviewFile, type RecordingReviewJob, type ReviewMoment,
} from "../lib/recordingReview";

const POLL_MS = 1000;
const POLL_FAILURES_MAX = 10;
const IDLE: RecordingReviewJob = { state: "idle", file: null, progress: 0, error: null };

const CHART_W = 1000;
const CURVE_H = 150;
const LANE_H = 18;
const LANE_GAP = 4;
const LANES_TOP = CURVE_H + 10;
const CHART_H = LANES_TOP + LANE_H * 2 + LANE_GAP;
const CHART_PX = 224; // the drawn height (h-56): the words over the chart stand on whole pixels of it
const px = (y: number) => Math.round((y / CHART_H) * CHART_PX);

const TONE_TEXT = { rose: "text-cm-rose", amber: "text-cm-amber", muted: "text-cm-muted" } as const;
const TONE_STROKE = { rose: "var(--cm-rose)", amber: "var(--cm-amber)", muted: "var(--cm-faint)" } as const;

const FILTERS = [
  { value: "all", label: "Όλα" },
  { value: "transitions", label: "Μεταβάσεις" },
  { value: "silences", label: "Σιωπές" },
  { value: "peaks", label: "Κορυφές" },
] as const;

function markOf(job: RecordingReviewJob): StatusMarkStatus {
  switch (job.state) {
    case "running": return "running";
    case "done": return "done";
    case "failed": return "failed";
    case "stopped": return "cancelled";
    default: return "pending";
  }
}

function fileLabel(file: RecordingReviewFile): string {
  const when = file.started_at ? panelDate(Date.parse(file.started_at)) : file.file;
  const length = file.seconds != null ? ` · ${stamp(file.seconds)}` : "";
  return `${when}${length} · ${file.audio === "aac" ? "AAC" : "WAV"}`;
}

/** One word as the line breaker sees it, so a band shows the whole name or, wrapped out of sight, none of it. */
const oneWord = (label: string) => label.replace(/\s/g, "\u00a0").replace(/[-–—/]/g, "$&\u2060");

/** The loudness curve over time, the tracks as bands (deck A above, deck B below), the flagged moments as marks. */
export function ReviewChart({ review, onPick }: { review: RecordingReview; onPick?: (moment: ReviewMoment) => void }) {
  const { seconds, curve, curve_step_s: step } = review;
  const scale = useMemo(() => chartScale(curve), [curve]);
  const path = useMemo(() => curvePath(curve, step, seconds, CHART_W, CURVE_H, scale), [curve, step, seconds, scale]);
  const lanes = useMemo(() => bands(review.plays, seconds), [review.plays, seconds]);
  const x = (t: number) => (Math.max(0, Math.min(seconds, t)) / seconds) * CHART_W;
  const y = (v: number) => ((scale.top - Math.max(scale.bottom, Math.min(scale.top, v))) / (scale.top - scale.bottom)) * CURVE_H;
  const levels = [scale.top, scale.top - 10, scale.top - 20, scale.bottom];
  const [hover, setHover] = useState<number | null>(null);
  const svg = useRef<SVGSVGElement>(null);

  function track(event: ReactPointerEvent<SVGSVGElement>) {
    const box = svg.current?.getBoundingClientRect();
    if (!box || box.width <= 0) return;
    setHover(Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)) * seconds);
  }

  const hoverValue = hover == null ? null : valueAt(curve, step, hover);
  const hoverPlays = hover == null ? [] : playsAt(review.plays, hover, seconds);
  const ranked = bySize(review.moments);
  const ceilingShade = review.moments.filter(m => m.kind === "pinned" || m.kind === "silence");
  return (
    <figure className="relative space-y-1" data-review-chart>
      <div className="flex">
        <div aria-hidden="true" className="relative h-56 w-10 shrink-0 text-2xs text-cm-faint">
          {levels.map(level => (
            <span key={level} className="absolute right-1.5 w-8 text-right tabular-nums" style={{ top: px(y(level)) - 8 }}>{axisLabel(level)}</span>
          ))}
        </div>
        <svg
          ref={svg}
          viewBox={`0 0 ${CHART_W} ${CHART_H}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={`Ένταση της εγγραφής ανά 3 δευτερόλεπτα, ${review.plays.length} κομμάτια, ${review.moments.filter(isFlag).length} σημεία για έλεγχο`}
          className="h-56 min-w-0 flex-1 touch-none overflow-visible"
          onPointerMove={track}
          onPointerLeave={() => setHover(null)}
        >
          {levels.map(level => (
            <line key={level} x1={0} x2={CHART_W} y1={y(level)} y2={y(level)} stroke="var(--cm-border)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
          ))}
          {ceilingShade.map(m => (
            <rect key={`${m.kind}-${m.start}`} x={x(m.start)} width={Math.max(1, x(m.end) - x(m.start))} y={0} height={CURVE_H}
              fill={m.kind === "pinned" ? "var(--cm-amber)" : "var(--cm-faint)"} opacity={m.kind === "pinned" ? 0.12 : 0.18} />
          ))}
          {review.integrated_lufs != null && (
            <line x1={0} x2={CHART_W} y1={y(review.integrated_lufs)} y2={y(review.integrated_lufs)} stroke="var(--cm-muted)"
              strokeWidth={1} strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
          )}
          <path d={path} fill="none" stroke="var(--cm-cyan)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          {lanes.map(({ play, from, to, lane }) => (
            <g key={play.play_id}>
              <rect x={x(from)} y={LANES_TOP + lane * (LANE_H + LANE_GAP)} width={Math.max(1, x(to) - x(from) - 2)} height={LANE_H} rx={4}
                fill={`var(${lane === 0 ? "--cm-deck-a" : "--cm-deck-b"})`} opacity={0.28}>
                <title>{`${play.label} · ${stamp(from)}–${stamp(to)}${play.level_lufs == null ? "" : ` · ${signed(play.level_lufs)} LUFS`}`}</title>
              </rect>
            </g>
          ))}
          {review.moments.filter(isFlag).map(m => (
            <line key={`${m.kind}-${m.start}-mark`} x1={x(m.start)} x2={x(m.start)} y1={0} y2={CURVE_H} stroke={TONE_STROKE[kindTone(m, ranked)]}
              strokeWidth={2} vectorEffect="non-scaling-stroke" className={onPick ? "cursor-pointer" : undefined} onClick={() => onPick?.(m)}>
              <title>{`${stamp(m.start)} · ${KIND_LABEL[m.kind]}`}</title>
            </line>
          ))}
          {hover != null && (
            <line x1={x(hover)} x2={x(hover)} y1={0} y2={CHART_H} stroke="var(--cm-text)" strokeOpacity={0.4} strokeWidth={1} vectorEffect="non-scaling-stroke" />
          )}
        </svg>
      </div>
      {/* The track names over their bands: HTML, so they never stretch with the chart. A name that does not fit in its
          band wraps to a second line, which the band hides (the hover box has it). */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 ml-10 h-56">
        {lanes.map(({ play, from, to, lane }) => (
          <span key={play.play_id} data-band-name className="absolute h-5 overflow-hidden px-1.5 text-2xs leading-5 text-cm-text"
            style={{ left: `round(${(from / seconds) * 100}%, 1px)`, width: `round(down, ${((to - from) / seconds) * 100}%, 1px)`,
              top: px(LANES_TOP + lane * (LANE_H + LANE_GAP)) }}>
            <span className="inline-block h-5 w-px align-top" /> {oneWord(play.label)}
          </span>
        ))}
      </div>
      <div aria-hidden="true" className="relative ml-10 h-4 text-2xs text-cm-faint">
        <span className="absolute left-0 w-12">0:00</span>
        {timeTicks(seconds).map(t => (
          <span key={t} className="absolute w-14 text-center tabular-nums" style={{ left: `round(calc(${(t / seconds) * 100}% - 28px), 1px)` }}>{stamp(t)}</span>
        ))}
        <span className="absolute right-0 w-14 text-right tabular-nums">{stamp(seconds)}</span>
      </div>
      {hover != null && (
        <figcaption data-review-hover className="pointer-events-none absolute top-0 z-10 w-[round(down,min(288px,40%),1px)] rounded-lg border border-cm-border bg-cm-panel-2 px-2.5 py-1.5 text-xs leading-4 shadow-lg"
          style={{ left: hover / seconds > 0.5 ? undefined : `round(calc(48px + (100% - 40px) * ${hover / seconds}), 1px)`,
            right: hover / seconds > 0.5 ? `round(calc(8px + (100% - 40px) * ${1 - hover / seconds}), 1px)` : undefined }}>
          <div className="flex gap-2 tabular-nums"><div className="w-14 text-cm-text">{stamp(hover)}</div>
            <div className="min-w-0 flex-1 text-cm-cyan">{hoverValue == null ? "σιωπή" : `${signed(hoverValue)} LUFS`}</div></div>
          {hoverPlays.map(play => <div key={play.play_id} className="truncate text-cm-muted">{play.label}</div>)}
        </figcaption>
      )}
    </figure>
  );
}

function Total({ label, value, note, tone }: { label: string; value: string; note?: string; tone?: "rose" | "amber" }) {
  return (
    <div className="min-w-0 rounded-lg border border-cm-border px-3 py-2">
      <div className="micro-caption text-cm-faint">{label}</div>
      <div className={cn("text-base leading-6 tabular-nums text-cm-text", tone && TONE_TEXT[tone])}>{value}</div>
      {note && <div className="truncate text-2xs text-cm-muted">{note}</div>}
    </div>
  );
}

/** The report itself, given the backend's answer (render tests use it without a backend). */
export function ReviewReport({ review }: { review: RecordingReview }) {
  const [filter, setFilter] = useState<MomentFilter>("all");
  const [picked, setPicked] = useState<string | null>(null);
  const ranked = bySize(review.moments);
  const shown = filter === "transitions" ? ranked : review.moments.filter(m => inFilter(m, filter));
  const firstPinned = shown.find(m => m.kind === "pinned");
  const note = startNote(review);
  const open = unjudged(review);
  const cut = peaksCutNote(review);
  const over = review.seconds_over_ceiling;
  const at = review.seconds_at_ceiling;
  return (
    <div className="space-y-5" data-review-report>
      <p className="text-sm text-cm-text">{verdict(review)}</p>
      {note && <p className="text-ui text-cm-amber">{note}</p>}
      {review.audio === "aac" && <p className="text-ui text-cm-muted">{AAC_NOTE}</p>}
      <div className="grid grid-cols-[repeat(2,round(down,calc((100%_-_8px)/2),1px))] gap-2 sm:grid-cols-[repeat(3,round(down,calc((100%_-_16px)/3),1px))]">
        <Total label="Συνολική ένταση" value={review.integrated_lufs == null ? "—" : `${signed(review.integrated_lufs)} LUFS`}
          note={review.loudness_range_lu == null ? undefined : `εύρος ${signed(review.loudness_range_lu)} LU`} />
        <Total label="True peak" value={review.true_peak_dbtp == null ? "—" : `${signed(review.true_peak_dbtp, true)} dBTP`}
          note={review.sample_peak_dbfs == null ? undefined : `κορυφή δείγματος ${signed(review.sample_peak_dbfs)} dBFS`} />
        <Total label="Στο όριο του limiter" value={lengthText(at)} note={at > 0 ? `${shareText(at, review.seconds)} της εγγραφής` : undefined}
          tone={at / Math.max(1, review.seconds) >= 0.25 ? "amber" : undefined} />
        <Total label="Πάνω από το όριο" value={(over > 0 && review.audio === "aac" ? "≈ " : "") + lengthText(over)}
          note={review.audio === "aac" ? "κατά προσέγγιση σε AAC" : `όριο ${signed(review.ceiling_dbfs)} dBFS`}
          tone={over > 0 && review.audio === "wav" ? "rose" : undefined} />
        <Total label="Σιωπές μέσα στο set" value={review.silence_count.toLocaleString("el-GR")}
          note={review.silence_count ? lengthText(review.silence_seconds) : undefined} tone={review.silence_count ? "rose" : undefined} />
        <Total label="Μεταβάσεις" value={review.transitions.length.toLocaleString("el-GR")}
          note={`${review.transitions.filter(t => t.flags.length).length.toLocaleString("el-GR")} με άλμα ή βύθισμα ${review.step_lu} LU`
            + (open ? ` · ${open.toLocaleString("el-GR")} δεν κρίθηκαν` : "")} />
      </div>
      <ReviewChart review={review} onPick={m => { setFilter("all"); setPicked(`${m.kind}-${m.start}`); }} />
      <section aria-labelledby="review-moments" className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="review-moments" className="micro-label min-w-0 flex-1">Σημεία για έλεγχο</h3>
          <ChoiceSwitch value={filter} options={FILTERS} onChange={setFilter} ariaLabel="Ποια σημεία" size="xs" className="[&>button]:w-24" />
        </div>
        {filter === "transitions" && shown.length > 1 && <p className="text-xs leading-4 text-cm-faint">Από τη μεγαλύτερη διαφορά προς τη μικρότερη.</p>}
        {shown.length === 0 ? <p className="text-ui text-cm-muted">Τίποτα σε αυτή την κατηγορία.</p> : (
          <ol className="divide-y divide-cm-border rounded-lg border border-cm-border">
            {shown.map(m => {
              const key = `${m.kind}-${m.start}`;
              const tracks = momentTracks(m), worst = worstLabel(m, ranked);
              return (
                <li key={key} data-moment={m.kind} data-picked={picked === key || undefined}
                  ref={node => { if (node && picked === key) node.scrollIntoView({ block: "nearest" }); }}
                  className={cn("grid grid-cols-[4.5rem_1fr] gap-x-3 px-3 py-2", picked === key && "row-current")}>
                  <span className="text-ui tabular-nums text-cm-text">{stamp(m.start)}</span>
                  <div className="min-w-0">
                    <div className={cn("text-ui font-semibold", TONE_TEXT[kindTone(m, ranked)])}>{momentTitle(m)}{worst && ` · ${worst}`}</div>
                    {(m.kind !== "pinned" || m === firstPinned) && <div className="text-ui text-cm-muted">{momentDetail(m, review)}</div>}
                    {tracks && <div className="truncate text-xs text-cm-faint" title={tracks}>{tracks}</div>}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
        {cut && <p className="text-xs text-cm-faint">{cut}</p>}
      </section>
      <p className="text-xs text-cm-faint">
        Η αναφορά μετρά, δεν ακούει: ένα break μέσα σε μια μετάβαση μπορεί να είναι σκόπιμο. Η ένταση μετριέται ανά 3 δευτερόλεπτα
        (short-term LUFS)· η ένταση κάθε κομματιού είναι η διάμεσή του όσο παίζει μόνο του, οπότε τα breaks του δεν τη μετακινούν.
      </p>
    </div>
  );
}

export interface RecordingReviewViewProps {
  files: RecordingReviewFile[];
  file: string | null;
  onFile: (file: string) => void;
  review: RecordingReview | null;
  loading: boolean;
  failed: string | null;
  job: RecordingReviewJob;
  onStart: () => void;
  onStop: () => void;
  starting: boolean;
}

export function RecordingReviewView(props: RecordingReviewViewProps) {
  const { files, file, review, job } = props;
  const current = files.find(entry => entry.file === file) ?? null;
  const ours = job.file === file;
  const running = job.state === "running";
  return (
    <>
      <header className="flex shrink-0 items-center gap-3 border-b border-cm-border px-6 pt-5 pb-4 pr-14">
        <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-lg bg-cm-cyan/10 text-cm-cyan ring-1 ring-inset ring-cm-cyan/20">
          <RecordingReport className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <DialogPrimitive.Title className="title-display text-xl leading-7 text-cm-text">Αναφορά ηχογράφησης</DialogPrimitive.Title>
          <DialogPrimitive.Description className="text-ui text-cm-muted">
            Πώς ακούγεται το set που γράφτηκε: η ένταση στον χρόνο, οι μεταβάσεις, οι σιωπές και οι κορυφές. Το αρχείο μόνο διαβάζεται.
          </DialogPrimitive.Description>
        </div>
      </header>
      <div className="scroll-fade-y min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-6 py-5">
        {files.length > 1 && (
          <label className="flex flex-wrap items-center justify-between gap-2">
            <span className="micro-caption text-cm-faint">Εγγραφή</span>
            <Select value={file ?? undefined} onValueChange={props.onFile} disabled={running}>
              <SelectTrigger size="sm" className="w-[320px] max-w-full text-ui" aria-label="Εγγραφή"><SelectValue /></SelectTrigger>
              <SelectContent>
                {files.map(entry => <SelectItem key={entry.file} value={entry.file}>{fileLabel(entry)}</SelectItem>)}
              </SelectContent>
            </Select>
          </label>
        )}
        {files.length === 1 && current && <div className="text-ui text-cm-muted"><p>{fileLabel(current)}</p><p className="font-mono text-xs break-all">{current.file}</p></div>}
        {props.failed && <p role="alert" className="text-ui text-cm-rose">{props.failed}</p>}
        {running && ours ? (
          <div className="flex flex-wrap items-center gap-3" data-review-running>
            <StatusMark status="running" progress={job.progress} srText="" />
            <span className="text-ui text-cm-text tabular-nums">{`Ανάλυση εγγραφής… ${Math.round(job.progress * 100)}%`}</span>
            <Button size="sm" variant="ghost" onClick={props.onStop}><StopSquare aria-hidden="true" />Διακοπή</Button>
          </div>
        ) : review ? <ReviewReport review={review} />
          : props.loading ? <LoadingLine label="Φόρτωση αναφοράς…" />
          : current && !current.measured ? (
            <div className="space-y-3" data-review-start>
              {ours && job.state !== "idle" && job.state !== "done" && (
                <p className="flex items-center gap-2 text-ui text-cm-muted">
                  <StatusMark status={markOf(job)} srText="" />
                  {job.state === "stopped" ? "Η ανάλυση σταμάτησε· δεν κρατήθηκε τίποτα." : job.error ?? "Η ανάλυση απέτυχε."}
                </p>
              )}
              <p className="text-ui text-cm-muted">
                Η εγγραφή δεν έχει αναλυθεί ακόμα. Η ανάλυση διαβάζει όλο το αρχείο μία φορά
                {current.seconds != null ? ` (περίπου ${Math.max(5, Math.round((current.seconds / 60) * 0.4))} δευτερόλεπτα)` : ""} και δεν το αλλάζει.
              </p>
              <Button size="sm" variant="soft" disabled={props.starting || running} onClick={props.onStart}>
                <RecordingReport aria-hidden="true" />Ανάλυση εγγραφής
              </Button>
              {running && !ours && <p className="text-xs text-cm-faint">Αναλύεται ήδη άλλη εγγραφή· περίμενε να τελειώσει.</p>}
            </div>
          ) : null}
      </div>
    </>
  );
}

function RecordingReviewBody({ files, initial }: { files: RecordingReviewFile[]; initial: string | null }) {
  const [list, setList] = useState(files);
  const [file, setFile] = useState<string | null>(initial);
  const [review, setReview] = useState<RecordingReview | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [job, setJob] = useState<RecordingReviewJob>(IDLE);
  const [starting, setStarting] = useState(false);
  const current = list.find(entry => entry.file === file) ?? null;

  // A finished review counts as measured, also one that ended while the window was closed (the list was read before).
  const take = (status: RecordingReviewJob) => {
    setJob(status);
    if (status.state === "done" && status.file) {
      const done = status.file;
      setList(entries => entries.map(entry => entry.file === done ? { ...entry, measured: true } : entry));
    }
  };

  useEffect(() => { api.recordingReviewJob().then(take, () => {}); }, []);

  useEffect(() => {
    setReview(null);
    setFailed(null);
    setLoading(false);
    if (!current?.measured) return;
    let live = true;
    setLoading(true);
    api.recordingReview(current.file).then(answer => { if (live) setReview(answer); },
      error => { if (live) setFailed((error as Error).message); }).finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [current?.file, current?.measured]);

  // While a review runs the window asks for its progress once a second; ten failed asks in a row end the asking.
  const running = job.state === "running";
  useEffect(() => {
    if (!running) return;
    let live = true;
    let failures = 0;
    const timer = setInterval(() => {
      api.recordingReviewJob().then(status => {
        failures = 0;
        if (live) take(status);
      }, () => {
        failures += 1;
        if (live && failures >= POLL_FAILURES_MAX) setJob(currentJob => ({ ...currentJob, state: "failed", error: "Χάθηκε η επαφή με την ανάλυση." }));
      });
    }, POLL_MS);
    return () => { live = false; clearInterval(timer); };
  }, [running]);

  const start = async () => {
    if (!file) return;
    setStarting(true);
    try {
      setJob(await api.recordingReviewStart(file));
    } catch (error) {
      setFailed((error as Error).message);
    } finally {
      setStarting(false);
    }
  };

  const stop = async () => {
    try {
      setJob(await api.recordingReviewStop());
    } catch (error) {
      toast.error((error as Error).message);
    }
  };

  return (
    <RecordingReviewView files={list} file={file} onFile={setFile} review={review} loading={loading} failed={failed} job={job}
      onStart={() => void start()} onStop={() => void stop()} starting={starting} />
  );
}

/** «Αναφορά ηχογράφησης» over «Ιστορικό»: the recordings that overlap the chosen session. A review under way keeps
 *  going when the window closes; opening it again shows its progress. */
export default function RecordingReviewDialog({ open, onOpenChange, files }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  files: RecordingReviewFile[];
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="[&_[data-slot=dialog-close]_.sr-only]:top-0 [&_[data-slot=dialog-close]_.sr-only]:left-0 flex max-h-[min(round(down,90dvh,2px),900px)] flex-col gap-0 overflow-hidden p-0 sm:max-w-4xl">
        {open && <RecordingReviewBody key={files.map(f => f.file).join("|")} files={files} initial={files[0]?.file ?? null} />}
      </DialogContent>
    </Dialog>
  );
}
