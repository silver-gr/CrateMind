import { createElement, useEffect, useRef } from "react";
import { toast } from "sonner";
import { api } from "./api";
import { collectDeckTracks } from "./deckHistory";
import {
  RESCUE_PROMPT, applyMixer, buildSnapshot, newRescueWriter, rescuePromptParts, restorableDecks, writeDecision,
  type RestoreDeck,
} from "./deckRescue";
import type { MediaLike } from "./media";
import { deckTransportOf } from "./mix/deckTransport";
import { Restore } from "./icons";
import { getMixer } from "./mixer";
import { anyWindowOpen, useAnyWindowOpen } from "./openWindows";
import { unlockPlaybackAudio } from "./playbackAudio";
import { usePlayer } from "./player";
import { isDeckPlayable } from "./transitions/mixable";
import type { DeckRescueSnapshot } from "./types";

const TICK_MS = 2_000;
const POLL_MS = 200;
const POLL_MAX_MS = 60_000;

type Offer = { snapshot: DeckRescueSnapshot; decks: RestoreDeck[]; ageS: number };

/** The saved decks that can still come back, or null. A snapshot whose tracks are all gone is deleted; when a track
 *  could not be checked (backend busy) the file is left for the next start. */
async function findOffer(): Promise<Offer | null> {
  const { snapshot, age_s } = await api.deckRescueGet();
  if (!snapshot) return null;
  const ids = [snapshot.decks.A, snapshot.decks.B].flatMap(d => d ? [d.track_id] : []);
  const { found, failed } = collectDeckTracks(await Promise.allSettled(ids.map(id => api.getTrack(id))));
  if (failed) return null;
  const decks = restorableDecks(snapshot, found);
  if (!decks.length) { await api.deckRescueClear(); return null; }
  return { snapshot, decks, ageS: age_s ?? 0 };
}

const DECK_INK = { A: "text-cm-deck-a", B: "text-cm-deck-b" } as const;

/** The question's second line: each deck's letter bold and its track in the deck's colour (the owner, 2026-12-04), then the age. */
function promptLine({ decks, ageS }: Offer) {
  const parts = rescuePromptParts(decks, ageS);
  return createElement("span", null,
    ...parts.decks.flatMap(({ deck, name }) => [
      createElement("span", { key: deck, className: DECK_INK[deck] }, createElement("b", { className: "mr-1.5 font-semibold" }, deck), name),
      " · ",
    ]),
    parts.age);
}

// One check and one prompt per page. StrictMode mounts the effect twice in dev: both mounts share this promise, so
// the first mount's cleanup cannot swallow the prompt.
let offered: Promise<Offer | null> | null = null;
let prompted = false;
let warned = false;

/** Deck rescue: mount once (AppShell). Saves the decks every 2 s and, on a start that finds a snapshot, offers to
 *  bring them back paused at their saved positions. */
export function useDeckRescue() {
  const { slots, load } = usePlayer();
  const slotsRef = useRef(slots);
  slotsRef.current = slots;
  const loadRef = useRef(load);
  loadRef.current = load;
  const writer = useRef(newRescueWriter());
  const promptRef = useRef<string | number | null>(null);
  // While unanswered: shows the question again (after a window put it away). Ids put away on purpose.
  const pendingRef = useRef<(() => string | number) | null>(null);
  const hiddenRef = useRef(new Set<string | number>());

  useEffect(() => {
    const timer = window.setInterval(() => {
      const w = writer.current;
      const body = buildSnapshot(slotsRef.current, getMixer(), { A: deckTransportOf("A"), B: deckTransportOf("B") });
      const json = body && JSON.stringify(body);
      const decision = writeDecision(w, json);
      if (decision === "none") return;
      w.busy = true;
      (body && decision === "write" ? api.deckRescueSave(body) : api.deckRescueClear()).then(() => {
        w.sent = decision === "write" ? json : null;
        w.owns = decision === "write";
      }, cause => {
        // The next tick tries again (dataset_busy, backend restarting); playback is never interrupted for this.
        if (!warned) { warned = true; console.warn("Deck rescue: the decks could not be saved", cause); }
      }).finally(() => { w.busy = false; });
    }, TICK_MS);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    // Seeks one restored deck and sets its loop as soon as its source is loaded, then calls `done` once.
    function settle({ deck, track, saved }: RestoreDeck, done: () => void) {
      const started = Date.now();
      let heard: MediaLike | null = null;
      let over = false;
      const apply = () => {
        const t = deckTransportOf(deck);
        if (!t?.ready || t.trackId !== track.id) return false;
        t.seekTo(saved.position_s);
        // After the seek: a seek outside a loop ends it.
        if (saved.loop && t.onEngine) t.engine?.setLoop(saved.loop.start_s, saved.loop.end_s);
        return true;
      };
      const finish = () => {
        if (over) return;
        over = true;
        window.clearInterval(timer);
        heard?.removeEventListener("loadedmetadata", onLoaded);
        done();
      };
      // The engine fires this before it starts a play pressed during the decode, so the deck never starts at 0:00.
      const onLoaded = () => { if (apply()) finish(); };
      const tick = () => {
        const t = deckTransportOf(deck);
        if (slotsRef.current[deck].track?.id !== track.id || t?.media?.error || Date.now() - started > POLL_MAX_MS || apply()) { finish(); return; }
        // The media changes when the engine falls back to the element.
        if (t?.media && t.media !== heard) {
          heard?.removeEventListener("loadedmetadata", onLoaded);
          heard = t.media;
          heard.addEventListener("loadedmetadata", onLoaded);
        }
      };
      const timer = window.setInterval(tick, POLL_MS);
      window.setTimeout(tick, 0);
    }

    function restore({ snapshot, decks }: Offer) {
      promptRef.current = null;
      const w = writer.current;
      w.restoring = true; // the saved positions must survive a second crash during the loads
      w.owns = true;
      // A paused load does not unlock the audio (player.load): this click is the gesture that can.
      void unlockPlaybackAudio().catch(() => {});
      // Read now, not when the prompt was built: the controller reports itself up to 2 s after the page loads.
      applyMixer(snapshot, decks, getMixer().midiConnected);
      for (const d of decks) loadRef.current(d.deck, d.track, { play: false, placed: "deck" });
      let open = decks.length;
      const done = () => { if (--open === 0) w.restoring = false; };
      // A track the decks refuse (AIFF) never loads a source: nothing to wait for.
      for (const d of decks) { if (isDeckPlayable(d.track)) settle(d, done); else done(); }
    }

    let cancelled = false;
    offered ??= findOffer().catch(() => null);
    void offered.then(offer => {
      if (cancelled || !offer || prompted) return;
      prompted = true;
      if (slotsRef.current.A.track || slotsRef.current.B.track) return; // a deck was loaded meanwhile: its state wins
      const show = () => toast(RESCUE_PROMPT, {
        // A question to answer: it carries the restore arrow in a tile of the nav bar's selection tint (a filled
        // question mark read as out of key with the app), a more solid fill than the other toasts, and it may run wider
        // than they do (to the toaster's 820 px; the others stop at 440), so the two decks' tracks read on one line
        // (the owner, 2026-12-03 and 12-04).
        icon: createElement("span", { className: "flex size-10 items-center justify-center rounded-xl bg-cm-cyan/15 text-cm-cyan", "aria-hidden": true },
          createElement(Restore, { className: "size-6" })),
        className: "cm-toast-ask max-w-full! [&_[data-icon]]:size-10!",
        duration: Infinity,
        description: promptLine(offer),
        action: { label: "Επαναφορά", onClick: () => { pendingRef.current = null; restore(offer); } },
        cancel: { label: "Όχι", onClick: () => { pendingRef.current = null; promptRef.current = null; void api.deckRescueClear().catch(() => {}); } },
        // Swiped away or dismissed: answered, unless it was only put away while a window is open.
        onDismiss: t => { if (hiddenRef.current.delete(t.id)) return; pendingRef.current = null; promptRef.current = null; },
      });
      pendingRef.current = show;
      if (!anyWindowOpen()) promptRef.current = show();
    });
    return () => { cancelled = true; };
  }, []);

  // Loading a track any other way answers the prompt: the new state overwrites the file.
  const loaded = slots.A.track != null || slots.B.track != null;
  useEffect(() => {
    if (!loaded || pendingRef.current == null) return;
    pendingRef.current = null;
    if (promptRef.current != null) toast.dismiss(promptRef.current);
    promptRef.current = null;
  }, [loaded]);

  // The question waits behind the Settings window and the command palette (the owner, 2026-12-03 and 12-04): a toast
  // cannot sit under a modal (they all stand above it, so that Settings' own toasts show), so it is put away while
  // either is open and shown again, still unanswered, when it closes.
  const windowOpen = useAnyWindowOpen();
  useEffect(() => {
    if (windowOpen) {
      const id = promptRef.current;
      if (id == null) return;
      hiddenRef.current.add(id);
      toast.dismiss(id);
      promptRef.current = null;
    } else if (pendingRef.current && promptRef.current == null) {
      promptRef.current = pendingRef.current();
    }
  }, [windowOpen]);
}
