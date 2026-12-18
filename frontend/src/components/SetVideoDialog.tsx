import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { toast } from "sonner";
import { useLocation, useNavigationType } from "react-router-dom";
import { Dialog as DialogPrimitive } from "radix-ui";
import { Dialog, DialogContent } from "./ui/dialog";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Textarea } from "./ui/textarea";
import { ChoiceSwitch } from "./ui/ChoiceSwitch";
import { LoadingLine } from "./ui/LoadingLine";
import { SearchField } from "./ui/SearchField";
import { StatusMark, type StatusMarkStatus } from "./ui/StatusMark";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { SetVideoFiles, SetVideoPickers, useThumbs } from "./SetVideoArt";
import { api } from "../lib/api";
import { copyText } from "../lib/clipboard";
import { isDesktopRuntime } from "../lib/desktopRuntime";
import { revealExport } from "../lib/exportDone";
import { Copy, FolderOpen, Movie, StopSquare } from "../lib/icons";
import { noteWindowOpen } from "../lib/openWindows";
import { usePref } from "../lib/prefs";
import {
  audioNote, chapterProblems, coverDate, filterRecordings, lengthText, onSetVideoRequest, parseShift, recordingLabel,
  shiftProblem, sizeText, videoStatusText,
} from "../lib/setVideo";
import {
  COVER_H, COVER_STYLES, COVER_W, boxRect, cleanDjName, closePicture, coverScene, decodePicture,
  djNameReason, effectiveChoices, isArtId, loadCoverFonts, loadEmblem, planFor, previewLayers, renderCover, videoSummary,
  type ArtView, type BoxPlace, type CoverChoices, type CoverImage, type CoverScene, type CoverStyle, type LayerPlan, type PreviewLayers, type Rect,
} from "../lib/setVideoCovers";
import type {
  RecordingEnvelope, RecordingFile, RecordingTracklist, RecordingVideoStatus, SetVideoArtList,
} from "../lib/types";

const POLL_MS = 1000;
const POLL_FAILURES_MAX = 10;
const POLL_LOST = "Η εφαρμογή δεν απαντά· δεν είναι γνωστό αν το βίντεο τελείωσε. Άνοιξε ξανά το παράθυρο σε λίγο.";
/** «Μετατόπιση» asks for the list again this long after typing stops. */
export const SHIFT_DELAY_MS = 400;
/** The preview is redrawn this long after the last change, or at once when its last drawing was quick. */
const PREVIEW_DELAY_MS = 150;
const PREVIEW_QUICK_MS = 40;
const PREVIEW_W = 960;
const PREVIEW_H = 540;

export type EnvelopeState =
  | { state: "idle" }
  | { state: "loading" }
  | { state: "ready"; data: RecordingEnvelope }
  | { state: "failed"; reason: string };

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The window's state, so the view renders without a backend (tests). */
export interface SetVideoViewProps {
  files: RecordingFile[] | null;
  /** Why the list of recordings could not be read. */
  failed: string | null;
  file: string | null;
  onFile: (file: string) => void;
  filter: string;
  onFilter: (filter: string) => void;
  /** A recording asked for by name that is not in the export folder (the picker stays open for another). */
  missing: string | null;
  tracklist: RecordingTracklist | null;
  listFailed: string | null;
  text: string;
  onText: (text: string) => void;
  /** The list a newer «Μετατόπιση» brought, held back because the text was edited meanwhile. */
  offer: string | null;
  onTakeOffer: () => void;
  shift: string;
  onShift: (shift: string) => void;
  title: string;
  onTitle: (title: string) => void;
  cover: CoverChoices;
  onCover: (change: Partial<CoverChoices>) => void;
  art: SetVideoArtList | null;
  artView: ArtView;
  onArtView: (view: ArtView) => void;
  artFailed: string | null;
  artError: string | null;
  adding: boolean;
  onAddArt: (files: File[]) => void;
  removing: string | null;
  onRemoveArt: (id: string) => void;
  scene: CoverScene;
  plan: LayerPlan;
  envelope: EnvelopeState;
  /** The video column was used: its envelope is asked for then (never for a recording only glanced at). */
  onVideoTouch: () => void;
  video: RecordingVideoStatus;
  starting: boolean;
  onMake: () => void;
  stopping: boolean;
  onStop: () => void;
  desktop: boolean;
}

function markOf(video: RecordingVideoStatus): StatusMarkStatus {
  switch (video.state) {
    case "running": return "running";
    case "done": return "done";
    case "failed": return "failed";
    case "stopped": return "cancelled";
    default: return "pending";
  }
}

/** The cover as the video will show it, drawn at 960 × 540 (his loops by their first frame). The box is dragged where he
 *  wants it; «Θέση κουτιού» is the same choice from the keyboard. */
function CoverPreview({ scene, onPlace, held }: { scene: CoverScene; onPlace: (place: BoxPlace) => void; held: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [layers, setLayers] = useState<PreviewLayers | null>(null);
  const cost = useRef(Infinity);
  const { style, title, djName, date, length, envelope, ground, logo, emblem, mark } = scene;
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      void loadCoverFonts(`${title} ${djName}`).then(() => {
        if (!live) return;
        const start = performance.now();
        try {
          setLayers(previewLayers(scene, PREVIEW_W, PREVIEW_H));
        } catch {
          /* a picture closed under it: the next change draws again */
        }
        cost.current = performance.now() - start;
      });
    }, cost.current <= PREVIEW_QUICK_MS ? 0 : PREVIEW_DELAY_MS);
    return () => { live = false; clearTimeout(timer); };
    // Everything the two layers show; the box is not among it.
  }, [style, title, djName, date, length, envelope, ground, logo, emblem, mark.place, mark.size]);

  // The drag itself lives in the ref: a release can come before the last move has rendered.
  const drag = useRef<{ x: number; y: number; unit: number; rect: Rect; at: Rect | null } | null>(null);
  const [moved, setMoved] = useState<Rect | null>(null);
  const image = scene.box?.image ?? null;
  const rect = moved ?? scene.box?.rect ?? null;
  useLayoutEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx || !layers) return;
    try {
      layers.paint(ctx, image && rect ? { image, rect } : null);
    } catch {
      /* a picture closed under it */
    }
  }, [layers, image, rect]);
  const grab = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !rect || !canvas.current) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, y: event.clientY, unit: COVER_W / canvas.current.getBoundingClientRect().width, rect, at: null };
  };
  const move = (event: ReactPointerEvent<HTMLDivElement>) => {
    const from = drag.current;
    if (!from) return;
    const { w, h } = from.rect;
    const x = Math.min(COVER_W - w, Math.max(0, Math.round(from.rect.x + (event.clientX - from.x) * from.unit)));
    const y = Math.min(COVER_H - h, Math.max(0, Math.round(from.rect.y + (event.clientY - from.y) * from.unit)));
    if (!from.at && x === from.rect.x && y === from.rect.y) return;
    from.at = { x, y, w, h };
    setMoved(from.at);
  };
  const drop = (keep: boolean) => {
    const at = drag.current?.at;
    drag.current = null;
    if (!at) return;
    if (keep) onPlace(`at:${Math.round(at.x + at.w / 2)},${Math.round(at.y + at.h / 2)}`);
    setMoved(null);
  };
  const shrunk = scene.style === "cratemind"
    ? "Ο τίτλος είναι μεγάλος για τη γραμμή του εξωφύλλου και μικραίνει πολύ· γράψε τον πιο σύντομο."
    : "Ο τίτλος είναι μεγάλος και μικραίνει πολύ για να χωρέσει· γράψε τον πιο σύντομο.";
  return (
    <div className="space-y-1.5">
      <div className="relative overflow-hidden rounded-lg border border-cm-border bg-cm-well">
        <canvas ref={canvas} width={PREVIEW_W} height={PREVIEW_H} aria-label="Προεπισκόπηση εξωφύλλου" role="img" className="block aspect-video h-auto w-full" />
        {rect && !held && (
          <div
            aria-hidden="true"
            data-cover-box
            title="Σύρε το όπου θέλεις"
            className="absolute cursor-grab touch-none rounded-sm ring-cm-cyan hover:ring-1 active:cursor-grabbing active:ring-1"
            style={{ left: `${rect.x / COVER_W * 100}%`, top: `${rect.y / COVER_H * 100}%`, width: `${rect.w / COVER_W * 100}%`, height: `${rect.h / COVER_H * 100}%` }}
            onPointerDown={grab}
            onPointerMove={move}
            onPointerUp={() => drop(true)}
            onPointerCancel={() => drop(false)}
          />
        )}
      </div>
      {layers?.report.titleShrunk && <p className="text-xs text-cm-amber">{shrunk}</p>}
    </div>
  );
}

export function SetVideoView(props: SetVideoViewProps) {
  const titleId = useId();
  const djId = useId();
  const shiftId = useId();
  const { files, file, tracklist, video, cover } = props;
  const current = files?.find(entry => entry.file === file) ?? null;
  const length = tracklist?.seconds ?? current?.seconds ?? null;
  const problems = props.text.trim() ? chapterProblems(props.text, length) : [];
  const running = video.state === "running";
  // Only sending a render holds the picker and the choices: the cover is made of what was chosen at the press.
  const held = props.starting;
  const ours = video.state !== "idle" && video.source === file;
  const shown = files ? filterRecordings(files, props.filter, file) : [];
  const nameReason = djNameReason(cover.style, cover.logo);
  const badShift = shiftProblem(props.shift);
  const items = props.art?.items ?? [];
  const thumbs = useThumbs(items);
  return (
    <>
      <header className="flex shrink-0 items-center gap-3 border-b border-cm-border px-6 pt-5 pb-4 pr-14">
        <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-lg bg-cm-cyan/10 text-cm-cyan ring-1 ring-inset ring-cm-cyan/20">
          <Movie className="size-5" />
        </span>
        <div className="min-w-0">
          <DialogPrimitive.Title className="title-display text-xl leading-7 text-cm-text">Πακέτο για YouTube</DialogPrimitive.Title>
          <DialogPrimitive.Description className="text-ui text-cm-muted">
            Η λίστα με χρόνους για την περιγραφή και ένα βίντεο της εγγραφής. Τίποτα δεν ανεβαίνει: τα ανεβάζεις εσύ.
          </DialogPrimitive.Description>
        </div>
      </header>
      <div className="@container scroll-fade-y min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-5">
        {files === null && !props.failed ? <LoadingLine label="Φόρτωση εγγραφών…" />
          : files !== null && files.length === 0 ? (
            props.failed ? <p role="alert" className="text-ui text-cm-rose">{props.failed}</p>
              : <p className="text-sm text-cm-muted">Δεν υπάρχει εγγραφή στον φάκελο export. Πάτα REC στην πάνω μπάρα για να γράψεις ένα set.</p>
          ) : (
            <div className="grid gap-x-8 gap-y-6 @3xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] @7xl:grid-cols-[minmax(0,0.65fr)_minmax(0,1.15fr)_minmax(0,1.2fr)]">
              <div className="min-w-0 space-y-6">
                <div className="space-y-2">
                  <span className="micro-caption block text-cm-faint">Εγγραφή</span>
                  <SearchField
                    size="sm"
                    value={props.filter}
                    onChange={event => props.onFilter(event.target.value)}
                    onClear={() => props.onFilter("")}
                    placeholder="Όνομα αρχείου…"
                    aria-label="Αναζήτηση εγγραφής"
                  />
                  <Select value={file ?? undefined} onValueChange={props.onFile} disabled={held}>
                    <SelectTrigger size="sm" className="w-full min-w-0 text-ui" aria-label="Εγγραφή"><SelectValue placeholder="Διάλεξε εγγραφή" /></SelectTrigger>
                    <SelectContent>
                      {shown.map(entry => <SelectItem key={entry.file} value={entry.file}>{recordingLabel(entry)}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  {props.filter.trim() && !shown.length && <p className="text-xs text-cm-faint">Καμία εγγραφή με αυτό το όνομα.</p>}
                  {props.missing && (
                    <p role="alert" className="text-ui text-cm-amber">
                      Η εγγραφή «{props.missing}» δεν βρέθηκε στον φάκελο export. Διάλεξε μια άλλη από τη λίστα.
                    </p>
                  )}
                  {props.failed && <p role="alert" className="text-ui text-cm-rose">{props.failed}</p>}
                </div>

                <section aria-labelledby="set-video-list" className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h3 id="set-video-list" className="micro-label">Λίστα με χρόνους</h3>
                    <div className="flex items-center gap-2">
                      <label htmlFor={shiftId} className="micro-caption text-cm-faint">Μετατόπιση (δευτ.)</label>
                      <Input
                        id={shiftId}
                        inputMode="decimal"
                        value={props.shift}
                        onChange={event => props.onShift(event.target.value)}
                        onClear={() => props.onShift("")}
                        placeholder="0"
                        disabled={!file}
                        aria-invalid={badShift !== null || undefined}
                        wrapperClassName="w-24"
                        className="h-8 text-ui"
                      />
                      <Button size="sm" variant="outline" disabled={!props.text.trim()} onClick={() => void copyText(props.text)}>
                        <Copy aria-hidden="true" /> Αντιγραφή
                      </Button>
                    </div>
                  </div>
                  {badShift && <p className="text-xs text-cm-amber">{badShift}</p>}
                  {props.listFailed && <p role="alert" className="text-ui text-cm-rose">{props.listFailed}</p>}
                  {!file ? null : tracklist === null && !props.listFailed ? <LoadingLine label="Φόρτωση λίστας…" /> : (
                    <>
                      {tracklist?.notes.map(note => <p key={note} className="text-ui text-cm-amber">{note}</p>)}
                      <Textarea
                        aria-label="Λίστα με χρόνους"
                        data-set-video-text
                        value={props.text}
                        onChange={event => props.onText(event.target.value)}
                        onClear={() => props.onText("")}
                        spellCheck={false}
                        rows={14}
                        className="max-h-112 font-mono text-xs leading-5"
                      />
                      {problems.length > 0 && (
                        <ul className="space-y-0.5 text-ui text-cm-amber">{problems.map(problem => <li key={problem}>{problem}</li>)}</ul>
                      )}
                      {props.offer !== null && (
                        <div className="flex flex-wrap items-center gap-2 text-ui text-cm-muted">
                          <span>Η μετατόπιση έδωσε νέα λίστα· κράτησα τις αλλαγές σου.</span>
                          <Button size="xs" variant="outline" onClick={props.onTakeOffer}>Χρήση της νέας λίστας</Button>
                        </div>
                      )}
                      <p className="text-xs text-cm-faint">
                        Οι χρόνοι βγαίνουν από το «Ιστορικό»: η στιγμή που κάθε κομμάτι άρχισε να ακούγεται στα decks. Διόρθωσε ό,τι θέλεις πριν την αντιγραφή.
                      </p>
                    </>
                  )}
                </section>
              </div>

              <section
                aria-labelledby="set-video-mp4"
                className="min-w-0 space-y-4"
                onPointerEnter={props.onVideoTouch}
                onFocusCapture={props.onVideoTouch}
              >
                <div className="flex min-h-7.5 items-center justify-between gap-3">
                  <h3 id="set-video-mp4" className="micro-label">Βίντεο</h3>
                  {props.plan.animated && <span className="rounded-full bg-cm-cyan/12 px-2 py-0.5 text-ui text-cm-cyan">κίνηση</span>}
                </div>
                <CoverPreview scene={props.scene} onPlace={place => props.onCover({ place })} held={held} />
                {props.envelope.state === "loading" && <LoadingLine label="Φόρτωση της κυματομορφής της εγγραφής…" />}
                {props.envelope.state === "failed" && (
                  <p className="text-xs text-cm-amber">Χωρίς κυματομορφή στο εξώφυλλο: {props.envelope.reason}</p>
                )}
                <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
                  <span className="micro-caption text-cm-faint">Στυλ εξωφύλλου</span>
                  <ChoiceSwitch
                    ariaLabel="Στυλ εξωφύλλου"
                    value={cover.style}
                    onChange={(style: CoverStyle) => props.onCover({ style })}
                    disabled={held}
                    options={COVER_STYLES.map(style => ({ value: style.id, label: style.label }))}
                  />
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="min-w-0 space-y-1">
                    <label htmlFor={titleId} className="micro-caption block text-cm-faint">Τίτλος</label>
                    <Input id={titleId} value={props.title} onChange={event => props.onTitle(event.target.value)} disabled={held} maxLength={120} />
                  </div>
                  <div className="min-w-0 space-y-1">
                    <label htmlFor={djId} className="micro-caption block text-cm-faint">Όνομα DJ</label>
                    <Input
                      id={djId}
                      value={nameReason ? "" : cover.djName}
                      onChange={event => props.onCover({ djName: cleanDjName(event.target.value) })}
                      disabled={held || nameReason !== null}
                      maxLength={60}
                    />
                    {nameReason && <p className="text-xs text-cm-faint">{nameReason}</p>}
                  </div>
                </div>
                <SetVideoPickers items={items} thumbs={thumbs} cover={cover} onCover={props.onCover} disabled={held} />
                <p className="text-ui text-cm-muted">{videoSummary(props.plan, cover.every)}</p>
                {current && <p className="text-xs text-cm-faint">{audioNote(current.audio)}</p>}
                <div className="flex flex-wrap items-center gap-3">
                  {running ? (
                    <Button size="sm" variant="outline" disabled={props.stopping} onClick={props.onStop}><StopSquare aria-hidden="true" /> Διακοπή</Button>
                  ) : (
                    <Button size="sm" disabled={!file || props.starting} onClick={props.onMake}>
                      <Movie aria-hidden="true" /> Δημιουργία βίντεο
                    </Button>
                  )}
                  {(running || ours) && (
                    <span role="status" className="flex min-w-0 items-center gap-2 text-ui text-cm-muted">
                      <StatusMark status={markOf(video)} progress={running ? video.share : null} srText="" />
                      <span className="min-w-0 truncate">{videoStatusText(video)}</span>
                    </span>
                  )}
                  {ours && video.state === "done" && props.desktop && (
                    <Button size="sm" variant="outline" onClick={() => revealExport(video.output)}>
                      <FolderOpen aria-hidden="true" /> Εμφάνιση στον φάκελο
                    </Button>
                  )}
                </div>
                {running && typeof video.expected_bytes === "number" && video.expected_bytes > 0 && (
                  <p className="text-xs text-cm-faint">Μέγεθος περίπου {sizeText(video.expected_bytes)}</p>
                )}
                {running && !ours && <p className="text-xs text-cm-faint">Φτιάχνεται βίντεο άλλης εγγραφής ({video.source}).</p>}
                {props.starting && <LoadingLine label="Φτιάχνεται το εξώφυλλο…" />}
              </section>

              <div className="relative min-w-0 @3xl:col-start-2 @7xl:col-start-3">
                <SetVideoFiles
                  art={props.art}
                  thumbs={thumbs}
                  view={props.artView}
                  onView={props.onArtView}
                  failed={props.artFailed}
                  onAdd={props.onAddArt}
                  adding={props.adding}
                  error={props.artError}
                  onRemove={props.onRemoveArt}
                  removing={props.removing}
                  removeBlocked={running ? "Δεν αφαιρείται τίποτα όσο φτιάχνεται βίντεο." : null}
                  disabled={held}
                />
              </div>
            </div>
          )}
      </div>
    </>
  );
}

/** The decoded pictures the chosen art needs, fetched once each; a request for art no longer chosen is dropped. */
function usePictures(ids: string[], alive: RefObject<boolean>) {
  const [pictures, setPictures] = useState<ReadonlyMap<string, CoverImage>>(() => new Map());
  const jobs = useRef(new Map<string, { controller: AbortController; promise: Promise<CoverImage | null> }>());
  const load = useCallback((id: string): Promise<CoverImage | null> => {
    const known = jobs.current.get(id);
    if (known) return known.promise;
    const job = { controller: new AbortController(), promise: Promise.resolve<CoverImage | null>(null) };
    job.promise = api.setVideoArtImage(id, "picture", job.controller.signal).then(decodePicture).then(image => {
      if (jobs.current.get(id) !== job || !alive.current) { closePicture(image); return null; }
      setPictures(current => new Map(current).set(id, image));
      return image;
    }, () => {
      if (jobs.current.get(id) === job) jobs.current.delete(id);
      return null;
    });
    jobs.current.set(id, job);
    return job.promise;
  }, [alive]);
  const key = ids.join(",");
  useEffect(() => {
    const wanted = new Set(key ? key.split(",") : []);
    for (const id of wanted) void load(id);
    for (const [id, job] of jobs.current) {
      if (wanted.has(id)) continue;
      job.controller.abort();
      jobs.current.delete(id);
    }
  }, [key, load]);
  useEffect(() => {
    const map = jobs.current;
    return () => { for (const job of map.values()) job.controller.abort(); map.clear(); };
  }, []);
  // Decoded pictures are closed only with the window: a preview being drawn may still hold one.
  const latest = useRef(pictures);
  latest.current = pictures;
  useEffect(() => () => { for (const image of latest.current.values()) closePicture(image); }, []);
  return { pictures, load };
}

/** The window's state and calls (the dialog renders `SetVideoView` with it; tests mount it directly). */
export function useSetVideo(wanted: string | undefined): SetVideoViewProps {
  const [files, setFiles] = useState<RecordingFile[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [file, setFile] = useState<string | null>(null);
  const [missing, setMissing] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [tracklist, setTracklist] = useState<RecordingTracklist | null>(null);
  const [listFailed, setListFailed] = useState<string | null>(null);
  const [text, setTextState] = useState("");
  const textRef = useRef("");
  /** The last list the backend gave for this recording: a text that differs from it was edited by hand. */
  const served = useRef<string | null>(null);
  const [offer, setOffer] = useState<string | null>(null);
  const [shift, setShift] = useState("");
  const [appliedShift, setAppliedShift] = useState(0);
  const [title, setTitle] = useState("DJ set");
  const [style, setStyle] = usePref("setVideoStyle");
  const [djName, setDjName] = usePref("setVideoDjName");
  const [ground, setGround] = usePref("setVideoGround");
  const [logo, setLogo] = usePref("setVideoLogo");
  const [box, setBox] = usePref("setVideoBox");
  const [place, setPlace] = usePref("setVideoBoxPlace");
  const [boxSize, setBoxSize] = usePref("setVideoBoxSize");
  const [markPlace, setMarkPlace] = usePref("setVideoMarkPlace");
  const [markSize, setMarkSize] = usePref("setVideoMarkSize");
  const [every, setEvery] = usePref("setVideoMotionEvery");
  const [artView, setArtView] = usePref("setVideoArtView");
  const [art, setArt] = useState<SetVideoArtList | null>(null);
  const [artFailed, setArtFailed] = useState<string | null>(null);
  const [artError, setArtError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [envelopes, setEnvelopes] = useState<Record<string, EnvelopeState>>({});
  const envelopeJobs = useRef(new Map<string, { controller: AbortController; promise: Promise<RecordingEnvelope | null> }>());
  const [touched, setTouched] = useState(false);
  const [emblem, setEmblem] = useState<CoverImage | null>(null);
  const [video, setVideo] = useState<RecordingVideoStatus>({ state: "idle" });
  const [starting, setStarting] = useState(false);
  const [stopping, setStopping] = useState(false);
  // False once the window closed: a cover still being drawn then posts nothing.
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const setText = useCallback((value: string) => { textRef.current = value; setTextState(value); }, []);

  /** A new recording starts clean: never the previous one's chapters, shift or offer under it. */
  const selectFile = useCallback((next: string | null) => {
    setFile(next);
    setTracklist(null);
    setListFailed(null);
    setText("");
    served.current = null;
    setOffer(null);
    setShift("");
    setAppliedShift(0);
  }, [setText]);

  const reloadArt = useCallback(() => api.setVideoArt().then(list => {
    if (!mounted.current) return;
    setArt(list);
    setArtFailed(null);
  }, error => { if (mounted.current) setArtFailed(messageOf(error)); }), []);

  useEffect(() => {
    let live = true;
    api.recordingFiles().then(list => {
      if (!live) return;
      setFiles(list);
      if (wanted === undefined) selectFile(list[0]?.file ?? null);
      else if (list.some(entry => entry.file === wanted)) selectFile(wanted);
      else setMissing(wanted);
    }, error => { if (live) { setFiles([]); setFailed(messageOf(error)); } });
    api.recordingVideoStatus().then(status => { if (live) setVideo(status); }, () => {});
    void reloadArt();
    void loadEmblem().then(image => { if (live) setEmblem(image); });
    return () => { live = false; };
  }, [wanted, selectFile, reloadArt]);

  // «Λίστα με χρόνους» comes first once the list confirmed the recording; a newer file or shift cancels the older ask.
  useEffect(() => {
    if (!file) return;
    const controller = new AbortController();
    setListFailed(null);
    api.recordingTracklist(file, appliedShift, controller.signal).then(list => {
      if (controller.signal.aborted) return;
      setTracklist(list);
      const edited = served.current !== null && textRef.current !== served.current;
      served.current = list.text;
      if (edited && textRef.current !== list.text) setOffer(list.text);
      else { setText(list.text); setOffer(null); }
    }, error => { if (!controller.signal.aborted) setListFailed(messageOf(error)); });
    return () => controller.abort();
  }, [file, appliedShift, setText]);

  useEffect(() => {
    const seconds = parseShift(shift);
    if (seconds === null || seconds === appliedShift) return;
    const timer = setTimeout(() => setAppliedShift(seconds), SHIFT_DELAY_MS);
    return () => clearTimeout(timer);
  }, [shift, appliedShift]);

  const fetchEnvelope = useCallback((target: string): Promise<RecordingEnvelope | null> => {
    const known = envelopeJobs.current.get(target);
    if (known) return known.promise;
    const job = { controller: new AbortController(), promise: Promise.resolve<RecordingEnvelope | null>(null) };
    setEnvelopes(current => ({ ...current, [target]: { state: "loading" } }));
    job.promise = api.recordingEnvelope(target, job.controller.signal).then(data => {
      if (mounted.current) setEnvelopes(current => ({ ...current, [target]: { state: "ready", data } }));
      return data;
    }, error => {
      if (envelopeJobs.current.get(target) === job) envelopeJobs.current.delete(target);
      if (mounted.current) {
        setEnvelopes(current => {
          const next = { ...current };
          if (job.controller.signal.aborted) delete next[target];
          else next[target] = { state: "failed", reason: messageOf(error) };
          return next;
        });
      }
      return null;
    });
    envelopeJobs.current.set(target, job);
    return job.promise;
  }, []);

  // The envelope only for the recording in view, and only once the video column is used; one still on its way for
  // a recording no longer in view is cancelled.
  useEffect(() => {
    for (const [name, job] of envelopeJobs.current) {
      if (name === file) continue;
      job.controller.abort();
    }
    if (file && touched) void fetchEnvelope(file);
  }, [file, touched, fetchEnvelope]);
  useEffect(() => {
    const jobs = envelopeJobs.current;
    return () => { for (const job of jobs.values()) job.controller.abort(); };
  }, []);

  // While a video is made the window asks for its progress once a second; an answer that comes after the window
  // stopped asking (a stop went through meanwhile) is dropped, and ten failed asks in a row end the asking.
  const running = video.state === "running";
  useEffect(() => {
    if (!running) return;
    let live = true;
    let failures = 0;
    const timer = setInterval(() => {
      api.recordingVideoStatus().then(status => { failures = 0; if (live) setVideo(status); }, () => {
        failures += 1;
        if (live && failures >= POLL_FAILURES_MAX) setVideo(current => (current.state === "idle" ? current : { ...current, state: "failed", message: POLL_LOST }));
      });
    }, POLL_MS);
    return () => { live = false; clearInterval(timer); };
  }, [running]);

  const items = useMemo(() => art?.items ?? [], [art]);
  const cover = useMemo(() => effectiveChoices({
    setVideoStyle: style, setVideoDjName: djName, setVideoGround: ground, setVideoLogo: logo, setVideoBox: box,
    setVideoBoxPlace: place, setVideoBoxSize: boxSize, setVideoMarkPlace: markPlace, setVideoMarkSize: markSize, setVideoMotionEvery: every,
  }, items), [style, djName, ground, logo, box, place, boxSize, markPlace, markSize, every, items]);
  const onCover = (change: Partial<CoverChoices>) => {
    if (change.style !== undefined) setStyle(change.style);
    if (change.djName !== undefined) setDjName(change.djName);
    if (change.ground !== undefined) setGround(change.ground);
    if (change.logo !== undefined) setLogo(change.logo);
    if (change.box !== undefined) setBox(change.box);
    if (change.place !== undefined) setPlace(change.place);
    if (change.boxSize !== undefined) setBoxSize(change.boxSize);
    if (change.markPlace !== undefined) setMarkPlace(change.markPlace);
    if (change.markSize !== undefined) setMarkSize(change.markSize);
    if (change.every !== undefined) setEvery(change.every);
  };

  const artIds = [...new Set([cover.ground, cover.style === "own" ? cover.logo : "", cover.box].filter(isArtId))];
  const { pictures, load: loadPicture } = usePictures(artIds, mounted);

  const current = files?.find(entry => entry.file === file) ?? null;
  const date = coverDate(tracklist?.started_at ?? current?.started_at ?? null);
  const length = lengthText(tracklist?.seconds ?? current?.seconds ?? null);
  const envelope: EnvelopeState = (file && envelopes[file]) || { state: "idle" };
  const envelopeData = envelope.state === "ready" ? envelope.data : null;
  const scene = useMemo(() => coverScene({ cover, items, title, date, length, envelope: envelopeData, pictures, emblem, preview: true }),
    [cover, items, title, date, length, envelopeData, pictures, emblem]);
  const plan = useMemo(() => planFor(cover, items), [cover, items]);

  const make = async () => {
    if (!file || starting) return;
    const source = file;
    setStarting(true);
    setTouched(true);
    try {
      const [data, drawn, mark] = await Promise.all([
        fetchEnvelope(source),
        Promise.all(artIds.map(async id => [id, await loadPicture(id)] as const)),
        loadEmblem(),
        loadCoverFonts(`${title} ${cover.djName}`),
      ]);
      if (!mounted.current) return;
      const ready = new Map(drawn.filter((entry): entry is readonly [string, CoverImage] => entry[1] !== null));
      // A still of his that the page draws itself must be there: never a video with the style's ground in its place.
      const stills = artIds.filter(id => items.find(item => item.id === id)?.kind === "image");
      if (stills.some(id => !ready.has(id))) throw new Error("Ένα από τα αρχεία σου δεν διαβάστηκε. Δοκίμασε ξανά ή διάλεξε άλλο.");
      const renderScene = coverScene({ cover, items, title, date, length, envelope: data, pictures: ready, emblem: mark, preview: false });
      const boxItem = items.find(item => item.id === cover.box);
      const render = await renderCover(renderScene, plan, {
        boxRect: boxItem ? boxRect(cover.place, boxItem.width / boxItem.height, cover.style, cover.boxSize) : null,
        every: cover.every,
      });
      if (!mounted.current) return;
      const status = await api.recordingVideoStart(source, render);
      if (mounted.current) setVideo(status);
    } catch (error) {
      if (!mounted.current) return;
      setVideo({ state: "failed", id: "", source, output: "", seconds: null, done_seconds: 0, share: null, copy_audio: false,
        message: messageOf(error) });
    } finally {
      if (mounted.current) setStarting(false);
    }
  };

  const stop = async () => {
    setStopping(true);
    try {
      const status = await api.recordingVideoStop();
      if (mounted.current) setVideo(status);
    } catch (error) {
      toast.error(messageOf(error));
    } finally {
      if (mounted.current) setStopping(false);
    }
  };

  const addArt = async (list: File[]) => {
    setAdding(true);
    setArtError(null);
    const refused: string[] = [];
    for (const one of list) {
      try {
        await api.setVideoArtAdd(one);
      } catch (error) {
        refused.push(`${one.name}: ${messageOf(error)}`);
      }
      if (!mounted.current) return;
    }
    await reloadArt();
    if (!mounted.current) return;
    setAdding(false);
    setArtError(refused.length ? refused.join(" · ") : null);
  };

  const removeArt = async (id: string) => {
    setRemoving(id);
    setArtError(null);
    try {
      await api.setVideoArtRemove(id);
    } catch (error) {
      if (mounted.current) setArtError(messageOf(error));
    }
    await reloadArt();
    if (mounted.current) setRemoving(null);
  };

  return {
    files, failed, file, onFile: selectFile, filter, onFilter: setFilter, missing, tracklist, listFailed, text, onText: setText,
    offer, onTakeOffer: () => { if (offer !== null) { setText(offer); setOffer(null); } },
    shift, onShift: setShift, title, onTitle: setTitle, cover, onCover,
    art, artView, onArtView: setArtView, artFailed, artError, adding, onAddArt: list => void addArt(list), removing, onRemoveArt: id => void removeArt(id),
    scene, plan, envelope, onVideoTouch: () => setTouched(true),
    video, starting, onMake: () => void make(), stopping, onStop: () => void stop(), desktop: isDesktopRuntime(),
  };
}

function SetVideoBody({ wanted }: { wanted: string | undefined }) {
  return <SetVideoView {...useSetVideo(wanted)} />;
}

/**
 * «Πακέτο για YouTube»: a set recording's chapters and its MP4, in a window over whatever page is showing. Mounted
 * once in AppShell and opened through `openSetVideo` (the recording's toast, «Ιστορικό» and ⌘K) on any recording of
 * the export folder. A video under way keeps going when the window closes; opening it again shows its progress.
 */
export default function SetVideoDialog() {
  const [open, setOpen] = useState(false);
  const [wanted, setWanted] = useState<string | undefined>();
  const [round, setRound] = useState(0);
  useEffect(() => { noteWindowOpen("video", open); return () => noteWindowOpen("video", false); }, [open]);
  useEffect(() => onSetVideoRequest(file => { setWanted(file); setRound(n => n + 1); setOpen(true); }), []);

  const location = useLocation();
  const navigationType = useNavigationType();
  const seenKey = useRef(location.key);
  useEffect(() => {
    if (seenKey.current === location.key) return;
    seenKey.current = location.key;
    if (navigationType !== "REPLACE") setOpen(false);
  }, [location.key, navigationType]);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        onInteractOutside={event => {
          const at = event.target;
          if (at instanceof Element && at.closest("[data-sonner-toaster]")) event.preventDefault();
        }}
        className="flex max-h-[min(92dvh,1040px)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[min(112rem,calc(100vw-2rem))]"
      >
        {open && <SetVideoBody key={round} wanted={wanted} />}
      </DialogContent>
    </Dialog>
  );
}
