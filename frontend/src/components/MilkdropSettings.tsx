// Settings › «Εμφάνιση» › «MilkDrop»: «Οπτικά»'s MilkDrop scene. The presets live in CrateMind's own folder in its app
// data (backend api/milkdrop.py): the card counts them, opens the folder on desktop, downloads presets or images into it, and
// holds the scene's three settings. Nothing here plays: the scene reads the preferences when it starts.
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { api } from "../lib/api";
import { isDesktopRuntime, nativeAction } from "../lib/desktopRuntime";
import { usePref } from "../lib/prefs";
import {
  PACKS, RESOLUTIONS, SECONDS_MAX, SECONDS_MIN, announceMilkdropFolder, fpsOf, resolutionOf, secondsOf,
  type MilkdropJob, type MilkdropOverview, type MilkdropPack,
} from "../lib/projectm";
import { anchorDomId } from "../lib/settingsSections";
import { ChoiceGroup, SettingRow, SettingsCard } from "./settings/SettingRow";
import { Button } from "./ui/button";
import { Slider } from "./ui/slider";

export const MILKDROP_FLASH_WARNING =
  "Τα presets δεν έχουν ελεγχθεί για αναλαμπές (φωτοευαισθησία): πρόσεχε σε προβολέα μπροστά σε κοινό. Στα 60 καρέ το δευτερόλεπτο πολλά κινούνται και αναβοσβήνουν πιο γρήγορα.";
export const MILKDROP_FPS_HELP =
  "Στα 60 καρέ τα περισσότερα presets κινούνται πιο γρήγορα απ' ό,τι στα 30, και κάποια αναβοσβήνουν πιο συχνά.";
export const MILKDROP_RESOLUTION_HELP =
  "«Πλήρης»: όσο το παράθυρο, έως το εμβαδόν του 1920×1080. «Μισή» και «Ένα τέταρτο» κόβουν κάθε πλευρά στο μισό ή στο τέταρτο· η εικόνα απλώνεται στο παράθυρο.";

export const MILKDROP_TEXTURES_HELP =
  "Κάποια presets ζωγραφίζουν με εικόνες (σύννεφα, ουρανός, κύτταρα…). Χωρίς αυτές παίζουν με κενό στη θέση τους. Δικές σου εικόνες μπαίνουν στον υποφάκελο textures.";

const PACK_NAME: Record<MilkdropPack, string> = { original: "των αρχικών presets του MilkDrop", cream: "του Cream of the Crop", textures: "των εικόνων" };
const megabytes = (bytes: number) => `${(bytes / 1_048_576).toLocaleString("el-GR", { maximumFractionDigits: 1 })} MB`;
const count = (n: number) => n.toLocaleString("el-GR");

/** The running download's line: the backend's own Greek line when it sends one. */
export function jobLine(job: MilkdropJob): string {
  if (job.message) return job.message;
  return `Λήψη ${PACK_NAME[job.pack]}: ${megabytes(job.bytes)}, ${count(job.published)} νέα presets`;
}

/** The download phase's share done (0..1), or null when there is nothing to measure it against. */
export function jobShare(job: MilkdropJob): number | null {
  if (job.state !== "running" || job.phase !== "download" || !(job.expected > 0)) return null;
  return Math.min(1, Math.max(0, job.bytes / job.expected));
}

/** The end of a download, as its toast says it: the backend's line, else one made from the counts. */
export function jobEndText(job: MilkdropJob): string {
  if (job.message) return job.message;
  if (job.state === "done") return `Η λήψη ${PACK_NAME[job.pack]} τελείωσε: ${count(job.published)} νέα presets, ${count(job.skipped)} υπήρχαν ήδη.`;
  if (job.state === "stopped") return `Η λήψη ${PACK_NAME[job.pack]} σταμάτησε: ${count(job.published)} νέα presets έμειναν στον φάκελο.`;
  return `Η λήψη ${PACK_NAME[job.pack]} απέτυχε.`;
}

export interface MilkdropSettingsViewProps {
  overview: MilkdropOverview | null;
  /** Why the overview could not be read (the backend's Greek detail), or null. */
  unreadable: string | null;
  desktop: boolean;
  seconds: number;
  fps: number;
  resolution: string;
  onSeconds: (seconds: number) => void;
  onFps: (fps: 30 | 60) => void;
  onResolution: (resolution: "quarter" | "half" | "full") => void;
  onOpenFolder: () => void;
  onDownload: (pack: MilkdropPack) => void;
  onStop: () => void;
}

export function MilkdropSettingsView({ overview, unreadable, desktop, seconds, fps, resolution, onSeconds, onFps, onResolution,
  onOpenFolder, onDownload, onStop }: MilkdropSettingsViewProps) {
  const job = overview?.job ?? null;
  const running = job?.state === "running";
  const secondsText = `${seconds} δευτερόλεπτα`;
  return (
    <SettingsCard id={anchorDomId("milkdrop")} title="MilkDrop"
      description="Η σκηνή MilkDrop των «Οπτικών»: projectM με τα presets του δικού της φακέλου.">
      <SettingRow label="Presets" help={MILKDROP_FLASH_WARNING}>
        <span className="text-xs text-cm-muted" data-milkdrop-count>
          {overview ? `${count(overview.count)} presets · ${overview.textures === 1 ? "1 εικόνα" : `${count(overview.textures)} εικόνες`}` : unreadable ?? "Φόρτωση…"}
        </span>
      </SettingRow>
      {overview && (
        <div className="flex flex-col gap-2 px-4" data-milkdrop-folder>
          <p className="text-xs text-cm-muted">
            Στον φάκελο <span className="break-all font-mono text-cm-text">{overview.folder}</span>
          </p>
          {desktop && (
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" onClick={onOpenFolder} data-milkdrop-open>Άνοιγμα φακέλου</Button>
              <span className="text-xs text-cm-muted">Πρόσθεσε αρχεία .milk σε αυτόν τον φάκελο.</span>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {PACKS.map(item => (
              <Button key={item.pack} variant="outline" size="sm" disabled={running}
                onClick={() => onDownload(item.pack)} data-milkdrop-download={item.pack}>
                {item.label}
              </Button>
            ))}
          </div>
          {running && job && (
            <div className="flex flex-col gap-1.5" data-milkdrop-job>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-cm-text">{jobLine(job)}</span>
                <Button variant="ghost" size="xs" onClick={onStop}>Διακοπή</Button>
              </div>
              {jobShare(job) !== null && (
                <div role="progressbar" aria-label="Λήψη presets" aria-valuemin={0} aria-valuemax={100}
                  aria-valuenow={Math.round((jobShare(job) ?? 0) * 100)} className="h-1 w-64 overflow-hidden rounded-full bg-cm-contrast/10">
                  <div className="h-full bg-cm-cyan" style={{ width: `${Math.round((jobShare(job) ?? 0) * 100)}%` }} />
                </div>
              )}
            </div>
          )}
          <p className="text-xs text-cm-muted">Κατέβασε ξανά τα πακέτα presets για να εμφανιστούν οι κατηγορίες τους. Αρχεία από άλλο πακέτο που δεν ταιριάζουν κρατούν την κατηγορία που είχαν, αν είχαν κάποια.</p>
          <p className="text-xs text-cm-muted">{MILKDROP_TEXTURES_HELP}</p>
          <p className="text-2xs text-cm-faint">
            {PACKS.map(item => `${item.name}: ${item.size}`).join(" · ")}. Τα πακέτα έρχονται από το GitHub
            του projectM· ένα αρχείο που υπάρχει ήδη στον φάκελο δεν αντικαθίσταται.
          </p>
        </div>
      )}
      <SettingRow label="Χρόνος ανά preset" help="Κάθε πόσο αλλάζει preset μόνη της η σκηνή, όταν είναι ανοιχτή η «Αυτόματη αλλαγή».">
        <div className="flex w-64 items-center gap-3">
          <Slider min={SECONDS_MIN} max={SECONDS_MAX} step={5} value={[seconds]} aria-label="Χρόνος ανά preset" aria-valuetext={secondsText}
            onValueChange={([next]) => onSeconds(next)} />
          <span className="w-28 shrink-0 text-right font-mono text-2xs tabular-nums text-cm-text">{secondsText}</span>
        </div>
      </SettingRow>
      <SettingRow label="Ρυθμός καρέ" help={MILKDROP_FPS_HELP}>
        <ChoiceGroup ariaLabel="Ρυθμός καρέ" value={String(fps) as "30" | "60"} onChange={value => onFps(value === "30" ? 30 : 60)}
          options={[{ value: "30", label: "30 fps" }, { value: "60", label: "60 fps" }]} />
      </SettingRow>
      <SettingRow label="Ανάλυση" help={MILKDROP_RESOLUTION_HELP}>
        <ChoiceGroup ariaLabel="Ανάλυση" value={resolution as "quarter" | "half" | "full"} onChange={onResolution}
          options={RESOLUTIONS.map(item => ({ value: item.value, label: item.label }))} />
      </SettingRow>
    </SettingsCard>
  );
}

/** How often a running download is asked about (ms). */
const JOB_POLL_MS = 1000;

export function MilkdropSettings() {
  const [overview, setOverview] = useState<MilkdropOverview | null>(null);
  const [unreadable, setUnreadable] = useState<string | null>(null);
  const [seconds, setSeconds] = usePref("visualsMilkdropSeconds");
  const [fps, setFps] = usePref("visualsMilkdropFps");
  const [resolution, setResolution] = usePref("visualsMilkdropResolution");
  const alive = useRef(true);
  const lastState = useRef<string | null>(null);

  const read = useCallback(() => api.milkdrop().then(next => {
    if (!alive.current) return;
    setOverview(next);
    setUnreadable(null);
    const was = lastState.current;
    lastState.current = next.job?.state ?? null;
    if (was === "running" && next.job && next.job.state !== "running") {
      announceMilkdropFolder();
      const text = jobEndText(next.job);
      if (next.job.state === "failed") toast.error(text);
      else if (next.job.state === "stopped") toast.info(text);
      else toast.success(text);
    }
  }, error => { if (alive.current) setUnreadable((error as Error).message || "Δεν ήταν δυνατή η ανάγνωση του φακέλου."); }), []);

  useEffect(() => {
    alive.current = true;
    void read();
    return () => { alive.current = false; };
  }, [read]);

  const running = overview?.job?.state === "running";
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => { void read(); }, JOB_POLL_MS);
    return () => clearInterval(timer);
  }, [running, read]);

  const download = (pack: MilkdropPack) => {
    api.downloadMilkdrop(pack).then(job => {
      lastState.current = "running";
      setOverview(current => (current ? { ...current, job } : current));
      void read();
    }, error => toast.error((error as Error).message));
  };
  const stop = () => { api.stopMilkdropJob().then(() => read(), error => toast.error((error as Error).message)); };
  const openFolder = () => {
    void nativeAction("reveal_path", { milkdrop: true }).catch(error => toast.error((error as Error).message));
  };

  return (
    <MilkdropSettingsView overview={overview} unreadable={unreadable} desktop={isDesktopRuntime()}
      seconds={secondsOf(seconds)} fps={fpsOf(fps)} resolution={resolutionOf(resolution)}
      onSeconds={setSeconds} onFps={setFps} onResolution={setResolution}
      onOpenFolder={openFolder} onDownload={download} onStop={stop} />
  );
}
