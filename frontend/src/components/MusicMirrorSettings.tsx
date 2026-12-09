// Settings › «Συλλογή» › «Αντίγραφο μουσικής», desktop app only: loads the state, asks once a second while a run is
// under way, and says in a toast how a run that this card saw end ended.
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { api } from "../lib/api";
import { apiMessage } from "../lib/facets";
import { recordCounts, recordMark, STATUS_TEXT, type MusicMirror } from "../lib/musicMirror";
import { MusicMirrorView } from "./MusicMirrorView";

export function MusicMirrorSettings() {
  const [state, setState] = useState<MusicMirror | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const wasRunning = useRef<"copy" | "verify" | null>(null);

  const load = useCallback(async () => {
    try {
      const next = await api.musicMirror();
      const ended = wasRunning.current;
      wasRunning.current = next.running?.kind ?? null;
      setState(next);
      const record = ended && !next.running ? (ended === "copy" ? next.last_copy : next.last_verify) : null;
      if (record) {
        const text = `${record.kind === "copy" ? "Αντίγραφο μουσικής" : "Επαλήθευση αντιγράφου"}: ${STATUS_TEXT[record.status] ?? STATUS_TEXT.failed}`;
        const description = record.status === "failed" || record.status === "no_room" ? undefined : recordCounts(record);
        if (recordMark(record) === "done") toast.success(text, { description });
        else toast.warning(text, { description });
      }
    } catch (reason) {
      setError(apiMessage(reason));
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  const running = state?.running != null;
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => void load(), 1000);
    return () => window.clearInterval(timer);
  }, [running, load]);

  async function act(ask: () => Promise<MusicMirror & { canceled?: boolean }>) {
    setBusy(true); setError("");
    try {
      const next = await ask();
      if (next.canceled) return;
      wasRunning.current = next.running?.kind ?? wasRunning.current;
      setState(next);
    } catch (reason) {
      setError(apiMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <MusicMirrorView state={state} busy={busy} error={error}
      onChoose={() => void act(api.chooseMusicMirror)}
      onCopy={() => void act(() => api.runMusicMirror("copy"))}
      onVerify={() => void act(() => api.runMusicMirror("verify"))}
      onStop={() => void act(api.stopMusicMirror)} />
  );
}
