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
  const alive = useRef(true);
  const polling = useRef(false);          // one read at a time: a slow one is never overtaken by the next
  const tickets = useRef(0);              // each request's number, in the order they were sent
  const latest = useRef(0);               // an answer older than one already shown is dropped

  // Every answer goes through here, a poll's or a button's, so a run that ended is announced once, whichever saw it.
  const apply = useCallback((next: MusicMirror, ticket: number) => {
    if (!alive.current || ticket < latest.current) return;
    latest.current = ticket;
    const ended = wasRunning.current;
    wasRunning.current = next.running?.kind ?? null;
    setState(next);
    setError("");
    const record = ended && !next.running ? (ended === "copy" ? next.last_copy : next.last_verify) : null;
    if (record) {
      const text = `${record.kind === "copy" ? "Αντίγραφο μουσικής" : "Επαλήθευση αντιγράφου"}: ${STATUS_TEXT[record.status] ?? STATUS_TEXT.failed}`;
      const description = record.status === "failed" || record.status === "no_room" ? undefined : recordCounts(record);
      if (recordMark(record) === "done") toast.success(text, { description });
      else toast.warning(text, { description });
    }
  }, []);

  const load = useCallback(async () => {
    if (polling.current) return;
    polling.current = true;
    const ticket = ++tickets.current;
    try {
      apply(await api.musicMirror(), ticket);
    } catch (reason) {
      if (alive.current && ticket >= latest.current) setError(apiMessage(reason));
    } finally {
      polling.current = false;
    }
  }, [apply]);

  useEffect(() => {
    alive.current = true;
    void load();
    return () => { alive.current = false; };
  }, [load]);
  const running = state?.running != null;
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => void load(), 1000);
    return () => window.clearInterval(timer);
  }, [running, load]);

  async function act(ask: () => Promise<MusicMirror & { canceled?: boolean }>) {
    setBusy(true); setError("");
    const ticket = ++tickets.current;
    try {
      const next = await ask();
      if (!next.canceled) apply(next, ticket);
    } catch (reason) {
      if (alive.current) setError(apiMessage(reason));
    } finally {
      if (alive.current) setBusy(false);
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
