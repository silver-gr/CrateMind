import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { ANALYSIS_FINISHED } from "../../lib/bpmUpdates";
import { analyzeWaiting, useRunningJob, waitingText, type AnalysisPending } from "../../lib/jobRun";
import { Button } from "../ui/button";

/**
 * One calm line under the Library's toolbar when tracks wait for work «BPM + Key · μόνο νέα» would do (new files, or
 * an analysis from before an update raised a method), with the count and the button. One count request per visit and
 * one after each scan or analysis that ends; nothing per keystroke. It shows nothing while a job runs, while the count
 * is not known (a failed read is not "none wait") and when none waits.
 */
export function AnalysisWaitingLine() {
  const job = useRunningJob();
  const [pending, setPending] = useState<AnalysisPending | null>(null);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    let alive = true;
    const read = () => { api.analysisPending().then(counts => { if (alive) setPending(counts); }, () => { if (alive) setPending(null); }); };
    read();
    window.addEventListener(ANALYSIS_FINISHED, read);
    return () => { alive = false; window.removeEventListener(ANALYSIS_FINISHED, read); };
  }, []);

  const text = pending && waitingText(pending);
  if (!text || job !== null) return null;
  return (
    <div role="status" data-tour="analysis-waiting" className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-cm-muted">
      <span>{text}</span>
      <Button type="button" variant="outline" size="xs" disabled={starting}
        onClick={() => { setStarting(true); void analyzeWaiting().finally(() => setStarting(false)); }}>
        BPM + Key · μόνο νέα
      </Button>
    </div>
  );
}
