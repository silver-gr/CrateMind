/** Listening on a row: a short play outside the decks and the recording (lib/excerptPreview.ts), so it never counts as a play. */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { buildBeatGrid, gridBpm, useBeatGridDtoState } from "../../lib/beatGrid";
import { excerptTrackGain, type PreviewBlock } from "../../lib/excerptPreview";
import { excerptListeningVolume, excerptPreview, getExcerptBlock, getExcerptLevel, subscribeExcerptBlock } from "../../lib/excerptPreviewOutput";
import { audioUrl } from "../../lib/player";
import { quantizeGrid } from "../../lib/quantize";
import { effectiveBpm } from "../../lib/tempo";
import { useDownbeat } from "../../lib/trackDownbeat";
import { trackExcerpts } from "../../lib/trackExcerpts";
import { useTrackStructureState } from "../../lib/trackStructureStore";
import type { Track } from "../../lib/types";

export interface Listen {
  /** The row that is heard, or about to be. */
  id: number | null;
  /** From a place, or without one from the track's best part. While a deck plays, a mix or REC runs, it says why not. */
  at(track: Track, seconds?: number): void;
  toggle(track: Track): void;
  /** J and K while something is heard: the new row after a moment, so a row that is only passed stays silent. */
  follow(track: Track): void;
  stop(): void;
  /** Seconds, null until it sounds. */
  position(): number | null;
}

const WHY_NOT: Record<PreviewBlock, string | null> = {
  deck: "Παίζει deck: η ακρόαση θα έβγαινε στην ίδια έξοδο",
  recording: "Η ακρόαση αποσπασμάτων δεν είναι διαθέσιμη κατά την εγγραφή.",
  mix: "Η ακρόαση αποσπασμάτων δεν είναι διαθέσιμη κατά τη μίξη.",
  hidden: null,
};
const FOLLOW_MS = 180;

/** Where a track is worth hearing: undefined while its grid and its parts are read, a third of it when they do not say. */
function useBestPart(track: Track | null): number | undefined {
  const id = track?.id ?? null;
  const dto = useBeatGridDtoState(id, { freshOnly: true });
  const downbeat = useDownbeat(id);
  const structure = useTrackStructureState(id);
  if (!track || dto === undefined || structure === undefined || !(downbeat.ready || downbeat.failed)) return undefined;
  const bpm = effectiveBpm(track), grid = buildBeatGrid(dto, bpm, null, downbeat.value);
  return trackExcerpts(quantizeGrid(grid, gridBpm(grid, bpm) ?? bpm), structure, track.duration)[0]?.start ?? (track.duration ?? 0) / 3;
}

export function useListen(): Listen {
  const [owner] = useState(() => Symbol());
  /** `soon`: its best part is still looked for. */
  const [now, setNow] = useState<{ track: Track; soon: boolean } | null>(null);
  const status = useSyncExternalStore(excerptPreview.subscribe, () => { const shown = excerptPreview.getSnapshot(); return shown?.owner === owner ? shown.status : null; });
  const id = now && (now.soon || (status !== null && status !== "finished" && status !== "error")) ? now.track.id : null;
  const current = useRef(id);
  current.current = id;
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const start = (track: Track, seconds: number) => {
    const gain = excerptTrackGain(track.loudness_lufs, track.loudness_peak_db), end = track.duration || Infinity;
    setNow({ track, soon: false });
    excerptPreview.start({
      owner, url: audioUrl(track.id), clips: [{ kind: "groove", start: Math.max(0, Math.min(seconds, end - 1)), end }],
      gain: () => gain * (getExcerptLevel() / 100) * excerptListeningVolume(),
    });
  };
  const best = useBestPart(now?.soon ? now.track : null);
  // In the same breath as the press when all of it is in memory.
  useLayoutEffect(() => { if (now?.soon && best !== undefined) start(now.track, best); }, [now, best]);

  /** The timer first: the preview ends by itself on a deck, REC, a mix or a hidden window, but a timer would start the next row. */
  const stop = useCallback(() => {
    clearTimeout(timer.current);
    setNow(null);
    excerptPreview.release(owner);
  }, []);
  const at = useCallback((track: Track, seconds?: number) => {
    stop();
    const block = getExcerptBlock(), why = block && WHY_NOT[block];
    if (why) toast.info(why);
    if (block) return;
    if (seconds === undefined) setNow({ track, soon: true }); else start(track, seconds);
  }, []);
  const toggle = useCallback((track: Track) => { if (current.current === track.id) stop(); else at(track); }, []);
  const follow = useCallback((track: Track) => {
    if (current.current === null) return;
    clearTimeout(timer.current);
    if (current.current !== track.id) timer.current = setTimeout(() => at(track), FOLLOW_MS);
  }, []);
  const position = useCallback(() => excerptPreview.position(owner), []);

  const on = id !== null;
  useEffect(() => (on ? subscribeExcerptBlock(reason => { if (reason ?? getExcerptBlock()) stop(); }) : undefined), [on]);
  useEffect(() => { if (status === "error") toast.error("Δεν ήταν δυνατή η αναπαραγωγή του αποσπάσματος."); }, [status]);
  useLayoutEffect(() => stop, []);
  return useMemo(() => ({ id, at, toggle, follow, stop, position }), [id]);
}
