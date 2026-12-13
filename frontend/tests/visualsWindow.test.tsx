import { afterEach, expect, spyOn, test } from "bun:test";
import { renderToString } from "react-dom/server";
import { readFileSync } from "node:fs";
import { applyRemotePrefs, DEFAULT_PREFS, getPref, hasPrefWriter, setPref, setPrefWriter } from "../src/lib/prefs";
import { preferenceStorage } from "../src/lib/preferenceStorage";
import {
  announceMilkdropFolder, milkdropFavourites, milkdropTarget, onMilkdropFolder, onMilkdropPick, onMilkdropStep, onMilkdropView,
  pickMilkdrop, publishMilkdropView, setMilkdropFavourites, stepMilkdropTarget,
} from "../src/lib/projectm";
import { startVisualsFeed } from "../src/lib/visualsFeed";
import { VisualsLayer } from "../src/components/visuals/VisualsLayer";
import { silentWave } from "../src/lib/visualsAudio";
import { visualsMessage, visualsPrefs, type VisualsDemand, type VisualsFrame, type VisualsMessage } from "../src/lib/visualsLink";
import { createTrackWatcher } from "../src/lib/visualsTrack";
import { openVisualsWindow } from "../src/lib/visualsWindow";
import { startVisualsWindow, type WindowLink } from "../src/visualsWindow/boot";

class FakeChannel extends EventTarget {
  sent: VisualsMessage[] = [];
  closed = false;
  postMessage(message: VisualsMessage) { this.sent.push(structuredClone(message)); }
  close() { this.closed = true; }
  receive(message: unknown) { this.dispatchEvent(new MessageEvent("message", { data: structuredClone(message) })); }
}

function clock() {
  let at = 0;
  let id = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  function schedule(fn: () => void, delay: number) {
    const key = ++id;
    timers.set(key, { at: at + delay, fn });
    return () => { timers.delete(key); };
  }
  return {
    now: () => at, schedule, timers,
    repeat(fn: () => void, delay: number) {
      let off: () => void;
      const run = () => { off = schedule(run, delay); fn(); };
      off = schedule(run, delay);
      return () => off();
    },
    advance(to: number) {
      while (true) {
        const next = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0];
        if (!next || next[1].at > to) break;
        timers.delete(next[0]);
        at = next[1].at;
        next[1].fn();
      }
      at = to;
    },
  };
}

const drive = { bass: 0.3, mid: 0.4, high: 0.5, kick: 0.7 };
const beat = { beat: 8.5, bars: true };
const spiral: VisualsDemand = { scene: "line-spiral", drive: true, wave: false };
const milkdrop: VisualsDemand = { scene: "milkdrop", drive: false, wave: true };
const disposers: (() => void)[] = [];

afterEach(() => {
  for (const dispose of disposers.splice(0).reverse()) dispose();
  setPrefWriter(null);
  applyRemotePrefs(DEFAULT_PREFS);
  setMilkdropFavourites([]);
  publishMilkdropView({ state: "loading", preset: null, note: null });
});

function feedHarness() {
  const channel = new FakeChannel();
  const time = clock();
  const running = new Set<() => void>();
  const hiddenCallbacks = new Set<() => void>();
  const counts = { drives: 0, waves: 0, driveReads: 0, waveReads: 0, settings: 0 };
  const tracks = { A: { id: 1, artist: "A", title: "Ένα", file_name: "a" }, B: { id: 2, artist: "B", title: "Δύο", file_name: "b" } };
  const playing = { A: false, B: false };
  let last: "A" | "B" | null = null;
  const frame = silentWave();
  frame.timeByteArray.fill(125);
  frame.timeByteArrayL.fill(20);
  frame.timeByteArrayR.fill(220);
  const stop = startVisualsFeed({
    channel, now: time.now, schedule: time.schedule, beat: () => beat,
    startTick(fn) { running.add(fn); return () => { running.delete(fn); }; },
    wave() {
      counts.waves++;
      return { read: () => { counts.waveReads++; return frame; }, close: () => { counts.waves--; } };
    },
    drive() {
      counts.drives++;
      return { read: () => { counts.driveReads++; return drive; }, close: () => { counts.drives--; } };
    },
    watchTrack: () => createTrackWatcher(deck => playing[deck], () => last, deck => tracks[deck]),
    settings: () => { counts.settings++; },
    pagehide(fn) { hiddenCallbacks.add(fn); return () => { hiddenCallbacks.delete(fn); }; },
  });
  const safeStop = () => { if (!channel.closed) stop(); };
  disposers.push(safeStop);
  return {
    channel, time, running, counts, hiddenCallbacks, stop: safeStop, playing,
    last(deck: typeof last) { last = deck; },
    hello(g = "old", demand = spiral, preset: string | null = null) { channel.receive(visualsMessage(g, { t: "hello", ...demand, preset })); },
    tick(at: number) { time.advance(at); for (const fn of running) fn(); },
    messages<T extends VisualsMessage["t"]>(t: T) { return channel.sent.filter(message => message.t === t); },
  };
}

test("feed is dormant, samples only the requested tap, and drops burst ticks", () => {
  const h = feedHarness();
  expect(h.channel.sent).toEqual([]);
  expect([h.running.size, h.time.timers.size, h.hiddenCallbacks.size, h.counts.drives, h.counts.waves]).toEqual([0, 0, 0, 0, 0]);
  h.hello();
  expect(h.channel.sent.map(message => message.t)).toEqual(["state"]);
  expect([h.running.size, h.counts.drives, h.counts.waves]).toEqual([1, 1, 0]);
  h.tick(20);
  h.tick(27);
  h.tick(28);
  expect(h.counts.driveReads).toBe(2);
  expect(h.messages("frame")).toEqual([20, 28].map(at => visualsMessage("old", { t: "frame", at, beat, drive, wave: null })));
  h.hello("old", milkdrop);
  expect([h.running.size, h.counts.drives, h.counts.waves]).toEqual([1, 0, 1]);
  h.tick(44);
  const frame = h.messages("frame").at(-1);
  expect(frame?.t === "frame" && frame.drive).toBeNull();
  expect(frame?.t === "frame" && frame.wave).toEqual(silentWave().timeByteArray.fill(125));
  h.hello("old", { ...milkdrop, wave: false });
  h.tick(60);
  expect(h.counts.waves).toBe(0);
  expect(h.messages("frame")).toHaveLength(3);
});

test("only hello age ends the feed, every hello gets state, and expired state catches up", () => {
  const h = feedHarness();
  h.hello();
  h.channel.receive(visualsMessage("old", { t: "bye" }));
  h.tick(1000);
  expect(h.running.size).toBe(1);
  h.hello();
  h.hello();
  expect(h.messages("state")).toHaveLength(3);
  h.tick(3999);
  expect(h.running.size).toBe(1);
  h.tick(4000);
  expect([h.running.size, h.hiddenCallbacks.size, h.counts.drives]).toEqual([0, 0, 0]);
  const sent = h.channel.sent.length;
  applyRemotePrefs({ visualsMilkdropFps: 30, reduceMotion: true });
  expect(h.channel.sent).toHaveLength(sent);
  h.hello();
  expect(h.messages("state").at(-1)).toMatchObject({ prefs: { visualsMilkdropFps: 30, reduceMotion: true } });
  h.tick(7000);
  expect(h.running.size).toBe(0); // No bye at all this time.
});

test("a rapid reopen retires the prior generation and remounts leave one feed", () => {
  const first = feedHarness();
  first.hello();
  first.stop();
  first.channel.receive(visualsMessage("old", { t: "hello", ...spiral, preset: null }));
  expect([first.channel.closed, first.running.size, first.counts.drives, first.time.timers.size]).toEqual([true, 0, 0, 0]);
  const second = feedHarness();
  second.hello("old");
  second.hello("new", milkdrop);
  const sent = second.channel.sent.length;
  second.hello("old");
  second.channel.receive(visualsMessage("old", { t: "bye" }));
  second.channel.receive(visualsMessage("old", { t: "settings" }));
  second.channel.receive(visualsMessage("old", { t: "pref", key: "visualsMilkdropName", value: true }));
  expect(second.channel.sent).toHaveLength(sent);
  expect(second.counts.settings).toBe(0);
  expect(getPref("visualsMilkdropName")).toBe(false);
  second.tick(18);
  expect(second.messages("frame").at(-1)?.g).toBe("new");
  expect([second.running.size, second.hiddenCallbacks.size, second.counts.drives, second.counts.waves]).toEqual([1, 1, 0, 1]);
  for (const pagehide of second.hiddenCallbacks) pagehide();
  expect(second.messages("bye")).toEqual([visualsMessage("new", { t: "bye" })]);
});

test("MilkDrop picks, steps and folder notices follow the accepted generation until its lease expires", () => {
  const h = feedHarness();
  const local: string[] = [];
  disposers.push(onMilkdropPick(name => local.push(name)));
  h.hello("old", milkdrop, "One.milk");
  expect(milkdropTarget()).toEqual({ kind: "window", preset: "One.milk" });
  const target = milkdropTarget();
  h.hello("old", milkdrop, "One.milk");
  expect(milkdropTarget()).toBe(target);
  expect(pickMilkdrop("Next.milk")).toBe("window");
  stepMilkdropTarget(-1);
  expect(h.messages("pick")).toEqual([visualsMessage("old", { t: "pick", name: "Next.milk" })]);
  expect(h.messages("step")).toEqual([visualsMessage("old", { t: "step", dir: -1 })]);
  expect(local).toEqual([]);
  h.hello("new", milkdrop, "One.milk");
  h.hello("old", milkdrop, "Retired.milk");
  h.channel.receive(visualsMessage("new", { t: "bye" }));
  h.tick(2999);
  expect(milkdropTarget()).toEqual({ kind: "window", preset: "One.milk" });
  pickMilkdrop("Next.milk");
  stepMilkdropTarget(1);
  announceMilkdropFolder();
  expect(h.messages("pick").at(-1)).toEqual(visualsMessage("new", { t: "pick", name: "Next.milk" }));
  expect(h.messages("step").at(-1)).toEqual(visualsMessage("new", { t: "step", dir: 1 }));
  expect(h.messages("folder")).toEqual([visualsMessage("new", { t: "folder" })]);
  h.tick(3000);
  expect(milkdropTarget()).toEqual({ kind: "here", preset: null });
  expect(pickMilkdrop("Local.milk")).toBe("here");
  expect(local).toEqual(["Local.milk"]);
  announceMilkdropFolder();
  expect(h.messages("folder")).toHaveLength(1);
  h.hello("new", milkdrop, "Two.milk");
  expect(milkdropTarget()).toEqual({ kind: "window", preset: "Two.milk" });
  h.hello("new");
  expect(milkdropTarget()).toEqual({ kind: "here", preset: null });
  announceMilkdropFolder();
  expect(h.messages("folder")).toHaveLength(2); // The linked window hears about the folder on every scene.
});

test("main keeps unrelated edits and publishes confirmed favourites in both directions", () => {
  const h = feedHarness();
  const writes = spyOn(preferenceStorage, "setItem").mockImplementation(() => {});
  try {
    h.hello();
    setPref("audioLimiter", false);
    const sent = h.channel.sent.length;
    h.channel.receive({ v: 1, g: "old", t: "pref", key: "audioLimiter", value: true });
    expect(h.channel.sent).toHaveLength(sent);
    h.channel.receive(visualsMessage("old", { t: "pref", key: "visualsMilkdropSeconds", value: 500 }));
    expect(getPref("visualsMilkdropSeconds")).toBe(300);
    expect(JSON.parse(writes.mock.calls.at(-1)![1])).toMatchObject({ audioLimiter: false, visualsMilkdropSeconds: 300 });
    h.channel.receive(visualsMessage("old", { t: "settings" }));
    expect(h.counts.settings).toBe(1);
    setMilkdropFavourites(["Optimistic.milk"], "optimistic");
    expect(h.messages("favourites")).toEqual([]);
    setMilkdropFavourites(["Saved.milk"], "write");
    expect(h.messages("favourites")).toEqual([visualsMessage("old", { t: "favourites", names: ["Saved.milk"] })]);
    h.channel.receive(visualsMessage("old", { t: "favourites", names: ["Window.milk"] }));
    expect([...milkdropFavourites()]).toEqual(["Window.milk"]);
    expect(h.messages("state").at(-1)).toMatchObject({ names: ["Window.milk"] });
    expect(h.messages("favourites")).toHaveLength(1); // No echo of the incoming success.
  } finally { writes.mockRestore(); }
});

test("a hidden main still announces a start, tracks the handover and clears playback", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { configurable: true, value: { hidden: true } });
  try {
    const h = feedHarness();
    h.hello("old", { ...spiral, drive: false });
    h.playing.A = true; h.last("A"); h.tick(500);
    h.playing.B = true; h.last("B"); h.tick(1000);
    h.playing.B = false; h.last("A"); h.tick(1500);
    h.playing.A = false; h.tick(2000);
    expect(h.messages("track")).toEqual([
      { playing: "A – Ένα", started: true }, { playing: "B – Δύο", started: true },
      { playing: "A – Ένα", started: false }, { playing: null, started: false },
    ].map(track => visualsMessage("old", { t: "track", ...track })));
    expect(h.messages("state").at(-1)).toMatchObject({ playing: null });
  } finally {
    if (original) Object.defineProperty(globalThis, "document", original);
    else Reflect.deleteProperty(globalThis, "document");
  }
});

function windowHarness(generation = "window") {
  const channel = new FakeChannel();
  const time = clock();
  const renders: WindowLink[] = [];
  let demand = spiral;
  const demandChanges = new Set<() => void>();
  const stop = startVisualsWindow({
    channel, now: time.now, generation, schedule: time.schedule, repeat: time.repeat, demand: () => demand,
    onDemandChange(fn) {
      demandChanges.add(fn);
      const offView = onMilkdropView(fn);
      return () => { demandChanges.delete(fn); offView(); };
    },
    render(link) { expect(hasPrefWriter()).toBe(true); renders.push(link); },
  });
  disposers.push(stop);
  return {
    channel, time, renders, stop, demandChanges,
    demand(next: VisualsDemand) { demand = next; for (const change of demandChanges) change(); },
    receive(payload: Parameters<typeof visualsMessage>[1], g = generation) { channel.receive(visualsMessage(g, payload)); },
    state(prefs = DEFAULT_PREFS) { channel.receive(visualsMessage(generation, { t: "state", prefs: visualsPrefs(prefs), names: null, playing: null })); },
    frame(frame: Partial<VisualsFrame> = {}) {
      channel.receive(visualsMessage(generation, { t: "frame", at: time.now(), drive, wave: null, beat, ...frame }));
    },
  };
}

test("window waits for state, installs its writer before render, and never saves", () => {
  const writes = spyOn(preferenceStorage, "setItem").mockImplementation(() => {});
  try {
    const h = windowHarness();
    expect(h.channel.sent).toEqual([visualsMessage("window", { t: "hello", ...spiral, preset: null })]);
    h.time.advance(700);
    h.receive({ t: "state", prefs: visualsPrefs(DEFAULT_PREFS), names: [], playing: null }, "older");
    expect(h.renders).toHaveLength(0);
    h.state({ ...DEFAULT_PREFS, visualsScene: "milkdrop", visualsMilkdropFps: 30, visualsMilkdropPreset: "Intro.milk" });
    expect(h.renders).toHaveLength(1);
    expect([getPref("visualsScene"), getPref("visualsMilkdropFps"), getPref("visualsMilkdropPreset")]).toEqual(["milkdrop", 30, "Intro.milk"]);
    setPref("visualsMilkdropFps", 60);
    setPref("audioLimiter", false);
    expect(h.channel.sent.slice(1)).toEqual([visualsMessage("window", { t: "pref", key: "visualsMilkdropFps", value: 60 })]);
    expect(getPref("visualsMilkdropFps")).toBe(60);
    expect(writes).not.toHaveBeenCalled();
    h.renders[0].favourites(["Sent.milk"]);
    h.renders[0].settings();
    expect(h.channel.sent.slice(-2)).toEqual([
      visualsMessage("window", { t: "favourites", names: ["Sent.milk"] }), visualsMessage("window", { t: "settings" }),
    ]);
    h.receive({ t: "favourites", names: ["Received.milk"] });
    expect([...milkdropFavourites()]).toEqual(["Received.milk"]);
    h.receive({ t: "track", playing: "Άλλο track", started: true });
    expect(h.renders[0].status()).toMatchObject({ playing: "Άλλο track", announcement: { text: "Άλλο track" } });
    h.receive({ t: "track", playing: null, started: false });
    expect(h.renders[0].status()).toMatchObject({ playing: null, announcement: { text: "Άλλο track" } });
    h.stop();
    setPref("visualsMilkdropFps", 30);
    expect(writes).not.toHaveBeenCalled();
  } finally { writes.mockRestore(); }
});

test("window mounts after 1.5 s without state and tears down its first setup before remount", () => {
  const first = windowHarness("first");
  first.time.advance(1499);
  expect(first.renders).toHaveLength(0);
  first.time.advance(1500);
  expect(first.renders[0].status().noSound).toBe(true);
  first.stop();
  expect(first.channel.sent.at(-1)).toEqual(visualsMessage("first", { t: "bye" }));
  expect([first.channel.closed, first.time.timers.size, first.demandChanges.size]).toEqual([true, 0, 0]);
  const second = windowHarness("second");
  first.state();
  second.state();
  expect(first.renders).toHaveLength(1);
  expect(second.renders).toHaveLength(1);
  expect(second.channel.closed).toBe(false);
  expect(second.demandChanges.size).toBe(1);
  expect(second.time.timers.size).toBe(2);
});

test("kicks latch once, audio and beat go stale after 500 ms, and a silent link is reported separately", () => {
  const h = windowHarness();
  h.state();
  const link = h.renders[0];
  h.time.advance(20); h.frame({ drive: { ...drive, kick: 0.5 } });
  h.time.advance(40); h.frame({ drive: { ...drive, kick: 0.9 } });
  h.time.advance(60); h.frame({ drive: { ...drive, kick: 0 } });
  expect(link.readDrive(60)).toEqual({ ...drive, kick: 0.9 });
  expect(link.readDrive(60)).toEqual({ ...drive, kick: 0 });
  expect(link.beat()).toEqual(beat);
  h.time.advance(80); h.frame();
  h.time.advance(100); h.frame({ drive: null });
  expect(link.readDrive(100)).toEqual({ bass: 0, mid: 0, high: 0, kick: drive.kick });
  expect(link.readDrive(100)).toBeNull();
  h.time.advance(601);
  expect(link.readDrive(601)).toBeNull();
  expect(link.beat()).toBeNull();
  expect(link.status().noSound).toBe(false);
  h.time.advance(3100);
  expect(link.status().noSound).toBe(true);
  h.demand(milkdrop);
  h.time.advance(3120); h.frame({ drive: null, wave: silentWave().timeByteArray.fill(123) });
  expect(link.readWave(3120).timeByteArray).toEqual(silentWave().timeByteArray.fill(123));
  expect(link.readWave(3120).timeByteArrayL).toEqual(silentWave().timeByteArrayL);
  expect(link.status().noSound).toBe(false);
  h.time.advance(3621);
  expect(link.readWave(3621)).toEqual(silentWave());
  h.demand({ ...milkdrop, wave: false });
  expect(h.channel.sent.at(-1)).toEqual(visualsMessage("window", { t: "hello", ...milkdrop, wave: false, preset: null }));
});

test("window runs local picks and steps only in working MilkDrop and announces folder changes", () => {
  const h = windowHarness();
  const feed = feedHarness();
  const picks: string[] = [];
  const steps: number[] = [];
  let folders = 0;
  disposers.push(onMilkdropPick(name => picks.push(name)), onMilkdropStep(dir => steps.push(dir)), onMilkdropFolder(() => { folders++; }));
  const pick = { t: "pick", name: "Live.milk" } as const;
  const step = { t: "step", dir: -1 } as const;
  h.receive(pick);
  h.receive(step);
  h.receive({ t: "folder" });
  expect({ picks, steps, folders }).toEqual({ picks: [], steps: [], folders: 1 });
  const stationary = { ...milkdrop, wave: false };
  h.demand(stationary); // Reduced motion still has local playback.
  feed.channel.receive(h.channel.sent.at(-1));
  expect(milkdropTarget().kind).toBe("window");
  h.receive(pick, "retired");
  h.receive(step, "retired");
  h.receive({ t: "folder" }, "retired");
  h.receive(pick);
  h.receive(step);
  h.receive({ t: "folder" });
  expect({ picks, steps, folders }).toEqual({ picks: ["Live.milk"], steps: [-1], folders: 2 });
  publishMilkdropView({ state: "failed", preset: null, note: null });
  feed.channel.receive(h.channel.sent.at(-1));
  expect(milkdropTarget().kind).toBe("here");
  h.receive(pick);
  h.receive(step);
  expect({ picks, steps }).toEqual({ picks: ["Live.milk"], steps: [-1] });
});

test("a preset-only hello is immediate and preserves cached frames and their freshness window", () => {
  const h = windowHarness();
  h.state();
  h.demand(milkdrop);
  const wave = silentWave().timeByteArray.fill(123);
  h.time.advance(20);
  h.frame({ drive: null, wave });
  h.time.advance(100);
  publishMilkdropView({ state: "ready", preset: "One.milk", note: null });
  expect(h.channel.sent.at(-1)).toEqual(visualsMessage("window", { t: "hello", ...milkdrop, preset: "One.milk" }));
  const link = h.renders[0];
  expect(link.readWave(100).timeByteArray).toEqual(wave);
  expect(link.beat()).toEqual(beat);
  const laterWave = silentWave().timeByteArray.fill(119);
  h.frame({ at: 90, drive: null, wave: laterWave });
  expect(link.readWave(100).timeByteArray).toEqual(laterWave);
  h.time.advance(591);
  expect(link.readWave(591)).toEqual(silentWave());
  expect(link.beat()).toBeNull();
});

test("moving waits for hello, and blocked, refused, canceled and silent opens fail", async () => {
  let heard: (() => void) | undefined;
  let opened = false;
  const time = clock();
  const deps = {
    open: () => { opened = true; return true; },
    onHello(fn: () => void) { heard = fn; return () => { heard = undefined; }; },
    schedule: time.schedule,
  };
  let ready = false;
  const pending = openVisualsWindow(undefined, deps).then(success => { ready = success; });
  expect(opened).toBe(true);
  await Promise.resolve();
  expect(ready).toBe(false);
  heard?.();
  await pending;
  expect(ready).toBe(true);
  expect(heard).toBeUndefined();
  expect(time.timers.size).toBe(0);
  expect(await openVisualsWindow(undefined, { ...deps, open: () => false })).toBe(false);
  expect(await openVisualsWindow(undefined, { ...deps, open: () => Promise.reject(new Error("refused")) })).toBe(false);
  const abort = new AbortController();
  const canceled = openVisualsWindow(abort.signal, deps);
  abort.abort();
  expect(await canceled).toBe(false);
  const silent = openVisualsWindow(undefined, deps);
  time.advance(5000);
  expect(await silent).toBe(false);
  expect(time.timers.size).toBe(0);
});

test("the bootstrap branch skips the main page installs, migrations, player, and flush", () => {
  const read = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");
  const main = read("main.tsx");
  expect(main).toMatch(/const visualsWindow = new URLSearchParams\(location.search\).has\("visuals-window"\);\s*if \(!visualsWindow\) \{\s*installMidiBridge\(createFlx4Decoder\(\)\);[^\n]*\s*installDeckEventLog\(\);\s*installScrollFades\(\);\s*installScrollGlow\(\);\s*installDialogActivation\(document\);\s*\}/);
  const branch = main.slice(main.indexOf("await loadPreferences();"), main.indexOf("moveOldDefaultBackground(preferenceStorage);"));
  expect(branch).toMatch(/if \(visualsWindow\)[\s\S]*import\("\.\/visualsWindow\/boot"\)[\s\S]*return;/);
  for (const mainOnly of ["initTour();", "<PlayerProvider>", "<App />", "preferenceStorage.flush().catch", "interceptExternalLinks("]) {
    expect(branch).not.toContain(mainOnly);
  }
  expect(read("visualsWindow/boot.tsx")).toContain('document.addEventListener("contextmenu", preventMenu, true)');
  expect(read("visualsWindow/boot.tsx")).not.toContain("preferenceStorage");
  expect(read("visualsWindow/VisualsWindowScreen.tsx")).toContain('dataset.visualsFullscreen === "1"');
  expect(read("lib/visualsFeed.ts")).toContain('"./visualsTick.worker.ts?worker&url"');
});

test("window copy and shortcut groups render without in-window controls", () => {
  const html = renderToString(<VisualsLayer host="window" fullscreen={false} scene="line-spiral" awake reduce={false}
    name={null} status="Δεν φτάνει ήχος από το κύριο παράθυρο."
    shortcuts={{ mac: false, closing: false, onClose() {} }}
    onShortcuts={() => {}} onScene={() => {}} onTrackNameMode={() => {}} onExit={() => {}} onFullscreen={() => {}} />);
  // No close button in the separate window (the owner, 2026-12-11): its title bar closes it, and the hints name Esc.
  expect(html).not.toContain("data-visuals-exit");
  expect(html).toMatch(/Esc<\/kbd> κλείσιμο/);
  expect(html).toContain("Δεν φτάνει ήχος από το κύριο παράθυρο.");
  expect(html).not.toContain("Ξεχωριστό παράθυρο");
  expect(html).not.toContain("Decks");
});
