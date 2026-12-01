import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { api } from "../lib/api";
import type { BackupBundle, BackupsOverview } from "../lib/backups";
import { nativeAction, stopMediaPlayback } from "../lib/desktopRuntime";
import { apiMessage } from "../lib/facets";
import { usePlayer } from "../lib/player";
import { preferenceStorage } from "../lib/preferenceStorage";
import { BackupListView, RestoreDialog } from "./BackupList";
import { LoadingLine } from "./ui/LoadingLine";

/** How long the page waits for the shell's restart before it asks the user to close and open the app. */
const RESTART_WAIT_MS = 20_000;

/**
 * Rows of Settings › «Σύστημα» › «Αντίγραφα ασφαλείας» (desktop app): the kept backup bundles, newest first, each with
 * «Επαναφορά…». The request only checks and records; the swap is made when the app starts again.
 */
export function BackupRestoreSettings() {
  const [overview, setOverview] = useState<BackupsOverview | null>(null);
  const [error, setError] = useState("");
  const [asked, setAsked] = useState<BackupBundle | null>(null);
  const [working, setWorking] = useState(false);
  const [restart, setRestart] = useState<"automatic" | "manual" | null>(null);
  const { clear } = usePlayer();

  const refresh = useCallback(async () => {
    try {
      setOverview(await api.backups());
      setError("");
    } catch (reason) {
      setError(apiMessage(reason));
    }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  useEffect(() => {
    if (restart !== "automatic") return;
    const timer = window.setTimeout(() => setRestart("manual"), RESTART_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [restart]);

  async function confirm() {
    if (!asked) return;
    setWorking(true);
    try {
      await preferenceStorage.flush();
      const done = await api.restoreBackup(asked.name);
      stopMediaPlayback();
      clear();
      setRestart(done.restart);
    } catch (reason) {
      toast.error(apiMessage(reason));
    } finally {
      setWorking(false);
      setAsked(null);
      await refresh();
    }
  }

  function reveal(bundle: BackupBundle) {
    void nativeAction("reveal_path", { backup: bundle.name }).catch(reason => toast.error((reason as Error).message));
  }

  if (error && !overview) return <p role="alert" className="px-4 text-xs text-cm-rose">{error}</p>;
  if (!overview) return <LoadingLine className="py-3" />;
  return (
    <>
      <BackupListView overview={overview} restart={restart} onAsk={setAsked} onReveal={reveal} />
      <RestoreDialog
        bundle={asked}
        libraryHasIdentity={overview.identity}
        busy={working}
        onCancel={() => setAsked(null)}
        onConfirm={() => void confirm()}
      />
    </>
  );
}
