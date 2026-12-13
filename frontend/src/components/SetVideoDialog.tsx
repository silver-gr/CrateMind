import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { useLocation, useNavigationType } from "react-router-dom";
import { Dialog as DialogPrimitive } from "radix-ui";
import { Dialog, DialogContent } from "./ui/dialog";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Textarea } from "./ui/textarea";
import { ChoiceSwitch } from "./ui/ChoiceSwitch";
import { LoadingLine } from "./ui/LoadingLine";
import { StatusMark, type StatusMarkStatus } from "./ui/StatusMark";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { api } from "../lib/api";
import { copyText } from "../lib/clipboard";
import { isDesktopRuntime } from "../lib/desktopRuntime";
import { revealExport } from "../lib/exportDone";
import { Copy, FolderOpen, Movie, StopSquare } from "../lib/icons";
import { noteWindowOpen } from "../lib/openWindows";
import {
  audioNote, chapterProblems, dayText, drawStill, lengthText, onSetVideoRequest, recordingLabel, videoStatusText,
} from "../lib/setVideo";
import type { RecordingFile, RecordingTracklist, RecordingVideoStatus } from "../lib/types";

const POLL_MS = 1000;

type StillChoice = "wave" | "own";

/** The window's state, so the view renders without a backend (tests). */
export interface SetVideoViewProps {
  files: RecordingFile[] | null;
  file: string | null;
  onFile: (file: string) => void;
  tracklist: RecordingTracklist | null;
  failed: string | null;
  text: string;
  onText: (text: string) => void;
  title: string;
  onTitle: (title: string) => void;
  still: StillChoice;
  onStill: (still: StillChoice) => void;
  ownImage: File | null;
  onOwnImage: (file: File | null) => void;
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

export function SetVideoView(props: SetVideoViewProps) {
  const titleId = useId();
  const { files, file, tracklist, video } = props;
  const current = files?.find(entry => entry.file === file) ?? null;
  const problems = props.text.trim() ? chapterProblems(props.text, current?.seconds ?? null) : [];
  const running = video.state === "running";
  // While the picture is drawn (about 20 s) the choices are held too: the video is made of what was chosen at the press.
  const busy = running || props.starting;
  const ours = video.state !== "idle" && video.source === file;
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
      <div className="scroll-fade-y min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain px-6 py-5">
        {files === null && !props.failed ? <LoadingLine label="Φόρτωση εγγραφών…" />
          : files !== null && files.length === 0 ? (
            props.failed ? <p role="alert" className="text-ui text-cm-rose">{props.failed}</p>
              : <p className="text-sm text-cm-muted">Δεν υπάρχει εγγραφή στον φάκελο export. Πάτα REC στην πάνω μπάρα για να γράψεις ένα set.</p>
          ) : (
            <>
              {files && files.length > 0 && (
                <label className="flex flex-wrap items-center justify-between gap-2">
                  <span className="micro-caption text-cm-faint">Εγγραφή</span>
                  <Select value={file ?? undefined} onValueChange={props.onFile} disabled={busy}>
                    <SelectTrigger size="sm" className="w-[320px] max-w-full text-ui" aria-label="Εγγραφή"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {files.map(entry => <SelectItem key={entry.file} value={entry.file}>{recordingLabel(entry)}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </label>
              )}
              {props.failed && <p role="alert" className="text-ui text-cm-rose">{props.failed}</p>}

              <section aria-labelledby="set-video-list" className="space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <h3 id="set-video-list" className="micro-label">Λίστα με χρόνους</h3>
                  <Button size="sm" variant="outline" disabled={!props.text.trim()} onClick={() => void copyText(props.text)}>
                    <Copy aria-hidden="true" /> Αντιγραφή
                  </Button>
                </div>
                {tracklist === null && !props.failed ? <LoadingLine label="Φόρτωση λίστας…" /> : (
                  <>
                    {tracklist?.notes.map(note => <p key={note} className="text-ui text-cm-amber">{note}</p>)}
                    <Textarea
                      aria-label="Λίστα με χρόνους"
                      data-set-video-text
                      value={props.text}
                      onChange={event => props.onText(event.target.value)}
                      onClear={() => props.onText("")}
                      spellCheck={false}
                      rows={8}
                      className="max-h-72 font-mono text-xs leading-5"
                    />
                    {problems.length > 0 && (
                      <ul className="space-y-0.5 text-ui text-cm-amber">{problems.map(problem => <li key={problem}>{problem}</li>)}</ul>
                    )}
                    <p className="text-xs text-cm-faint">
                      Οι χρόνοι βγαίνουν από το «Ιστορικό»: η στιγμή που κάθε κομμάτι άρχισε να ακούγεται στα decks. Διόρθωσε ό,τι θέλεις πριν την αντιγραφή.
                    </p>
                  </>
                )}
              </section>

              <section aria-labelledby="set-video-mp4" className="space-y-3">
                <h3 id="set-video-mp4" className="micro-label">Βίντεο (MP4, 2560 × 1440)</h3>
                <div className="block space-y-1">
                  <label htmlFor={titleId} className="micro-caption text-cm-faint">Τίτλος στην εικόνα</label>
                  <Input id={titleId} value={props.title} onChange={event => props.onTitle(event.target.value)} disabled={busy || props.still === "own"} maxLength={120} />
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <ChoiceSwitch
                    ariaLabel="Εικόνα του βίντεο"
                    value={props.still}
                    onChange={props.onStill}
                    disabled={busy}
                    options={[{ value: "wave", label: "Κυματομορφή της εγγραφής" }, { value: "own", label: "Δική μου εικόνα" }]}
                  />
                  {props.still === "own" && (
                    <input
                      type="file"
                      accept="image/png,image/jpeg"
                      aria-label="Δική μου εικόνα"
                      disabled={busy}
                      onChange={event => props.onOwnImage(event.target.files?.[0] ?? null)}
                      className="text-ui text-cm-muted file:mr-3 file:rounded-md file:border file:border-cm-border file:bg-transparent file:px-3 file:py-1 file:text-ui file:text-cm-text"
                    />
                  )}
                </div>
                {current && <p className="text-xs text-cm-faint">{audioNote(current.audio)}</p>}
                <div className="flex flex-wrap items-center gap-3">
                  {running && ours ? (
                    <Button size="sm" variant="outline" disabled={props.stopping} onClick={props.onStop}><StopSquare aria-hidden="true" /> Διακοπή</Button>
                  ) : (
                    <Button size="sm" disabled={!file || props.starting || running || (props.still === "own" && !props.ownImage)} onClick={props.onMake}>
                      <Movie aria-hidden="true" /> Δημιουργία βίντεο
                    </Button>
                  )}
                  {ours && (
                    <span role="status" className="flex min-w-0 items-center gap-2 text-ui text-cm-muted">
                      <StatusMark status={markOf(video)} progress={video.state === "running" ? video.share : null} srText="" />
                      <span className="min-w-0 truncate">{videoStatusText(video)}</span>
                    </span>
                  )}
                  {ours && video.state === "done" && props.desktop && (
                    <Button size="sm" variant="outline" onClick={() => revealExport(video.output)}>
                      <FolderOpen aria-hidden="true" /> Εμφάνιση στον φάκελο
                    </Button>
                  )}
                </div>
                {props.starting && <LoadingLine label="Φτιάχνεται η εικόνα από την κυματομορφή… (για ένα set 90 λεπτών, περίπου 20″)" />}
                {running && !ours && <p className="text-xs text-cm-faint">Φτιάχνεται βίντεο άλλης εγγραφής ({video.source}).</p>}
              </section>
            </>
          )}
      </div>
    </>
  );
}

const POLL_FAILURES_MAX = 10;
const POLL_LOST = "Η εφαρμογή δεν απαντά· δεν είναι γνωστό αν το βίντεο τελείωσε. Άνοιξε ξανά το παράθυρο σε λίγο.";

function SetVideoBody({ wanted }: { wanted: string | undefined }) {
  const [files, setFiles] = useState<RecordingFile[] | null>(null);
  const [file, setFile] = useState<string | null>(wanted ?? null);
  const [tracklist, setTracklist] = useState<RecordingTracklist | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [title, setTitle] = useState("DJ set");
  const [still, setStill] = useState<StillChoice>("wave");
  const [ownImage, setOwnImage] = useState<File | null>(null);
  const [video, setVideo] = useState<RecordingVideoStatus>({ state: "idle" });
  const [starting, setStarting] = useState(false);
  const [stopping, setStopping] = useState(false);
  // False once the window closed: a picture still being drawn then posts nothing.
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);

  useEffect(() => {
    let live = true;
    api.recordingFiles().then(list => {
      if (!live) return;
      setFiles(list);
      setFile(current => (current && list.some(entry => entry.file === current) ? current : list[0]?.file ?? null));
    }, error => { if (live) { setFiles([]); setFailed((error as Error).message); } });
    api.recordingVideoStatus().then(status => { if (live) setVideo(status); }, () => {});
    return () => { live = false; };
  }, []);

  useEffect(() => {
    if (!file) return;
    let live = true;
    setTracklist(null);
    setFailed(null);
    setText(""); // never the previous recording's chapters under this one
    api.recordingTracklist(file).then(list => {
      if (!live) return;
      setTracklist(list);
      setText(list.text);
    }, error => { if (live) setFailed((error as Error).message); });
    return () => { live = false; };
  }, [file]);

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

  const make = async () => {
    if (!file) return;
    const source = file;
    setStarting(true);
    try {
      let image: Blob | null = ownImage;
      if (still === "wave") {
        const current = files?.find(entry => entry.file === source);
        const subtitle = [dayText(current?.started_at ?? tracklist?.started_at ?? null), lengthText(current?.seconds ?? null)]
          .filter(Boolean).join(" · ");
        try {
          image = await drawStill({ title: title.trim() || "DJ set", subtitle }, await api.recordingWaveform(source));
        } catch {
          image = null; // the backend then draws the waveform on black itself
        }
      }
      if (!mounted.current) return;
      const status = await api.recordingVideoStart(source, image);
      if (mounted.current) setVideo(status);
    } catch (error) {
      if (!mounted.current) return;
      setVideo({ state: "failed", id: "", source, output: "", seconds: null, done_seconds: 0, share: null, copy_audio: false,
        message: (error as Error).message });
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
      toast.error((error as Error).message);
    } finally {
      if (mounted.current) setStopping(false);
    }
  };

  return (
    <SetVideoView
      files={files} file={file} onFile={setFile} tracklist={tracklist} failed={failed} text={text} onText={setText}
      title={title} onTitle={setTitle} still={still}
      onStill={choice => { setStill(choice); if (choice === "wave") setOwnImage(null); }}
      ownImage={ownImage} onOwnImage={setOwnImage}
      video={video} starting={starting} onMake={() => void make()} stopping={stopping} onStop={() => void stop()}
      desktop={isDesktopRuntime()}
    />
  );
}

/**
 * «Πακέτο για YouTube»: a set recording's chapters and its MP4, in a window over whatever page is showing. Mounted
 * once in AppShell and opened only through `openSetVideo` (the recording's toast and «Ιστορικό»). A video under way
 * keeps going when the window closes; opening it again shows its progress.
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
        className="flex max-h-[min(88dvh,860px)] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"
      >
        {open && <SetVideoBody key={round} wanted={wanted} />}
      </DialogContent>
    </Dialog>
  );
}
