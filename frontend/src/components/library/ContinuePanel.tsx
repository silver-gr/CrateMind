import { useEffect, useState } from "react";
import { toast } from "sonner";
import { GlassCard } from "../ui/GlassCard";
import { KeyLabel } from "../ui/KeyBadge";
import { Button } from "../ui/button";
import { api } from "../../lib/api";
import { bpmColor } from "../../lib/bpmColor";
import { ANALYSIS_FINISHED, BPM_UPDATED, applyBpmFields, type BpmUpdatedDetail } from "../../lib/bpmUpdates";
import { keyColor, shownKey, type KeyFormat } from "../../lib/camelot";
import { collectDeckTracks, relativeTime, RECENT_PLAYS_QUERY, recentPlays } from "../../lib/deckHistory";
import { usePlayer, type DeckId } from "../../lib/player";
import { usePref } from "../../lib/prefs";
import { effectiveBpm } from "../../lib/tempo";
import type { Track } from "../../lib/types";

/** The «Συνέχεια» drawer's width: its two lists side by side (from 720 px of panel), each row's deck and «πριν …» whole. */
export const CONTINUE_DRAWER_WIDTH = 960;

export function ContinuePanel() {
  const { load: loadDeck } = usePlayer();
  const [keyFormat] = usePref("keyFormat");
  // «Συνέχεια»: the last played tracks (null while loading).
  const [plays, setPlays] = useState<Track[] | null>(null);
  const [playsError, setPlaysError] = useState(false);
  // A finished analysis refetches both «Συνέχεια» track lists quietly.
  const [analysisTick, setAnalysisTick] = useState(0);
  useEffect(() => {
    let active = true;
    api.listTracks(RECENT_PLAYS_QUERY, 0).then(rows => { if (active) { setPlays(recentPlays(rows)); setPlaysError(false); } })
      .catch(() => { if (active) setPlaysError(true); });
    return () => { active = false; };
  }, [analysisTick]);
  // The tracks last loaded into a deck on this device, fetched fresh; deleted (404) ones are skipped.
  const [deckLoads] = usePref("recentDeckLoads");
  const deckLoadIds = deckLoads.slice(0, 8).map((e) => e.id).join(",");
  const [deckTracks, setDeckTracks] = useState<Map<number, Track> | null>(null);
  const [deckTracksError, setDeckTracksError] = useState(false);
  useEffect(() => {
    let active = true;
    const ids = deckLoadIds ? deckLoadIds.split(",").map(Number) : [];
    void Promise.allSettled(ids.map((id) => api.getTrack(id))).then((results) => {
      if (!active) return;
      const { found, failed } = collectDeckTracks(results);
      setDeckTracks(found);
      setDeckTracksError(failed);
    });
    return () => { active = false; };
  }, [deckLoadIds, analysisTick]);
  // A deck «×½ / ×2» patches the shown rows, so «→ Deck» loads the fixed BPM.
  useEffect(() => {
    function onBpmUpdated(e: Event) {
      const detail = (e as CustomEvent<BpmUpdatedDetail>).detail;
      if (!detail) return;
      const patch = (t: Track) => (t.id === detail.trackId ? applyBpmFields(t, detail.fields) : t);
      setDeckTracks((m) => m && new Map([...m].map(([id, t]) => [id, patch(t)])));
      setPlays((rows) => rows && rows.map(patch));
    }
    const onAnalysisFinished = () => setAnalysisTick((n) => n + 1);
    window.addEventListener(BPM_UPDATED, onBpmUpdated);
    window.addEventListener(ANALYSIS_FINISHED, onAnalysisFinished);
    return () => {
      window.removeEventListener(BPM_UPDATED, onBpmUpdated);
      window.removeEventListener(ANALYSIS_FINISHED, onAnalysisFinished);
    };
  }, []);
  const recentLoads = deckTracks === null ? null : deckLoads.slice(0, 8).flatMap((e) => {
    const track = deckTracks.get(e.id);
    return track ? [{ ...e, track }] : [];
  });
  function loadOnDeck(deck: DeckId, track: Track) {
    if (!loadDeck(deck, track, { play: false, ifIdle: true })) toast.info(`Το Deck ${deck} παίζει — δεν φορτώθηκε`);
  }

  return (
    <div className="@container/continue min-w-0 p-3">
    <div className="grid min-w-0 items-start gap-3 @min-[720px]/continue:grid-cols-2">
      <GlassCard className="min-w-0 py-3">
        <h3 className="mb-1 px-4 text-ui font-semibold text-cm-text">Φορτώθηκαν πρόσφατα</h3>
        {deckTracksError ? (
          <p role="alert" className="px-4 py-2 text-sm text-cm-rose">Δεν ήταν δυνατή η φόρτωση των πρόσφατων φορτώσεων.</p>
        ) : recentLoads === null ? (
          <p className="px-4 py-2 text-sm text-cm-faint">…</p>
        ) : recentLoads.length === 0 ? (
          <p className="px-4 py-2 text-sm text-cm-muted">Δεν έχει φορτωθεί ακόμη κάποιο κομμάτι σε deck.</p>
        ) : (
          <ul className="divide-y divide-cm-contrast/6">
            {recentLoads.map((e) => (
              <ContinueRow
                key={e.id}
                track={e.track}
                keyFormat={keyFormat}
                meta={`Deck ${e.deck} · ${relativeTime(e.at, Date.now())}`}
                onDeck={loadOnDeck}
              />
            ))}
          </ul>
        )}
      </GlassCard>
      <GlassCard className="min-w-0 py-3">
        <h3 className="mb-1 px-4 text-ui font-semibold text-cm-text">Σημειωμένα ως παιγμένα · 30 ημέρες</h3>
        {playsError ? (
          <p role="alert" className="px-4 py-2 text-sm text-cm-rose">Δεν ήταν δυνατή η φόρτωση των πρόσφατων αναπαραγωγών.</p>
        ) : plays === null ? (
          <p className="px-4 py-2 text-sm text-cm-faint">…</p>
        ) : plays.length === 0 ? (
          <p className="px-4 py-2 text-sm text-cm-muted">Κανένα καταγεγραμμένο play τις τελευταίες 30 ημέρες.</p>
        ) : (
          <ul className="divide-y divide-cm-contrast/6">
            {plays.map((t) => (
              <ContinueRow key={t.id} track={t} keyFormat={keyFormat} onDeck={loadOnDeck} />
            ))}
          </ul>
        )}
      </GlassCard>
    </div>
    </div>
  );
}

/** One «Συνέχεια» row: title, artist (and deck/time), coloured tempo and key, and the deck buttons. */
function ContinueRow({ track: t, keyFormat, meta, onDeck }: {
  track: Track;
  keyFormat: KeyFormat;
  meta?: string;
  onDeck: (deck: DeckId, track: Track) => void;
}) {
  const bpm = effectiveBpm(t);
  return (
    <li className="flex items-center gap-2 px-4 py-2">
      <div className="min-w-0 flex-1 overflow-hidden">
        <div className="truncate text-sm text-cm-text">{t.title || t.file_name}</div>
        <div className="flex min-w-0 gap-1 text-xs text-cm-muted">
          <span className="min-w-0 truncate">{t.artist || "—"}</span>
          {meta && <span className="shrink-0 whitespace-nowrap text-cm-faint">· {meta}</span>}
        </div>
      </div>
      <span className="w-14 shrink-0 text-right font-mono text-xs tabular-nums text-cm-muted" style={{ color: bpmColor(bpm) }}>
        {bpm != null ? `${bpm.toFixed(0)} BPM` : "—"}
      </span>
      <span className="w-10 shrink-0 truncate font-mono text-xs text-cm-muted" style={{ color: keyColor(shownKey(t)) }}>
        <KeyLabel track={t} format={keyFormat} />
      </span>
      <div className="flex shrink-0 gap-1">
        <Button type="button" size="sm" variant="outline" aria-label="Φόρτωση στο Deck A"
          className="size-7 p-0 text-xs motion-safe:active:scale-[0.98] transition-transform duration-100 ease-out" onClick={() => onDeck("A", t)}>A</Button>
        <Button type="button" size="sm" variant="outline" aria-label="Φόρτωση στο Deck B"
          className="size-7 p-0 text-xs motion-safe:active:scale-[0.98] transition-transform duration-100 ease-out" onClick={() => onDeck("B", t)}>B</Button>
      </div>
    </li>
  );
}
