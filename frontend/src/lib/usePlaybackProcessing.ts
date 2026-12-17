import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { getPref, usePref } from "./prefs";
import { autoGainDb, fetchPlaybackLoudness, type PlaybackLoudness } from "./playbackLoudness";
import type { MediaLike } from "./media";
import { configurePlayback, hasPlaybackGraph, playbackProcessingStatus, preparePlayback, resetLimiter, setPlaybackAutoGain } from "./playbackAudio";
import { recordingActive } from "./recorder";
import { MAXIMIZER_BUILT } from "./audio/maximizer";

/** `media` is the active source from `audioRef`; it changes when a deck switches between element and engine. */
export function usePlaybackProcessing(audioRef: RefObject<MediaLike | null>, trackId: number | null, twoDeck = false, media: MediaLike | null = null) {
  const [autoGain] = usePref("autoGain");
  const [targetLufs] = usePref("autoGainTargetLufs");
  const [limiterEnabled] = usePref("audioLimiter");
  // The Maximizer sits on the master bus, so a single-deck element must be routed through the graph too.
  const [maximizerOn] = usePref("maximizer");
  const maximizer = MAXIMIZER_BUILT && maximizerOn;
  const [measurement, setMeasurement] = useState<{ trackId: number; result: PlaybackLoudness } | null>(null);
  const [pending, setPending] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [engine, setEngine] = useState({ active: false, limiterReady: false, limiterUnavailable: false });
  const revision = useRef(0);
  const result = measurement?.trackId === trackId ? measurement.result : null;
  const gainDb = autoGainDb(result, targetLufs, autoGain);
  const resultRef = useRef(result);
  useLayoutEffect(() => { resultRef.current = result; }, [result]);
  const readGainDb = useCallback(() => autoGainDb(resultRef.current, getPref("autoGainTargetLufs"), getPref("autoGain")), []);

  useEffect(() => {
    setUnavailable(false);
    if (!autoGain || trackId === null) { setPending(false); return; }
    const controller = new AbortController();
    let current = true;
    const timeout = setTimeout(() => controller.abort(), 210_000);
    setPending(true);
    void fetchPlaybackLoudness(trackId, controller.signal).then(result => {
      if (current) setMeasurement({ trackId, result });
    }).catch(() => {
      if (current) { setMeasurement(null); setUnavailable(true); }
    }).finally(() => {
      clearTimeout(timeout);
      if (current) setPending(false);
    });
    return () => { current = false; clearTimeout(timeout); controller.abort(); };
  }, [autoGain, trackId]);

  useEffect(() => {
    const audio = audioRef.current;
    if (audio) setPlaybackAutoGain(audio, readGainDb());
  }, [audioRef, gainDb, media, readGainDb]);

  const prepare = useCallback(() => {
    const audio = audioRef.current;
    // A set recording taps the master bus too. It is read here, not a dependency: REC must not re-route a playing deck
    // (REC starts in two-deck mode, and leaving it re-runs this through `twoDeck`/`media`).
    if (!audio || (!autoGain && !limiterEnabled && !maximizer && !recordingActive() && !twoDeck && !audio.output && !hasPlaybackGraph(audio))) return;
    const version = ++revision.current;
    // Store the desired config synchronously before gesture-scoped context resume.
    void configurePlayback(audio, { gainDb: readGainDb(), limiterEnabled });
    void preparePlayback(audio).then(() => {
      if (version === revision.current) setEngine(playbackProcessingStatus(audio));
    });
  }, [audioRef, autoGain, limiterEnabled, maximizer, twoDeck, media, readGainDb]);

  useEffect(() => {
    prepare();
    return () => { ++revision.current; };
  }, [prepare, trackId]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const refresh = () => setEngine(playbackProcessingStatus(audio));
    audio.addEventListener("cratemind-processing-change", refresh);
    return () => audio.removeEventListener("cratemind-processing-change", refresh);
  }, [audioRef, media]);

  function resetSource(audio = audioRef.current) {
    if (!audio) return;
    resetLimiter(audio);
    // A prior track's positive gain must not leak into a newly selected source.
    void configurePlayback(audio, { gainDb: readGainDb(), limiterEnabled, immediate: true });
  }

  const parts: string[] = [];
  if (autoGain) {
    if (pending) parts.push("Auto Gain: μέτρηση έντασης…");
    else if (unavailable || result?.status === "unavailable") parts.push("Auto Gain: μη διαθέσιμο για αυτό το κομμάτι");
    else if (result?.status === "silent") parts.push("Auto Gain: σιωπηλό αρχείο, χωρίς ενίσχυση");
    else if (result && engine.active) parts.push(`Auto Gain: ${gainDb > 0 ? "+" : ""}${gainDb.toFixed(1)} dB`);
  }
  if (limiterEnabled) parts.push(engine.limiterReady ? "Limiter ενεργό" : engine.limiterUnavailable
    ? "Limiter μη διαθέσιμο · η ακρόαση συνεχίζεται χωρίς limiter" : "Limiter: προετοιμασία…");
  if ((autoGain || limiterEnabled) && !engine.active && !pending) parts.push("Πάτησε αναπαραγωγή για ενεργοποίηση ήχου");
  return { prepare, resetSource, enabled: autoGain || limiterEnabled || maximizer, status: parts.join(" · ") };
}
