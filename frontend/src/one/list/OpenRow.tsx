/** The strip under the current row: what is known of its track, its parts and its wave to listen to, and its ratings with their keys. */
import { memo, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { BandMeter } from "../../components/ui/BandMeter";
import { capFirst, pillLabel } from "../../components/ui/StatusBadge";
import { TrackWaveform } from "../../components/ui/TrackWaveform";
import { buildBeatGrid, gridBpm, useBeatGridDtoState } from "../../lib/beatGrid";
import { cn } from "../../lib/cn";
import { statusAction } from "../../lib/fastRating";
import { QUALITY_LABEL, qualityTitle, qualityVerdict, suspectQuality } from "../../lib/fileQuality";
import { SUBSTYLE_ICON } from "../../lib/icons";
import { valueLabel } from "../../lib/labels";
import { artistPickQuery } from "../../lib/libraryArtists";
import { breakLines, readinessLines } from "../../lib/measuredFacts";
import { usePlayer } from "../../lib/player";
import { usePref } from "../../lib/prefs";
import { quantizeGrid } from "../../lib/quantize";
import { useRatingHints } from "../../lib/ratingHints";
import { ROLE_LOOK, STATUS_LOOK } from "../../lib/roleLook";
import { isMacPlatform } from "../../lib/settingsWindow";
import { bandAction, roleAction, type TagKeyAction } from "../../lib/tagKeys";
import { toggleValue } from "../../lib/tasteFilters";
import { bandOf, BANDS, ROLE_LABEL, ROLE_MEANING, ROLE_VALUES, roleParts, STATUS_MEANING, type BandScale } from "../../lib/tasteProfile";
import { effectiveBpm } from "../../lib/tempo";
import { TEXT } from "../../lib/tones";
import { useDownbeat } from "../../lib/trackDownbeat";
import { trackExcerpts } from "../../lib/trackExcerpts";
import { formatClock } from "../../lib/trackStructure";
import { useTrackStructureState } from "../../lib/trackStructureStore";
import type { Track } from "../../lib/types";
import { useMeasuredFacts } from "../../lib/useMeasuredFacts";
import { usePartChips } from "../../lib/usePartChips";
import { WholeParts } from "../blocks/parts";
import { Fit, KeyHint, Word, WordMenu } from "../blocks/word";
import { activePane } from "../keys";
import type { Listen } from "./listen";
import { rateRows } from "./rowRating";
import { Heard } from "./Row";
import { change } from "./titleMenu";
import { here } from "./useListRows";

/** From left to right: facts from 1300 px, the wave where at least 220 px are left, meters and choices always. 0: left out. */
export function openRowPlan(w: number) {
  const wide = w >= 1700, tight = w < 760;
  const facts = w < 1300 ? 0 : wide ? 356 : 300, meters = wide ? 398 : w >= 1000 ? 338 : tight ? 236 : 353;
  const picks = wide ? 412 : w >= 1000 ? 384 : Math.max(340, w - 52 - meters);
  const waveX = 12 + (facts && facts + 24), left = w - 16 - picks - 24 - meters - 24 - waveX;
  const wave = left > 220 ? left : 0, metersX = waveX + (wave && wave + 24);
  return { tight, facts, waveX, wave, metersX, meters, picksX: metersX + meters + 24, picks };
}

/** J and K run past an open row faster than this: only the one he stays on is read. */
const REST_MS = 150;
const at = (x: number, y: number, width: number, height?: number): CSSProperties => ({ left: x, top: y, width, height });
/** «Μεγάλα» is for the rows: the strip keeps its size, and its words theirs. */
const OWN_TEXT = { "--text-2xs": "0.6875rem", "--text-2xs--line-height": "1rem", "--text-xs": "0.75rem", "--text-ui": "0.8125rem", "--text-ui--line-height": "1.25rem" } as CSSProperties;

export const OpenRow = memo(function OpenRow({ track, w, h, listen }: { track: Track; w: number; h: number; listen: Listen }) {
  const plan = openRowPlan(w);
  const [stood, setStood] = useState<number | null>(null), rested = stood === track.id;
  useEffect(() => { const timer = setTimeout(() => setStood(track.id), REST_MS); return () => clearTimeout(timer); }, [track.id]);
  const { slots } = usePlayer();
  // With a track on a deck the plain keys are the deck's. «Alt» and «Shift» written out find no room.
  const alt = slots.A.track || slots.B.track ? "⌥" : "", keyed = !alt || isMacPlatform();
  return (
    <div data-open-row={track.id} className="relative bg-cm-panel shadow-[inset_0_-1px_0_var(--cm-border-hi)]" style={{ width: w, height: h, ...OWN_TEXT }}>
      {plan.facts > 0 && <Facts track={track} rested={rested} w={plan.facts} />}
      {plan.wave > 0 && <div className="absolute top-2" style={{ left: plan.waveX, width: plan.wave, height: h - 18 }}><Listening track={track} rested={rested} w={plan.wave} h={h - 18} listen={listen} space={!alt} /></div>}
      <Meters track={track} rested={rested} x={plan.metersX} w={plan.meters} h={h - 18} tight={plan.tight} keys={keyed ? alt : null} />
      <Picks track={track} x={plan.picksX} w={plan.picks} h={h - 18} keys={keyed ? alt : null} />
    </div>
  );
});

// ---- Facts -----------------------------------------------------------------------------------------------------------------

const decimal = new Intl.NumberFormat("el-GR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
interface Said { text: string; title?: string; ink?: string; press?(): void }

function Facts({ track: t, rested, w }: { track: Track; rested: boolean; w: number }) {
  const { readiness, longest } = useMeasuredFacts(rested ? t : null);
  const mix = readinessLines(readiness), [pause] = breakLines(longest) ?? [];
  const verdict = qualityVerdict(t), sub = t.psy_substyle || t.artist_substyle, artist = t.artist?.trim();
  const only = (next: (q: string) => string) => () => { const a = here(); change(a, { q: next(a.q) }); };
  const facts: (Said | null | undefined)[] = [
    mix && (mix[0].good ? { text: `${mix[0].text} ✓`, title: mix[0].hint, ink: "text-cm-chartreuse" }
      : mix[0].tone === "missing" ? { text: mix.map(line => line.text).join(", "), title: mix.map(line => `${line.text}: ${line.hint}`).join("\n"), ink: "text-cm-amber" }
      : { text: `Mix: ${mix[0].text}`, title: mix[0].hint, ink: "text-cm-faint" }),
    pause && { text: `Break ${pause.text}`, title: pause.hint },
    { text: [t.extension?.replace(/^\./, "").toUpperCase(), verdict && QUALITY_LABEL[verdict]].filter(Boolean).join(" · "), title: qualityTitle(t), ink: suspectQuality(t) ? "text-cm-amber" : undefined },
    t.loudness_lufs == null ? null : { text: `${decimal.format(t.loudness_lufs).replace("-", "−")} LUFS` },
    artist ? { text: `${artist}, όλα`, title: `Tracks: ${artist}`, press: only(q => artistPickQuery(q, artist, false)) } : null,
    sub ? { text: `${valueLabel(sub)}, όλα`, title: `Υποείδος: ${valueLabel(sub)}`, press: only(q => toggleValue(q, "substyle", sub, [])) } : null,
  ];
  const cell = Math.floor((w - 14) / 2);
  return <>{facts.map((fact, i) => {
    if (!fact?.text) return null;
    const place = at(12 + (i % 2) * (cell + 14), 8 + Math.floor(i / 2) * 28, cell, 20), look = cn("absolute truncate text-left text-xs leading-5", fact.ink ?? "text-cm-muted");
    return fact.press
      ? <button key={i} type="button" title={fact.title} style={place} onClick={fact.press} className={cn(look, "cursor-pointer rounded-sm underline-offset-3 outline-none hover:text-cm-text hover:underline focus-visible:ring-2 focus-visible:ring-(--cm-focus)")}>{fact.text}</button>
      : <span key={i} title={fact.title} style={place} className={look}>{fact.text}</span>;
  })}</>;
}

// ---- Listening ---------------------------------------------------------------------------------------------------------------

const CLIPS = { groove: "Κύριο μέρος", contrast: "Αλλαγή", return: "Επιστροφή μπάσου" } as const;
const STRIP = 16, WAVE = 76;

function Listening({ track, rested, w, h, listen, space }: { track: Track; rested: boolean; w: number; h: number; listen: Listen; space: boolean }) {
  const id = rested ? track.id : null, duration = track.duration ?? 0, bpm = effectiveBpm(track);
  const dto = useBeatGridDtoState(id), downbeat = useDownbeat(id), read = useTrackStructureState(id), structure = id === null ? undefined : read;
  const grid = useMemo(() => buildBeatGrid(dto ?? null, bpm, null, downbeat.value), [dto, bpm, downbeat.value]);
  const chips = usePartChips(duration > 0 ? structure : undefined, grid, duration);
  const parts = useMemo(() => chips.map(({ start_s, end_s, kind }) => ({ start: start_s / duration, end: end_s / duration, kind })), [chips, duration]);
  const clips = useMemo(() => (downbeat.ready ? trackExcerpts(quantizeGrid(grid, gridBpm(grid, bpm) ?? bpm), structure, duration) : []), [grid, bpm, structure, duration, downbeat.ready]);
  const on = listen.id === track.id, word = on ? "Παύση" : "Ακρόαση", why = track.missing ? "Λείπει το αρχείο" : undefined;
  return <>
    <div className="one-parts absolute inset-x-0 top-0 bg-(--cm-wave-bg)" style={{ height: STRIP, lineHeight: `${STRIP}px` }}>
      <WholeParts chips={chips} duration={duration} w={w} positionLine={false} dense edge="bottom" label="Μέρη του track" onPick={why ? undefined : (_, i) => listen.at(track, chips[i].start_s)} />
    </div>
    <div title={why ?? "Κλικ για ακρόαση από εκεί"} className={cn("absolute inset-x-0 overflow-hidden bg-(--cm-wave-bg) [&_[role=status]]:justify-start [&_[role=status]]:pl-3 [&_[role=status]>span:last-child]:flex-1", !why && "cursor-pointer")} style={{ top: STRIP, height: WAVE }}
      onClick={why ? undefined : e => listen.at(track, (e.clientX - e.currentTarget.getBoundingClientRect().left) / w * duration)}>
      {rested && <TrackWaveform spectral trackId={track.id} sourceRevision={track.modified_time} progress={0} parts={parts.length ? parts : undefined} unsure={chips[0]?.unsure} className="absolute inset-0" />}
      {on && <Heard position={listen.position} duration={duration} width={w} />}
    </div>
    <div className="absolute inset-x-0 flex h-[30px] items-center gap-1 overflow-hidden" style={{ top: h - 30 }}>
      <Word text={word} on={on} keys={space ? "Space" : undefined} disabled={!!why} why={why} onClick={() => listen.toggle(track)} className="enabled:text-cm-text">{word}</Word>
      {!why && (w > 420 ? clips : clips.slice(0, 1)).map(({ kind, start }) => {
        const time = formatClock(start);
        return <Word key={kind} small text={`${CLIPS[kind]} ${time}`} onClick={() => listen.at(track, start)}><span className="flex gap-1.5"><Fit text={CLIPS[kind]} /><Fit text={time} className="font-mono text-cm-faint" /></span></Word>;
      })}
    </div>
  </>;
}

// ---- Ratings: every press writes as a key does, with «Αναίρεση» --------------------------------------------------------------

const SCALES: { scale: BandScale; name: string; keys: string }[] = [
  { scale: "energy", name: "Ενέργεια", keys: "1–5" }, { scale: "darkness", name: "Σκοτεινότητα", keys: "⇧1–5" }, { scale: "melody", name: "Μελωδία", keys: "6–8" },
];

/** `keys`: what stands before each key now, null where none is written. */
interface Rates { track: Track; x: number; w: number; h: number; keys: string | null }

function Meters({ track, rested, x, w, h, tight, keys: alt }: Rates & { rested: boolean; tight: boolean }) {
  const [asks] = usePref("ratingHints");
  const hints = useRatingHints(rested ? track.id : null, asks)?.hints;
  // The one in the middle may have a name on two lines.
  const gap = tight ? Math.floor((h - 4 - 3 * 34) / 2) : Math.floor((h - 118) / 2), tops = tight ? [0, 34 + gap, 2 * (34 + gap)] : [0, 37 + gap, 81 + 2 * gap];
  return <>{SCALES.map(({ scale, name, keys }, i) => {
    const value = track[scale], lit = bandOf(scale, value), hint = lit === null ? hints?.[scale] : undefined;
    const write = (band: number | null) => rateRows(bandAction(scale, band), [track]);
    const meter = { scale, label: name, value, hint, onChange: write };
    const caps = alt !== null && <KeyHint combo={alt + keys} />;
    return (
      <div key={scale} className="absolute" style={at(x, 8 + tops[i], w)}>
        {tight ? <>
          <div className="flex h-[26px] items-center gap-2 text-xs">
            <Fit text={name} className="leading-4" /><span className="min-w-0 flex-1 truncate leading-4 text-cm-muted">{lit !== null && BANDS[scale][lit - 1].name}</span>{caps}
          </div>
          <BandMeter {...meter} nativeTitle className="w-full" />
        </> : <>
          <Fit text={name} className="absolute top-0 left-0 text-xs leading-4" />
          <div className="absolute top-[19px] left-0 flex h-[18px]">{caps}</div>
          <BandMeter {...meter} layout="labelled" className="absolute top-0 right-0 left-[102px] [&_button>span+span]:leading-[14px]" />
        </>}
      </div>
    );
  })}</>;
}

/** Four beside each other on whole pixels, wide as their words ask. */
function shares(w: number, weights: readonly number[]): number[] {
  const room = w - 6 * (weights.length - 1), sum = weights.reduce((a, b) => a + b, 0);
  const widths = weights.map(weight => Math.floor(room * weight / sum));
  widths[widths.length - 1] += room - widths.reduce((a, b) => a + b, 0);
  return widths;
}
const PICK = "flex h-[34px] cursor-pointer items-center justify-between gap-1 overflow-hidden rounded-md border px-2 text-xs leading-4 outline-none hover:bg-cm-panel-2 focus-visible:ring-2 focus-visible:ring-(--cm-focus)";
interface Pick { id: string; name: string; key: string; title: string; lit: boolean; ink: string; action: TagKeyAction }

const STATUSES = [["testing", "T", 86], ["approved", "A", 116], ["weapon", "W", 95], ["avoid", "X", 97]] as const;
const ROLE_KEYS = { opener: "O", bridge: "B", reset: "R", closer: "L" } as const;
const ROLE_WEIGHTS = [101, 97, 92, 104];

function Picks({ track: t, x, w, h, keys: alt }: Rates) {
  const gap = Math.floor((h - 34 * 3) / 2), roles = roleParts(t.set_role);
  const statuses = STATUSES.map(([id, key]): Pick => {
    const lit = t.personal_status === id;
    return { id, key, name: pillLabel(id, "dj"), title: STATUS_MEANING[id], lit, ink: TEXT[STATUS_LOOK[id].tone], action: statusAction(lit ? "unknown" : id) };
  });
  const jobs = ROLE_VALUES.map((id): Pick => {
    const lit = roles.includes(id);
    return { id, key: ROLE_KEYS[id], name: capFirst(ROLE_LABEL[id]), title: ROLE_MEANING[id], lit, ink: TEXT[ROLE_LOOK[id].tone], action: roleAction(lit ? null : id) };
  });
  const line = (name: string, picks: Pick[], weights: readonly number[], y: number): ReactNode => {
    const widths = shares(w, weights);
    return (
      <div role="group" aria-label={name} className="absolute flex gap-1.5" style={at(x, y, w)}>
        {picks.map((pick, i) => (
          <button key={pick.id} type="button" aria-pressed={pick.lit} title={pick.title} data-local-space onClick={() => rateRows(pick.action, [t])} style={{ width: widths[i] }}
            className={cn(PICK, "shrink-0", pick.lit ? `border-current bg-(--cm-selected) ${pick.ink}` : "border-(--cm-border-hi) bg-(--cm-slot) text-cm-text")}>
            <span className="min-w-0 flex-1 truncate text-left">{pick.name}</span>{alt !== null && <Fit text={alt + pick.key} className="font-mono text-2xs text-cm-faint" />}
          </button>
        ))}
      </div>
    );
  };
  const sub = t.psy_substyle, given = t.artist_substyle;
  const write = (value: string | null) => rateRows({ patch: { psy_substyle: value }, label: value ? `υποείδος ${valueLabel(value)}` : "υποείδος χωρίς τιμή", optimistic: false }, [t]);
  return <>
    {line("Κατάσταση", statuses, STATUSES.map(([, , weight]) => weight), 8)}
    {line("Ρόλος στο set", jobs, ROLE_WEIGHTS, 42 + gap)}
    <div className="absolute flex items-center gap-2" style={at(x, 76 + 2 * gap, w)}>
      <WordMenu back={activePane} entries={() => [
        ...Object.keys(SUBSTYLE_ICON).map(key => ({ type: "radio" as const, label: valueLabel(key), icon: SUBSTYLE_ICON[key], checked: sub === key, onSelect: () => write(key) })),
        ...(sub ? [{ type: "separator" as const }, { type: "item" as const, label: "Χωρίς υποείδος", onSelect: () => write(null) }] : []),
      ]}>
        <button type="button" aria-label={`Υποείδος: ${sub ? valueLabel(sub) : "χωρίς τιμή"}`} className={cn(PICK, "min-w-0 flex-1 border-(--cm-border-hi) bg-(--cm-slot) px-2.5", sub ? "text-cm-text" : "text-cm-faint")}>
          <span className="min-w-0 flex-1 truncate text-left">{sub ? valueLabel(sub) : given ? `Υποείδος · ${valueLabel(given)} από τον καλλιτέχνη` : "Υποείδος"}</span><Fit text="▾" className="text-xs text-cm-faint" />
        </button>
      </WordMenu>
      <Fit text="Επόμενο" className="text-xs leading-4 text-cm-faint" /><KeyHint combo="J" />
    </div>
  </>;
}
