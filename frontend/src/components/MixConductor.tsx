import { useEffect, useRef } from "react";
import { toast } from "sonner";
import AutomixDialog from "./AutomixDialog";
import { api } from "../lib/api";
import { detailTrack } from "../lib/menus/useTrackMenu";
import { deckTransportOf } from "../lib/mix/deckTransport";
import { runEndlessFeed } from "../lib/mix/endlessFeed";
import { announceMix, runConductor, type Conductor } from "../lib/mix/mixSession";
import { getMixer, setCrossfader, setDeckKeylock, setDeckPitch, setDeckRangePitch } from "../lib/mixer";
import { playbackContext } from "../lib/playbackAudio";
import { usePlayer } from "../lib/player";
import { excludedTracks, sessionDeckLoads } from "../lib/nextUp";
import { getPref } from "../lib/prefs";
import { peekTrackStructure } from "../lib/trackStructureStore";
import { introFor } from "../lib/transitions/introLead";

/** Drives the «Αναπαραγωγή ως μίξη» session (lib/mix/mixSession.ts) from the app shell, across routes; renders only the
 *  «Αυτόματη μίξη» dialog, which portals. */
export default function MixConductor() {
  const { slots, load } = usePlayer();
  const slotsRef = useRef(slots);
  const loadRef = useRef(load);
  slotsRef.current = slots;
  loadRef.current = load;
  const conductor = useRef<Conductor | null>(null);

  useEffect(() => {
    const c = runConductor({
      now: () => playbackContext()?.currentTime ?? 0,
      transport: deckTransportOf,
      setTimer: (fn, ms) => { const id = window.setTimeout(fn, ms); return () => window.clearTimeout(id); },
      setDeckRangePitch,
      setDeckPitch,
      getMixer,
      setDeckKeylock,
      setCrossfader,
      slots: () => slotsRef.current,
      load: (deck, track, opts) => loadRef.current(deck, track, opts),
      toast: message => { toast.info(message); },
      announce: announceMix,
      // Read on every call: the conductor is built once, the switch can change under it.
      structure: id => (getPref("transitionStructureTiming") ? peekTrackStructure(id) : null),
      // Whatever the switch says: a silent ending is dead air in every mix.
      soundEnd: id => peekTrackStructure(id)?.sound_end_s,
      intro: id => (getPref("transitionStructureTiming") ? introFor(getPref("transitionIntroLeads"), id) : null),
    });
    conductor.current = c;
    return () => { c.dispose(); conductor.current = null; };
  }, []);

  // «Συνέχεια με προτάσεις»: an endless list session asks the recommender for its next track when its list ends.
  useEffect(() => runEndlessFeed({
    recommend: api.recommend,
    getTrack: id => api.getTrack(id).then(detailTrack),
    resolve: (a, b) => api.automixPlan({ track_ids: [a, b] }).then(r => r.transitions[0] ?? null),
    excluded: () => excludedTracks({ A: slotsRef.current.A.track?.id ?? null, B: slotsRef.current.B.track?.id ?? null },
      [...getPref("recentDeckLoads"), ...sessionDeckLoads()], Date.now()),
    toast: message => { toast.info(message); },
  }), []);

  // A load or an eject on either deck is news for the session.
  useEffect(() => { conductor.current?.step(); }, [slots]);

  useEffect(() => (import.meta.env.DEV ? installMixCapture() : undefined), []);
  return <AutomixDialog />;
}

declare global {
  interface Window { __cratemindCaptureMix?: (seconds: number) => Promise<string> }
}

/**
 * Dev-only QA hook: records both decks' engine outputs (after the automation stage, before the mixer) for `seconds`
 * and returns a WAV blob URL, for the rendered-audio beat check.
 */
function installMixCapture(): () => void {
  window.__cratemindCaptureMix = async (seconds: number) => {
    const ctx = playbackContext();
    if (!ctx) throw new Error("no audio context");
    const dest = ctx.createMediaStreamDestination();
    const outputs = (["A", "B"] as const).map(d => deckTransportOf(d)?.engine?.output).filter((n): n is GainNode => n != null);
    outputs.forEach(n => n.connect(dest));
    const recorder = new MediaRecorder(dest.stream);
    const chunks: Blob[] = [];
    recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    const stopped = new Promise(resolve => { recorder.onstop = resolve; });
    recorder.start();
    await new Promise(resolve => setTimeout(resolve, seconds * 1000));
    recorder.stop();
    await stopped;
    // A deck that loaded its next track during the capture has already dropped this connection.
    outputs.forEach(n => { try { n.disconnect(dest); } catch { /* already disconnected */ } });
    const audio = await ctx.decodeAudioData(await new Blob(chunks).arrayBuffer());
    return URL.createObjectURL(encodeWav(audio));
  };
  return () => { delete window.__cratemindCaptureMix; };
}

/** 16-bit PCM WAV. */
function encodeWav(audio: AudioBuffer): Blob {
  const channels = audio.numberOfChannels;
  const frames = audio.length;
  const view = new DataView(new ArrayBuffer(44 + frames * channels * 2));
  const text = (at: number, s: string) => { for (let i = 0; i < s.length; i++) view.setUint8(at + i, s.charCodeAt(i)); };
  text(0, "RIFF"); view.setUint32(4, 36 + frames * channels * 2, true); text(8, "WAVE");
  text(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, channels, true);
  view.setUint32(24, audio.sampleRate, true); view.setUint32(28, audio.sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true); view.setUint16(34, 16, true);
  text(36, "data"); view.setUint32(40, frames * channels * 2, true);
  const data = Array.from({ length: channels }, (_, c) => audio.getChannelData(c));
  let at = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) {
      const x = Math.max(-1, Math.min(1, data[c][i]));
      view.setInt16(at, x < 0 ? x * 0x8000 : x * 0x7fff, true);
      at += 2;
    }
  }
  return new Blob([view], { type: "audio/wav" });
}
