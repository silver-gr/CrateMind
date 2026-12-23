/** «Μία οθόνη»: how large everything is. Whole-pixel numbers in, numbers out, no DOM. */

/** Nothing loaded · the screen is the instrument · a controller is. */
export type DecksMode = "slim" | "mouse" | "hands";
export type ColumnKey = "track" | "bpm" | "key" | "e" | "fit" | "wave" | "dur" | "status" | "d" | "m" | "sub"
  | "role" | "mix" | "played" | "plays" | "lufs" | "added" | "quality" | "genre" | "made" | "scp" | "scl";
export interface Slot { x: number; w: number }
/** In the window's own coordinates. */
export interface Box { x: number; y: number; w: number; h: number }

export interface Situation {
  decks: DecksMode;
  setOpen: boolean;
  /** There is a track to compare with, so «Μετά» shows. */
  fit: boolean;
  /** «Ύψος γραμμών», the second step. */
  wide: boolean;
  /** Between the panes: 0 in the solid look. */
  gap: 0 | 4 | 8;
  /** The playhead's place as a share of the wave: 1/2, 1/3 or 1/4. */
  playhead: number;
  /** `useOne().list.hide`. */
  hide: readonly string[];
}

/**
 * `ov` whole track · `hands` buttons under it · `band` phrase and `nb` numbers inside the lane · `seam` the row between the two
 * decks · `waveX`, `ph` and `MX` count from the left edge of the decks' box, `ph` from the wave's · `card` what an open row adds.
 */
export interface Geometry {
  /** The whole window. */
  W: number; H: number; big: boolean; mode: DecksMode; gap: number;
  title: 40; LC: number; hands: number; ov: number; band: number; lane: number; nb: number;
  strip: number; decksH: number; MX: number; waveX: number; waveW: number; ph: number; seam: number;
  head: number; cols: number; row: number; card: number; body: number;
  decks: Box; list: Box; set: Box | null;
  C: Partial<Record<ColumnKey, Slot>>;
}

/** Every column but «Track», which always stands: the first leaves last. `short` is the title at the small size. */
export const COLUMNS: readonly { key: ColumnKey; name: string; short?: string; big: number; small: number }[] = [
  { key: "bpm", name: "BPM", big: 64, small: 52 },
  { key: "key", name: "Key", big: 60, small: 52 },
  { key: "e", name: "Ενέργεια", big: 112, small: 84 },
  { key: "fit", name: "Μετά", big: 112, small: 92 },
  { key: "wave", name: "Κυματομορφή", big: 180, small: 116 },
  { key: "dur", name: "Διάρκεια", short: "Λεπτά", big: 68, small: 48 },
  { key: "status", name: "Κατάσταση", big: 128, small: 104 },
  { key: "d", name: "Σκοτεινότητα", big: 112, small: 84 },
  { key: "m", name: "Μελωδία", big: 88, small: 64 },
  { key: "sub", name: "Υποείδος", big: 124, small: 100 },
  { key: "role", name: "Ρόλος", big: 96, small: 80 },
  { key: "mix", name: "Mix", big: 132, small: 100 },
  { key: "played", name: "Παίχτηκε", big: 96, small: 84 },
  { key: "plays", name: "Φορές", big: 56, small: 44 },
  { key: "lufs", name: "LUFS", big: 64, small: 48 },
  { key: "added", name: "Προστέθηκε", big: 100, small: 84 },
  { key: "quality", name: "Ποιότητα", big: 112, small: 96 },
  { key: "genre", name: "Είδος tag", big: 108, small: 92 },
  { key: "made", name: "Δημιουργήθηκε", big: 104, small: 88 },
  { key: "scp", name: "SC plays", big: 72, small: 60 },
  { key: "scl", name: "SC likes", big: 68, small: 56 },
];
/** From left to right. */
const ORDER: readonly ColumnKey[] = ["track", "bpm", "key", "e", "fit", "wave", "dur", "status", "d", "m", "role", "sub", "mix", "lufs",
  "played", "plays", "added", "quality", "genre", "made", "scp", "scl"];

/** The first column that finds no room closes all after it; what is left over goes to the wave, else to the names. */
function columns(listW: number, big: boolean, LC: number, s: Situation): Geometry["C"] {
  const track = Math.min(LC, listW >= 700 ? LC : Math.round(listW * 0.38));
  const wide = new Map<ColumnKey, number>([["track", track]]);
  let left = listW - track - 12;
  for (const column of COLUMNS) {
    if (s.hide.includes(column.key) || (column.key === "fit" && !s.fit)) continue;
    const w = big ? column.big : column.small;
    if (w > left) break;
    wide.set(column.key, w);
    left -= w;
  }
  const rest = wide.has("wave") ? "wave" : "track";
  wide.set(rest, wide.get(rest)! + left);
  const C: Geometry["C"] = {};
  let x = 0;
  for (const key of ORDER) {
    const w = wide.get(key);
    if (w === undefined) continue;
    C[key] = { x, w };
    x += w;
  }
  return C;
}

/** `W` × `H`: the whole window, 1280 × 720 or more; the gaps are taken off here. */
export function geometry(W: number, H: number, s: Situation): Geometry {
  const { decks: mode, gap } = s;
  const w = W - 2 * gap, h = H - 2 * gap;
  const big = w >= 1800, slim = mode === "slim", mouse = mode === "mouse";
  const title = 40;
  const LC = big ? 384 : w >= 1560 ? 320 : 288;
  const hands = mouse ? (big ? 48 : 40) : 0;
  const ov = slim ? 0 : big ? 56 : 42;
  const lane = slim ? 0 : mouse ? (big ? 136 : 84) : big ? 152 : 96;
  const strip = slim ? 44 : hands + ov + lane;
  const decksH = slim ? 44 : strip * 2;
  const MX = slim ? 0 : mouse ? (big ? 272 : 200) : big ? 152 : 124;
  const waveW = w - LC - MX;
  const listsY = title + decksH, listsH = h - listsY;
  const head = big ? 48 : 44, cols = big ? 28 : 24;
  const setW = !s.setOpen ? 0 : big ? (gap ? 832 : 848) : Math.min(660, Math.round(w * 0.46));
  const listW = w - setW - (s.setOpen ? gap : 0);
  return {
    W, H, big, mode, gap, title, LC, hands, ov, band: big ? 18 : 16, lane, nb: big ? 18 : 16, strip, decksH, MX,
    waveX: LC, waveW, ph: Math.round(waveW * s.playhead), seam: big ? 28 : 24,
    head, cols, row: (big ? 40 : 36) + (s.wide ? 8 : 0), card: big ? 156 : 150, body: listsH - head - cols,
    decks: { x: gap, y: title, w, h: decksH },
    list: { x: gap, y: listsY + gap, w: listW, h: listsH },
    set: s.setOpen ? { x: gap + listW + gap, y: listsY + gap, w: setW, h: listsH } : null,
    C: columns(listW, big, LC, s),
  };
}

/**
 * Nothing changes size in the middle of a mix: with a track on the decks, a controller that comes or goes waits until no deck plays
 * and no mix runs. `now` is null while «Μία οθόνη» is closed, so it opens in the right mode.
 */
export function nextDecksMode(now: DecksMode | null, f: { loaded: boolean; controller: boolean; playing: boolean; mixing: boolean }): DecksMode {
  const wish: DecksMode = !f.loaded ? "slim" : f.controller ? "hands" : "mouse";
  const opens = now === null || now === "slim" || wish === "slim";
  return !opens && (f.playing || f.mixing) ? now : wish;
}
