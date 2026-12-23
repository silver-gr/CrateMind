// The tagging key table shared by the /tag page and the controller's pad banks (Auto Loop / Sampler modes).
// One mapping, so a pad press writes exactly what the same key writes on /tag.
import { api } from "./api";
import { fieldLabel, valueLabel, writesOnlyShownStatus } from "./labels";
import { getPref, type LibraryProfile } from "./prefs";
import { BANDS, BAND_SCALES, bandOf, bandValue, type BandScale } from "./tasteProfile";
import type { Profile } from "./types";

export type TagKeyAction = {
  patch: Partial<Profile>;
  label: string;
  /** /tag also merges the patch into its on-screen profile at once (roles and statuses); energy, darkness and melody just save. */
  optimistic: boolean;
};

/**
 * A press on a band of a DJ meter: stores the band's value («ενέργεια ροή»); `null` clears the rating («ενέργεια χωρίς
 * τιμή»). Keys and pads never clear.
 */
export function bandAction(scale: BandScale, band: number | null, profile: LibraryProfile = getPref("libraryProfile")): TagKeyAction {
  const name = fieldLabel(scale, profile);
  return {
    patch: { [scale]: band == null ? null : bandValue(scale, band) },
    label: band == null ? `${name} χωρίς τιμή` : `${name} ${BANDS[scale][band - 1].name}`,
    optimistic: false,
  };
}

/**
 * A role chosen in an editor: one value that replaces the whole stored one (a comma list and an older role included);
 * `null` takes the role away.
 */
export function roleAction(code: string | null): TagKeyAction {
  return { patch: { set_role: code }, label: code ? `ρόλος ${valueLabel(code)}` : "ρόλος χωρίς τιμή", optimistic: true };
}

/**
 * Status bank, DJ profile: pads 1..7 send these keys (the same letters /tag uses): approved, banger, avoid, then the
 * roles bridge, opener, breather, closer. Pad 8 is free.
 */
export const STATUS_PAD_KEYS = ["a", "w", "x", "b", "o", "r", "l"] as const;
/** Therapy's status bank, as it always was: only pads 1, 3 and 7 act there (approved, avoid, melodic). */
export const THERAPY_STATUS_PAD_KEYS = ["a", "w", "x", "b", "p", "r", "m"] as const;
export const statusPadKeys = (profile: LibraryProfile = getPref("libraryProfile")): readonly string[] =>
  profile === "therapy" ? THERAPY_STATUS_PAD_KEYS : STATUS_PAD_KEYS;

/** Cue-pad digits exist only in the DJ profile; in therapy the digits rate the track. */
export const cuePadKeysEnabled = (profile: LibraryProfile = getPref("libraryProfile")): boolean => profile === "dj";

/** An active deck reserves 1-8 for cue jumps on /tag (DJ only), including pads that are currently empty. */
export const isCueJumpKey = (key: string, shiftKey: boolean, playbackOwned: boolean, profile: LibraryProfile = getPref("libraryProfile")): boolean =>
  cuePadKeysEnabled(profile) && /^[1-8]$/.test(key) && !shiftKey && playbackOwned;

/**
 * The digit a key event means, from the physical key when known. With Shift held,
 * `key` is "#" (US and Greek layouts) while `code` is still "Digit3".
 */
export function digitFromEvent(e: { key: string; code?: string }): string | null {
  const physical = e.code?.match(/^(?:Digit|Numpad)([0-9])$/);
  if (physical) return physical[1];
  return /^[0-9]$/.test(e.key) ? e.key : null;
}

/**
 * The letter a key event means, in lower case: as typed on a Latin layout, else from the physical key
 * (a Greek layout types «κ» on the K key). Null for anything that is no letter.
 */
export function letterFromEvent(e: { key: string; code?: string }): string | null {
  if (/^[a-z]$/i.test(e.key)) return e.key.toLowerCase();
  return /^\p{L}$/u.test(e.key) ? e.code?.match(/^Key([A-Z])$/)?.[1].toLowerCase() ?? null : null;
}

/** Letters that only mean something in the DJ profile (roles and "weapon"). */
const DJ_ONLY_KEYS = new Set(["b", "l", "o", "p", "r", "w"]);

const STATUS_KEYS: Record<string, TagKeyAction> = {
  w: { patch: { personal_status: "weapon" }, label: "BANGER", optimistic: true },
  a: { patch: { personal_status: "approved" }, label: "εγκεκριμένο", optimistic: true },
  x: { patch: { personal_status: "avoid" }, label: "απόφυγε", optimistic: true },
};
const ROLE_KEYS: Record<string, string> = { o: "opener", b: "bridge", r: "reset", l: "closer" };
/** A fresh action per press, as the callers always got. */
const statusKey = (letter: string): TagKeyAction | null =>
  STATUS_KEYS[letter] ? { ...STATUS_KEYS[letter], patch: { ...STATUS_KEYS[letter].patch } } : null;

/**
 * What a /tag key writes. DJ profile: 1-5 = the energy band (Shift = the darkness band), 6-8 = the melody band (Shift
 * + 6-8, 9 and 0 nothing), as the rating bank's pads; M = melody «μελωδικό» (Shift + M = «υφή»); O, B, R, L = the role;
 * W, A, X = the status. A key always writes its band's value and never clears. In therapy digits = arousal 1-10 (0 = 10), Shift = valence, M = melody 8, and role/weapon keys are off.
 */
export function tagKeyAction(key: string, shiftKey: boolean, profile: LibraryProfile = getPref("libraryProfile")): TagKeyAction | null {
  const letter = key.toLowerCase();
  if (profile === "therapy") {
    if (/^[0-9]$/.test(key)) {
      const val = key === "0" ? 10 : Number(key);
      const axis = shiftKey ? "valence" : "energy";
      return { patch: { [axis]: val }, label: `${fieldLabel(axis, profile)} ${val}`, optimistic: false };
    }
    if (DJ_ONLY_KEYS.has(letter)) return null;
    if (letter === "m") return { patch: { melody: 8 }, label: "μελωδικό", optimistic: false };
    return statusKey(letter);
  }
  if (/^[1-5]$/.test(key)) return bandAction(shiftKey ? "darkness" : "energy", Number(key), profile);
  if (/^[0-9]$/.test(key)) return /^[6-8]$/.test(key) && !shiftKey ? bandAction("melody", Number(key) - 5, profile) : null;
  if (letter === "m") return bandAction("melody", shiftKey ? 1 : 3, profile);
  if (ROLE_KEYS[letter]) return roleAction(ROLE_KEYS[letter]);
  return statusKey(letter);
}

/**
 * /tag's Option + digit (Alt on Windows): the energy band 1..5 or the melody band 6..8 (therapy: arousal 1..10) even while a loaded deck keeps the plain digits for its cue pads.
 * Alt must come without Ctrl (AltGr arrives as Ctrl + Alt), Cmd or Shift; anything else gives null.
 */
export function optionDigitAction(
  e: { key: string; code?: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean },
  profile: LibraryProfile = getPref("libraryProfile"),
): TagKeyAction | null {
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return null;
  const digit = digitFromEvent(e);
  return digit ? tagKeyAction(digit, false, profile) : null;
}

/** The name of the Option key in the shortcut tables: «Option» on a Mac, «Alt» elsewhere. */
export const optionKeyName = (userAgent: string = typeof navigator === "undefined" ? "" : navigator.userAgent): string =>
  /Mac OS X|Macintosh/i.test(userAgent) ? "Option" : "Alt";

export type RatingBankPad = { action: TagKeyAction; /** The pad's face. */ label: string; /** The field it writes. */ caption: string };

const RATING_STATUS_KEYS = ["a", "w", "x"] as const;

/**
 * The rating bank (AUTO LOOP), pad 0..15 (8..15 = Shift + pad). DJ profile: pads 1-5 the energy bands, pads 6-8 the
 * melody bands, Shift + pads 1-5 the darkness bands, Shift + pads 6-8 approved, banger, avoid: the whole fast path on
 * one bank. Therapy: pads 1-8 arousal 1-8, Shift + pad valence 1-8, as it always was.
 */
export function ratingBankPad(pad: number, profile: LibraryProfile = getPref("libraryProfile")): RatingBankPad | null {
  if (!Number.isInteger(pad) || pad < 0 || pad >= 16) return null;
  const [slot, shifted] = [pad % 8, pad >= 8];
  if (profile === "therapy") {
    const action = tagKeyAction(String(slot + 1), shifted, profile);
    return action && { action, label: String(slot + 1), caption: action.label.replace(/\s\d+$/, "") };
  }
  if (slot < 5 || !shifted) {
    const scale: BandScale = slot >= 5 ? "melody" : shifted ? "darkness" : "energy";
    const band = slot >= 5 ? slot - 4 : slot + 1;
    return { action: bandAction(scale, band, profile), label: BANDS[scale][band - 1].name, caption: fieldLabel(scale, profile) };
  }
  const action = statusKey(RATING_STATUS_KEYS[slot - 5])!;
  return { action, label: action.label, caption: "κατάσταση" };
}

/**
 * The key a deck A pad 0..15 (8..15 = Shift + pad) sends on /tag, where pads press keys: its digit, with Shift for the
 * upper layer, and for a DJ the letters A, W, X for Shift + pads 6-8. So `tagKeyAction` of it is `ratingBankPad`'s
 * action for every pad, and the page's own key handler makes the write.
 */
export function tagRoutePadKey(pad: number, profile: LibraryProfile = getPref("libraryProfile")): { key: string; code: string; shiftKey: boolean } {
  const [slot, shifted] = [pad % 8, pad >= 8];
  if (profile === "dj" && shifted && slot >= 5) {
    const letter = RATING_STATUS_KEYS[slot - 5];
    return { key: letter, code: `Key${letter.toUpperCase()}`, shiftKey: false };
  }
  return { key: String(slot + 1), code: `Digit${slot + 1}`, shiftKey: shifted };
}

/** What rating-bank pad 0..15 writes (see ratingBankPad). */
export const tagBankAction = (pad: number, profile: LibraryProfile = getPref("libraryProfile")): TagKeyAction | null =>
  ratingBankPad(pad, profile)?.action ?? null;

/** Status bank pads 0..6 = the keys of statusPadKeys (role and weapon pads do nothing in therapy). */
export const statusBankAction = (pad: number, profile: LibraryProfile = getPref("libraryProfile")): TagKeyAction | null => {
  const keys = statusPadKeys(profile);
  return Number.isInteger(pad) && pad >= 0 && pad < keys.length ? tagKeyAction(keys[pad], false, profile) : null;
};

const bandNames = (scale: BandScale) => BANDS[scale].map(band => band.name).join(", ");

export type ShortcutSection = { section: string; rows: { keys: string[]; label: string }[] };

/** The /tag keyboard reference (and the tagging block of the shortcuts dialog), mirroring tagKeyAction. */
export function queueShortcuts(profile: LibraryProfile = getPref("libraryProfile"), alt: string = optionKeyName()): ShortcutSection[] {
  const listen = { section: "Ακρόαση", rows: [{ keys: ["Space"], label: "αναπαραγωγή / παύση" }] };
  const navigate = { section: "Πλοήγηση", rows: [{ keys: ["J"], label: "επόμενο" }, { keys: ["K"], label: "προηγούμενο" }] };
  if (profile === "therapy") {
    return [
      listen,
      { section: "Βαθμολογία", rows: [
        { keys: ["1–9", "0"], label: `${fieldLabel("energy", profile)} 1–10` },
        { keys: ["Shift", "1–0"], label: `${fieldLabel("valence", profile)} 1–10` },
        { keys: ["M"], label: "μελωδικό" },
      ] },
      { section: "Κατάσταση", rows: [{ keys: ["A"], label: "εγκεκριμένο" }, { keys: ["X"], label: "αποφυγή" }] },
      navigate,
    ];
  }
  return [
    { ...listen, rows: [...listen.rows, { keys: ["1–8"], label: "μετάβαση στα cue pads, όσο ένα deck έχει κομμάτι" }] },
    { section: "Βαθμολογία", rows: [
      { keys: ["1–5"], label: `ενέργεια: ${bandNames("energy")} (μόνο όσο κανένα deck δεν έχει κομμάτι)` },
      { keys: ["6–8"], label: `μελωδία: ${bandNames("melody")} (μόνο όσο κανένα deck δεν έχει κομμάτι)` },
      { keys: [alt, "1–8"], label: "ενέργεια ή μελωδία, και με κομμάτι σε deck" },
      { keys: ["Shift", "1–5"], label: `σκοτεινότητα: ${bandNames("darkness")}` },
      { keys: ["M"], label: `μελωδία: ${BANDS.melody[2].name}` },
      { keys: ["Shift", "M"], label: `μελωδία: ${BANDS.melody[0].name}` },
    ] },
    { section: "Κατάσταση", rows: [
      { keys: ["W"], label: "banger" },
      { keys: ["A"], label: "εγκεκριμένο" },
      { keys: ["X"], label: "απόφυγε" },
    ] },
    { section: "Ρόλος", rows: Object.entries(ROLE_KEYS).map(([key, code]) => ({ keys: [key.toUpperCase()], label: valueLabel(code) })) },
    navigate,
  ];
}

export type TagWriteIo = {
  /**
   * The track the deck holds right now (read at the press). `values` are its profile fields as shown at the press; when
   * given, the toast names a replaced number («ενέργεια 6 → 8») and offers «Αναίρεση» through `toast.undo`.
   */
  track: () => { id: number; title: string; values?: Partial<Profile> } | null;
  update: (trackId: number, patch: Partial<Profile>) => Promise<unknown>;
  toast: {
    success: (message: string) => void;
    error: (message: string) => void;
    /** A confirmation with «Αναίρεση» (6 s); without it the write confirms with `success` and has no undo. */
    undo?: (message: string, onUndo: () => void) => void;
  };
  /** Announces the write (and an undo) with the fields written, so /tag and the decks can show them. */
  emit: (trackId: number, patch: Partial<Profile>) => void;
  /** The track's stored status, read only for a therapy status write (defaults to the API). */
  status?: (trackId: number) => Promise<string | null | undefined>;
};

const storedStatus = async (trackId: number) => (await api.getTrack(trackId)).profile?.personal_status;

/**
 * The patch that puts back what `patch` replaced: each field's earlier value, empty when it had none, and «unknown» for a
 * status (the column cannot be empty). Undo restores values; a profile row the first write created stays.
 */
export function undoPatch(patch: Partial<Profile>, before: Partial<Profile>): Partial<Profile> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(patch) as (keyof Profile)[]) {
    out[key] = before[key] ?? (key === "personal_status" ? "unknown" : null);
  }
  return out as Partial<Profile>;
}

/**
 * The toast's text. In the DJ profile a band that replaced another reads «ενέργεια ζέσταμα → ροή» (a press inside the
 * same band, or a clear, is the action's label); in therapy a number that replaced another reads «διέγερση 6 → 8».
 */
export function writeLabel(action: TagKeyAction, before?: Partial<Profile>, profile: LibraryProfile = getPref("libraryProfile")): string {
  const keys = Object.keys(action.patch) as (keyof Profile)[];
  if (!before || keys.length !== 1) return action.label;
  const [key] = keys;
  const old = before[key];
  const next = action.patch[key];
  if (typeof old !== "number" || typeof next !== "number" || old === next) return action.label;
  if (profile === "dj" && (BAND_SCALES as readonly string[]).includes(key)) {
    const scale = key as BandScale;
    const from = bandOf(scale, old);
    const to = bandOf(scale, next);
    if (from == null || to == null || from === to) return action.label;
    return `${fieldLabel(key, profile)} ${BANDS[scale][from - 1].name} → ${BANDS[scale][to - 1].name}`;
  }
  return `${fieldLabel(key, profile)} ${old} → ${next}`;
}

const samePatch = (patch: Partial<Profile>, before: Partial<Profile>) =>
  (Object.keys(patch) as (keyof Profile)[]).every(key => (before[key] ?? null) === (patch[key] ?? null));

/** Writes one bank action to the deck's track; the id, title and shown values are snapshotted at the press, before the first await. */
export async function writeTagAction(
  action: TagKeyAction | null, io: TagWriteIo, profile: LibraryProfile = getPref("libraryProfile"),
): Promise<boolean> {
  const track = io.track();
  if (!action || !track) return false;
  const { id, title, values } = track;
  const next = action.patch.personal_status;
  try {
    // Therapy shows a DJ weapon as approved; the «A» pad must skip it like the «A» key, not erase the weapon.
    if (next && profile === "therapy" && writesOnlyShownStatus(await (io.status ?? storedStatus)(id), next, profile)) return false;
    await io.update(id, action.patch);
  } catch (cause: unknown) {
    io.toast.error(cause instanceof Error ? cause.message : "Η αποθήκευση απέτυχε.");
    return false;
  }
  const message = `${title}: ${writeLabel(action, values, profile)}`;
  if (values && io.toast.undo && !samePatch(action.patch, values)) {
    const restore = undoPatch(action.patch, values);
    io.toast.undo(message, () => {
      io.update(id, restore).then(() => {
        io.toast.success(`${title}: αναιρέθηκε`);
        io.emit(id, restore);
      }, (cause: unknown) => { io.toast.error(cause instanceof Error ? cause.message : "Η αναίρεση απέτυχε."); });
    });
  } else {
    io.toast.success(message);
  }
  io.emit(id, action.patch);
  return true;
}
