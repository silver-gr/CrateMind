/** One track of the list: a box `h` high whose cells stand on whole pixels in their columns. Nothing in it animates, and nothing in it
 *  is a tab stop: the list is one, and its keys act on the current row. */
import { memo, useEffect, useLayoutEffect, useRef, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { Artwork } from "../../components/ui/Artwork";
import { bandMeterText, bandPress, fillColor } from "../../components/ui/BandMeter";
import { KeyPill } from "../../components/ui/KeyBadge";
import { segmentedValueAt } from "../../components/ui/Segmented";
import { capFirst, StatusBadge } from "../../components/ui/StatusBadge";
import { fmtDuration } from "../../components/TrackTable";
import { WaveStripCell } from "../../components/WaveStripCell";
import { formatKey, isCompatible, keyColor, shownKey, toCamelot, uncertainKey, type Camelot, type KeyFormat } from "../../lib/camelot";
import { cn } from "../../lib/cn";
import type { ColorPalette } from "../../lib/colorPalette";
import { QUALITY_LABEL, qualityTitle, qualityVerdict, suspectQuality } from "../../lib/fileQuality";
import { axisLabel, valueLabel } from "../../lib/labels";
import { playedDay, playedWhen } from "../../lib/libraryExtras";
import { GATE_TEXT } from "../../lib/measuredFacts";
import type { DeckId } from "../../lib/player";
import { splitRemix } from "../../lib/remixTitle";
import { ROLE_LOOK } from "../../lib/roleLook";
import { bandCount, bandOf, ROLE_LABEL, roleParts, type BandScale, type RoleValue } from "../../lib/tasteProfile";
import { bpmDescription, effectiveBpm } from "../../lib/tempo";
import type { Theme } from "../../lib/theme";
import { TEXT } from "../../lib/tones";
import { endTrackDrag, startTrackDrag } from "../../lib/trackDrag";
import { STRUCTURE_SURE } from "../../lib/trackStructure";
import { useStructureSummary } from "../../lib/trackStructureStore";
import type { FitScore, SoundCloudListTrack, Track } from "../../lib/types";
import type { WavePaletteId } from "../../lib/wavePalette";
import type { ColumnKey, Slot } from "../layout";
import { useWholeWidth } from "../blocks/word";

/** What a row's presses do; one object for all rows, for good. */
export interface RowActions {
  press(track: Track, e: MouseEvent<HTMLElement>): void;
  /** A double press. */
  free(track: Track): void;
  load(deck: DeckId, track: Track): void;
  /** Listening: the cover from the best part, the wave from the place that was pressed. */
  cover(track: Track): void;
  wave(track: Track, seconds: number): void;
  /** Null: the band that was lit, so the rating goes. */
  band(track: Track, scale: BandScale, band: number | null): void;
  /** The number under «Μετά». */
  number(track: Track, e: MouseEvent<HTMLElement>): void;
}
/** What all rows share; a new object only when something in it changes. */
export interface RowLook {
  /** «Μεγάλα» letters; ratings as numbers. */
  letters: boolean; digits: boolean;
  keyFormat: KeyFormat;
  wave: { palette: WavePaletteId; theme: Theme; accent: ColorPalette };
  /** The key of the track that «Μετά» counts from. */
  refKey: Camelot | null;
  /** The tracks whose first beat is a guess, null until they are read. */
  guessed: ReadonlySet<number> | null;
}
export interface RowProps {
  track: Track; h: number; slots: Partial<Record<ColumnKey, Slot>>;
  cur: boolean; sel: boolean;
  /** On which deck it is, and whether it plays there. */
  deck?: DeckId; live: boolean;
  fit?: FitScore; tonight: boolean;
  /** While this row is heard: where, in seconds. */
  heard?: () => number | null;
  look: RowLook; on: RowActions;
}

const one = new Intl.NumberFormat("el-GR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const whole = new Intl.NumberFormat("el-GR");
const dayMonth = new Intl.DateTimeFormat("el-GR", { day: "numeric", month: "short" });
const withYear = new Intl.DateTimeFormat("el-GR", { day: "numeric", month: "short", year: "numeric" });
const monthYear = new Intl.DateTimeFormat("el-GR", { month: "short", year: "numeric" });
const signed = (value: number) => `${value < -0.05 ? "−" : "+"}${one.format(Math.abs(value))}`;
/** «14 Δεκ» of «2026-12-14», with its year when it was another. */
function shortDay(day: string | null | undefined): string | null {
  const [y, m, d] = (day ?? "").slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return null;
  const at = new Date(y, m - 1, d);
  return (y === new Date().getFullYear() ? dayMonth : withYear).format(at);
}

/** Text in its column: the box is whole, and a line as high as the row needs no centring. */
function Words({ slot, h, title, className, children }: { slot: Slot; h: number; title?: string; className?: string; children: ReactNode }) {
  return (
    <div role="gridcell" title={title} className={cn("absolute top-0 truncate pr-2 text-xs", className)}
      style={{ left: slot.x, width: slot.w, height: h, lineHeight: `${h}px` }}>{children}</div>
  );
}

/** A pill is as wide as its text, which is a fraction. Each text is measured once for the app's run and then drawn at its whole width,
 *  so that rows which scroll in ask for no layout. */
const widths = new Map<string, number>();
function Measured({ id, children }: { id: string; children: ReactNode }) {
  const box = useRef<HTMLSpanElement>(null);
  useWholeWidth(box, id);
  useLayoutEffect(() => {
    const { width } = box.current!.getBoundingClientRect();
    if (width > 0 && document.fonts?.status !== "loading") widths.set(id, width);
  });
  return <span ref={box} className="inline-flex shrink-0">{children}</span>;
}
function Whole({ id, children }: { id: string; children: ReactNode }) {
  const width = widths.get(id);
  return width ? <span className="inline-flex shrink-0" style={{ width }}>{children}</span> : <Measured id={id}>{children}</Measured>;
}

const SCALE_INK: Record<BandScale, string> = { energy: "bg-cm-chartreuse", darkness: "bg-cm-violet", melody: "bg-cm-blue" };
const scaleName = (scale: BandScale) => (scale === "melody" ? "Μελωδία" : axisLabel(scale, "dj"));

/** A rating in its bands, or as a number with a bar; a press on it writes. Not `BandMeter`: each of its bands is a tab stop. */
function Meter({ scale, value, slot, h, look, onBand }: {
  scale: BandScale; value: number | null | undefined; slot: Slot; h: number; look: RowLook; onBand(scale: BandScale, band: number | null): void;
}) {
  const count = bandCount(scale), lit = bandOf(scale, value) ?? 0, text = bandMeterText(scale, value, scaleName(scale), true);
  const pill = Math.floor((slot.w - 16 - (count - 1) * 4) / count), w = count * pill + (count - 1) * 4;
  const press = (e: MouseEvent<HTMLElement>) => {
    const from = look.digits ? 24 : 0, x = e.clientX - e.currentTarget.getBoundingClientRect().left - from;
    // On the number, which stands before the bar, a press is the row's.
    if (x < 0) return;
    e.stopPropagation();
    const band = segmentedValueAt(x, w - from, count);
    if (band !== null) onBand(scale, bandPress(scale, value, band));
  };
  return (
    <div role="gridcell" aria-label={text} title={text} data-own onClick={press} className="absolute flex h-6 cursor-pointer items-center gap-1 hover:brightness-125"
      style={{ left: slot.x, top: (h - 24) / 2, width: w }}>
      {look.digits ? <>
        <span className={cn("mr-1 w-4 text-right font-mono text-ui leading-6", lit ? "text-cm-text" : "text-cm-faint")}>{lit || "–"}</span>
        <span className="h-1 overflow-hidden rounded-[2px] bg-(--cm-slot-edge)" style={{ width: w - 24 }}>
          <span className={cn("block h-1", SCALE_INK[scale])} style={{ width: Math.round((w - 24) * lit / count) }} />
        </span>
      </> : Array.from({ length: count }, (_, i) => (
        <span key={i} className="h-2 rounded-full" style={{ width: pill, background: i < lit ? fillColor(scale, i, count) : "var(--cm-track)" }} />
      ))}
    </div>
  );
}

/** What is over goes dark up to a line. Written to the page on each frame, never to state. */
export function Heard({ position, duration, width }: { position(): number | null; duration: number; width: number }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let frame = 0, shown = -1;
    const draw = () => {
      frame = requestAnimationFrame(draw);
      const seconds = position(), x = seconds === null || !(duration > 0) ? 0 : Math.round(Math.min(1, seconds / duration) * width);
      if (x === shown || !box.current) return;
      shown = x;
      box.current.style.width = `${x}px`;
      box.current.style.visibility = x > 0 ? "visible" : "hidden";
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [position, duration, width]);
  return <div ref={box} data-heard style={{ visibility: "hidden" }} className="pointer-events-none absolute inset-y-0 left-0 border-r border-cm-text bg-[color-mix(in_oklab,var(--cm-bg)_66%,transparent)]" />;
}

/** Whether it can be mixed by itself, from what the list has: the open row says it in full. */
function MixWords({ track, slot, h, guessed }: { track: Track; slot: Slot; h: number; guessed: ReadonlySet<number> | null }) {
  const structure = useStructureSummary(track.id);
  const gate = guessed?.has(track.id) ? "downbeat" : structure && structure.quality >= STRUCTURE_SURE ? null : track.bpm_grid == null ? "grid" : "structure";
  const known = !!track.analyzed_at && structure !== undefined && guessed !== null;
  return <Words slot={slot} h={h} className={known && gate ? "text-cm-amber" : "text-cm-faint"}>{!track.analyzed_at ? "–" : !known ? "" : gate ? GATE_TEXT[gate] : "Έτοιμο"}</Words>;
}

/** What has a press of its own and takes no part in a double press on the row. */
const OWN = "button, [data-own], [data-wave-strip]";

export const Row = memo(function Row({ track: t, h, slots: C, cur, sel, deck, live, fit, tonight, heard, look, on }: RowProps) {
  const big = h >= 40, art = big ? 30 : 26, waveH = big ? 26 : 22;
  const own = (act: (e: MouseEvent<HTMLElement>) => void) => (e: MouseEvent<HTMLElement>) => { e.stopPropagation(); act(e); };
  const at = (slot: Slot): CSSProperties => ({ left: slot.x, width: slot.w, height: h });
  const title = t.title || t.file_name, remix = t.title ? splitRemix(t.title, t.artist) : null;
  const bpm = effectiveBpm(t), key = shownKey(t), code = formatKey(key, null, look.keyFormat);
  const role = roleParts(t.set_role).find((one): one is RoleValue => one in ROLE_LABEL);
  const sub = t.psy_substyle || t.artist_substyle, verdict = qualityVerdict(t), cloud = t as SoundCloudListTrack;
  const band = (scale: BandScale, value: number | null) => on.band(t, scale, value);
  const delta = fit?.bpm_delta_pct, off = delta != null && Math.abs(delta) > 6, clash = !!fit && !!look.refKey && !isCompatible(toCamelot(key), look.refKey);

  return (
    <div role="row" id={`one-row-${t.id}`} aria-selected={cur || sel} data-one-row={t.id} data-cur={cur || undefined} data-sel={sel || undefined} data-live={live || undefined}
      className="relative cursor-default select-none" style={{ height: h }} draggable={!t.missing}
      onClick={e => on.press(t, e)} onDoubleClick={e => { if (!(e.target as Element).closest(OWN)) on.free(t); }}
      onDragStart={e => startTrackDrag(e, t)} onDragEnd={endTrackDrag}>
      {C.track && (
        <div role="gridcell" className={cn("absolute top-0 flex items-center gap-2.5 pr-4 pl-3", t.missing && "opacity-45")} style={at(C.track)}>
          <button type="button" tabIndex={-1} aria-label={`Ακρόαση: ${title}`} onClick={own(() => on.cover(t))}
            className="relative shrink-0 cursor-pointer overflow-hidden rounded-[5px]" style={{ width: art, height: art }}>
            <Artwork seed={t.id} trackId={t.id} revision={t.modified_time} delayMs={150} glyph={false} className="size-full rounded-[5px]" />
            {deck && <span className={cn("absolute inset-0 text-center font-mono text-sm font-bold text-black/85", deck === "A" ? "bg-cm-deck-a" : "bg-cm-deck-b")} style={{ lineHeight: `${art}px` }}>{deck}</span>}
          </button>
          <div className="min-w-0 flex-1" title={remix ? `${title} · ${t.artist ?? ""}` : undefined}>
            <div className={cn("truncate text-ui font-medium text-cm-text", look.letters ? "leading-5" : "leading-[17px]")}>{remix?.title ?? title}</div>
            <div className={cn("truncate text-2xs text-cm-faint", look.letters ? "leading-4" : "leading-[15px]")}>
              {t.artist || "–"}{remix && ` ${remix.tag}`}{t.missing && <span className="text-cm-amber"> · λείπει το αρχείο</span>}
            </div>
          </div>
          <div data-hover-only className="flex shrink-0 gap-1">
            {(["A", "B"] as const).map(to => (
              <button key={to} type="button" tabIndex={-1} aria-label={`Φόρτωση στο Deck ${to}`} onClick={own(() => on.load(to, t))}
                className={cn("h-6 w-[26px] cursor-pointer rounded-[5px] border text-center font-mono text-xs leading-[22px] font-semibold", to === "A"
                  ? "border-cm-deck-a text-cm-deck-a hover:bg-cm-deck-a/15" : "border-cm-deck-b text-cm-deck-b hover:bg-cm-deck-b/15")}>{to}</button>
            ))}
          </div>
        </div>
      )}
      {C.bpm && <Words slot={C.bpm} h={h} title={bpmDescription(t)} className={cn("font-mono text-ui font-medium", off || bpm === null ? "text-cm-faint" : "text-cm-text")}>{bpm?.toFixed(0) ?? "–"}</Words>}
      {C.key && (keyColor(formatKey(key)) ? (
        <div role="gridcell" className={cn("absolute flex h-[19px]", clash && "opacity-[.42]")} style={{ left: C.key.x, width: C.key.w, top: Math.floor((h - 19) / 2) }}>
          <Whole id={`key ${code} ${uncertainKey(t)} ${look.letters}`}>
            {/* An uncertain key's mark stands at the right end, 4 px down: centred it would be on a half. */}
            <KeyPill track={t} format={look.keyFormat} className="flex-1 items-start justify-between [&>svg]:mt-1" />
          </Whole>
        </div>
      ) : <Words slot={C.key} h={h} className="font-mono text-cm-faint">{key ? code : "–"}</Words>)}
      {C.e && <Meter scale="energy" value={t.energy} slot={C.e} h={h} look={look} onBand={band} />}
      {C.fit && (
        // Without a number the press is the row's.
        <button type="button" tabIndex={-1} data-opens={fit && `fit:${t.id}`} aria-label={fit && `Γιατί ταιριάζει: ${title}`} onClick={fit && own(e => on.number(t, e))}
          className={cn("absolute top-0 flex items-center gap-2 pr-1 text-left font-mono", fit && "cursor-pointer")} style={at(C.fit)}>
          <span className={cn("w-6 text-ui leading-5 font-semibold", (fit?.match ?? 0) >= 86 ? "text-cm-text" : (fit?.match ?? 0) >= 64 ? "text-cm-muted" : "text-cm-faint")}>{fit ? fit.match ?? "–" : ""}</span>
          <span className="min-w-0 flex-1 truncate text-2xs leading-4 text-cm-faint">{deck ? "στο deck" : !fit ? "" : tonight ? "απόψε" : delta != null ? `${signed(delta)}%` : ""}</span>
        </button>
      )}
      {C.wave && (
        <div role="gridcell" className="absolute" style={{ left: C.wave.x, top: (h - waveH) / 2, width: C.wave.w - 20, height: waveH }}>
          <WaveStripCell trackId={t.id} width={C.wave.w - 20} height={waveH} {...look.wave} duration={t.duration} tabIndex={-1} onPick={t.missing ? undefined : seconds => on.wave(t, seconds)} />
          {heard && <Heard position={heard} duration={t.duration ?? 0} width={C.wave.w - 20} />}
        </div>
      )}
      {C.dur && <Words slot={C.dur} h={h} className="font-mono text-cm-muted">{fmtDuration(t.duration)}</Words>}
      {C.status && (t.personal_status && t.personal_status !== "unknown" ? (
        <div role="gridcell" className="absolute flex h-[22px]" style={{ left: C.status.x, width: C.status.w, top: (h - 22) / 2 }}>
          <Whole id={`status ${t.personal_status} ${look.letters}`}>
            <StatusBadge status={t.personal_status} profile="dj" className="h-[22px] flex-1 justify-start capitalize" />
          </Whole>
        </div>
      ) : <Words slot={C.status} h={h} className="text-cm-faint">–</Words>)}
      {C.d && <Meter scale="darkness" value={t.darkness} slot={C.d} h={h} look={look} onBand={band} />}
      {C.m && <Meter scale="melody" value={t.melody} slot={C.m} h={h} look={look} onBand={band} />}
      {C.role && <Words slot={C.role} h={h} className={role ? TEXT[ROLE_LOOK[role].tone] : "text-cm-faint"}>{capFirst(role ? ROLE_LABEL[role] : valueLabel(t.set_role) || "–")}</Words>}
      {/* The artist's own genre stands in for a track without one, fainter. */}
      {C.sub && <Words slot={C.sub} h={h} className={t.psy_substyle ? "text-cm-muted" : "text-cm-faint"}
        title={!t.psy_substyle && sub ? `${valueLabel(sub)} · από το επιβεβαιωμένο είδος του καλλιτέχνη` : undefined}>{valueLabel(sub) || "–"}</Words>}
      {C.mix && <MixWords track={t} slot={C.mix} h={h} guessed={look.guessed} />}
      {C.lufs && <Words slot={C.lufs} h={h} className="font-mono text-cm-muted">{t.loudness_lufs == null ? "–" : one.format(t.loudness_lufs).replace("-", "−")}</Words>}
      {/* The list may have been read before tonight's play: the day and the time it has are then those of the play before. */}
      {C.played && <Words slot={C.played} h={h} title={tonight ? undefined : playedWhen(t.last_played_at)} className="text-cm-faint">{tonight ? "απόψε" : shortDay(playedDay(t.last_played_at)) ?? "ποτέ"}</Words>}
      {C.plays && <Words slot={C.plays} h={h} className="font-mono text-cm-faint">{t.play_count || "–"}</Words>}
      {C.added && <Words slot={C.added} h={h} className="text-cm-faint">{shortDay(t.imported_at) ?? "–"}</Words>}
      {C.quality && <Words slot={C.quality} h={h} title={qualityTitle(t)} className={suspectQuality(t) ? "text-cm-amber" : "text-cm-muted"}>{verdict ? QUALITY_LABEL[verdict] : "–"}</Words>}
      {C.genre && <Words slot={C.genre} h={h} className="text-cm-muted">{t.genre || "–"}</Words>}
      {C.made && <Words slot={C.made} h={h} className="text-cm-muted">{t.created_time ? monthYear.format(new Date(t.created_time * 1000)) : "–"}</Words>}
      {C.scp && <Words slot={C.scp} h={h} className="font-mono text-cm-muted">{cloud.soundcloud_playback_count == null ? "–" : whole.format(cloud.soundcloud_playback_count)}</Words>}
      {C.scl && <Words slot={C.scl} h={h} className="font-mono text-cm-muted">{cloud.soundcloud_likes_count == null ? "–" : whole.format(cloud.soundcloud_likes_count)}</Words>}
    </div>
  );
});
