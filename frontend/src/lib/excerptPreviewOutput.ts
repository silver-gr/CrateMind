import { createExcerptPreview, type PreviewBlock, type PreviewMedia } from "./excerptPreview";
import { getDeckPlayState, subscribeDeckPlayState } from "./lastPlayingDeck";
import { deckTransportOf, subscribeTransportOwnership, transportOwnerOf } from "./mix/deckTransport";
import { getMixSession, subscribeMix } from "./mix/mixSession";
import { getMixer, isTwoDeck } from "./mixer";
import { playbackVolume } from "./playbackAudio";
import { recordingActive, subscribeRecording } from "./recorder";

function openPreview(url: string): PreviewMedia {
  const media = new Audio();
  const context = new AudioContext();
  try {
    const source = context.createMediaElementSource(media);
    const gain = context.createGain();
    gain.gain.value = 0;
    source.connect(gain).connect(context.destination);
    // This element is created by a play gesture. Keep enough data buffered while a range seek is paused.
    media.preload = "auto";
    media.src = url;
    return Object.assign(media, {
      arm: async () => { await Promise.all([context.resume(), media.play()]); },
      setGain(value: number, immediate = false, secondsLeft?: number, fadeIn?: number) {
        const now = context.currentTime;
        gain.gain.cancelScheduledValues(now);
        if (fadeIn !== undefined) {
          gain.gain.setValueAtTime(0, now);
          gain.gain.linearRampToValueAtTime(value, now + fadeIn);
        } else if (immediate) gain.gain.setValueAtTime(value, now);
        else gain.gain.setTargetAtTime(value, now, 0.008);
        // Even a blocked main thread cannot let a passage continue past its end at the last gain.
        if (secondsLeft !== undefined) gain.gain.setValueAtTime(0, now + secondsLeft);
      },
      dispose() {
        source.disconnect();
        gain.disconnect();
        media.pause();
        media.removeAttribute("src");
        media.load();
        void context.close().catch(() => {});
      },
    });
  } catch (error) {
    void context.close().catch(() => {});
    throw error;
  }
}

export function getExcerptBlock(): PreviewBlock | null {
  if (document.hidden || !document.hasFocus()) return "hidden";
  if (recordingActive()) return "recording";
  if (getMixSession().status !== "idle" || transportOwnerOf("A") || transportOwnerOf("B")) return "mix";
  const { playing } = getDeckPlayState();
  return playing.A || playing.B || deckTransportOf("A")?.playing || deckTransportOf("B")?.playing ? "deck" : null;
}

export function subscribeExcerptBlock(listener: (reason?: PreviewBlock) => void): () => void {
  const blur = () => listener("hidden");
  const read = () => listener();
  const offDeck = subscribeDeckPlayState(read);
  const offOwnership = subscribeTransportOwnership(read);
  const offRecording = subscribeRecording(read);
  const offMix = subscribeMix(read);
  window.addEventListener("blur", blur);
  window.addEventListener("pagehide", blur);
  window.addEventListener("focus", read);
  document.addEventListener("visibilitychange", read);
  return () => {
    offDeck();
    offOwnership();
    offRecording();
    offMix();
    window.removeEventListener("blur", blur);
    window.removeEventListener("pagehide", blur);
    window.removeEventListener("focus", read);
    document.removeEventListener("visibilitychange", read);
  };
}

export const excerptPreview = createExcerptPreview({
  open: openPreview,
  blocked: getExcerptBlock,
  watch: subscribeExcerptBlock,
  now: () => performance.now(),
  frame(listener) {
    const frame = requestAnimationFrame(listener);
    return () => cancelAnimationFrame(frame);
  },
});

/** Shared for this app session and intentionally kept in memory. */
const levelListeners = new Set<() => void>();
let level = 70;
export const getExcerptLevel = () => level;
export function setExcerptLevel(next: number) {
  if (!Number.isFinite(next)) return;
  next = Math.max(0, Math.min(100, next));
  if (next === level) return;
  level = next;
  levelListeners.forEach(listener => listener());
}
export function subscribeExcerptLevel(listener: () => void): () => void {
  levelListeners.add(listener);
  return () => { levelListeners.delete(listener); };
}

export function excerptListeningVolume(): number {
  const mixer = getMixer();
  const twoDeck = isTwoDeck(mixer.midiConnected, deckTransportOf("B")?.trackId);
  const media = twoDeck ? null : deckTransportOf("A")?.media;
  return mixer.master ** 2 * (media ? playbackVolume(media) : 1);
}
