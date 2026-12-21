import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  DECK_EVENT_CHARS, DECK_EVENTS_MAX, deckEventLine, deckEventMark, deckEventsSince, describeKey, describeMidiInput, describePointer,
  eventClock, eventWallTime, getDeckEvents, noteDeck, noteKeyInput, noteMidiInput, notePointerInput, resetDeckEventLog, setRecordingClock,
} from "../src/lib/deckEventLog";
import { registerDeckTransport, setTransportOwner, type DeckTransport } from "../src/lib/mix/deckTransport";
import { createFlx4Decoder } from "../src/lib/midiFlx4";
import { installLocation, setup, teardown } from "./stretchDeckFakes";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

afterEach(() => { resetDeckEventLog(); setTransportOwner("B", null); });

describe("deck event lines", () => {
  test("clocks: minutes run past 59, hundredths of a second", () => {
    expect(eventClock(0)).toBe("0:00.00");
    expect(eventClock(1623.412)).toBe("27:03.41");
    expect(eventClock(5400.999)).toBe("90:01.00");
    expect(eventClock(-3)).toBe("0:00.00");
    expect(eventWallTime(new Date(2026, 11, 5, 23, 41, 7, 312).getTime())).toBe("23:41:07.312");
  });

  test("a line names the deck, what happened, where, and the last input with its age", () => {
    expect(deckEventLine({ deck: "B", kind: "pause", position: 1623.412, recording: 1623.4, owner: null,
      input: { text: "MIDI B1 06 7F με Shift (Deck B · Jog)", ageMs: 8.4 } }))
      .toBe("Deck B · παύση · θέση 27:03.41 · εγγραφή 27:03.40 · 8 ms μετά από MIDI B1 06 7F με Shift (Deck B · Jog)");
    expect(deckEventLine({ deck: "A", kind: "play", position: 0, recording: null, owner: null, input: { text: "πλήκτρο Space", ageMs: 41_250 } }))
      .toBe("Deck A · εκκίνηση · θέση 0:00.00 · τελευταία ενέργεια 41,3 s πριν: πλήκτρο Space");
    // A track's end is nobody's doing: it names the last input without «μετά από», which reads as the cause.
    expect(deckEventLine({ deck: "B", kind: "ended", position: 421.5, recording: null, owner: null, input: { text: "MIDI 95 14 7F (Deck B · Pad βαθμολόγησης 1)", ageMs: 199 } }))
      .toBe("Deck B · τέλος κομματιού · θέση 7:01.50 · τελευταία ενέργεια 199 ms πριν: MIDI 95 14 7F (Deck B · Pad βαθμολόγησης 1)");
    expect(deckEventLine({ deck: "B", kind: "ended", position: null, recording: null, owner: null, input: { text: "κλικ", ageMs: 2400 } }))
      .toBe("Deck B · τέλος κομματιού · τελευταία ενέργεια 2,4 s πριν: κλικ");
    expect(deckEventLine({ deck: "A", kind: "ended", position: null, recording: null, owner: "mix", input: null }))
      .toBe("Deck A · τέλος κομματιού · το deck το κρατά μετάβαση (mix) · καμία ενέργεια χρήστη ακόμη");
    expect(deckEventLine({ deck: "A", kind: "pause", position: 1, recording: null, owner: null, input: { text: "x".repeat(900), ageMs: 1 } }))
      .toHaveLength(DECK_EVENT_CHARS);
  });

  test("inputs in words", () => {
    expect(describeMidiInput([0xb1, 0x06, 0x7f], true, [{ kind: "deck", deck: "B", cmd: "seek", value: -0.05 }])).toBe("MIDI B1 06 7F με Shift (Deck B · Jog)");
    expect(describeMidiInput([0x91, 0x00, 0x7f], false, [{ kind: "deck", deck: "B", cmd: "toggle", value: 0 }])).toBe("MIDI 91 00 7F (Deck B · Play/Pause)");
    expect(describeKey("Space", { shift: false, ctrl: false, alt: false, meta: false })).toBe("πλήκτρο Space");
    expect(describeKey("KeyK", { shift: true, ctrl: false, alt: false, meta: true })).toBe("πλήκτρο Cmd + Shift + KeyK");
    const el = (attrs: Record<string, string>, parents: Record<string, ReturnType<typeof el> | null> = {}, text = "") =>
      ({ getAttribute: (n: string) => attrs[n] ?? null, textContent: text, closest: (sel: string) => parents[sel] ?? null });
    const button = el({ "aria-label": "Παύση" });
    const controls = "button, a, input, [role=button], [role=slider], [role=menuitem]";
    expect(describePointer(el({}, { [controls]: button }))).toBe("κλικ «Παύση»");
    expect(describePointer(el({}, { "[data-deck-lane]": el({ "data-deck-lane": "B" }) }))).toBe("κλικ στην κυματομορφή του Deck B");
    expect(describePointer(el({}, { [controls]: el({}, {}, "  Sync  ") }))).toBe("κλικ «Sync»");
    expect(describePointer(el({}))).toBe("κλικ");
    expect(describePointer(null)).toBe("κλικ");
  });

  test("a DDJ-FLX4 message is named by its own decoder: 90 20 7F is BEAT JUMP mode, never the Mixtrack's Shift", () => {
    const flx4 = createFlx4Decoder();
    const outputs = flx4.decode([0x90, 0x20, 0x7f], { tagRoute: false, now: 0 });
    expect(describeMidiInput([0x90, 0x20, 0x7f], false, outputs, flx4)).toBe("MIDI 90 20 7F (Deck A · Ομάδα pads: Άλματα)");
    expect(describeMidiInput([0x90, 0x20, 0x7f], false, [])).toBe("MIDI 90 20 7F (Shift πατημένο)"); // the Mixtrack's reading, kept
    noteMidiInput([0x90, 0x3f, 0x7f], true, [], 0, flx4);
    noteDeck("A", "pause", 5);
    expect(getDeckEvents()[0].text).toContain("MIDI 90 3F 7F με Shift (Shift πατημένο)");
  });
});

describe("the deck log", () => {
  const transport = (position: number) => ({ position: () => position }) as unknown as DeckTransport;

  test("noteDeck writes one line with the last input, the deck's position, the recording's time and a transition's owner", () => {
    const off = registerDeckTransport("B", () => transport(1623.412));
    setRecordingClock(() => 1625);
    noteMidiInput([0xb1, 0x06, 0x7f], true, [{ kind: "deck", deck: "B", cmd: "seek", value: -0.05 }], 1000);
    noteDeck("B", "pause", 1008, 5000);
    setTransportOwner("B", "mix");
    noteKeyInput("Space", { shift: false, ctrl: false, alt: false, meta: false }, 2000);
    noteDeck("B", "play", 2310, 6000);
    notePointerInput(null, 9000);
    noteDeck("A", "pause", 9002, 7000); // no transport registered: no position
    off();
    expect(getDeckEvents()).toEqual([
      { at: 5000, text: "Deck B · παύση · θέση 27:03.41 · εγγραφή 27:05.00 · 8 ms μετά από MIDI B1 06 7F με Shift (Deck B · Jog)" },
      { at: 6000, text: "Deck B · εκκίνηση · θέση 27:03.41 · εγγραφή 27:05.00 · το deck το κρατά μετάβαση (mix) · 310 ms μετά από πλήκτρο Space" },
      { at: 7000, text: "Deck A · παύση · εγγραφή 27:05.00 · 2 ms μετά από κλικ" },
    ]);
  });

  test("a start the mix scheduled ahead says where in the track it begins and when it is heard, not 0:00", async () => {
    installLocation();
    const h = setup();
    await h.load();
    const off = registerDeckTransport("B", () => ({ onEngine: true, engine: h.deck, position: () => h.deck.currentTime }) as unknown as DeckTransport);
    h.deck.addEventListener("play", () => noteDeck("B", "play"));
    setRecordingClock(() => 700);
    expect(h.deck.playAt(h.ctx.currentTime + 12.3, 23.41, 1)).not.toBeNull();
    expect(getDeckEvents().at(-1)!.text).toBe("Deck B · εκκίνηση · θέση 0:23.41 · εγγραφή 11:40.00 · ακούγεται σε 12,3 s · καμία ενέργεια χρήστη ακόμη");
    // A start by hand keeps its line: the place the deck stood at, heard at once.
    h.deck.pause();
    h.deck.currentTime = 40;
    await h.deck.play();
    expect(getDeckEvents().at(-1)!.text).toBe("Deck B · εκκίνηση · θέση 0:40.00 · εγγραφή 11:40.00 · καμία ενέργεια χρήστη ακόμη");
    off();
    teardown();
  });

  test("a recording takes the lines written after its mark, with their wall time; the ring keeps the newest", () => {
    noteDeck("A", "play", 1, new Date(2026, 11, 5, 23, 0, 0, 0).getTime());
    const mark = deckEventMark();
    expect(deckEventsSince(mark)).toEqual([]);
    noteDeck("A", "pause", 2, new Date(2026, 11, 5, 23, 41, 7, 312).getTime());
    expect(deckEventsSince(mark)).toEqual(["23:41:07.312 Deck A · παύση · καμία ενέργεια χρήστη ακόμη"]);
    for (let n = 0; n < DECK_EVENTS_MAX + 20; n++) noteDeck("B", "play", n, n);
    expect(getDeckEvents()).toHaveLength(DECK_EVENTS_MAX);
    expect(deckEventsSince(mark)).toHaveLength(DECK_EVENTS_MAX); // the older ones are gone; never more than the ring
    expect(deckEventsSince(deckEventMark() - 2)).toHaveLength(2);
  });

  test("the backend takes as many lines, as long, as the page can send", () => {
    const backend = read("../../backend/app/api/recordings.py");
    const max = Number(/^DECK_EVENTS_MAX = (\d+)$/m.exec(backend)?.[1]);
    const chars = Number(/^DECK_EVENT_CHARS = (\d+)$/m.exec(backend)?.[1]);
    expect(max).toBeGreaterThanOrEqual(DECK_EVENTS_MAX);
    expect(chars).toBe(DECK_EVENT_CHARS);
  });
});

describe("where the log is written from", () => {
  const player = read("../src/components/MiniPlayer.tsx");
  test("the deck's play, pause and ended handlers write a line each, and nothing else does", () => {
    expect(player).toContain('noteDeck(deck, "play");');
    expect(player).toContain('pause: () => { noteDeck(deck, "pause"); setPlaying(false); },');
    expect(player).toContain('ended: () => { noteDeck(deck, "ended"); setPlaying(false); },');
    expect(player.match(/noteDeck\(/g)).toHaveLength(3);
  });

  test("a scrub never stops or starts a deck: jogBy refuses a playing deck and holds no resume", () => {
    const jog = player.slice(player.indexOf("function jogBy("), player.indexOf("function jogHold("));
    expect(jog).toContain("if (!a.paused) return;");
    expect(jog).not.toContain(".pause()");
    expect(jog).not.toContain(".play()");
    expect(jog).not.toContain("resume");
  });

  test("the recorder sends its own lines with every stop, and the bridge counts no mixer or FX move as an input", () => {
    const recorder = read("../src/lib/recorder.ts");
    expect(recorder.match(/deckEventsSince\(s\.eventMark\)/g)).toHaveLength(2);
    expect(read("../src/lib/midi.ts")).toContain("if (outputs.some(reachesDeck)) noteMidiInput(msg, dec.shift(), outputs, ctx.now, dec === mixtrack ? undefined : dec);");
  });
});
