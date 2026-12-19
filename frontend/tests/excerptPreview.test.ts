import { describe, expect, test } from "bun:test";
import { createExcerptPreview, excerptTrackGain, type PreviewBlock, type PreviewMedia } from "../src/lib/excerptPreview";
import { excerptListeningVolume, getExcerptLevel, setExcerptLevel, subscribeExcerptLevel } from "../src/lib/excerptPreviewOutput";
import type { MediaLike } from "../src/lib/media";
import { registerDeckTransport, type DeckTransport } from "../src/lib/mix/deckTransport";
import { resetMixer, setMasterGain, setMidiConnected } from "../src/lib/mixer";
import type { TrackExcerpt } from "../src/lib/trackExcerpts";

const groove: TrackExcerpt = { kind: "groove", start: 15, end: 27 };
const contrast: TrackExcerpt = { kind: "contrast", start: 46, end: 58 };
const resumed = () => Promise.resolve();

class FakeMedia extends EventTarget implements PreviewMedia {
  readyState = 0;
  paused = true;
  ended = false;
  seeking = false;
  duration = 120;
  time = 0;
  seeks: number[] = [];
  gain = 0;
  gains: number[] = [];
  secondsLeft: number | undefined;
  fadeIn: number | undefined;
  disposed = false;
  resolveArm!: () => void;
  rejectArm!: (error: Error) => void;
  starts: number[] = [];

  get currentTime() { return this.time; }
  set currentTime(at: number) {
    this.time = at;
    this.seeking = true;
    this.ended = false;
    this.seeks.push(at);
  }
  arm() {
    this.paused = false;
    return new Promise<void>((resolve, reject) => { this.resolveArm = resolve; this.rejectArm = reject; });
  }
  async play() { this.paused = false; this.starts.push(this.time); }
  pause() { this.paused = true; }
  setGain(value: number, _immediate?: boolean, secondsLeft?: number, fadeIn?: number) {
    this.gain = value;
    this.gains.push(value);
    this.secondsLeft = secondsLeft;
    this.fadeIn = fadeIn;
  }
  dispose() {
    this.gain = 0;
    this.paused = true;
    this.disposed = true;
  }
  metadata() {
    this.readyState = 1;
    this.dispatchEvent(new Event("loadedmetadata"));
  }
  seeked(readyState = 4) {
    this.seeking = false;
    this.readyState = readyState;
    this.dispatchEvent(new Event("seeked"));
  }
}

function fixture() {
  const media: FakeMedia[] = [];
  const urls: string[] = [];
  const watchers = new Set<(reason?: PreviewBlock) => void>();
  const frames = new Set<() => void>();
  let blocked: PreviewBlock | null = null;
  let time = 0;
  const preview = createExcerptPreview({
    open(url) { urls.push(url); const audio = new FakeMedia(); media.push(audio); return audio; },
    blocked: () => blocked,
    watch(fn) { watchers.add(fn); return () => { watchers.delete(fn); }; },
    now: () => time,
    frame(fn) { frames.add(fn); return () => { frames.delete(fn); }; },
  });
  return {
    preview, media, urls, frames, watchers,
    changeBlock(reason: PreviewBlock | null) { blocked = reason; [...watchers].forEach(watch => watch()); },
    frame(ms = 16) {
      time += ms;
      const callbacks = [...frames];
      frames.clear();
      callbacks.forEach(call => call());
    },
  };
}

const request = (clips = [groove, contrast], owner = Symbol(), url = "/synthetic/track") =>
  ({ clips, owner, url, gain: () => 0.6 });

async function arrive(media: FakeMedia) {
  media.metadata();
  media.resolveArm();
  await resumed();
  media.seeked();
  await resumed();
}

describe("isolated excerpt session", () => {
  test("seeks behind a closed gain, fades both edges, advances, then pauses and releases", async () => {
    const f = fixture();
    expect(f.media).toHaveLength(0);
    f.preview.start(request());
    const [media] = f.media;
    expect(media.gain).toBe(0);
    media.metadata();
    media.resolveArm();
    await resumed();
    expect(media.seeks).toEqual([15]);
    expect(f.preview.getSnapshot()?.status).toBe("loading");
    expect(media.gain).toBe(0);
    expect(media.paused).toBe(true);

    media.seeked();
    expect(media.fadeIn).toBe(0.12);
    await resumed();
    media.time = 15.06;
    f.frame();
    expect(media.gain).toBeCloseTo(0.3);
    media.time = 16;
    f.frame();
    expect(media.gain).toBeCloseTo(0.6);
    media.time = 26.94;
    f.frame();
    expect(media.gain).toBeCloseTo(0.3);
    media.time = 27;
    f.frame();
    expect(media.gain).toBe(0);
    f.frame();
    expect(f.media).toHaveLength(1);
    expect(media.seeks).toEqual([15, 46]);
    expect(f.preview.getSnapshot()).toMatchObject({ status: "loading", clip: contrast });
    media.seeked();
    await resumed();
    media.time = 58;
    f.frame();
    expect(media.paused).toBe(true);
    expect(media.disposed).toBe(true);
    expect(f.frames.size).toBe(0);
    expect(f.watchers.size).toBe(0);
    expect(f.preview.getSnapshot()).toMatchObject({ status: "finished", clip: contrast });
  });

  test("a late audio context and a delayed seek handler still start at the held passage", async () => {
    const f = fixture();
    f.preview.start(request([groove]));
    const [media] = f.media;
    media.metadata();
    media.time = groove.start + 0.35;
    f.frame(350);
    expect(media.seeks).toEqual([]);
    expect(media.gain).toBe(0);

    media.resolveArm();
    await resumed();
    expect(media.paused).toBe(true);
    expect(media.seeks).toEqual([groove.start]);
    f.frame(350);
    expect(media.starts).toEqual([]);
    expect(media.gain).toBe(0);

    media.seeked();
    expect(media.starts).toEqual([groove.start]);
    expect(media.fadeIn).toBe(0.12);
    media.time = groove.start + 0.35;
    await resumed();
    f.frame(350);
    expect(f.preview.getSnapshot()?.status).toBe("playing");
    expect(media.gain).toBeCloseTo(0.6);
  });

  test("a seek that lands at the wrong position fails before opening sound", async () => {
    const f = fixture();
    f.preview.start(request([groove]));
    const [media] = f.media;
    media.metadata();
    media.resolveArm();
    await resumed();
    media.time = groove.start + 0.35;
    media.seeked();
    expect(f.preview.getSnapshot()?.status).toBe("error");
    expect(media.starts).toEqual([]);
    expect(media.gains.every(gain => gain === 0)).toBe(true);
  });

  test("keeps the verified position paused until the range has playable data", async () => {
    const f = fixture();
    f.preview.start(request([groove]));
    const [media] = f.media;
    media.metadata();
    media.resolveArm();
    await resumed();
    media.seeked(2);
    expect(media.starts).toEqual([]);
    expect(media.paused).toBe(true);
    media.readyState = 3;
    media.dispatchEvent(new Event("canplay"));
    expect(media.starts).toEqual([groove.start]);
    await resumed();
    expect(f.preview.getSnapshot()?.status).toBe("playing");
  });

  test("continues a playing passage in place without skipping, then stops the full track", async () => {
    const f = fixture();
    const one = request([groove]);
    f.preview.start(one);
    const [media] = f.media;
    await arrive(media);
    media.time = 20;
    f.preview.continue(one);
    expect(media.time).toBe(20);
    expect(media.seeks).toEqual([15]);
    expect(f.preview.getSnapshot()?.status).toBe("continuing");
    media.time = 28;
    f.frame();
    expect(media.gain).toBeCloseTo(0.6);
    expect(media.paused).toBe(false);
    f.preview.stop(one.owner);
    expect(media.paused).toBe(true);
    expect(media.gain).toBe(0);

    f.preview.continue(one);
    const restarted = f.media[1];
    await arrive(restarted);
    expect(restarted.seeks).toEqual([groove.start]);
    expect(f.preview.getSnapshot()?.status).toBe("continuing");
  });

  test("rapid clicks, track changes and owner release cannot restart old media", async () => {
    const f = fixture();
    const a = request([groove]);
    const b = request([contrast], Symbol(), "/synthetic/other");
    f.preview.start(a);
    const first = f.media[0];
    first.metadata();
    f.preview.start({ ...a, clips: [contrast] });
    expect(first.paused).toBe(true);
    f.preview.start(b);
    expect(f.urls).toEqual([a.url, a.url, b.url]);
    const [, replaced, current] = f.media;
    f.preview.release(a.owner);
    expect(current.disposed).toBe(false);
    f.preview.release(b.owner);
    await arrive(first);
    await arrive(replaced);
    await arrive(current);
    expect(f.media.every(audio => audio.disposed && audio.paused && audio.gains.every(gain => gain === 0))).toBe(true);
    expect(f.preview.getSnapshot()).toBeNull();
    expect(f.frames.size).toBe(0);
    expect(f.watchers.size).toBe(0);
  });

  test("a different owner immediately silences an audible passage", async () => {
    const f = fixture();
    const a = request([groove]);
    const b = request([contrast]);
    f.preview.start(a);
    const [old] = f.media;
    await arrive(old);
    old.time = 16;
    f.frame();
    expect(old.gain).toBeCloseTo(0.6);
    f.preview.start(b);
    expect(old.disposed).toBe(true);
    expect(old.gain).toBe(0);
    expect(f.preview.getSnapshot()).toMatchObject({ owner: b.owner, status: "loading" });
  });

  test("a continued live duration can be unknown without scheduling an infinite ramp", async () => {
    const f = fixture();
    f.preview.continue(request([groove]));
    const [media] = f.media;
    media.duration = Infinity;
    await arrive(media);
    media.time = 28;
    f.frame();
    expect(media.gain).toBeCloseTo(0.6);
    expect(media.secondsLeft).toBeUndefined();
    media.ended = true;
    media.dispatchEvent(new Event("ended"));
    expect(media.disposed).toBe(true);
  });

  test("a queued end event cannot stop the next passage after seeking backwards", async () => {
    const f = fixture();
    f.preview.start(request([contrast, groove]));
    const [media] = f.media;
    media.duration = contrast.end;
    await arrive(media);
    media.time = contrast.end;
    media.paused = true;
    media.ended = true;
    f.frame();
    expect(media.seeks).toEqual([contrast.start, groove.start]);
    media.dispatchEvent(new Event("ended"));
    media.seeked();
    await resumed();
    expect(f.preview.getSnapshot()).toMatchObject({ status: "playing", clip: groove });
  });

  test.each(["deck", "recording", "mix", "hidden"] as const)("%s cancels a pending seek and refuses a new one", async reason => {
    const f = fixture();
    const one = request([groove]);
    f.preview.start(one);
    const [media] = f.media;
    media.metadata();
    media.resolveArm();
    await resumed();
    expect(media.seeking).toBe(true);
    f.changeBlock(reason);
    expect(media.paused).toBe(true);
    await arrive(media);
    expect(media.gains.every(gain => gain === 0)).toBe(true);
    expect(f.preview.getSnapshot()?.status).toBe(reason === "hidden" ? undefined : "finished");
    f.preview.start(one);
    expect(f.media).toHaveLength(1);
    f.changeBlock(null);
    f.frame();
    expect(f.media).toHaveLength(1);
  });

  test("decode, play and seek failures leave no live media or callbacks", async () => {
    const f = fixture();
    const one = request([groove]);
    f.preview.start(one);
    f.media[0].dispatchEvent(new Event("error"));
    expect(f.preview.getSnapshot()?.status).toBe("error");
    f.preview.start(one);
    f.media[1].rejectArm(new Error("decoder"));
    await resumed();
    expect(f.preview.getSnapshot()?.status).toBe("error");
    f.preview.start(one);
    f.media[2].metadata();
    f.frame(15_000);
    expect(f.preview.getSnapshot()?.status).toBe("error");
    expect(f.media.every(audio => audio.paused && audio.disposed)).toBe(true);
    expect(f.frames.size).toBe(0);
  });

  test("a stalled or paused element silences the output and does not advance by wall time", async () => {
    const f = fixture();
    f.preview.start(request());
    const [media] = f.media;
    await arrive(media);
    media.time = 22;
    f.frame();
    expect(media.gain).toBeCloseTo(0.6);
    media.paused = true;
    media.dispatchEvent(new Event("pause"));
    f.frame(20_000);
    expect(media.gain).toBe(0);
    expect(media.seeks).toEqual([15]);
    expect(f.preview.getSnapshot()?.clip).toEqual(groove);
  });

  test("uses one conservative track gain with a true-peak ceiling and no boost on missing data", () => {
    expect(excerptTrackGain(-8, -1)).toBeCloseTo(10 ** (-10 / 20));
    expect(excerptTrackGain(-26, 1)).toBeCloseTo(10 ** (-4 / 20));
    expect(excerptTrackGain(-31, -15)).toBeCloseTo(10 ** (6 / 20));
    expect(excerptTrackGain(-31, null)).toBeCloseTo(10 ** (-9 / 20));
    expect(excerptTrackGain(NaN, Infinity)).toBeCloseTo(10 ** (-9 / 20));
  });

  test("follows the single-deck listening volume and the mixer master in both modes", () => {
    resetMixer();
    const media = { volume: 0.4, muted: false } as MediaLike;
    const release = registerDeckTransport("A", () => ({ trackId: 1, media }) as DeckTransport);
    try {
      expect(excerptListeningVolume()).toBeCloseTo(0.4);
      media.muted = true;
      expect(excerptListeningVolume()).toBe(0);
      setMidiConnected(true);
      setMasterGain(0.5);
      expect(excerptListeningVolume()).toBeCloseTo(0.25);
      setMasterGain(0);
      expect(excerptListeningVolume()).toBe(0);
    } finally {
      release();
      resetMixer();
    }
  });

  test("the shared session level survives detaching one disclosure and stays in sync", () => {
    const previous = getExcerptLevel();
    const inspector: number[] = [];
    const queue: number[] = [];
    const closeInspector = subscribeExcerptLevel(() => inspector.push(getExcerptLevel()));
    const closeQueue = subscribeExcerptLevel(() => queue.push(getExcerptLevel()));
    try {
      setExcerptLevel(0);
      expect(inspector).toEqual([0]);
      expect(queue).toEqual([0]);
      closeInspector();
      expect(getExcerptLevel()).toBe(0);
      setExcerptLevel(25);
      expect(queue).toEqual([0, 25]);
    } finally {
      closeInspector();
      closeQueue();
      setExcerptLevel(previous);
    }
  });
});
