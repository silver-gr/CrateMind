// Why a deck stopped or started: one line per pause, start and end of a deck's source, with the last thing the user did
// before it (controller message, key or click) and how long before. Written by the deck's own `play`, `pause` and
// `ended` handlers, so a few dozen lines a set: nothing here runs per frame, and an input only overwrites one slot.
// The lines live in memory (Settings › Decks › Controller shows them); the ones written during a set recording go with
// its stop request, and the backend prints them to its stderr, which the desktop shell copies into cratemind.log.
import { useSyncExternalStore } from "react";
import type { ControllerDecoder, MidiOutput } from "./midi";
import { describeMidiOutputs } from "./midiDiagnostics";
import { deckTransportOf, transportOwnerOf } from "./mix/deckTransport";
import type { DeckId } from "./player";

export type DeckEventKind = "play" | "pause" | "ended";
/** `at`: wall clock (ms). `text`: the Greek line without its time. */
export type DeckEvent = { at: number; text: string };
/** Lines kept; the backend's `recordings.DECK_EVENTS_MAX` takes at least this many with a stop. */
export const DECK_EVENTS_MAX = 300;
/** A line's longest length; the backend's `recordings.DECK_EVENT_CHARS` cuts at the same place. */
export const DECK_EVENT_CHARS = 300;

const KIND_LABEL: Record<DeckEventKind, string> = { play: "εκκίνηση", pause: "παύση", ended: "τέλος κομματιού" };
const two = (n: number) => String(n).padStart(2, "0");
const hex = (n: number) => n.toString(16).toUpperCase().padStart(2, "0");

/** 1623.41 → "27:03.41" (minutes run past 59, as a recording's time is read). */
export function eventClock(seconds: number): string {
  const cs = Math.max(0, Math.round(seconds * 100));
  return `${Math.floor(cs / 6000)}:${two(Math.floor(cs / 100) % 60)}.${two(cs % 100)}`;
}

/** The wall clock of a line, local time: "23:41:07.312". */
export function eventWallTime(at: number): string {
  const d = new Date(at);
  return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}.${String(d.getMilliseconds()).padStart(3, "0")}`;
}

const secondsText = (s: number) => `${s.toFixed(1).replace(".", ",")} s`;
/** One line. `input`: the last input in words, with its age; null when the user has done nothing yet. `inS`: a start the
 * transition scheduled ahead sounds this many seconds after the line. */
export function deckEventLine(e: {
  deck: DeckId; kind: DeckEventKind; position: number | null; recording: number | null; owner: string | null;
  input: { text: string; ageMs: number } | null; inS?: number | null;
}): string {
  const parts = [`Deck ${e.deck}`, KIND_LABEL[e.kind]];
  if (e.position != null && Number.isFinite(e.position)) parts.push(`θέση ${eventClock(e.position)}`);
  if (e.recording != null) parts.push(`εγγραφή ${eventClock(e.recording)}`);
  if (e.inS != null) parts.push(`ακούγεται σε ${secondsText(e.inS)}`);
  if (e.owner) parts.push(`το deck το κρατά μετάβαση (${e.owner})`);
  // «N ms μετά από …» reads as the cause, which is the point for a pause or a start. A track's end has none: it only
  // names the last input, so a pad pressed just before the end is not blamed for it.
  const ms = e.input ? `${Math.max(0, Math.round(e.input.ageMs))} ms` : "";
  if (!e.input) parts.push("καμία ενέργεια χρήστη ακόμη");
  else if (e.input.ageMs < 1000 && e.kind !== "ended") parts.push(`${ms} μετά από ${e.input.text}`);
  else parts.push(`τελευταία ενέργεια ${e.input.ageMs < 1000 ? ms : secondsText(e.input.ageMs / 1000)} πριν: ${e.input.text}`);
  return parts.join(" · ").slice(0, DECK_EVENT_CHARS);
}

/** "MIDI B1 06 7F με Shift (Deck B · Jog)". `controller`: another controller than the Mixtrack (its decoder names its bytes). */
export function describeMidiInput(msg: readonly [number, number, number], shift: boolean, outputs: readonly MidiOutput[], controller?: ControllerDecoder): string {
  return `MIDI ${msg.map(hex).join(" ")}${shift ? " με Shift" : ""} (${describeMidiOutputs(outputs, false, msg as [number, number, number], undefined, controller)})`;
}

type Described = { closest(selector: string): Described | null; getAttribute(name: string): string | null; textContent: string | null };
/** A press in words: the control's own name when it has one, the deck's lane, else just «κλικ». */
export function describePointer(target: Described | null): string {
  const control = target?.closest("button, a, input, [role=button], [role=slider], [role=menuitem]");
  const name = control && (control.getAttribute("aria-label") || control.getAttribute("title") || control.getAttribute("data-tip") || control.textContent?.trim());
  if (name) return `κλικ «${name.slice(0, 40)}»`;
  const lane = target?.closest("[data-deck-lane]");
  return lane ? `κλικ στην κυματομορφή του Deck ${lane.getAttribute("data-deck-lane")}` : "κλικ";
}

/** "πλήκτρο Shift + Space". */
export const describeKey = (code: string, mods: { shift: boolean; ctrl: boolean; alt: boolean; meta: boolean }) =>
  `πλήκτρο ${[mods.ctrl && "Ctrl", mods.alt && "Alt", mods.meta && "Cmd", mods.shift && "Shift", code].filter(Boolean).join(" + ")}`;

// The last input: one slot, overwritten by each press and put into words only when a deck event is written.
type LastInput =
  | { kind: "midi"; at: number; msg: readonly [number, number, number]; shift: boolean; outputs: readonly MidiOutput[]; controller?: ControllerDecoder }
  | { kind: "key"; at: number; code: string; mods: { shift: boolean; ctrl: boolean; alt: boolean; meta: boolean } }
  | { kind: "pointer"; at: number; target: Described | null };
let last: LastInput | null = null;

/** The MIDI bridge, for a message that became something other than a mixer or FX move (those cannot stop a deck). */
export function noteMidiInput(msg: readonly [number, number, number], shift: boolean, outputs: readonly MidiOutput[], now: number, controller?: ControllerDecoder): void {
  last = { kind: "midi", at: now, msg, shift, outputs, controller };
}
export function noteKeyInput(code: string, mods: { shift: boolean; ctrl: boolean; alt: boolean; meta: boolean }, now: number): void {
  last = { kind: "key", at: now, code, mods };
}
export function notePointerInput(target: Described | null, now: number): void {
  last = { kind: "pointer", at: now, target };
}
const inputText = (i: LastInput) =>
  i.kind === "midi" ? describeMidiInput(i.msg, i.shift, i.outputs, i.controller) : i.kind === "key" ? describeKey(i.code, i.mods) : describePointer(i.target);

let events: readonly DeckEvent[] = [];
let total = 0;
const listeners = new Set<() => void>();
// The set recording's own time (seconds of audio captured), registered by lib/recorder.ts; null while none runs.
let recordingClock: () => number | null = () => null;
export function setRecordingClock(clock: () => number | null): void { recordingClock = clock; }

/** A deck's source stopped, started or ended: called from the deck's own media handlers. */
export function noteDeck(deck: DeckId, kind: DeckEventKind, now = performance.now(), wall = Date.now()): void {
  const transport = deckTransportOf(deck);
  // A scheduled start fires its «play» before the playhead moves there: the engine says where it will begin.
  const arming = kind === "play" && transport?.onEngine ? transport.engine?.arming ?? null : null;
  const text = deckEventLine({
    deck, kind, position: arming ? arming.input : transport ? transport.position() : null, inS: arming?.inS,
    recording: recordingClock(), owner: transportOwnerOf(deck),
    input: last ? { text: inputText(last), ageMs: now - last.at } : null,
  });
  events = [...events, { at: wall, text }].slice(-DECK_EVENTS_MAX);
  total += 1;
  for (const l of listeners) l();
}

/** Oldest first. */
export const getDeckEvents = () => events;
export const useDeckEvents = () => useSyncExternalStore(
  l => { listeners.add(l); return () => { listeners.delete(l); }; }, getDeckEvents, getDeckEvents);
/** A place in the log: `deckEventsSince(mark)` gives the lines written after it (those the ring still holds). */
export const deckEventMark = () => total;
export const deckEventsSince = (mark: number): string[] =>
  events.slice(Math.max(0, events.length - Math.max(0, total - mark))).map(e => `${eventWallTime(e.at)} ${e.text}`);

/** Tests only. */
export function resetDeckEventLog(): void {
  events = []; total = 0; last = null; recordingClock = () => null;
  for (const l of listeners) l();
}

const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock"]);
/** The page's own keys and clicks (one listener each, in the capture phase, so a handler that stops the event is still
 * seen). A key event the MIDI bridge made is not the user's key: its MIDI message is already the last input. */
export function installDeckEventLog(): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (!e.isTrusted || e.repeat || MODIFIER_KEYS.has(e.key)) return;
    noteKeyInput(e.code, { shift: e.shiftKey, ctrl: e.ctrlKey, alt: e.altKey, meta: e.metaKey }, performance.now());
  };
  const onPointer = (e: PointerEvent) => notePointerInput(e.target instanceof Element ? e.target : null, performance.now());
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("pointerdown", onPointer, true);
  return () => {
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("pointerdown", onPointer, true);
  };
}
