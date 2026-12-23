// The one rule of every load and «Αφαίρεση» of «Μία οθόνη» (src/one/loadDeck.ts).
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { act } from "react";
import { toast } from "sonner";
import { resetLastPlayingDeck } from "../src/lib/lastPlayingDeck";
import type { MediaLike } from "../src/lib/media";
import { setTransportOwner } from "../src/lib/mix/deckTransport";
import * as mix from "../src/lib/mix/mixSession";
import { resetMixer, setAlwaysTwoDecks } from "../src/lib/mixer";
import { PlayerProvider, releaseAudio, reportPlayback, usePlayer, type DeckId } from "../src/lib/player";
import { resetPrefs } from "../src/lib/prefs";
import type { Track } from "../src/lib/types";
import { ejectDeck, loadOnDeck, loadOnFree, menuLoads, useDeckLoader } from "../src/one/loadDeck";
import { onePage } from "./onePage";

const at = onePage();
const track = (id: number, missing = false) => ({ id, title: `Δοκιμή ${id}`, file_name: `${id}.wav`, missing }) as Track;
const media: Record<DeckId, MediaLike> = { A: { pause() {} } as MediaLike, B: { pause() {} } as MediaLike };
const idle = mix.getMixSession();
let session: ReturnType<typeof spyOn<typeof mix, "getMixSession">>;
let info: ReturnType<typeof spyOn<typeof toast, "info">>;
let slots: () => ReturnType<ReturnType<typeof usePlayer>["getSlots"]>;

beforeEach(async () => {
  resetPrefs(); resetMixer(); resetLastPlayingDeck(); setAlwaysTwoDecks(true);
  session = spyOn(mix, "getMixSession").mockReturnValue(idle);
  info = spyOn(toast, "info").mockReturnValue("");
  function Loader() { useDeckLoader(); slots = usePlayer().getSlots; return null; }
  await at.render(<PlayerProvider><Loader /></PlayerProvider>);
});
afterEach(() => {
  releaseAudio(media.A); releaseAudio(media.B); setTransportOwner("A", null); setTransportOwner("B", null);
  session.mockRestore(); info.mockRestore();
  resetPrefs(); resetMixer(); resetLastPlayingDeck();
});
const plays = (deck: DeckId, playing = true) => act(async () => reportPlayback(media[deck], { trackId: 90, playing, status: "", primary: deck === "A", deck }));
const running = (mode: "set" | "preview", status: mix.MixStatus = "playing") => { session.mockReturnValue({ ...idle, mode, status }); };
const on = (deck: DeckId) => { const { track: held, autoPlay } = slots()[deck]; return held && [held.id, autoPlay]; };
const asked = async <T,>(what: () => T) => { let answer!: T; await act(async () => { answer = what(); }); return answer; };

test("a free deck takes the track, stopped, also over another one; «Αφαίρεση» empties it", async () => {
  expect(await asked(() => loadOnDeck("B", track(1)))).toBeNull();
  expect(on("B")).toEqual([1, false]);
  expect(await asked(() => loadOnDeck("B", track(2)))).toBeNull();
  expect(on("B")).toEqual([2, false]);
  expect(await asked(() => ejectDeck("B"))).toBeNull();
  expect(on("B")).toBeNull();
});

test("a missing file, a playing deck, a transition and every live mix refuse, each in its own words, and nothing changes", async () => {
  await asked(() => loadOnDeck("A", track(1)));
  const refused = async (load: string, eject: string | null) => {
    expect([await asked(() => loadOnDeck("A", track(2))), eject && await asked(() => ejectDeck("A")), on("A")]).toEqual([load, eject, [1, false]]);
  };
  expect(await asked(() => loadOnDeck("A", track(2, true)))).toBe("Λείπει το αρχείο — δεν φορτώθηκε");
  await plays("A");
  await refused("Το Deck A παίζει — δεν φορτώθηκε", "Το Deck A παίζει — δεν έγινε εξαγωγή");
  await plays("A", false);
  setTransportOwner("A", "transition");
  await refused("Το Deck A είναι σε μετάβαση — δεν φορτώθηκε", "Το Deck A είναι σε μετάβαση — δεν έγινε εξαγωγή");
  setTransportOwner("A", null);
  // The paused deck of a mix holds its next track; also while it loads and while it stops.
  for (const status of ["loading", "playing", "armed", "transitioning", "stopping"] as const) {
    running("set", status);
    await refused("Τρέχει μίξη set — δεν φορτώθηκε", "Τρέχει μίξη set — δεν έγινε εξαγωγή");
  }
  running("preview");
  await refused("Παίζει προεπισκόπηση μετάβασης — δεν φορτώθηκε", "Παίζει προεπισκόπηση μετάβασης — δεν έγινε εξαγωγή");
});

test("without a deck named an empty one comes first; it starts only when asked to and the other is silent", async () => {
  expect(await asked(() => loadOnFree(track(1)))).toBeNull();
  expect([on("A"), on("B")]).toEqual([[1, false], null]);
  await plays("A");
  // Beside deck A playing alone it is B, stopped, and it says where the track went.
  expect(await asked(() => loadOnFree(track(2), true))).toBeNull();
  expect(on("B")).toEqual([2, false]);
  expect(info.mock.calls.map(([text]) => text)).toEqual(["Φορτώθηκε στο Deck B"]);
  await plays("B");
  expect(await asked(() => loadOnFree(track(3), true))).toBe("Και τα δύο decks παίζουν");
  await plays("A", false); await plays("B", false);
  expect(await asked(() => loadOnFree(track(3), true))).toBeNull();
  expect([on("A"), on("B")]).toContainEqual([3, true]);
});

test("the menus' loads say a refusal as today's toast", async () => {
  await plays("B");
  await asked(() => menuLoads.load!("B", track(4)));
  running("set");
  await asked(() => menuLoads.play!(track(4)));
  expect(info.mock.calls.map(([text]) => text)).toEqual(["Το Deck B παίζει — δεν φορτώθηκε", "Τρέχει μίξη set — δεν φορτώθηκε"]);
  expect([on("A"), on("B")]).toEqual([null, null]);
});
