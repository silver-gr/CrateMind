import type { TrackExcerpt } from "./trackExcerpts";

const FADE_SECONDS = 0.12;
const SEEK_TOLERANCE_SECONDS = 0.05;
const MEDIA_TIMEOUT_MS = 15_000;

/** A single gain for the whole track preserves the contrast within and between passages. */
export function excerptTrackGain(lufs: number | null | undefined, peakDb: number | null | undefined): number {
  const validPeak = peakDb != null && Number.isFinite(peakDb) && peakDb > -70 && peakDb <= 6;
  const validLoudness = lufs != null && Number.isFinite(lufs) && lufs > -70 && lufs <= 0;
  const gainDb = validPeak && validLoudness && peakDb >= lufs - 12
    ? Math.min(-18 - lufs, -3 - peakDb, 6)
    : Math.min(-9, validPeak ? -3 - peakDb : 0);
  return 10 ** (gainDb / 20);
}

export type PreviewBlock = "deck" | "recording" | "mix" | "hidden";
type PreviewStatus = "loading" | "playing" | "continuing" | "finished" | "error";
export type PreviewSnapshot = { owner: symbol; status: PreviewStatus; clip: TrackExcerpt } | null;

export type PreviewMedia = Pick<HTMLAudioElement,
  "readyState" | "paused" | "ended" | "seeking" | "currentTime" | "duration" | "play" | "pause" | "addEventListener" | "removeEventListener"> & {
  arm(): Promise<void>;
  setGain(value: number, immediate?: boolean, secondsLeft?: number, fadeIn?: number): void;
  dispose(): void;
};

type PreviewEnvironment = {
  open(url: string): PreviewMedia;
  blocked(): PreviewBlock | null;
  watch(listener: (reason?: PreviewBlock) => void): () => void;
  now(): number;
  frame(listener: () => void): () => void;
};

type Request = { owner: symbol; url: string; clips: readonly TrackExcerpt[]; gain(): number };

/** The one preview slot. Every callback closes over its own session, so older media can never reopen the output. */
export function createExcerptPreview(environment: PreviewEnvironment) {
  type Session = {
    request: Request;
    clip: TrackExcerpt;
    media: PreviewMedia;
    index: number;
    continueTrack: boolean;
    phase: "arming" | "metadata" | "seeking" | "starting" | "playing";
    end: number;
    deadline: number;
    disposeWatch?(): void;
    disposeFrame?(): void;
    disposeEvents?(): void;
  };
  let active: Session | null = null;
  let snapshot: PreviewSnapshot = null;
  const listeners = new Set<() => void>();
  const publish = (next: PreviewSnapshot) => {
    snapshot = next;
    for (const listener of listeners) listener();
  };

  function finish(session: Session, status: PreviewStatus | null) {
    if (active !== session) return;
    active = null;
    session.disposeWatch?.();
    session.disposeFrame?.();
    session.disposeEvents?.();
    session.media.dispose();
    publish(status ? { owner: session.request.owner, clip: session.clip, status } : null);
  }

  function block(session: Session, reason = environment.blocked()): boolean {
    if (active !== session) return true;
    if (!reason) return false;
    finish(session, reason === "hidden" ? null : "finished");
    return true;
  }

  function setPassage(session: Session, clip: TrackExcerpt) {
    session.media.setGain(0, true);
    session.media.pause();
    session.clip = clip;
    session.phase = "metadata";
    session.deadline = environment.now() + MEDIA_TIMEOUT_MS;
    publish({ owner: session.request.owner, clip, status: "loading" });
  }

  function play(session: Session, fade: number, remaining: number | undefined) {
    const { media, request, clip } = session;
    session.phase = "starting";
    // The seek is already verified with the element paused. Start the ramp at the play request so a late
    // play promise or blocked main thread cannot skip the opening of the now-positioned passage.
    media.setGain(request.gain(), false, remaining, fade);
    const fail = () => finish(session, "error");
    try { void media.play().then(() => {
      if (block(session)) return;
      session.phase = "playing";
      publish({ owner: request.owner, clip, status: session.continueTrack ? "continuing" : "playing" });
    }, fail); }
    catch { fail(); }
  }

  function advance(session: Session) {
    const next = session.continueTrack ? undefined : session.request.clips[session.index + 1];
    if (!next) { finish(session, "finished"); return; }
    session.index++;
    setPassage(session, next);
    update(session);
  }

  function update(session: Session) {
    if (block(session)) return;
    const { media, clip } = session;
    if (session.phase !== "playing") {
      if (environment.now() >= session.deadline) { finish(session, "error"); return; }
      if (session.phase === "metadata" && media.readyState >= 1) {
        session.end = Math.min(clip.end, media.duration);
        if (!Number.isFinite(session.end) || session.end <= clip.start) { finish(session, "error"); return; }
        session.phase = "seeking";
        try { media.currentTime = clip.start; }
        catch { finish(session, "error"); return; }
      }
      if (session.phase !== "seeking" || media.seeking || media.readyState < 3) return;
      const at = media.currentTime;
      if (!media.paused || !Number.isFinite(at) || Math.abs(at - clip.start) > SEEK_TOLERANCE_SECONDS) {
        finish(session, "error");
        return;
      }
      const end = session.continueTrack ? media.duration : session.end;
      const remaining = Number.isFinite(end) ? end - at : undefined;
      if (remaining !== undefined && remaining <= 0) { finish(session, "error"); return; }
      play(session, Math.min(FADE_SECONDS, (remaining ?? Infinity) / 2), remaining);
      return;
    }

    const at = media.currentTime;
    const end = session.continueTrack ? (Number.isFinite(media.duration) ? media.duration : Infinity) : session.end;
    if (at >= end) { advance(session); return; }
    const fade = Math.min(FADE_SECONDS, (end - clip.start) / 2);
    const edge = Math.max(0, Math.min(1, (at - clip.start) / fade, (end - at) / fade));
    const secondsLeft = Number.isFinite(end) ? end - at : undefined;
    media.setGain(media.seeking || media.paused || media.readyState < 2 ? 0 : session.request.gain() * edge, false, secondsLeft);
  }

  function start(request: Request, continueTrack = false) {
    const clip = request.clips[0];
    if (!clip || environment.blocked()) return;
    if (active) finish(active, null);
    let media: PreviewMedia;
    try { media = environment.open(request.url); }
    catch { publish({ owner: request.owner, clip, status: "error" }); return; }
    const session: Session = { request, clip, media, index: 0, continueTrack, phase: "arming", end: clip.end,
      deadline: environment.now() + MEDIA_TIMEOUT_MS };
    active = session;
    publish({ owner: request.owner, clip, status: "loading" });
    const fail = () => finish(session, "error");
    const silenceIf = (when: () => boolean) => () => { if (when()) media.setGain(0, true); };
    const onEnded = () => {
      // The clock may already have moved off EOF into the next passage when the old ended event arrives.
      if (session.phase === "playing" && media.ended && !block(session)) advance(session);
    };
    const onReady = () => update(session);
    const events = { error: fail, ended: onEnded, pause: silenceIf(() => media.paused),
      waiting: silenceIf(() => media.readyState < 3), seeking: silenceIf(() => media.seeking),
      loadedmetadata: onReady, seeked: onReady, canplay: onReady };
    for (const [event, listener] of Object.entries(events)) media.addEventListener(event, listener);
    session.disposeEvents = () => {
      for (const [event, listener] of Object.entries(events)) media.removeEventListener(event, listener);
    };
    session.disposeWatch = environment.watch(reason => { block(session, reason); });
    const tick = () => {
      update(session);
      if (active === session) session.disposeFrame = environment.frame(tick);
    };
    // Authorize output and the element in the initiating gesture. Pause and seek only after both are ready.
    try { void media.arm().then(() => {
      if (block(session)) return;
      setPassage(session, clip);
      update(session);
    }, fail); }
    catch { fail(); }
    tick();
  }

  return {
    start,
    continue(request: Request) {
      if (active?.request.owner === request.owner) {
        if (block(active)) return;
        active.continueTrack = true;
        if (active.phase === "playing") publish({ owner: request.owner, clip: active.clip, status: "continuing" });
      } else {
        start(request, true);
      }
    },
    stop(owner: symbol) {
      if (active?.request.owner === owner) finish(active, "finished");
    },
    release(owner: symbol) {
      if (active?.request.owner === owner) finish(active, null);
      else if (snapshot?.owner === owner) publish(null);
    },
    getSnapshot: () => snapshot,
    /** Seconds while it sounds; before that the element stands at 0:00. */
    position: (owner: symbol) => (active?.request.owner === owner && active.phase === "playing" ? active.media.currentTime : null),
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
