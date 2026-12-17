// «Οπτικά» › MilkDrop on projectM: the worker protocol, the scene's constants and pure rules, and the small stores the
// controls read. The engine (our build of projectM 4.1.8) runs in public/projectm/4.1.8-1/projectm-worker.js, one worker per
// layer on a transferred OffscreenCanvas; lib/projectmController.ts drives two such layers; components/visuals/
// MilkDropScene.tsx mounts it. Nothing here touches a worker, a canvas or the network.
import { useSyncExternalStore } from "react";

/** Where the engine's three files are served (same origin, never bundled: the desktop CSP allows 'self' only). */
export const PROJECTM_BASE = "/projectm/4.1.8-1/";
export const PROJECTM_WORKER_URL = `${PROJECTM_BASE}projectm-worker.js`;

/** Samples per PCM message: the master's waveform tap reads this many (WAVE_FRAMES in lib/audio/masterBus.ts). */
export const PCM_SAMPLES = 1024;
/** Frames a hidden layer draws right after a load (on a virtual clock, inside the message), so a preset that aborts the
 *  module does so before it can reach the screen. */
export const PROBE_FRAMES = 10;
/** Frames of silence that settle a still frame under reduced motion (2 s of preset time at 30 fps). */
export const STILL_FRAMES = 60;
/** The still frame's virtual frame rate. */
export const STILL_FPS = 30;
/** Seconds of the visible preset before an automatic change at which the hidden layer loads (and probes) the next one. */
export const PREWARM_S = 6;
/** Seconds the incoming layer runs on live sound, still hidden, before its fade: projectM's bass, normalised against its
 *  own running average, jumps 5–10× on the first frames of sound after silence (step 0 of the plan: frame 1 read bass 7.4–10
 *  against a steady median of 0.9–1.0 in both engines; after 1 s of warm-up it stayed under 3.3). */
export const SPARE_WARM_S = 1;
/** A hand cut waits at most this many visible ms for the next whole beat after warming. */
export const CUT_BEAT_WAIT_MS = 1000;
/** The fade of an automatic change and of one by hand, in seconds. */
export const MILKDROP_BLEND_AUTO_S = 2.7;
export const MILKDROP_BLEND_HAND_S = 0.8;
/** The shortest gap in ms between two landed changes: fast «Επόμενο» presses would otherwise cut presets into each other
 *  many times a second. A press inside the gap waits for it (the latest direction wins). */
export const MILKDROP_STEP_GAP_MS = 340;
/** `init` → `ready`, in visible time (the first WebKit init on a machine took ~1 s in the trial). */
export const INIT_DEADLINE_MS = 8000;
/** A load (on the hidden layer) in visible time; a timeout is not the preset's fault. */
export const LOAD_DEADLINE_MS = 15000;
/** Presets skipped one after another (missing, aborted) before the scene gives up. */
export const MILKDROP_MAX_FAILURES = 5;
/** Host failures and timeouts in a row before changes stop until the next step by hand. */
export const HOST_FAILURES_MAX = 3;
/** Lost WebGL contexts within CONTEXT_LOSS_WINDOW_MS before the scene gives up (a crashing GPU process must not loop). */
export const CONTEXT_LOSS_MAX = 3;
export const CONTEXT_LOSS_WINDOW_MS = 60_000;
/** A resize is applied once its box has kept one size this long (ms). */
export const MILKDROP_RESIZE_SETTLE_MS = 150;
/** While the folder is empty, its list is read again this often (visible ms): he may be dragging files in. */
export const LIST_POLL_MS = 5000;
/** The drawing buffer's area at most for «Πλήρης»: two full projectM instances live at once. */
export const MILKDROP_MAX_AREA = 1920 * 1080;

/** «Χρόνος ανά preset» (`visualsMilkdropSeconds`). */
export const SECONDS_MIN = 10;
export const SECONDS_MAX = 300;
export const SECONDS_DEFAULT = 30;
/** The quick choices of the controls in «Οπτικά»; a time set between them in Settings joins the list. */
const SECONDS_CHOICES = [10, 15, 20, 30, 45, 60, 120, 300];
export const secondsChoices = (seconds: number): number[] =>
  SECONDS_CHOICES.includes(seconds) ? SECONDS_CHOICES : [...SECONDS_CHOICES, seconds].sort((a, b) => a - b);
export const secondsLabel = (seconds: number): string =>
  seconds % 60 ? `${seconds} δευτ.` : seconds === 60 ? "1 λεπτό" : `${seconds / 60} λεπτά`;
/** «Ρυθμός καρέ» (`visualsMilkdropFps`): 60 by default (the owner, 2026-12-10). The presets are told the rate, but most
 *  step once per frame whatever it is, so they still move faster at 60 than at 30. */
export const FPS_CHOICES = [30, 60] as const;
export type MilkdropFps = (typeof FPS_CHOICES)[number];
export const FPS_DEFAULT: MilkdropFps = 60;
/** «Ανάλυση» (`visualsMilkdropResolution`): each side of «Πλήρης» halved or quartered. */
export const RESOLUTIONS = [
  { value: "quarter", label: "Ένα τέταρτο", scale: 0.25 },
  { value: "half", label: "Μισή", scale: 0.5 },
  { value: "full", label: "Πλήρης", scale: 1 },
] as const;
export type MilkdropResolution = (typeof RESOLUTIONS)[number]["value"];
export const RESOLUTION_DEFAULT: MilkdropResolution = "full";

/** The stored preferences, read defensively (anything else is the default). */
export const secondsOf = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(SECONDS_MAX, Math.max(SECONDS_MIN, Math.round(value))) : SECONDS_DEFAULT;
export const fpsOf = (value: unknown): MilkdropFps => (value === 30 || value === 60 ? value : FPS_DEFAULT);
export const resolutionOf = (value: unknown): MilkdropResolution =>
  RESOLUTIONS.some(item => item.value === value) ? (value as MilkdropResolution) : RESOLUTION_DEFAULT;

// ---- Worker protocol (twin: public/projectm/4.1.8-1/projectm-worker.js) ------------------------------------------------

/** One image file a preset may name (`sampler_worms` → `worms.jpg`). */
export interface MilkdropTexture { name: string; bytes: ArrayBuffer }

export type ToWorker =
  | { type: "init"; canvas: OffscreenCanvas; width: number; height: number; fps: number }
  | { type: "textures"; textures: MilkdropTexture[] }
  | { type: "load"; id: number; name: string; bytes: ArrayBuffer; probeFrames: number }
  | { type: "pcm"; samples: Float32Array }
  | { type: "size"; width: number; height: number }
  | { type: "run"; fps: number }
  | { type: "pause" }
  | { type: "still"; id: number; frames: number; fps: number }
  | { type: "dispose" };

export type FromWorker =
  | { type: "ready" }
  | { type: "loaded"; id: number }
  | { type: "drawn"; id: number }
  | { type: "aborted"; id?: number; during: "load" | "render" }
  | { type: "contextlost" }
  | { type: "fatal"; reason: string };

/** Every message type each side sends, as values (tests/projectmWorker.test.ts holds the worker to them). */
export const TO_WORKER_TYPES = ["init", "textures", "load", "pcm", "size", "run", "pause", "still", "dispose"] as const satisfies readonly ToWorker["type"][];
export const FROM_WORKER_TYPES = ["ready", "loaded", "drawn", "aborted", "contextlost", "fatal"] as const satisfies readonly FromWorker["type"][];
type Missing<A, B> = Exclude<A, B> extends never ? true : false;
const everyTypeListed: [Missing<ToWorker["type"], (typeof TO_WORKER_TYPES)[number]>, Missing<FromWorker["type"], (typeof FROM_WORKER_TYPES)[number]>] = [true, true];
void everyTypeListed;

/** Why a preset did not come: its file is gone (`missing`), the backend could not answer (`host`: not the preset's
 *  fault), the module aborted on it, or the load timed out (not the preset's fault). */
export type PresetFailure = "missing" | "host" | "aborted" | "timeout";

/** A preset fetch's HTTP status, read: 2xx the bytes, 404/410 a file that went, anything else the host's trouble. */
export function presetAnswer(status: number): "ok" | "missing" | "host" {
  if (status >= 200 && status < 300) return "ok";
  return status === 404 || status === 410 ? "missing" : "host";
}

/** The analyser's time-domain bytes (128 = silence) as projectM's mono floats, −1..1, into `out`. */
export function bytesToPcm(bytes: ArrayLike<number> | null, out: Float32Array): Float32Array {
  if (!bytes) return out.fill(0);
  const n = Math.min(out.length, bytes.length);
  for (let i = 0; i < n; i++) out[i] = (bytes[i] - 128) / 128;
  out.fill(0, n);
  return out;
}

/** One message per running worker, each with its own copy of the samples (a buffer is transferred to one worker only). */
export function pcmMessages(samples: Float32Array, recipients: number): { message: ToWorker; transfer: Transferable[] }[] {
  const out: { message: ToWorker; transfer: Transferable[] }[] = [];
  for (let i = 0; i < recipients; i++) {
    const copy = samples.slice();
    out.push({ message: { type: "pcm", samples: copy }, transfer: [copy.buffer] });
  }
  return out;
}

// ---- Order ----------------------------------------------------------------------------------------------------------

export type MilkdropOrder = "random" | "folder";
export type MilkdropStep = "fade" | "cut";

/** mulberry32: a small seeded generator, so one seed always gives one order. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A shuffled copy of `names` (Fisher–Yates): a permutation, the same for the same seed. */
export function shuffle(names: readonly string[], seed: number): string[] {
  const out = [...names];
  const random = mulberry32(seed);
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** The order the presets play in, and where it stands (-1 before the first). */
export interface Playlist {
  order: readonly string[];
  at: number;
}

/** A shuffled playlist, with the preset picked by hand last time first when it is in the folder. */
export function playlist(names: readonly string[], remembered: string, seed: number): Playlist {
  const order = shuffle(names, seed);
  const i = order.indexOf(remembered);
  if (i > 0) {
    order.splice(i, 1);
    order.unshift(remembered);
  }
  return { order, at: -1 };
}

/** Folder order keeps the presets in the order they are given (the scene passes `folderOrder`'s, the list's tree);
 *  the first forward step starts on the remembered one. */
export function playlistOf(names: readonly string[], remembered: string, seed: number, order: MilkdropOrder = "random"): Playlist {
  if (order === "random") return playlist(names, remembered, seed);
  const kept = [...names];
  const index = kept.indexOf(remembered);
  return { order: kept, at: index < 0 ? -1 : index - 1 };
}

// ---- The folder's catalog: names and the category each download recorded (backend milkdrop-categories.json) ----------

/** The presets folder as GET /api/milkdrop/presets answers it: every name, and the category ("Dancer/Aurora") of those a
 *  download recorded one for. A preset dropped in by hand has none. */
export interface MilkdropCatalog { names: string[]; categories: Map<string, string> }

/** The list's group for presets without a category; last in the folder order. */
export const UNCATEGORIZED = "Χωρίς κατηγορία";

/** The route's answer, checked: `names` strings, `categories` (optional) a map of listed names to strings; anything
 *  else is null. A category for a name not listed is dropped. */
export function catalogFrom(answer: unknown): MilkdropCatalog | null {
  if (answer === null || typeof answer !== "object") return null;
  const { names, categories } = answer as { names?: unknown; categories?: unknown };
  if (!Array.isArray(names) || !names.every(name => typeof name === "string")) return null;
  const map = new Map<string, string>();
  if (categories !== undefined && categories !== null) {
    if (typeof categories !== "object" || Array.isArray(categories)) return null;
    const listed = new Set(names);
    for (const [name, category] of Object.entries(categories as Record<string, unknown>)) {
      if (typeof category === "string" && category && listed.has(name)) map.set(name, category);
    }
  }
  return { names: [...names], categories: map };
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** The folder order: by category path, part by part (numeric, without regard to case or accents), presets with a
 *  category before those without, then by name with the same rule (exact spelling breaks a tie, so the order is total).
 *  The list's tree and «Σειρά φακέλου» playback both read it. */
export function folderOrder(names: readonly string[], categories: ReadonlyMap<string, string>): string[] {
  const keyed = names.map(name => ({ name, parts: categories.get(name)?.split("/") ?? null }));
  keyed.sort((a, b) => {
    if (a.parts && !b.parts) return -1;
    if (!a.parts && b.parts) return 1;
    if (a.parts && b.parts) {
      const n = Math.min(a.parts.length, b.parts.length);
      for (let i = 0; i < n; i++) {
        const c = collator.compare(a.parts[i], b.parts[i]) || (a.parts[i] < b.parts[i] ? -1 : a.parts[i] > b.parts[i] ? 1 : 0);
        if (c) return c;
      }
      if (a.parts.length !== b.parts.length) return a.parts.length - b.parts.length;
    }
    return collator.compare(a.name, b.name) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  });
  return keyed.map(item => item.name);
}

/** The position one step forward or back (wrapping) from `p.at`, past every name `ok` refuses; null when none is left.
 *  From -1, forward is the first eligible and back the last. The current one counts only when it is the only one left. */
export function stepIndex(p: Playlist, dir: 1 | -1, ok: (name: string) => boolean): number | null {
  const n = p.order.length;
  if (n === 0) return null;
  const from = p.at < 0 ? (dir === 1 ? -1 : 0) : p.at;
  for (let k = 1; k <= n; k++) {
    const at = (((from + dir * k) % n) + n) % n;
    if (at === p.at) continue;
    if (ok(p.order[at])) return at;
  }
  return null;
}

/** The favourites that are in the folder. */
export function eligibleFavourites(names: readonly string[], favourites: ReadonlySet<string>): string[] {
  return names.filter(name => favourites.has(name));
}

/** The drawing buffer for a box of `cssW` × `cssH` CSS pixels at `dpr`: «Πλήρης» is the box in device pixels scaled
 *  down to at most MILKDROP_MAX_AREA, «Μισή» and «Ένα τέταρτο» halve or quarter each side of that; whole pixels, at
 *  least 1, the aspect kept. */
export function renderSize(cssW: number, cssH: number, dpr: number, resolution: MilkdropResolution): { width: number; height: number } {
  const ratio = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  const w = Math.max(1, Math.round(cssW * ratio));
  const h = Math.max(1, Math.round(cssH * ratio));
  const fit = Math.min(1, Math.sqrt(MILKDROP_MAX_AREA / (w * h)));
  let width = Math.max(1, Math.floor(w * fit));
  let height = Math.max(1, Math.floor(h * fit));
  while (width * height > MILKDROP_MAX_AREA) {
    if (width >= height) width--;
    else height--;
  }
  const scale = RESOLUTIONS.find(item => item.value === resolution)?.scale ?? 1;
  return { width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)) };
}

// ---- What the controls show -----------------------------------------------------------------------------------------

/** The panel's line under the preset: none, the backend did not answer three times, no favourite is left to play. */
export type MilkdropNote = "host" | "noFavourites" | null;
export type MilkdropView = { preset: string | null; state: "loading" | "ready" | "empty" | "failed"; note: MilkdropNote };

export const MILKDROP_NOTE_TEXT: Record<Exclude<MilkdropNote, null>, string> = {
  host: "Δεν ήταν δυνατή η φόρτωση των presets.",
  noFavourites: "Κανένα αγαπημένο preset δεν είναι διαθέσιμο.",
};

const LOADING: MilkdropView = { preset: null, state: "loading", note: null };
let view: MilkdropView = LOADING;
const viewListeners = new Set<() => void>();

export function publishMilkdropView(next: MilkdropView): void {
  if (view.preset === next.preset && view.state === next.state && view.note === next.note) return;
  view = next;
  for (const listener of viewListeners) listener();
  refreshTarget();
}
const subscribeView = (listener: () => void) => { viewListeners.add(listener); return () => { viewListeners.delete(listener); }; };
const viewSnapshot = () => view;
export const useMilkdropView = (): MilkdropView => useSyncExternalStore(subscribeView, viewSnapshot, () => LOADING);
export const milkdropView = viewSnapshot;
export const onMilkdropView = subscribeView;

/** A hand step («Επόμενο» / «Προηγούμενο») for the scene; dropped when no scene listens. */
const stepListeners = new Set<(dir: 1 | -1, how?: MilkdropStep) => void>();
export function stepMilkdrop(dir: 1 | -1, how?: MilkdropStep): void {
  for (const listener of stepListeners) listener(dir, how);
}
export function onMilkdropStep(fn: (dir: 1 | -1, how?: MilkdropStep) => void): () => void {
  stepListeners.add(fn);
  return () => { stepListeners.delete(fn); };
}

// ---- Who plays MilkDrop, for the preset list ----------------------------------------------------------------------

/** The separate window, as main's feed (lib/visualsFeed.ts) reports it while that window shows MilkDrop: its shown
 *  preset (from its hello), and the two messages that reach its scene. */
export interface MilkdropRemote { preset: string | null; pick(name: string): void; step(dir: 1 | -1): void }
/** Where a pick in a list lands: the separate window, a scene in this document (the ProjectM background, «Οπτικά»), or
 *  none; `preset` is the one it shows (the window's when both run), null while unknown. */
export type MilkdropTarget = { kind: "window" | "here" | "none"; preset: string | null };

const pickListeners = new Set<(name: string) => void>();
let remote: MilkdropRemote | null = null;
const NO_TARGET: MilkdropTarget = { kind: "none", preset: null };
let target: MilkdropTarget = NO_TARGET;
const targetListeners = new Set<() => void>();

function refreshTarget(): void {
  const next: MilkdropTarget = remote ? { kind: "window", preset: remote.preset }
    : pickListeners.size > 0 ? { kind: "here", preset: view.preset }
      : NO_TARGET;
  if (next.kind === target.kind && next.preset === target.preset) return;
  target = next;
  for (const listener of targetListeners) listener();
}

/** A scene in this document takes the list's picks while it runs (MilkDropScene, «Οπτικά» and the background alike). */
export function onMilkdropPick(fn: (name: string) => void): () => void {
  pickListeners.add(fn);
  refreshTarget();
  return () => {
    pickListeners.delete(fn);
    refreshTarget();
  };
}

/** Main's feed: the linked window while it shows MilkDrop, else null. */
export function setMilkdropRemote(next: MilkdropRemote | null): void {
  remote = next;
  refreshTarget();
}

/** A preset picked in a list goes to ONE place, so two playlists never race (and never both write the remembered
 *  preset): the separate window while it shows MilkDrop, else the scene of this document. The answer says where it was
 *  sent ("none": nothing plays MilkDrop, so the caller may store it as the preset MilkDrop starts on); it cannot say
 *  whether the scene played it (a pick the scene refuses, under «Μόνο αγαπημένα» for one, does nothing). */
export function pickMilkdrop(name: string): MilkdropTarget["kind"] {
  if (remote) { remote.pick(name); return "window"; }
  if (pickListeners.size === 0) return "none";
  for (const listener of pickListeners) listener(name);
  return "here";
}

/** «Οπτικά»'s own list (the in-app layer, the separate window): always the picture beside it, never the other window,
 *  even while the separate window is linked (the bar's ◀ ▶ are local too). */
export function pickMilkdropHere(name: string): void {
  for (const listener of pickListeners) listener(name);
}

/** The popup list's ◀ ▶: a hand step on the same one place. */
export function stepMilkdropTarget(dir: 1 | -1): void {
  if (remote) remote.step(dir);
  else stepMilkdrop(dir);
}

/** The folder may have changed (the list read it again, a download ended): a scene of this document reads its list
 *  again and applies it once no change is under way (MilkDropScene → `Controller.reread`). */
const folderListeners = new Set<() => void>();
export function announceMilkdropFolder(): void {
  for (const listener of folderListeners) listener();
}
export function onMilkdropFolder(fn: () => void): () => void {
  folderListeners.add(fn);
  return () => { folderListeners.delete(fn); };
}

export const milkdropTarget = (): MilkdropTarget => target;
const subscribeTarget = (listener: () => void) => { targetListeners.add(listener); return () => { targetListeners.delete(listener); }; };
export const useMilkdropTarget = (): MilkdropTarget => useSyncExternalStore(subscribeTarget, milkdropTarget, () => NO_TARGET);

// ---- Favourites (the backend keeps them: milkdrop-favourites.json, never the preference blob) -------------------------

let favourites: ReadonlySet<string> = new Set();
const favouriteListeners = new Set<() => void>();
let confirmedFavourites: readonly string[] | null = null;
const confirmedListeners = new Set<(written: boolean) => void>();
export function setMilkdropFavourites(names: readonly string[], source: "read" | "write" | "remote" | "optimistic" = "read"): void {
  if (source !== "optimistic") {
    const changed = !confirmedFavourites || confirmedFavourites.length !== names.length ||
      names.some((name, index) => confirmedFavourites?.[index] !== name);
    if (!changed && source === "remote") return;
    if (changed) confirmedFavourites = names;
    if (changed || source === "write") {
      for (const listener of confirmedListeners) listener(source === "write");
    }
  }
  if (names.length === favourites.size && names.every(name => favourites.has(name))) return;
  favourites = new Set(names);
  for (const listener of favouriteListeners) listener();
}
export const confirmedMilkdropFavourites = () => confirmedFavourites;
export function subscribeConfirmedFavourites(listener: (written: boolean) => void): () => void {
  confirmedListeners.add(listener);
  return () => { confirmedListeners.delete(listener); };
}
export const milkdropFavourites = (): ReadonlySet<string> => favourites;
const subscribeFavourites = (listener: () => void) => { favouriteListeners.add(listener); return () => { favouriteListeners.delete(listener); }; };
export const useMilkdropFavourites = (): ReadonlySet<string> => useSyncExternalStore(subscribeFavourites, milkdropFavourites, milkdropFavourites);

/** A star press for any preset (the panel's star, F, a row of the list): the store changes at once, the write follows,
 *  and a refused write puts the store back (when nothing changed it meanwhile) and resolves false. `save` is the API
 *  call (this module must not import lib/api.ts, which imports it); `onSaved` hands the saved list on (the separate
 *  window tells main). */
export async function writeMilkdropFavourite(name: string, favourite: boolean,
  save: (name: string, favourite: boolean) => Promise<string[]>, onSaved?: (names: string[]) => void): Promise<boolean> {
  const before = [...favourites];
  setMilkdropFavourites(favourite ? [...before.filter(item => item !== name), name] : before.filter(item => item !== name), "optimistic");
  const optimistic = favourites;
  try {
    const names = await save(name, favourite);
    setMilkdropFavourites(names, "write");
    onSaved?.(names);
    return true;
  } catch {
    if (favourites === optimistic) setMilkdropFavourites(before, "optimistic");
    return false;
  }
}

/** The saved favourites, read when a view needs them (a list opening with nothing playing, a scene starting): applied only
 *  when no star press or remote list changed the store meanwhile, so a late read never undoes a newer write. A failed
 *  read keeps the store. */
export async function readMilkdropFavourites(read: () => Promise<string[]>): Promise<void> {
  const before = favourites;
  try {
    const names = await read();
    if (favourites === before) setMilkdropFavourites(names);
  } catch { /* the store stays */ }
}

/** The answer of POST /api/milkdrop/favourites: the new list, bare or as `{favourites}`. */
export function favouritesFrom(answer: unknown): string[] | null {
  const list = Array.isArray(answer) ? answer : (answer as { favourites?: unknown } | null)?.favourites;
  return Array.isArray(list) && list.every(item => typeof item === "string") ? list : null;
}

/** The names the folder holds, as the scene last read them (the panel's «Μόνο αγαπημένα» counts eligible favourites). */
let listed: readonly string[] | null = null;
const listedListeners = new Set<() => void>();
export function setMilkdropListed(names: readonly string[] | null): void {
  listed = names;
  for (const listener of listedListeners) listener();
}
const subscribeListed = (listener: () => void) => { listedListeners.add(listener); return () => { listedListeners.delete(listener); }; };
const listedSnapshot = () => listed;
export const useMilkdropListed = (): readonly string[] | null => useSyncExternalStore(subscribeListed, listedSnapshot, listedSnapshot);

// ---- The backend's answers ------------------------------------------------------------------------------------------

export type MilkdropPack = "original" | "cream" | "textures";
export interface MilkdropJob {
  pack: MilkdropPack;
  state: "running" | "done" | "stopped" | "failed";
  phase: "download" | "extract" | "publish" | "check" | null;
  published: number;
  skipped: number;
  bytes: number;
  /** The archive's compressed size, for the download phase's bar. */
  expected: number;
  /** The backend's Greek line, shown as is (running and terminal). */
  message: string;
}
export interface MilkdropOverview {
  folder: string;
  count: number;
  /** Images in the folder's `textures/`. */
  textures: number;
  favourites: string[];
  eligible_favourite_count?: number;
  job: MilkdropJob | null;
}

export const PACKS: readonly { pack: MilkdropPack; label: string; name: string; size: string }[] = [
  { pack: "original", label: "Λήψη των αρχικών presets του MilkDrop", name: "Τα αρχικά presets του MilkDrop", size: "552 presets, περίπου 4,8 MB" },
  { pack: "cream", label: "Λήψη του Cream of the Crop", name: "Cream of the Crop", size: "9.795 presets, περίπου 117 MB (λήψη περίπου 11 MB)" },
  { pack: "textures", label: "Λήψη των εικόνων", name: "Οι εικόνες", size: "67 εικόνες, περίπου 3,7 MB" },
];
