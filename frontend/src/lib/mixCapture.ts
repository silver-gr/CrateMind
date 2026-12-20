import { toast } from "sonner";
import { api } from "./api";
import { getDeckPlayState, subscribeDeckPlayState } from "./lastPlayingDeck";
import { isTaggingScreen, PLAY_LOGGED } from "./playHistory";
import { observeAutomation } from "./mixObservation";
import { sampleReader, type Association, type Frame, type Load, type SampleBatch } from "./mixSamples";
import type { DeckId, DeckSlots } from "./player";
import type { PlayRecord } from "./types";

export type SendBatch = (batch: SampleBatch, signal: AbortSignal) => Promise<{ log: string; next: number }>;
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, "0")).join("");

// Capture frames are disposable after one send. Keep definitions and links until a durable acknowledgement.
export function sampleQueue(send: SendBatch, warn: () => void, run = newId()) {
  let log: string | null = null, seq = 0, closed = false, disposed = false;
  let frames: Frame[] = [], lost: SampleBatch["lost"] = null, pending: AbortController | null = null;
  let due = false;
  const definitions = new Map<number, Load>(), acknowledged = new Set<number>();
  const links = new Map<string, Association>();
  const flush = () => {
    if (disposed || (!frames.length && !links.size && !closed)) return;
    if (pending) { due = true; return; }
    const controller = pending = new AbortController();
    const refs = new Set(frames.flatMap(f => [f.a?.ref, f.b?.ref]));
    const contexts = [...definitions.values()].filter(c => refs.has(c.ref));
    const batch = { run, log, first: seq - frames.length, frames, contexts, links: [...links.values()], closed, lost };
    frames = []; lost = null; due = false;
    const timeout = setTimeout(() => controller.abort(), 2000);
    void send(batch, controller.signal).then(result => {
      if (disposed) return;
      log = result.log;
      for (const ctx of contexts) { acknowledged.add(ctx.ref); definitions.delete(ctx.ref); }
      for (const l of batch.links) links.delete(l.deck + l.token);
      if (batch.links.length && typeof window !== "undefined") window.dispatchEvent(new Event(PLAY_LOGGED));
    }).catch(() => {
      if (disposed) return;
      lost = "post";
      warn();
    }).finally(() => {
      clearTimeout(timeout);
      pending = null;
      if (due && !disposed) flush();
    });
    cancelTimeout = () => clearTimeout(timeout);
  };
  let cancelTimeout = () => {};
  return {
    add(frame: Frame, contexts: Load[]) {
      if (closed || disposed) return;
      for (const ctx of contexts) if (!acknowledged.has(ctx.ref)) definitions.set(ctx.ref, ctx);
      frames.push(frame); seq++;
      if (frames.length > 32 || frame.t - frames[0].t >= 1000) {
        if (pending) { frames.shift(); lost = "queue"; warn(); }
        flush();
      }
    },
    link(l: Association) {
      if (disposed) return;
      links.set(l.deck + l.token, l);
      if (closed) flush();
    },
    close() { closed = true; flush(); },
    cancel() { disposed = true; cancelTimeout(); pending?.abort(); frames = []; links.clear(); definitions.clear(); },
    flush, get id() { return log; },
    get idle() { return !pending && !frames.length && !due; },
  };
}

type Host = {
  slots(): DeckSlots;
  open(deck: DeckId, token: number): Promise<PlayRecord | null> | undefined;
};
type Writer = ReturnType<typeof sampleQueue>;
let enabled = false, host: Host | undefined;
let active: ReturnType<typeof startCapture> | undefined;

export function startCapture(source: Host, send: SendBatch, warn: () => void) {
  let reader = sampleReader(), writer: Writer | undefined, timer: ReturnType<typeof setInterval> | undefined;
  let lastFlush = 0;
  const writers = new Set<Writer>();
  const owners = new Map<string, Writer>();
  const key = (d: DeckId, token: number) => d + token;
  const link = (deck: DeckId, token: number, play: PlayRecord) => {
    if (play.deck !== deck) return;
    owners.get(key(deck, token))?.link({ deck, token, play: play.id, track: play.track_id, start: Date.parse(play.played_at) });
  };
  function sample() {
    const { playing } = getDeckPlayState();
    const counting = !isTaggingScreen(globalThis.location?.pathname ?? "");
    const underway = counting && (playing.A || playing.B);
    if (!writer && !underway) return;
    const slots = source.slots(), now = Date.now();
    if (!writer) {
      reader = sampleReader();
      writer = sampleQueue(send, warn);
      writers.add(writer); lastFlush = now;
    }
    for (const deck of ["A", "B"] as const) {
      if (!playing[deck]) reader.stop(deck);
      const slot = slots[deck], id = key(deck, slot.token);
      if (slot.track && owners.get(id) !== writer) {
        const original = writer;
        owners.set(id, original);
        void source.open(deck, slot.token)?.then(play => {
          if (play && original === owners.get(id)) link(deck, slot.token, play);
        });
      }
    }
    if (counting) {
      const { frame, contexts } = reader.read(slots, now);
      writer.add(frame, contexts);
    }
    if (!underway) {
      writer.close(); writer = undefined;
    } else if (now - lastFlush >= 950 || now < lastFlush) {
      writer.flush(); lastFlush = now;
    }
    // Keep observers for the two current tokens and in-flight writes, including a delayed create on replacement.
    for (const w of writers) if (w !== writer && w.idle && !["A", "B"].some(d => {
      const deck = d as DeckId;
      return owners.get(key(deck, slots[deck].token)) === w;
    })) {
      writers.delete(w);
      for (const [k, owner] of owners) if (owner === w) owners.delete(k);
    }
  }
  function tick() {
    try { sample(); } catch { warn(); }
    const { playing } = getDeckPlayState();
    if (playing.A || playing.B) timer ??= setInterval(tick, 50);
    else { clearInterval(timer); timer = undefined; }
  }
  observeAutomation(true);
  const off = subscribeDeckPlayState(tick);
  tick();
  return { link, get log() { return writer?.id; }, cancel() {
    off(); observeAutomation(false); clearInterval(timer); writers.forEach(w => w.cancel()); owners.clear(); writers.clear();
  } };
}

function reconcile() {
  if (!enabled || !host) { active?.cancel(); active = undefined; return; }
  if (active) return;
  let warned = false;
  active = startCapture(host, api.mixSamples, () => {
    if (!warned) toast.warning("Χάθηκαν δείγματα από την καταγραφή μίξης. Η αναπαραγωγή συνεχίζεται.");
    warned = true;
  });
}

/** Reuse the main window's existing preference dispatch. Never install a recorder listener while disabled. */
export function enableMixCapture(on: boolean) { enabled = on === true; reconcile(); }
export function attachMixHost(source: Host) {
  host = source; reconcile();
  return () => { if (host === source) { host = undefined; reconcile(); } };
}
export function mixPlayCreated(deck: DeckId, token: number, play: PlayRecord) { active?.link(deck, token, play); }
export const recordingLog = () => active?.log;
