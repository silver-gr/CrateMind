// «Ενέργειες στο τέλος του μέρους» against the live decks: one queue per deck, fired by one timer chain at the end of the part
// the deck plays (or of its running loop). Reads the decks through their transports (lib/mix/deckTransport.ts) and moves them
// with the engine's own calls (nudge, playAt, pause) or the deck's own seek and loop command, so MiniPlayer has no code for
// it. The rules are lib/preTrigger.ts.
import { useSyncExternalStore } from "react";
import { toast } from "sonner";
import type { StretchDeck } from "./audio/stretchDeck";
import { loadCuePadSlots, type CuePadStorage } from "./cuePads";
import { nextRealDrop, partJumps } from "./jumpPads";
import { deckTransportOf, transportOwnerOf, type DeckTransport } from "./mix/deckTransport";
import { getMixSession } from "./mix/mixSession";
import type { DeckCommand } from "./midi";
import type { MediaLike } from "./media";
import { deckControlReasons, type SectionEndRowId } from "./menus/deckMenu";
import { MENU_REASONS } from "./menus/trackMenu";
import { onGrid } from "./mixPoint";
import { cuePadsFollowOf, cuePartCountOf, cueSuggestModeOf, ghostsFor } from "./partCues";
import type { DeckId } from "./player";
import { preferenceStorage } from "./preferenceStorage";
import { getPref, getPrefs } from "./prefs";
import { quantizeGrid, snapToBeat } from "./quantize";
import {
  AIM_S, FIRE_S, LOOP_FIRE_S, NEAR_S, PAUSE_AIM_S, PAUSE_FIRE_S, QUEUE_MAX, SECTION_END_REASONS, START_AIM_S, START_FIRE_S,
  enqueue, landing, nextBoundary, refusalText, type Item, type Refusal,
} from "./preTrigger";
import { cueRulesFrom, formatClock, sectionNames, type TrackStructure } from "./trackStructure";
import { peekTrackStructure } from "./trackStructureStore";

export type Deps = {
  timers: { set(fn: () => void, ms: number): unknown; clear(handle: unknown): void };
  toast(message: string): void;
  send(command: DeckCommand): void;
  structureOf(trackId: number): TrackStructure | null | undefined;
  padStorage: CuePadStorage;
};

export type PreTriggerSnapshot = { readonly items: readonly Item[] };
export type SectionEndRow = { id: SectionEndRowId; label: string; checked: boolean; reason: string | null };
export type SectionEndState = { reason: string | null; pending: number; rows: SectionEndRow[] };

type DeckState = {
  trackId: number | null;
  media: MediaLike | null;
  items: Item[];
  /** The deck's own seeks whose `seeked` has not come yet. */
  seeks: number;
  timer: unknown;
  /** Removes the listeners on `media`; null while none are on. */
  off: (() => void) | null;
  /** Removes a waiting start's listeners on the other deck's media. */
  otherOff: (() => void) | null;
  otherMedia: MediaLike | null;
  snap: PreTriggerSnapshot;
};

const EMPTY: PreTriggerSnapshot = { items: [] };
const otherOf = (deck: DeckId): DeckId => (deck === "A" ? "B" : "A");
const clampMs = (ms: number) => Math.min(250, Math.max(4, Number.isFinite(ms) ? ms : 4));
/** The plain labels of the menu's rows, in order. */
const ROW_LABELS: Record<SectionEndRowId, string> = {
  pause: "Παύση", drop: "Επόμενο drop", break: "Επόμενο break", bass: "Πρώτο μπάσο", loop: "Loop στο επόμενο μέρος",
};
const ROW_IDS: readonly SectionEndRowId[] = ["pause", "drop", "break", "bass", "loop"];
/** Which of `partJumps`' entries each jump row takes («Επόμενο drop» takes `nextRealDrop` instead). */
const JUMP_INDEX: Partial<Record<SectionEndRowId, number>> = { drop: 4, break: 5, bass: 1 };

const liveDeps = (): Deps => ({
  timers: { set: (fn, ms) => setTimeout(fn, ms), clear: h => clearTimeout(h as ReturnType<typeof setTimeout>) },
  toast: message => { toast.info(message); },
  send: detail => { window.dispatchEvent(new CustomEvent<DeckCommand>("cratemind:deck", { detail })); },
  structureOf: peekTrackStructure,
  padStorage: preferenceStorage,
});

export function createPreTriggerStore(partial: Partial<Deps> = {}) {
  const deps: Deps = { ...liveDeps(), ...partial };
  const fresh = (): DeckState => ({ trackId: null, media: null, items: [], seeks: 0, timer: null, off: null, otherOff: null, otherMedia: null, snap: EMPTY });
  const decks: Record<DeckId, DeckState> = { A: fresh(), B: fresh() };
  const listeners = new Set<() => void>();
  let nextId = 1;
  // The store's own pause, play and playAt: their events are not the DJ's (the transition runner's mechanism).
  let owning = 0;
  const owned = <T,>(fn: () => T): T => { owning++; try { return fn(); } finally { owning--; } };

  function publish(deck: DeckId) {
    const st = decks[deck];
    st.snap = st.items.length ? { items: st.items.map(i => ({ ...i })) } : EMPTY;
    listeners.forEach(fn => fn());
  }
  const refuse = (why: Refusal, other?: DeckId): false => { deps.toast(refusalText(why, other)); return false; };

  function stopTimer(st: DeckState) {
    if (st.timer !== null) { deps.timers.clear(st.timer); st.timer = null; }
  }
  function wake(deck: DeckId, ms: number) {
    const st = decks[deck];
    stopTimer(st);
    st.timer = deps.timers.set(() => { st.timer = null; step(deck); }, clampMs(ms));
  }

  function detach(st: DeckState) {
    st.off?.();
    st.off = null;
  }
  function detachOther(st: DeckState) {
    st.otherOff?.();
    st.otherOff = null;
    st.otherMedia = null;
  }
  /** Listeners on the deck's media while anything waits or a seek of its own is under way. */
  function attach(deck: DeckId) {
    const st = decks[deck];
    if (st.off || !st.media || (st.items.length === 0 && st.seeks === 0)) return;
    const media = st.media;
    const onSeeking = () => { if (decks[deck].seeks === 0) clear(deck); };
    const onSeeked = () => { if (st.seeks > 0) st.seeks--; settle(deck); };
    const onTransport = () => { if (owning === 0) clear(deck); };
    const onGone = () => { hardReset(deck); };
    const pairs: [string, () => void][] = [["seeking", onSeeking], ["seeked", onSeeked], ["pause", onTransport], ["play", onTransport], ["ended", onGone], ["loadedmetadata", onGone]];
    for (const [type, fn] of pairs) media.addEventListener(type, fn);
    st.off = () => { for (const [type, fn] of pairs) media.removeEventListener(type, fn); };
  }
  /** Listeners off once nothing waits and no seek of its own is pending. */
  function settle(deck: DeckId) {
    const st = decks[deck];
    if (st.items.length === 0 && st.seeks === 0) detach(st);
  }

  /** Empties the deck's queue (a toast when `why` is given). Listeners stay while a seek of its own is pending. */
  function clear(deck: DeckId, why?: Refusal) {
    const st = decks[deck];
    const had = st.items.length > 0;
    st.items = [];
    stopTimer(st);
    detachOther(st);
    settle(deck);
    if (had) publish(deck);
    if (why && had) deps.toast(refusalText(why, otherOf(deck)));
  }
  /** As `clear`, and the old media's seek events are never waited for again. */
  function hardReset(deck: DeckId) {
    const st = decks[deck];
    st.seeks = 0;
    detach(st);
    clear(deck);
  }
  /** Before an enqueue: a deck that holds another track or media starts afresh. */
  function follow(deck: DeckId, t: DeckTransport) {
    const st = decks[deck];
    if (st.media !== t.media || st.trackId !== t.trackId) {
      hardReset(deck);
      st.media = t.media;
      st.trackId = t.trackId;
    }
  }
  /** One counted seek (its `seeking` / `seeked` are the store's own). */
  function seek(deck: DeckId, t: DeckTransport, s: number) {
    if (Math.abs(t.position() - s) <= 0.001) return;
    const st = decks[deck];
    st.seeks++;
    attach(deck);
    t.seekTo(s);
  }

  /** The guards every queue function runs first; the transport (with an engine) when they pass. */
  function guard(deck: DeckId, playing: boolean): (DeckTransport & { engine: StretchDeck }) | null {
    if (!getPref("preTrigger")) return null;
    const t = deckTransportOf(deck);
    if (!t || t.trackId === null) { refuse("no-deck"); return null; }
    if (transportOwnerOf(deck) !== null) { refuse("transition"); return null; }
    if (getMixSession().status !== "idle") { refuse("mix"); return null; }
    if (!t.onEngine || !t.engine) { refuse("fallback"); return null; }
    if (!t.ready) { refuse("loading"); return null; }
    if (t.playing !== playing) { refuse(playing ? "paused" : "start-playing"); return null; }
    return t as DeckTransport & { engine: StretchDeck };
  }

  function add(deck: DeckId, item: Omit<Item, "id" | "at" | "loopRef" | "near">): boolean {
    const st = decks[deck];
    const r = enqueue(st.items, { ...item, id: nextId++, at: null, loopRef: null, near: false });
    if ("refused" in r) return refuse(r.refused);
    st.items = r.items;
    publish(deck);
    if (st.items.length) { attach(deck); wake(deck, 4); }
    else { stopTimer(st); detachOther(st); settle(deck); }
    return true;
  }

  /** With an empty queue: whether anything ahead can end the part (a running loop, or a boundary). */
  function noBoundary(deck: DeckId, t: DeckTransport & { engine: StretchDeck }, sections: TrackStructure["sections"] | undefined): boolean {
    const e = t.engine;
    return decks[deck].items.length === 0 && !e.loop && nextBoundary(t.grid, t.bpm, sections, e.positionAt(e.landsAt()), t.duration) === null;
  }

  function queueJump(deck: DeckId, o: { time: number; label: string; source?: number | null; pad?: number | null; cue?: boolean }): boolean {
    const t = guard(deck, true);
    if (!t) return false;
    follow(deck, t);
    const structure = deps.structureOf(t.trackId!);
    if (structure === undefined) return refuse("loading");
    const g = quantizeGrid(t.grid, t.bpm);
    const target = o.cue ? (getPref("quantize") && g ? snapToBeat(g, o.time, t.duration) ?? o.time : o.time) : g ? onGrid(g, o.time) : o.time;
    if (noBoundary(deck, t, structure?.sections)) return refuse(g ? "last-part" : "grid");
    return add(deck, { kind: "jump", label: o.label, target, source: o.source ?? null, pad: o.pad ?? null, otherTrackId: null });
  }

  function queuePause(deck: DeckId): boolean {
    const t = guard(deck, true);
    if (!t) return false;
    follow(deck, t);
    const structure = deps.structureOf(t.trackId!);
    if (structure === undefined) return refuse("loading");
    if (noBoundary(deck, t, structure?.sections)) return refuse(quantizeGrid(t.grid, t.bpm) ? "last-part" : "grid");
    return add(deck, { kind: "pause", label: "", target: null, source: null, pad: null, otherTrackId: null });
  }

  function queueLoopNext(deck: DeckId): boolean {
    const t = guard(deck, true);
    if (!t) return false;
    follow(deck, t);
    if (t.engine.loop !== null) return refuse("looping");
    const structure = deps.structureOf(t.trackId!);
    if (structure === undefined) return refuse("loading");
    const sections = structure?.sections;
    if (!sections || sections.length < 2) return refuse("no-sections");
    if (!quantizeGrid(t.grid, t.bpm)) return refuse("grid");
    const pos = t.engine.positionAt(t.engine.landsAt());
    if (decks[deck].items.length === 0 && !sections.some((s, k) => k > 0 && s.start_s > pos + NEAR_S)) return refuse("last-part");
    return add(deck, { kind: "loop", label: "", target: null, source: null, pad: null, otherTrackId: null });
  }

  function queuePad(deck: DeckId, pad: number): boolean {
    const t = guard(deck, true);
    if (!t) return false;
    const slots = loadCuePadSlots(deps.padStorage, t.trackId!, t.cues);
    const cue = t.cues.find(c => c.id === slots[pad]);
    if (cue) {
      const time = cue.position_ms / 1000;
      return queueJump(deck, { time, label: `${cue.label?.trim() || `Pad ${pad + 1}`} ${formatClock(time)}`, pad, cue: true });
    }
    const structure = getPref("cueSuggestions") ? deps.structureOf(t.trackId!) : null;
    if (!structure) return refuse("empty-pad");
    const prefs = getPrefs();
    const mode = cueSuggestModeOf(prefs.cueSuggestMode);
    const from = mode === "mix" && cuePadsFollowOf(prefs.cuePadsFollow) === "deck" ? t.engine.positionAt(t.engine.landsAt()) : undefined;
    const ghost = ghostsFor(mode, structure, t.grid, t.duration, cueRulesFrom(prefs), slots, t.cues, cuePartCountOf(prefs.cuePartCount), from)[pad];
    if (ghost) return queueJump(deck, { time: ghost.time_s, label: `${ghost.label} ${formatClock(ghost.time_s)}`, pad, cue: true });
    return refuse("empty-pad");
  }

  /** The checks a start makes on both decks; the two transports when they pass. Nothing is moved. */
  function startChecks(deck: DeckId) {
    const t = guard(deck, false);
    if (!t) return null;
    const o = otherOf(deck);
    if (t.engine.loop !== null) { refuse("start-own-loop"); return null; }
    const ot = deckTransportOf(o);
    if (!ot || ot.trackId === null || !ot.ready || !ot.playing) { refuse("start-none"); return null; }
    if (!ot.onEngine || !ot.engine) { refuse("start-other-fallback", o); return null; }
    if (ot.engine.loop) { refuse("start-other-loop", o); return null; }
    if (transportOwnerOf(o) !== null) { refuse("transition"); return null; }
    if (!quantizeGrid(ot.grid, ot.bpm)) { refuse("start-other-grid", o); return null; }
    const structure = deps.structureOf(ot.trackId);
    if (structure === undefined) { refuse("loading"); return null; }
    if (nextBoundary(ot.grid, ot.bpm, structure?.sections, ot.position(), ot.duration) === null) { refuse("start-other-last", o); return null; }
    return { t, ot };
  }

  /** While a start waits: the other deck moved, stopped or changed track. */
  function watchOther(deck: DeckId, media: MediaLike | null) {
    const st = decks[deck];
    detachOther(st);
    if (!media) return;
    const cancel = () => clear(deck, "start-cancelled");
    const types = ["seeking", "pause", "ended", "loadedmetadata"];
    for (const type of types) media.addEventListener(type, cancel);
    st.otherMedia = media;
    st.otherOff = () => { for (const type of types) media.removeEventListener(type, cancel); };
  }

  function addStart(deck: DeckId, ot: DeckTransport, item: Omit<Item, "id" | "at" | "loopRef" | "near">): boolean {
    const changed = add(deck, item);
    if (decks[deck].items[0]?.kind === "start") watchOther(deck, ot.media);
    return changed;
  }

  /** «Ξεκίνα μαζί με το επόμενο μέρος»: the paused deck goes to `sectionStartS` and starts on the other deck's next boundary. */
  function preAlign(deck: DeckId, sectionStartS: number, label: string): boolean {
    const both = startChecks(deck);
    if (!both) return false;
    const { t, ot } = both;
    follow(deck, t);
    const st = decks[deck];
    if (st.items.some(i => i.kind === "start" && i.source === sectionStartS)) { clear(deck); return true; }
    const g = quantizeGrid(t.grid, t.bpm);
    const X = g ? Math.max(0, onGrid(g, sectionStartS)) : sectionStartS;
    seek(deck, t, X);
    return addStart(deck, ot, { kind: "start", label, target: X, source: sectionStartS, pad: null, otherTrackId: ot.trackId });
  }

  /** Shift + Play on a paused deck: it starts from where it stands on the other deck's next boundary. */
  function queueStart(deck: DeckId): boolean {
    const both = startChecks(deck);
    if (!both) return false;
    const { t, ot } = both;
    follow(deck, t);
    return addStart(deck, ot, { kind: "start", label: "", target: t.position(), source: null, pad: null, otherTrackId: ot.trackId });
  }

  function queueToggle(deck: DeckId): boolean {
    return deckTransportOf(deck)?.playing ? queuePause(deck) : queueStart(deck);
  }

  function cancelAll(deck: DeckId) { clear(deck); }

  /** Drops the head with a toast and goes on with the next item. */
  function dropHead(deck: DeckId, why: Refusal) {
    const st = decks[deck];
    st.items.shift();
    publish(deck);
    deps.toast(refusalText(why, otherOf(deck)));
    after(deck);
  }
  /** After a fire or a drop: the next item's step at once, or nothing left to wait for. */
  function after(deck: DeckId) {
    const st = decks[deck];
    if (st.items.length) wake(deck, 4);
    else { stopTimer(st); detachOther(st); settle(deck); }
  }

  /** B5: a start waiting on the other deck for the same boundary runs its step first. */
  function otherStartFirst(deck: DeckId) {
    const o = otherOf(deck);
    if (decks[o].items[0]?.kind === "start") step(o);
  }
  /** B6: a jump or a pause moved this deck, so a start still waiting on the other deck no longer means its boundary. */
  function cancelOtherStart(deck: DeckId) {
    const o = otherOf(deck);
    if (decks[o].items[0]?.kind === "start") clear(o, "start-cancelled");
  }

  /** Reads `head.at` again when it is unknown or the loop it came from changed; null: the track has no end of part ahead. */
  function boundary(head: Item, t: DeckTransport, loop: StretchDeck["loop"], pos: number): number | null {
    if (head.at === null || head.loopRef !== loop) {
      head.loopRef = loop;
      head.near = false;
      head.at = loop ? loop.end : nextBoundary(t.grid, t.bpm, deps.structureOf(t.trackId!)?.sections, pos, t.duration)?.time ?? null;
    }
    return head.at;
  }
  /** The loop's late rule: the landing position has already wrapped (the timer came late), so the boundary just passed. */
  const wrapped = (head: Item, loop: StretchDeck["loop"], pos: number, lateS: number, rate: number) =>
    loop !== null && head.near && pos >= loop.start && pos - loop.start < Math.min(lateS * rate, (loop.end - loop.start) / 2);

  function step(deck: DeckId) {
    const st = decks[deck];
    const head = st.items[0];
    if (!head) { stopTimer(st); return; }
    const t = deckTransportOf(deck);
    if (!t || t.trackId !== st.trackId || t.media !== st.media) { hardReset(deck); return; }
    if (!getPref("preTrigger") || !t.ready || !t.onEngine || !t.engine || transportOwnerOf(deck) !== null
      || getMixSession().status !== "idle" || t.playing === (head.kind === "start")) { clear(deck); return; }
    const engine = t.engine;
    const rate = engine.playbackRate;
    const loop = engine.loop;
    const lateS = (t.bpm ? 60 / t.bpm : 0.5) / rate;

    if (head.kind === "jump") {
      if (loop && engine.startsAt !== null) { wake(deck, 10); return; }
      const lands = engine.landsAt();
      const pos = engine.positionAt(lands);
      const at = boundary(head, t, loop, pos);
      if (at === null) { dropHead(deck, "last-part"); return; }
      const rt = (at - pos) / rate;
      if (!loop && rt < -lateS) { clear(deck, "late"); return; }
      if (rt <= FIRE_S) { fireJump(deck, t, engine, head, at, pos, loop); return; }
      if (wrapped(head, loop, pos, lateS, rate)) { fireJump(deck, t, engine, head, loop!.start, pos, loop); return; }
      head.near = rt <= 0.25;
      wake(deck, (rt - AIM_S) * 1000);
      return;
    }

    if (head.kind === "pause") {
      if (engine.startsAt !== null) { wake(deck, 10); return; }
      const pos = engine.currentTime;
      const at = boundary(head, t, loop, pos);
      if (at === null) { dropHead(deck, "last-part"); return; }
      const rt = (at - pos) / rate;
      if (!loop && rt < -lateS) { clear(deck, "late"); return; }
      if (rt <= PAUSE_FIRE_S || wrapped(head, loop, pos, lateS, rate)) {
        otherStartFirst(deck);
        st.items = [];
        stopTimer(st);
        publish(deck);
        owned(() => t.pause());
        if (!loop) seek(deck, t, at);
        cancelOtherStart(deck);
        settle(deck);
        return;
      }
      head.near = rt <= 0.25;
      wake(deck, (rt - PAUSE_AIM_S) * 1000);
      return;
    }

    if (head.kind === "loop") {
      if (loop !== null) { dropHead(deck, "looping"); return; }
      const pos = engine.positionAt(engine.landsAt());
      if (head.at === null) {
        const sections = deps.structureOf(t.trackId!)?.sections;
        const g = quantizeGrid(t.grid, t.bpm);
        const i = sections ? sections.findIndex((s, k) => k > 0 && s.start_s > pos + NEAR_S) : -1;
        if (!sections || !g || i < 0) { dropHead(deck, "last-part"); return; }
        head.target = sections[i].start_s;
        head.at = onGrid(g, head.target);
        head.label = sectionNames(sections)[i];
        publish(deck);
      }
      const rt = (head.at - pos) / rate;
      if (rt > LOOP_FIRE_S) { wake(deck, (rt - 0.25) * 1000); return; }
      if (rt < -lateS) { clear(deck, "late"); return; }
      otherStartFirst(deck);
      st.items.shift();
      publish(deck);
      deps.send({ deck, cmd: "loop-section", value: head.target! + 0.01 });
      after(deck);
      return;
    }

    stepStart(deck, t, engine, head);
  }

  function fireJump(deck: DeckId, t: DeckTransport, engine: StretchDeck, head: Item, B: number, pos: number, loop: StretchDeck["loop"]) {
    otherStartFirst(deck);
    const st = decks[deck];
    st.items.shift();
    publish(deck);
    const to = landing(head.target!, B, pos, quantizeGrid(t.grid, t.bpm), t.duration, loop !== null && getPref("quantize"));
    if (Math.abs(to - pos) >= 0.001) {
      if (!loop) { if (!engine.nudge(to - pos)) deps.toast(refusalText("late")); }
      else seek(deck, t, to);
    }
    cancelOtherStart(deck);
    after(deck);
  }

  function stepStart(deck: DeckId, t: DeckTransport, engine: StretchDeck, head: Item) {
    const st = decks[deck];
    const o = otherOf(deck);
    if (engine.loop !== null) { clear(deck); return; }
    const ot = deckTransportOf(o);
    if (!ot || !ot.ready || !ot.playing || ot.trackId !== head.otherTrackId || ot.media !== st.otherMedia || !ot.onEngine || !ot.engine
      || transportOwnerOf(o) !== null) { clear(deck, "start-cancelled"); return; }
    const lands = engine.landsAt();
    if (head.at === null) {
      head.at = nextBoundary(ot.grid, ot.bpm, deps.structureOf(ot.trackId!)?.sections, ot.position(), ot.duration)?.time ?? null;
      if (head.at === null) { clear(deck, "start-other-last"); return; }
    }
    const tB = ot.engine.timeOf(head.at);
    if (tB === null) { clear(deck, "start-cancelled"); return; }
    const ahead = tB - lands;
    if (ahead > START_FIRE_S) { wake(deck, (ahead - START_AIM_S) * 1000); return; }
    // Fire: the item goes first, so the deck's own play is not read as the DJ's.
    st.items = [];
    stopTimer(st);
    detachOther(st);
    publish(deck);
    if (ahead >= 0 && owned(() => engine.playAt(tB, t.position(), engine.playbackRate)) !== null) { settle(deck); return; }
    const beatS = (ot.bpm ? 60 / ot.bpm : 0.5) / ot.engine.playbackRate;
    if (ahead < -beatS) { deps.toast(refusalText("start-late", o)); settle(deck); return; }
    owned(() => t.play());
    const s = engine.startsAt;
    if (s !== null) engine.nudge((s - tB) * engine.playbackRate);
    settle(deck);
  }

  /** The deck menu's «Στο τέλος του μέρους», read when it opens. */
  function sectionEndState(deck: DeckId): SectionEndState {
    const t = deckTransportOf(deck);
    const items = decks[deck].items;
    const reason = deckControlReasons(t, transportOwnerOf(deck) !== null).loop ?? (getMixSession().status !== "idle" ? MENU_REASONS.mix : null);
    const plain = ROW_IDS.map((id): SectionEndRow => ({ id, label: ROW_LABELS[id], checked: false, reason: null }));
    if (reason !== null || !t || !t.engine) return { reason, pending: items.length, rows: plain };
    const engine = t.engine;
    const pos = engine.positionAt(engine.landsAt());
    const sections = t.trackId === null ? undefined : deps.structureOf(t.trackId)?.sections;
    const jumps = partJumps(sections, t.grid, t.bpm, pos, t.duration);
    const nextDrop = nextRealDrop(sections, pos, t.duration);
    const last = items[items.length - 1];
    const noBound = items.length === 0 && !engine.loop && nextBoundary(t.grid, t.bpm, sections, pos, t.duration) === null;
    const rows = ROW_IDS.map((id): SectionEndRow => {
      const index = JUMP_INDEX[id];
      const target = id === "drop" ? nextDrop : index === undefined ? null : jumps[index];
      const label = target !== null ? `${ROW_LABELS[id]} · ${formatClock(target)}` : ROW_LABELS[id];
      const checked = id === "pause" ? items.some(i => i.kind === "pause") : id === "loop" ? items.some(i => i.kind === "loop")
        : target !== null && items.some(i => i.kind === "jump" && i.source === target);
      const R = SECTION_END_REASONS;
      let why: string | null = null;
      if (!t.playing) why = R.paused;
      else if (checked) why = null;
      else if (index !== undefined && target === null) why = R.none;
      else if (id === "loop" && engine.loop) why = R.looping;
      else if (id === "loop" && (!sections || sections.length < 2)) why = R.noSections;
      else if (id === "loop" && !sections!.some((s, k) => k > 0 && s.start_s > pos + NEAR_S)) why = R.lastPart;
      else if (last?.kind === "pause") why = R.afterPause;
      else if (items.length >= QUEUE_MAX) why = R.full;
      else if (noBound) why = R.lastPart;
      return { id, label, checked, reason: why };
    });
    return { reason: null, pending: items.length, rows };
  }

  function runSectionEnd(deck: DeckId, id: SectionEndRowId): boolean {
    if (id === "pause") return queuePause(deck);
    if (id === "loop") return queueLoopNext(deck);
    const t = guard(deck, true);
    if (!t) return false;
    const engine = t.engine;
    const sections = deps.structureOf(t.trackId!)?.sections;
    const pos = engine.positionAt(engine.landsAt());
    const time = id === "drop" ? nextRealDrop(sections, pos, t.duration) : partJumps(sections, t.grid, t.bpm, pos, t.duration)[JUMP_INDEX[id]!];
    if (time === null || !sections) return refuse("last-part");
    const at = sections.findIndex(s => s.start_s === time);
    const name = id === "bass" ? ROW_LABELS.bass : at >= 0 ? sectionNames(sections)[at] : ROW_LABELS[id];
    return queueJump(deck, { time, label: `${name} ${formatClock(time)}`, source: time });
  }

  const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
  const getPreTrigger = (deck: DeckId | null): PreTriggerSnapshot => (deck ? decks[deck].snap : EMPTY);
  function usePreTrigger(deck: DeckId | null): PreTriggerSnapshot {
    const get = () => getPreTrigger(deck);
    return useSyncExternalStore(subscribe, get, get);
  }

  return {
    queueJump, queuePause, queueLoopNext, queuePad, queueToggle, queueStart, preAlign, cancelAll,
    sectionEndState, runSectionEnd, getPreTrigger, usePreTrigger, subscribe,
  };
}

export type PreTriggerStore = ReturnType<typeof createPreTriggerStore>;

const store = createPreTriggerStore();
export const {
  queueJump, queuePause, queueLoopNext, queuePad, queueToggle, queueStart, preAlign, cancelAll,
  sectionEndState, runSectionEnd, getPreTrigger, usePreTrigger,
} = store;
