// Set Builder › «Προετοιμασία gig…»: the set's checklist and «Αντιγραφή σε φάκελο / USB» in one window.
import { useCallback, useEffect, useRef, useState, type ComponentProps } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { api } from "../lib/api";
import { isDesktopRuntime, nativeAction } from "../lib/desktopRuntime";
import { apiMessage } from "../lib/facets";
import {
  GIG_DESCRIPTION, GIG_TITLE, gigSummary, type CopyDestination, type CopyJob, type CopyPlan, type GigCheck, type GigFix,
  type GigRowView,
} from "../lib/gigPrep";
import { Checklist } from "../lib/icons";
import { usePlayer } from "../lib/player";
import { openSettings } from "../lib/settingsWindow";
import { GigChecklist, GigCopyPanel, type GigFilter } from "./GigPrepView";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/dialog";
import { LoadingLine } from "./ui/LoadingLine";

const POLL_MS = 500;

export default function GigPrepDialog({ setId, open, onOpenChange, onCloseAutoFocus }: {
  setId: number | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCloseAutoFocus?: ComponentProps<typeof DialogContent>["onCloseAutoFocus"];
}) {
  const navigate = useNavigate();
  const { load } = usePlayer();
  const desktop = isDesktopRuntime();
  const [check, setCheck] = useState<GigCheck | null>(null);
  const [checkError, setCheckError] = useState("");
  const [filter, setFilter] = useState<GigFilter>("work");
  const [destination, setDestination] = useState<CopyDestination>("export");
  const [numbered, setNumbered] = useState(true);
  const [plan, setPlan] = useState<CopyPlan | null>(null);
  const [planError, setPlanError] = useState("");
  const [job, setJob] = useState<CopyJob | null>(null);
  const [busy, setBusy] = useState(false);
  const planRequest = useRef(0);

  useEffect(() => {
    if (!open || setId == null) return;
    let active = true;
    setCheck(null);
    setCheckError("");
    api.gigCheck(setId).then(result => { if (active) setCheck(result); }, error => { if (active) setCheckError(apiMessage(error)); });
    api.gigCopyStatus().then(result => { if (active) setJob(result.job && result.job.set_id === setId ? result.job : null); }, () => {});
    return () => { active = false; };
  }, [open, setId]);

  const refreshPlan = useCallback(() => {
    if (setId == null) return;
    const request = ++planRequest.current;
    api.gigCopyPlan(setId, destination, numbered).then(
      result => { if (request === planRequest.current) { setPlan(result); setPlanError(""); } },
      error => { if (request === planRequest.current) { setPlan(null); setPlanError(apiMessage(error)); } },
    );
  }, [setId, destination, numbered]);

  useEffect(() => { if (open) refreshPlan(); }, [open, refreshPlan]);

  // Follow a running copy; when it ends, read the plan again (the next copy's folder name moves on).
  const running = job?.state === "running";
  useEffect(() => {
    if (!open || !running) return;
    const timer = window.setInterval(() => {
      api.gigCopyStatus().then(result => {
        setJob(result.job);
        if (result.job?.state !== "running") refreshPlan();
      }, () => {});
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [open, running, refreshPlan]);

  function fix(row: GigRowView, where: GigFix) {
    if (where === "deck") {
      if (!load("A", row.track, { play: false, ifIdle: true }) && !load("B", row.track, { play: false, ifIdle: true })) {
        toast.error("Και τα δύο decks παίζουν: το track δεν φορτώθηκε.");
        return;
      }
      onOpenChange(false);
      return;
    }
    onOpenChange(false);
    if (where === "library") navigate(`/library?track=${row.track.id}`);
    else openSettings(where === "analysis" ? "analysis" : "folders");
  }

  async function pick() {
    setBusy(true);
    try {
      const result = await api.pickGigCopyFolder();
      if (!result.canceled) refreshPlan();
    } catch (error) {
      toast.error("Ο φάκελος δεν επιλέχθηκε", { description: apiMessage(error) });
    } finally {
      setBusy(false);
    }
  }

  async function start() {
    if (setId == null) return;
    setBusy(true);
    try {
      setJob(await api.startGigCopy(setId, destination, numbered));
    } catch (error) {
      toast.error("Η αντιγραφή δεν ξεκίνησε", { description: apiMessage(error) });
      refreshPlan();
    } finally {
      setBusy(false);
    }
  }

  async function stop() {
    try {
      setJob((await api.stopGigCopy()).job);
    } catch (error) {
      toast.error("Η διακοπή απέτυχε", { description: apiMessage(error) });
    }
  }

  function reveal() {
    void nativeAction("reveal_path", { gig_copy: true }).catch(error =>
      toast.error("Ο φάκελος δεν άνοιξε", { description: apiMessage(error) }));
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-3xl" onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Checklist size={20} aria-hidden="true" className="text-cm-cyan" />{GIG_TITLE}</DialogTitle>
          <DialogDescription>{GIG_DESCRIPTION}</DialogDescription>
        </DialogHeader>
        <div className="-mx-1 min-h-0 flex-1 space-y-4 overflow-y-auto px-1 scroll-fade-y">
          {checkError ? <p role="alert" className="text-sm text-cm-rose">{checkError}</p>
            : check ? <GigChecklist summary={gigSummary(check)} filter={filter} onFilter={setFilter} onFix={fix} />
              : <LoadingLine label="Έλεγχος του set…" />}
          <GigCopyPanel desktop={desktop} destination={destination} numbered={numbered} plan={plan} planError={planError}
            job={job} busy={busy} onDestination={setDestination} onNumbered={setNumbered} onPick={() => void pick()}
            onStart={() => void start()} onStop={() => void stop()} onReveal={reveal} />
        </div>
      </DialogContent>
    </Dialog>
  );
}
