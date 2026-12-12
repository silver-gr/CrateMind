import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { StudioProps } from "../studio";
import type { Track } from "../../src/lib/types";
import { Button } from "../../src/components/ui/button";
import { Artwork } from "../../src/components/ui/Artwork";
import { KeyBadge } from "../../src/components/ui/KeyBadge";
import { BandMeter, meterCaption } from "../../src/components/ui/BandMeter";
import { bandValue, ROLE_VALUES, ROLE_LABEL } from "../../src/lib/tasteProfile";
import { statusLabel, statusValues } from "../../src/lib/labels";
import { ChoiceSwitch } from "../../src/components/ui/ChoiceSwitch";
import { SpectralOverview } from "../../src/components/ui/SpectralOverview";
import { Input } from "../../src/components/ui/input";
import { cn } from "../../src/lib/cn";
import { spectrum, cuesFor } from "../fixtures";
import {
  Play,
  Pause,
  Plus,
  Check,
  ChevronUp,
  ChevronDown,
  ArrowRight,
  Headphones,
  AudioWaveform,
  Shuffle,
  Save,
  SkipForward,
  CheckCircle2,
  CircleAlert,
  Usb,
  Star,
  Monitor,
  StopSquare,
  Download,
  X,
  Repeat,
  SlidersHorizontal,
  Flag,
  Music2,
} from "../../src/lib/icons";

type TransitionDraft = { bars: string; method: string; note: string; position: number };
const transitionMemory = new Map<string, TransitionDraft>();
const pairKey = (a: Track, b: Track) => `${a.id}:${b.id}`;
const panel = "rounded-xl border border-cm-border bg-cm-panel";
const field = "rounded-md border border-cm-border bg-(--cm-well) px-2 py-1.5 text-sm";
const deltaBpm = (a: Track, b: Track) =>
  a.bpm == null || b.bpm == null ? "—" : String(Math.round(Math.abs(a.bpm - b.bpm) * 10) / 10);
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
function Section({
  title,
  aside,
  children,
  className,
}: {
  title?: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn(panel, className)}>
      {title && (
        <div className="flex min-h-11 items-center justify-between gap-3 border-b border-cm-border px-4 py-2">
          <h2 className="text-sm font-semibold">{title}</h2>
          {aside}
        </div>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}
function Note({ children }: { children: ReactNode }) {
  return (
    <div role="status" className="flex min-h-7 items-center gap-2 text-xs text-cm-cyan">
      <CheckCircle2 className="size-3.5 shrink-0" />
      {children}
    </div>
  );
}
function Facts({ t }: { t: Track }) {
  return (
    <div className="flex items-center gap-2 text-xs text-cm-muted">
      <span className="font-mono">{t.bpm ?? "—"} BPM</span>
      <KeyBadge keyText={t.key_text} />
      <span>{t.duration == null ? "—" : clock(t.duration)}</span>
      <span>{t.psy_substyle}</span>
    </div>
  );
}
function TrackName({ t, big = false }: { t: Track; big?: boolean }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <Artwork seed={t.id} size={big ? 68 : 34} className={cn("shrink-0 rounded-md", big ? "size-[68px]" : "size-[34px]")} />
      <div className="min-w-0">
        <div className={cn("truncate font-medium", big ? "text-lg" : "text-ui")}>{t.title || t.file_name || "Χωρίς τίτλο"}</div>
        <div className="truncate text-xs text-cm-muted">{t.artist || "Χωρίς καλλιτέχνη"}</div>
        {big && (
          <div className="mt-2">
            <Facts t={t} />
          </div>
        )}
      </div>
    </div>
  );
}
function Wave({
  track,
  value,
  onChange,
  height = "h-24",
  tone = "cyan",
}: {
  track: Track;
  value: number;
  onChange: (seconds: number) => void;
  height?: string;
  tone?: "cyan" | "violet";
}) {
  const data = useMemo(() => spectrum(track), [track]);
  const duration = track.duration ?? 400;
  return (
    <div className={cn("relative overflow-hidden rounded-lg bg-(--cm-well)", height)}>
      <SpectralOverview data={data} className="absolute inset-0" />
      <div
        className={cn("pointer-events-none absolute inset-y-0 w-0.5", tone === "cyan" ? "bg-cm-cyan" : "bg-cm-violet")}
        style={{ left: `${(value / duration) * 100}%` }}
      />
      {[0.09, 0.43, 0.56, 0.9].map((x, i) => (
        <span
          key={x}
          className="pointer-events-none absolute top-0 rounded-b bg-cm-panel-2 px-1 text-2xs text-cm-muted"
          style={{ left: `${x * 100}%` }}
        >
          {i + 1}
        </span>
      ))}
      <input
        type="range"
        min={0}
        max={duration}
        value={value}
        onChange={(e) => onChange(+e.target.value)}
        aria-label={`Θέση στο ${track.title}`}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0 focus-visible:opacity-70"
      />
    </div>
  );
}
function TrackRows({
  tracks,
  selected,
  onPick,
  action,
}: {
  tracks: Track[];
  selected?: number;
  onPick: (t: Track) => void;
  action?: (t: Track) => ReactNode;
}) {
  return (
    <div className="divide-y divide-cm-border">
      {tracks.map((t, i) => (
        <div
          key={t.id}
          className={cn(
            "flex min-h-14 items-center gap-3 px-3 py-2",
            t.id === selected && "border-l-2 border-l-cm-cyan bg-cm-cyan/10",
          )}
        >
          <span className="w-4 text-2xs text-cm-faint">{i + 1}</span>
          <button
            className="min-w-0 flex-1 text-left focus-visible:outline-2 focus-visible:outline-cm-cyan"
            onClick={() => onPick(t)}
            aria-pressed={t.id === selected}
          >
            <TrackName t={t} />
          </button>
          <div className="hidden items-center gap-2 text-xs text-cm-muted @min-[800px]:flex">
            <span>{t.bpm ?? "—"}</span>
            <KeyBadge keyText={t.key_text} />
          </div>
          {action?.(t)}
        </div>
      ))}
    </div>
  );
}
function Tagging(p: StudioProps) {
  const t = p.selected;
  const [values, setValues] = useState<
    Record<
      number,
      { energy: number | null; darkness: number | null; melody: number | null; status: string; role: string; note: string }
    >
  >({});
  const [saved, setSaved] = useState<number[]>([]);
  const v = values[t.id] ?? {
    energy: t.energy ?? null,
    darkness: t.darkness ?? null,
    melody: t.melody ?? null,
    status: t.personal_status ?? "unknown",
    role: (ROLE_VALUES as readonly string[]).includes(t.set_role ?? "") ? t.set_role! : "",
    note: t.comment ?? "",
  };
  const change = (patch: Partial<typeof v>) => setValues((prev) => ({ ...prev, [t.id]: { ...v, ...patch } }));
  const [queue, setQueue] = useState("all");
  const filtered =
    queue === "new"
      ? p.tracks.filter((x) => !saved.includes(x.id) && x.personal_status === "unknown")
      : p.tracks.filter((x) => !saved.includes(x.id));
  const save = () => {
    p.update({
      ...t,
      energy: v.energy,
      darkness: v.darkness,
      melody: v.melody,
      personal_status: v.status,
      set_role: v.role,
      comment: v.note,
    });
    setSaved((prev) => (prev.includes(t.id) ? prev : [...prev, t.id]));
    const next = filtered.find((x) => x.id !== t.id);
    if (next) p.select(next);
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <ChoiceSwitch
          ariaLabel="Ουρά χαρακτηρισμού"
          value={queue}
          onChange={(value) => {
            setQueue(value);
            const first = p.tracks.find(
              (track) => !saved.includes(track.id) && (value !== "new" || track.personal_status === "unknown"),
            );
            if (first) p.select(first);
          }}
          options={[
            { value: "all", label: "Όλη η επιλογή" },
            { value: "new", label: "Χωρίς αξιολόγηση" },
          ]}
        />
        <span className="text-xs text-cm-muted">
          {saved.length} χαρακτηρισμένα · {filtered.length} απομένουν
        </span>
      </div>
      <div className="grid grid-cols-[minmax(210px,.8fr)_minmax(0,1.6fr)] gap-4">
        <Section title="Ουρά ακρόασης" className="self-start">
          <div className="-mx-4 -my-4 max-h-[480px] overflow-auto">
            <TrackRows tracks={filtered} selected={t.id} onPick={p.select} />
            {filtered.length === 0 && <p className="p-6 text-sm text-cm-muted">Η ουρά ολοκληρώθηκε. Διάλεξε άλλη επιλογή.</p>}
          </div>
        </Section>
        <Section
          title="Άκουσε · αποφάσισε · συνέχισε"
          className="self-start max-h-[calc(100dvh-220px)] overflow-y-auto overscroll-contain [&>div:last-child]:p-3"
          aside={
            <Button
              size="xs"
              variant="ghost"
              onClick={() => {
                p.play(t, 0);
              }}
            >
              <Headphones />
              Ακρόαση
            </Button>
          }
        >
          <TrackName t={t} />
          <div className="mt-2">
            <Facts t={t} />
          </div>
          <div className="mt-3">
            <Wave track={t} value={p.current.id === t.id ? p.time : 0} onChange={(seconds) => p.play(t, seconds)} height="h-12" />
          </div>
          <div className="mt-3 space-y-3">
            {(
              [
                ["energy", "Ενέργεια"],
                ["darkness", "Σκοτεινότητα"],
                ["melody", "Μελωδία"],
              ] as const
            ).map(([key, label]) => (
              <div key={key}>
                <div className="mb-2 flex justify-between text-xs">
                  <span>{label}</span>
                  <span className="text-cm-muted">{meterCaption(key, v[key], null)}</span>
                </div>
                <BandMeter
                  scale={key}
                  value={v[key]}
                  label={label}
                  layout="labelled"
                  pillClassName="h-3"
                  onChange={(band) => change({ [key]: band === null ? null : bandValue(key, band) })}
                />
              </div>
            ))}
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3">
            <label className="text-xs text-cm-muted">
              Κατάσταση
              <select
                className={cn(field, "mt-1 block w-full text-cm-text")}
                value={v.status}
                onChange={(e) => change({ status: e.target.value })}
              >
                {!statusValues("dj").includes(v.status as "testing") && (
                  <option value={v.status}>{statusLabel(v.status, "dj")}</option>
                )}
                {statusValues("dj").map((value) => (
                  <option key={value} value={value}>
                    {statusLabel(value, "dj")}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs text-cm-muted">
              Ρόλος στο set
              <select
                className={cn(field, "mt-1 block w-full text-cm-text")}
                value={v.role}
                onChange={(e) => change({ role: e.target.value })}
              >
                <option value="">Χωρίς ειδικό ρόλο</option>
                {ROLE_VALUES.map((value) => (
                  <option value={value} key={value}>
                    {ROLE_LABEL[value]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <Input
            className="mt-3"
            placeholder="Τι να θυμάμαι όταν το ξανακούσω;"
            aria-label="Προσωπική σημείωση"
            value={v.note}
            onChange={(e) => change({ note: e.target.value })}
          />
          <div className="sticky -bottom-5 z-20 -mx-3 mt-3 flex justify-between gap-2 border-t border-cm-border bg-cm-panel px-3 py-3">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                const at = filtered.findIndex((x) => x.id === t.id);
                if (filtered.length) p.select(filtered[(at + 1) % filtered.length]);
              }}
            >
              <SkipForward />
              Παράλειψη
            </Button>
            <Button size="sm" disabled={saved.includes(t.id)} onClick={save}>
              <Check />
              Κράτα & επόμενο
            </Button>
          </div>
          {saved.length > 0 && <Note>Κρατήθηκαν {saved.length} αξιολογήσεις στο δείγμα.</Note>}
        </Section>
      </div>
    </div>
  );
}
function Preparation(p: StudioProps) {
  const [time, setTime] = useState(38);
  const [offset, setOffset] = useState(0);
  const inSet = p.setTracks.some((row) => row.id === p.selected.id);
  const queue = inSet ? p.setTracks : [p.selected, ...p.setTracks];
  const kept = p.prepared.filter((id) => queue.some((t) => t.id === id));
  const [tab, setTab] = useState("downbeat");
  const t = p.selected;
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <span className="text-sm text-cm-muted">
          <span className="text-cm-text">
            {p.setTitle}
            {!inSet && " + επιλογή"}
          </span>{" "}
          · {queue.length} tracks
        </span>
        <span className="text-xs text-cm-muted">
          {kept.length} / {queue.length} έτοιμα
        </span>
      </div>
      <div className="grid grid-cols-[minmax(210px,.8fr)_minmax(0,1.6fr)] gap-4">
        <Section title="Σειρά προετοιμασίας">
          <div className="-m-4 max-h-[470px] overflow-auto">
            <TrackRows
              tracks={queue}
              selected={t.id}
              onPick={(track) => {
                p.select(track);
                setTime(38);
                setOffset(0);
                setTab("downbeat");
              }}
              action={(track) =>
                kept.includes(track.id) ? (
                  <CheckCircle2 className="size-4 text-cm-chartreuse" />
                ) : (
                  <span className="text-2xs text-cm-amber">cues</span>
                )
              }
            />
          </div>
        </Section>
        <Section
          title="Έτοιμο για τη μίξη"
          aside={
            <Button size="xs" variant="ghost" onClick={() => p.go("decks")}>
              Στα decks
              <ArrowRight />
            </Button>
          }
        >
          <TrackName t={t} big />
          <div className="my-4">
            <Wave track={t} value={time} onChange={setTime} height="h-28" />
          </div>
          <div className="mb-4 flex items-center justify-between text-xs">
            <span className="font-mono text-cm-cyan">
              {clock(time)} · {t.bpm ?? "—"} BPM
            </span>
            <Button variant="outline" size="xs" onClick={() => p.play(t, time)}>
              <Play />
              Ακρόαση από εδώ
            </Button>
          </div>
          <ChoiceSwitch
            ariaLabel="Βήμα προετοιμασίας"
            value={tab}
            onChange={setTab}
            options={[
              { value: "downbeat", label: "1. Πρώτο μέτρο" },
              { value: "cues", label: "2. Σημεία μίξης" },
            ]}
          />
          <div className="mt-4 min-h-32">
            {tab === "downbeat" ? (
              <>
                <div
                  className="flex h-14 items-end gap-1 rounded-lg bg-(--cm-well) p-2"
                  aria-label={`Μετατόπιση πρώτου μέτρου ${offset} beats`}
                >
                  {Array.from({ length: 32 }, (_, i) => (
                    <div
                      className={cn(
                        "flex-1 rounded-t-sm",
                        (i + offset + 32) % 4 === 0 ? "h-full bg-cm-cyan/65" : "h-1/2 bg-cm-muted/25",
                      )}
                      key={i}
                    />
                  ))}
                </div>
                <div className="mt-3 flex items-center justify-between">
                  <span className="text-xs text-cm-muted">Το πρώτο χτύπημα είναι στο 1;</span>
                  <div className="flex gap-2">
                    <Button variant="outline" size="xs" onClick={() => setOffset(offset - 1)}>
                      −1 beat
                    </Button>
                    <Button variant="outline" size="xs" onClick={() => setOffset(offset + 1)}>
                      +1 beat
                    </Button>
                  </div>
                </div>
                <p className="mt-2 text-2xs text-cm-faint">Η διόρθωση ανήκει στο CrateMind. Μετατόπιση: {offset} beats.</p>
              </>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                {cuesFor(t).map((cue) => (
                  <button
                    key={cue.id}
                    onClick={() => setTime(cue.position_ms / 1000)}
                    className="rounded-lg border border-cm-border bg-(--cm-well) px-3 py-3 text-left focus-visible:outline-2 focus-visible:outline-cm-cyan"
                  >
                    <span className="text-xs text-cm-muted">Pad {cue.id}</span>
                    <span className="mt-1 block text-sm">
                      {cue.label}
                      <span className="float-right font-mono text-xs text-cm-cyan">{clock(cue.position_ms / 1000)}</span>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="mt-4 flex justify-between">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                const i = queue.findIndex((x) => x.id === t.id);
                p.select(queue[(i + 1) % queue.length]);
                setTab("downbeat");
                setTime(38);
                setOffset(0);
                setTab("downbeat");
              }}
            >
              Παράλειψη
            </Button>
            <Button
              size="sm"
              onClick={() => {
                if (tab === "cues" && !kept.includes(t.id)) p.markReady(t.id);
                if (tab === "downbeat") setTab("cues");
                else {
                  const i = queue.findIndex((x) => x.id === t.id);
                  p.select(queue[(i + 1) % queue.length]);
                  setTab("downbeat");
                  setTime(38);
                  setOffset(0);
                }
              }}
            >
              <Check />
              {tab === "downbeat" ? "Σωστό · στα cues" : "Κράτα cues & επόμενο"}
            </Button>
          </div>
          {kept.length > 0 && <Note>{kept.length} tracks ελέγχθηκαν στο δείγμα.</Note>}
        </Section>
      </div>
    </div>
  );
}
function EnergyCurve({ tracks }: { tracks: Track[] }) {
  const width = 620,
    h = 104;
  const points = tracks
    .map((t, i) =>
      t.energy == null ? null : `${24 + (i * (width - 48)) / Math.max(1, tracks.length - 1)},${h - 12 - t.energy * 8}`,
    )
    .filter(Boolean)
    .join(" ");
  return (
    <svg
      viewBox={`0 0 ${width} ${h}`}
      className="h-28 w-full"
      role="img"
      aria-label="Καμπύλη ενέργειας των tracks με τη σειρά του set"
    >
      {[2, 5, 8].map((n) => (
        <g key={n}>
          <line x1="20" x2={width - 8} y1={h - 12 - n * 8} y2={h - 12 - n * 8} stroke="var(--cm-border)" />
          <text x="0" y={h - 9 - n * 8} fontSize="10" fill="var(--cm-muted)">
            {n}
          </text>
        </g>
      ))}
      <polyline points={points} fill="none" stroke="var(--cm-chartreuse)" strokeWidth="2" />
      {tracks.map((t, i) =>
        t.energy == null ? null : (
          <circle
            key={t.id}
            cx={24 + (i * (width - 48)) / Math.max(1, tracks.length - 1)}
            cy={h - 12 - (t.energy ?? 0) * 8}
            r="4"
            fill="var(--cm-panel)"
            stroke="var(--cm-chartreuse)"
            strokeWidth="2"
          />
        ),
      )}
    </svg>
  );
}
function Sets(p: StudioProps) {
  const [notice, setNotice] = useState("");
  const title = p.setTitle;
  const list = p.setTracks;
  const last = list[list.length - 1];
  const candidates = p.tracks
    .filter((t) => !list.some((x) => x.id === t.id))
    .sort((a, b) => {
      const score = (t: Track) =>
        (t.bpm == null || last?.bpm == null ? 30 : Math.abs(t.bpm - last.bpm)) +
        (t.energy == null || last?.energy == null ? 5 : Math.abs(t.energy - last.energy) * 2);
      return score(a) - score(b);
    })
    .slice(0, 5);
  const move = (at: number, step: number) => {
    const xs = [...list];
    [xs[at], xs[at + step]] = [xs[at + step], xs[at]];
    p.arrange(xs);
    setNotice("Η σειρά και η καμπύλη ενημερώθηκαν.");
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Input
            aria-label="Όνομα set"
            className="max-w-56 font-medium"
            value={title}
            onChange={(e) => p.renameSet(e.target.value)}
          />
          <span className="text-xs text-cm-muted">
            {list.length} tracks · {clock(list.reduce((sum, t) => sum + (t.duration ?? 0), 0))}
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => p.go("order")}>
            Σειρά
          </Button>
          <Button variant="outline" size="sm" onClick={() => p.go("autoset")}>
            Αυτόματο set
          </Button>
          <Button variant="outline" size="sm" onClick={() => p.go("automix")}>
            <Shuffle />
            Automix
          </Button>
          <Button size="sm" onClick={() => p.go("gig")}>
            <Usb />
            Έτοιμο για gig
          </Button>
        </div>
      </div>
      <div className="grid grid-cols-[minmax(0,1.7fr)_minmax(230px,1fr)] gap-4">
        <div className="space-y-4">
          <Section title="Η διαδρομή του set" aside={<span className="text-xs text-cm-muted">Ενέργεια 1–10</span>}>
            <EnergyCurve tracks={list} />
            <div className="flex justify-between text-xs text-cm-faint">
              <span>Είσοδος</span>
              <span>Χτίσιμο</span>
              <span>Κορύφωση</span>
              <span>Κλείσιμο</span>
            </div>
          </Section>
          <div className={cn(panel, "overflow-hidden")}>
            {list.map((t, i) => (
              <div key={t.id}>
                {i > 0 && (
                  <button
                    className="flex w-full items-center justify-center gap-2 border-y border-cm-border bg-(--cm-well) py-1 text-2xs text-cm-muted hover:text-cm-cyan"
                    onClick={() => {
                      p.select(t);
                      p.go("transition");
                    }}
                  >
                    <AudioWaveform className="size-3" />
                    Μετάβαση · Δ {deltaBpm(t, list[i - 1])} BPM · {transitionMemory.get(pairKey(list[i - 1], t))?.bars ?? "32"}{" "}
                    μέτρα · επεξεργασία
                    <ArrowRight className="size-3" />
                  </button>
                )}
                <div
                  className={cn(
                    "flex items-center gap-2 px-3 py-3",
                    p.selected.id === t.id && "border-l-2 border-l-cm-cyan bg-cm-cyan/10",
                  )}
                >
                  <span className="w-5 text-xs text-cm-faint">{i + 1}</span>
                  <button className="min-w-0 flex-1 text-left" onClick={() => p.select(t)}>
                    <TrackName t={t} />
                  </button>
                  <KeyBadge keyText={t.key_text} />
                  <span className="font-mono text-xs text-cm-muted">{t.bpm}</span>
                  <div className="flex flex-col">
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label={`Πάνω: ${t.title}`}
                      disabled={i === 0}
                      onClick={() => move(i, -1)}
                    >
                      <ChevronUp />
                    </Button>
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label={`Κάτω: ${t.title}`}
                      disabled={i === list.length - 1}
                      onClick={() => move(i, 1)}
                    >
                      <ChevronDown />
                    </Button>
                  </div>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={`Αφαίρεση από το set: ${t.title}`}
                    onClick={() => {
                      p.arrange(list.filter((x) => x.id !== t.id));
                      setNotice("Το track αφαιρέθηκε μόνο από αυτό το set.");
                    }}
                  >
                    <X />
                  </Button>
                </div>
              </div>
            ))}
            {list.length === 0 && <p className="p-6 text-sm text-cm-muted">Πρόσθεσε το πρώτο track από τις προτάσεις.</p>}
          </div>
          {notice && <Note>{notice}</Note>}
        </div>
        <Section title="Τι ταιριάζει μετά;" aside={<span className="text-2xs text-cm-cyan">Από τη συλλογή</span>}>
          <p className="mb-3 text-xs text-cm-muted">
            Δείγματα ταξινομημένα με βάση την απόσταση BPM και ενέργειας από το τελευταίο track.
          </p>
          <TrackRows
            tracks={candidates}
            selected={p.selected.id}
            onPick={p.select}
            action={(t) => (
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={`Προσθήκη στο set: ${t.title}`}
                onClick={() => {
                  p.add(t);
                  setNotice(`Προστέθηκε: ${t.title}`);
                }}
              >
                <Plus />
              </Button>
            )}
          />
          <Button className="mt-4 w-full" variant="outline" size="sm" onClick={() => p.browse("status:approved")}>
            Όλα τα εγκεκριμένα
            <ArrowRight />
          </Button>
          <div className="mt-5 border-t border-cm-border pt-4">
            <p className="mb-2 text-xs text-cm-muted">Επόμενο βήμα</p>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                if (list[0]) p.select(list[0]);
                p.go("prep");
              }}
            >
              <Flag />
              Έλεγχος downbeat & cues
            </Button>
          </div>
        </Section>
      </div>
    </div>
  );
}
function Transition(p: StudioProps) {
  if (p.setTracks.length < 2)
    return (
      <Section title="Χρειάζονται δύο κομμάτια">
        <Button onClick={() => p.go("sets")}>Προσθήκη στο set</Button>
      </Section>
    );
  return <PairEditor {...p} />;
}
function PairEditor(p: StudioProps) {
  const at = p.setTracks.findIndex((t) => t.id === p.selected.id);
  const a = at > 0 ? p.setTracks[at - 1] : p.setTracks[0];
  const b = at > 0 ? p.setTracks[at] : p.setTracks[1];
  const stored = transitionMemory.get(pairKey(a, b));
  const [bars, setBars] = useState(stored?.bars ?? "32");
  const [method, setMethod] = useState(stored?.method ?? "blend");
  const [saved, setSaved] = useState(false);
  const [note, setNote] = useState(stored?.note ?? "Άφησε το break να αναπνεύσει. Αλλαγή μπάσου στο πρώτο χτύπημα.");
  const [position, setPosition] = useState(stored?.position ?? 0);
  const [aTime, setATime] = useState<number | null>(null);
  const [bTime, setBTime] = useState<number | null>(null);
  const overlap = a.bpm == null ? 0 : (+bars * 4 * 60) / a.bpm;
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="text-sm text-cm-muted">
          {p.setTitle} <span className="mx-2">/</span> Μετάβαση {at > 0 ? at : 1} → {at > 0 ? at + 1 : 2}
        </div>
        <Button size="sm" variant="ghost" onClick={() => p.go("sets")}>
          Πίσω στο set
          <ArrowRight />
        </Button>
      </div>
      <Section
        title="Σχεδίασε την αλλαγή"
        aside={
          <span className="text-xs text-cm-cyan">
            {bars} μέτρα · {a.bpm == null ? "—" : Math.round((+bars * 4 * 60) / a.bpm)} δευτ.
          </span>
        }
      >
        <div className="grid grid-cols-2 gap-6">
          <TrackName t={a} />
          <TrackName t={b} />
        </div>
        <div className="mt-5 grid grid-cols-[70px_minmax(0,1fr)] items-center gap-3">
          <span className="font-mono text-xs text-cm-cyan">A · έξοδος</span>
          <Wave
            track={a}
            value={aTime ?? Math.max(0, (a.duration ?? 0) - overlap + position)}
            onChange={(seconds) => {
              setATime(seconds);
              p.play(a, seconds);
            }}
            height="h-20"
          />
          <span className="font-mono text-xs text-cm-violet">B · είσοδος</span>
          <div className="ml-[15%]">
            <Wave
              track={b}
              value={bTime ?? Math.max(0, overlap + position)}
              onChange={(seconds) => {
                setBTime(seconds);
                p.play(b, seconds);
              }}
              height="h-20"
              tone="violet"
            />
          </div>
        </div>
        <div className="mt-4 grid grid-cols-[70px_minmax(0,1fr)] items-center gap-3">
          <span className="text-2xs text-cm-faint">Επικάλυψη</span>
          <div className="relative h-12 rounded-lg bg-(--cm-well)">
            <svg className="h-full w-full" viewBox="0 0 640 48" preserveAspectRatio="none" aria-hidden>
              <path
                d={method === "cut" ? "M0 5H320V44H640" : "M0 5H150L480 44H640"}
                fill="none"
                stroke="var(--cm-cyan)"
                strokeWidth="2"
              />
              <path
                d={method === "cut" ? "M0 44H320V5H640" : "M0 44H150L480 5H640"}
                fill="none"
                stroke="var(--cm-violet)"
                strokeWidth="2"
              />
            </svg>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <ChoiceSwitch
            ariaLabel="Διάρκεια μίξης σε μέτρα"
            value={bars}
            onChange={setBars}
            options={["16", "32", "64"].map((value) => ({ value, label: `${value} μέτρα` }))}
          />
          <ChoiceSwitch
            ariaLabel="Τρόπος μετάβασης"
            value={method}
            onChange={setMethod}
            options={[
              { value: "blend", label: "Σταδιακή μίξη" },
              { value: "cut", label: "Cut" },
            ]}
          />
        </div>
      </Section>
      <div className="grid grid-cols-2 gap-4">
        <Section title="Έλεγχος ζευγαριού">
          <div className="space-y-3 text-sm">
            <div className="flex justify-between">
              <span className="text-cm-muted">Tempo</span>
              <span>
                {" "}
                {a.bpm ?? "—"} → {b.bpm ?? "—"} <span className="text-cm-cyan">· Δ {deltaBpm(a, b)} BPM</span>
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-cm-muted">Τονικότητα</span>
              <span className="flex gap-2">
                <KeyBadge keyText={a.key_text} />
                <ArrowRight className="size-4" />
                <KeyBadge keyText={b.key_text} />
              </span>
            </div>
            <div className="flex items-center gap-2 text-xs text-cm-amber">
              <Headphones className="size-4" />
              Έλεγξε τις μελωδίες με ακρόαση.
            </div>
            <label className="block text-xs text-cm-muted">
              Μετατόπιση εισόδου: {position} δευτ.
              <input
                className="mt-2 w-full accent-cm-cyan"
                type="range"
                min={-16}
                max={16}
                value={position}
                onChange={(e) => setPosition(+e.target.value)}
              />
            </label>
          </div>
        </Section>
        <Section title="Μνήμη μετάβασης">
          <textarea
            aria-label="Σημείωση μετάβασης"
            value={note}
            onChange={(e) => {
              setNote(e.target.value);
              setSaved(false);
            }}
            className={cn(field, "h-20 w-full resize-none")}
          />
          <div className="mt-3 flex flex-wrap justify-between gap-2">
            <Button size="sm" variant="outline" onClick={() => p.go("decks")}>
              <Headphones />
              Δοκιμή στα decks
            </Button>
            <Button
              size="sm"
              onClick={() => {
                transitionMemory.set(pairKey(a, b), { bars, method, note, position });
                setSaved(true);
              }}
            >
              <Save />
              Κράτα τη μετάβαση
            </Button>
          </div>
          {saved && <Note>Η μετάβαση κρατήθηκε στο δείγμα.</Note>}
        </Section>
      </div>
    </div>
  );
}
function Deck(p: StudioProps & { track: Track; side: "A" | "B"; other: Track }) {
  const { track: t, side } = p;
  const [time, setTime] = useState(side === "A" ? p.time : 38);
  const [bActive, setBActive] = useState(false);
  const active = side === "A" ? p.playing : bActive;
  const [loop, setLoop] = useState(false);
  const [loopStart, setLoopStart] = useState(0);
  const [tempo, setTempo] = useState(t.bpm ?? 0);
  const [cue, setCue] = useState(false);
  const color = side === "A" ? "text-cm-cyan" : "text-cm-violet";
  useEffect(() => {
    setTempo(t.bpm ?? 0);
    if (side === "B") setTime(38);
  }, [t.id, t.bpm, side]);
  const shownTime = side === "A" ? p.time : time;
  useEffect(() => {
    if (!active || !loop || !t.bpm || shownTime < loopStart + (8 * 60) / tempo) return;
    if (side === "A") p.seek(loopStart);
    else setTime(loopStart);
  }, [active, loop, loopStart, p.seek, shownTime, side, t.bpm, tempo]);
  useEffect(() => {
    if (!active || side === "A") return;
    const timer = window.setInterval(() => setTime((v) => (v + 1 >= (t.duration ?? 400) ? 0 : v + 1)), 1000);
    return () => clearInterval(timer);
  }, [active, t.duration, side]);
  const toggleDeck = () => {
    if (side === "A") {
      if (p.playing) p.toggle();
      else p.play(t, shownTime);
    } else setBActive((v) => !v);
  };
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        (event.target as Element).closest("input,textarea,select,[contenteditable=true]")
      )
        return;
      if (event.code === (side === "A" ? "KeyQ" : "KeyW")) {
        event.preventDefault();
        toggleDeck();
      }
      if (event.code === (side === "A" ? "Digit1" : "Digit2")) {
        event.preventDefault();
        const seconds = cuesFor(t)[0].position_ms / 1000;
        if (side === "A") p.seek(seconds);
        else setTime(seconds);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  return (
    <section className={cn(panel, "min-w-0 overflow-hidden")}>
      <div className={cn("flex items-center justify-between border-b border-cm-border px-4 py-2", color)}>
        <span className="font-mono text-sm font-semibold">DECK {side}</span>
        <span className="text-xs">{active ? "Αναπαραγωγή" : "Σε παύση"} · δείγμα</span>
      </div>
      <div className="p-4">
        <TrackName t={t} />
        <div className="my-3 flex items-end justify-between">
          <label className={cn("font-mono text-3xl font-semibold", color)}>
            {t.bpm == null ? "—" : tempo.toFixed(1)}
            <span className="ml-1 text-xs font-normal text-cm-muted">BPM</span>
          </label>
          <div className="text-right font-mono">
            <div className="text-lg">−{clock((t.duration ?? 400) - shownTime)}</div>
            <span className="text-2xs text-cm-muted">
              {clock(shownTime)} / {clock(t.duration ?? 400)}
            </span>
          </div>
        </div>
        <Wave
          track={t}
          value={shownTime}
          onChange={(seconds) => {
            setTime(seconds);
            if (side === "A") p.seek(seconds);
          }}
          height="h-20"
          tone={side === "A" ? "cyan" : "violet"}
        />
        <div className="mt-3 flex items-center justify-between">
          <KeyBadge keyText={t.key_text} />
          <span className="text-2xs text-cm-muted">Φράση 09 · 3 / 4</span>
          <Button
            variant="outline"
            size="xs"
            disabled={p.other.bpm == null || t.bpm == null}
            onClick={() => setTempo(p.other.bpm ?? tempo)}
          >
            Sync {p.other.bpm ?? "—"}
          </Button>
        </div>
        <label className="mt-3 flex items-center gap-3 text-xs text-cm-muted">
          Tempo
          <input
            aria-label={`Tempo deck ${side}`}
            type="range"
            disabled={t.bpm == null}
            min={(t.bpm ?? 0) - 8}
            max={(t.bpm ?? 0) + 8}
            step="0.1"
            value={tempo}
            onChange={(e) => setTempo(+e.target.value)}
            className="w-full accent-cm-cyan"
          />
          <span className="w-10 font-mono">
            {t.bpm == null ? "—" : `${tempo >= t.bpm ? "+" : ""}${(tempo - t.bpm).toFixed(1)}`}
          </span>
        </label>
        <div className="mt-3 grid grid-cols-4 gap-1.5">
          {cuesFor(t).map((c) => (
            <button
              key={c.id}
              onClick={() => {
                setTime(c.position_ms / 1000);
                if (side === "A") p.seek(c.position_ms / 1000);
              }}
              className="rounded-md border border-cm-border bg-(--cm-well) p-1.5 text-left focus-visible:outline-2 focus-visible:outline-cm-cyan"
            >
              <span className={cn("text-xs font-semibold", color)}>
                {c.id} <span className="font-normal">{c.label}</span>
              </span>
              <span className="mt-1 block font-mono text-2xs text-cm-muted">{clock(c.position_ms / 1000)}</span>
            </button>
          ))}
        </div>
        <div className="mt-3 flex items-center gap-2">
          <Button variant={cue ? "soft" : "outline"} size="sm" aria-pressed={cue} onClick={() => setCue(!cue)}>
            <Headphones />
            Cue
          </Button>
          <Button
            size="sm"
            className="flex-1"
            variant={active ? "soft" : "default"}
            onClick={() => {
              if (side === "A") {
                if (p.current.id === t.id && p.playing) p.toggle();
                else p.play(t, shownTime);
              } else setBActive(!bActive);
            }}
            aria-label={`${active ? "Παύση" : "Αναπαραγωγή"} deck ${side}`}
          >
            {active ? <Pause /> : <Play />}
            {active ? "Παύση" : "Play"}
            <kbd className="text-2xs opacity-60">{side === "A" ? "Q" : "W"}</kbd>
          </Button>
          <Button
            size="sm"
            variant={loop ? "soft" : "outline"}
            aria-label={`Loop 8 beats deck ${side}`}
            disabled={t.bpm == null}
            aria-pressed={loop}
            onClick={() => {
              setLoopStart(shownTime);
              setLoop(!loop);
            }}
          >
            <Repeat />8
          </Button>
        </div>
      </div>
    </section>
  );
}
function Decks(p: StudioProps) {
  const [b, setB] = useState(p.tracks[1] ?? p.tracks[0]);
  const [cross, setCross] = useState(35);
  const [eq, setEq] = useState<Record<string, number>>({});
  const [notice, setNotice] = useState("");
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-cm-muted">Δύο decks · εσωτερικός μίκτης</span>
        <div className="flex gap-2">
          <Button size="xs" variant="outline" onClick={() => p.go("recording")}>
            <span className="size-1.5 rounded-full bg-cm-rose" />
            Εγγραφή
          </Button>
          <Button size="xs" variant="outline" onClick={() => p.go("visuals")}>
            <Monitor />
            Οπτικά
          </Button>
          <Button size="xs" variant="outline" onClick={() => p.go("automix")}>
            <Shuffle />
            Automix
          </Button>
        </div>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_138px_minmax(0,1fr)] items-start gap-3">
        <Deck {...p} track={p.current} side="A" other={b} />
        <Section title="Μίκτης" className="text-center">
          <div className="grid grid-cols-2 gap-3">
            {["A", "B"].map((side) => (
              <div key={side} className="space-y-4">
                <div className={cn("font-mono text-xs font-semibold", side === "A" ? "text-cm-cyan" : "text-cm-violet")}>
                  {side}
                </div>
                {["Gain", "High", "Mid", "Low"].map((label) => (
                  <label key={label} className="block text-2xs text-cm-muted">
                    {label}
                    <input
                      aria-label={`${label} καναλιού ${side}`}
                      type="range"
                      min={-12}
                      max={12}
                      value={eq[side + label] ?? 0}
                      onChange={(e) => setEq({ ...eq, [side + label]: +e.target.value })}
                      className="mt-1 w-full accent-cm-cyan"
                    />
                    <span className="font-mono">{eq[side + label] ?? 0}</span>
                  </label>
                ))}
                <input
                  aria-label={`Ένταση deck ${side}`}
                  type="range"
                  min={0}
                  max={100}
                  defaultValue={side === "A" ? 82 : 50}
                  className="h-20 w-5 accent-cm-cyan [writing-mode:vertical-lr] [direction:rtl]"
                />
              </div>
            ))}
          </div>
          <label className="mt-5 block text-2xs text-cm-muted">
            Crossfader
            <input
              aria-label="Crossfader A προς B"
              type="range"
              min={0}
              max={100}
              value={cross}
              onChange={(e) => setCross(+e.target.value)}
              className="my-2 w-full accent-cm-cyan"
            />
            <span className="flex justify-between font-mono">
              <span>A {100 - cross}%</span>
              <span>B {cross}%</span>
            </span>
          </label>
        </Section>
        <Deck {...p} track={b} side="B" other={p.current} />
      </div>
      <Section
        title="Επόμενα από το set"
        aside={
          <Button variant="ghost" size="xs" onClick={() => p.go("sets")}>
            Άνοιγμα set
            <ArrowRight />
          </Button>
        }
      >
        <div className="grid grid-cols-3 gap-3">
          {(p.setTracks.length ? p.setTracks : p.tracks)
            .filter((t) => t.id !== p.current.id && t.id !== b.id)
            .slice(0, 3)
            .map((t) => (
              <div key={t.id} className="min-w-0 rounded-lg border border-cm-border p-3">
                <TrackName t={t} />
                <div className="mt-3 flex justify-between">
                  <span className="text-xs text-cm-muted">{t.bpm ?? "—"} BPM</span>
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={() => {
                      setB(t);
                      setNotice(`Deck B: ${t.title} · σε παύση`);
                    }}
                  >
                    Φόρτωση B
                  </Button>
                </div>
              </div>
            ))}
        </div>
        {notice && <Note>{notice}</Note>}
      </Section>
    </div>
  );
}
function Automix(p: StudioProps) {
  const [mode, setMode] = useState("mix");
  const [ordered, setOrdered] = useState(false);
  const [timing, setTiming] = useState(true);
  const [endless, setEndless] = useState(true);
  const [started, setStarted] = useState(false);
  const original = p.setTracks;
  const list = ordered
    ? [...original].sort((a, b) => (a.bpm ?? Number.POSITIVE_INFINITY) - (b.bpm ?? Number.POSITIVE_INFINITY))
    : original;
  return (
    <div className="grid grid-cols-[minmax(260px,1fr)_minmax(0,1.4fr)] gap-4">
      <Section title="Πώς θέλεις να παίξει;">
        <p className="mb-5 text-sm text-cm-muted">
          {p.setTitle} · {list.length} tracks. Δες τη σειρά και τις μεταβάσεις πριν ξεκινήσεις.
        </p>
        <ChoiceSwitch
          ariaLabel="Τρόπος automix"
          value={mode}
          onChange={setMode}
          options={[
            { value: "mix", label: "Αυτόματη μίξη" },
            { value: "play", label: "Απλή αναπαραγωγή" },
          ]}
        />
        <div className="mt-6 space-y-5">
          {[
            { value: ordered, set: setOrdered, label: "Ταίριαξε τη σειρά", help: "Ομαλότερη πορεία με βάση το BPM." },
            { value: endless, set: setEndless, label: "Συνέχεια με προτάσεις", help: "Στο τέλος, νέα tracks από τη συλλογή." },
            ...(mode === "mix"
              ? [
                  {
                    value: timing,
                    set: setTiming,
                    label: "Χρονισμός από τη δομή",
                    help: "Μίξη στα όρια φράσεων και εκτός μεγάλων breaks.",
                  },
                ]
              : []),
          ].map((item) => (
            <label key={item.label} className="flex cursor-pointer items-start gap-3">
              <input
                type="checkbox"
                checked={item.value}
                onChange={(e) => item.set(e.target.checked)}
                className="mt-1 size-4 accent-cm-cyan"
              />
              <span className="text-sm">
                {item.label}
                <span className="mt-1 block text-xs text-cm-muted">{item.help}</span>
              </span>
            </label>
          ))}
        </div>
        <div className="mt-6 rounded-lg border border-cm-border bg-(--cm-well) p-3 text-xs text-cm-muted">
          <span className="mb-1 block font-medium text-cm-text">
            {mode === "mix" ? "Σταδιακή μίξη · 32 μέτρα" : "Κάθε track ως το τέλος"}
          </span>
          {mode === "mix"
            ? "Το automix χρησιμοποιεί και τα δύο decks. Μπορείς να αναλάβεις οποιαδήποτε στιγμή."
            : "Χωρίς επικάλυψη ή αλλαγή tempo."}
        </div>
        <div className="mt-5 flex gap-2">
          <Button variant="outline" onClick={() => p.go("sets")}>
            Πίσω
          </Button>
          <Button
            className="flex-1"
            disabled={list.length === 0}
            onClick={() => {
              p.arrange(list);
              if (started) p.toggle();
              else if (list[0]) p.play(list[0], 0);
              setStarted(!started);
            }}
          >
            <Play />
            {started ? "Παύση automix" : "Έναρξη στο δείγμα"}
          </Button>
        </div>
        {started && <Note>Το δείγμα ξεκίνησε. Η αναπαραγωγή παραμένει αθόρυβη.</Note>}
      </Section>
      <Section
        title="Η σειρά που θα παίξει"
        aside={<span className="text-xs text-cm-cyan">{ordered ? "Με ομαλότερο tempo" : "Όπως είναι στο set"}</span>}
      >
        <EnergyCurve tracks={list} />
        <TrackRows
          tracks={list}
          onPick={p.select}
          selected={p.selected.id}
          action={(t) => <span className="font-mono text-xs text-cm-muted">{t.bpm ?? "—"} BPM</span>}
        />
        <Button className="mt-4 w-full" variant="outline" size="sm" onClick={() => p.go("decks")}>
          Δες τη μίξη στα decks
          <ArrowRight />
        </Button>
      </Section>
    </div>
  );
}
function Gig(p: StudioProps) {
  const fixed = p.prepared.includes(p.setTracks[0]?.id);
  const [exported, setExported] = useState(false);
  const [numbered, setNumbered] = useState(true);
  const [destination, setDestination] = useState("usb");
  const [format, setFormat] = useState("m3u8");
  const tracks = p.setTracks;
  const measured = tracks.filter((t) => t.bpm != null && t.key_text != null).length;
  if (!tracks.length)
    return (
      <Section title="Το set είναι ακόμη άδειο">
        <p className="mb-4 text-sm text-cm-muted">Πρόσθεσε tracks πριν ελέγξεις την ετοιμότητα για το gig.</p>
        <Button size="sm" onClick={() => p.go("sets")}>
          Χτίσε το set
          <ArrowRight />
        </Button>
      </Section>
    );
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <div className="text-base font-semibold">{p.setTitle}</div>
          <div className="mt-1 text-xs text-cm-muted">{tracks.length} tracks · έλεγχος πριν φύγεις</div>
        </div>
        <Button variant="outline" size="sm" onClick={() => p.go("sets")}>
          Πίσω στο set
          <ArrowRight />
        </Button>
      </div>
      <div className="grid grid-cols-[minmax(0,1.4fr)_minmax(260px,1fr)] gap-4">
        <div className="space-y-4">
          <Section
            title="Τι απομένει;"
            aside={
              <span className={cn("text-xs", fixed ? "text-cm-chartreuse" : "text-cm-amber")}>
                {fixed && measured === tracks.length
                  ? "Έτοιμο για εξαγωγή"
                  : `${!fixed && measured !== tracks.length ? "2 εκκρεμότητες" : "1 εκκρεμότητα"}`}
              </span>
            }
          >
            <div className="space-y-4">
              {[
                ["Τοπικά αρχεία", `${tracks.length} / ${tracks.length} προσβάσιμα`, true],
                ["BPM & τονικότητα", `${measured} / ${tracks.length} διαθέσιμα`, measured === tracks.length],
                ["Downbeat & cues", fixed ? "Ελέγχθηκαν στο δείγμα" : "Ένα track χρειάζεται επιβεβαίωση", fixed],
                ["Χώρος προορισμού", "4,2 GB ελεύθερα · χρειάζονται 420 MB", true],
              ].map(([label, detail, ready]) => (
                <div className="flex items-center gap-3" key={String(label)}>
                  {ready ? (
                    <CheckCircle2 className="size-5 shrink-0 text-cm-chartreuse" />
                  ) : (
                    <CircleAlert className="size-5 shrink-0 text-cm-amber" />
                  )}
                  <div className="flex-1">
                    <div className="text-sm">{label}</div>
                    <div className="mt-0.5 text-xs text-cm-muted">{detail}</div>
                  </div>
                  {!ready && (
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => {
                        if (label === "BPM & τονικότητα") p.go("analysis");
                        else {
                          p.select(tracks[0]);
                          p.go("prep");
                        }
                      }}
                    >
                      Έλεγχος
                    </Button>
                  )}
                </div>
              ))}
            </div>
          </Section>
          {!fixed && (
            <Section title="Χρειάζεται προσοχή">
              <TrackName t={tracks[0]} />
              <p className="my-3 text-xs text-cm-muted">
                Το πρώτο μέτρο είναι πρόταση του CrateMind. Επιβεβαίωσέ το πριν βασιστείς σε αυτό.
              </p>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    p.select(tracks[0]);
                    p.go("prep");
                  }}
                >
                  Άνοιγμα προετοιμασίας
                </Button>
                <Button size="sm" variant="soft" onClick={() => p.markReady(tracks[0].id)}>
                  <Check />
                  Επιβεβαίωση δείγματος
                </Button>
              </div>
            </Section>
          )}
          <Section title="Περιεχόμενα">
            <TrackRows
              tracks={tracks.slice(0, 3)}
              onPick={p.select}
              action={() => <span className="text-2xs text-cm-chartreuse">Τοπικό</span>}
            />
            {tracks.length > 3 && <p className="mt-3 text-xs text-cm-muted">και {tracks.length - 3} ακόμη tracks</p>}
          </Section>
        </div>
        <Section title="Πάρε το set μαζί σου">
          <ChoiceSwitch
            ariaLabel="Προορισμός"
            value={destination}
            onChange={setDestination}
            options={[
              { value: "usb", label: "USB" },
              { value: "export", label: "Φάκελος export" },
            ]}
          />
          <div className="mt-5 rounded-lg border border-cm-border bg-(--cm-well) p-4">
            <Usb className="mb-2 size-6 text-cm-cyan" />
            <span className="text-sm font-medium">
              {destination === "usb" ? `DJ USB / Sets / ${p.setTitle}` : `CrateMind / exports / ${p.setTitle}`}
            </span>
            <p className="mt-2 text-xs text-cm-muted">Αντίγραφα των αρχείων μαζί με τη λίστα αναπαραγωγής.</p>
          </div>
          <label className="mt-4 block text-xs text-cm-muted">
            Μορφή λίστας
            <select className={cn(field, "mt-1 w-full text-cm-text")} value={format} onChange={(e) => setFormat(e.target.value)}>
              <option value="m3u8">M3U8 · όλες οι εφαρμογές</option>
              <option value="csv">CSV · στοιχεία κομματιών</option>
            </select>
          </label>
          <label className="my-4 flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={numbered}
              onChange={(e) => setNumbered(e.target.checked)}
              className="accent-cm-cyan"
            />
            Αρίθμηση αντιγράφων με τη σειρά του set
          </label>
          <Button
            className="w-full"
            disabled={!fixed || exported || measured !== tracks.length}
            onClick={() => setExported(true)}
          >
            <Download />
            {exported ? "Το δείγμα είναι έτοιμο" : "Προετοιμασία αντιγράφου"}
          </Button>
          <p className="mt-3 text-2xs text-cm-faint">
            Τα πρωτότυπα μένουν στη θέση τους. Εδώ προβάλλεται μόνο η προσομοίωση, χωρίς αντιγραφή αρχείων.
          </p>
          <Button size="sm" variant="link" onClick={() => p.go("export")}>
            Προεπισκόπηση λίστας <ArrowRight />
          </Button>
          {exported && (
            <Note>
              {tracks.length} tracks + {format.toUpperCase()} · ολοκλήρωση δείγματος.
            </Note>
          )}
        </Section>
      </div>
    </div>
  );
}
const presets = [
  { name: "Geiss · Cosmic Dust", mood: "Ατμοσφαιρικό", tone: "cyan" },
  { name: "Rovastar · Fractal Drift", mood: "Γεωμετρικό", tone: "violet" },
  { name: "Flexi · Quiet Orbit", mood: "Ατμοσφαιρικό", tone: "blue" },
  { name: "Shifter · Liquid Lines", mood: "Έντονο", tone: "chartreuse" },
  { name: "Geiss · Solar Current", mood: "Έντονο", tone: "amber" },
  { name: "Aderrasi · Wave Garden", mood: "Γεωμετρικό", tone: "magenta" },
];
function VisualArt({ index, large = false }: { index: number; large?: boolean }) {
  const preset = presets[index];
  return (
    <svg
      viewBox="0 0 400 180"
      preserveAspectRatio="xMidYMid slice"
      className={cn("w-full overflow-hidden rounded-lg bg-(--cm-well)", large ? "h-56" : "h-24")}
      role="img"
      aria-label={`Στατική προσέγγιση preset: ${preset.name}`}
    >
      <g fill="none" stroke={`var(--cm-${preset.tone})`}>
        {Array.from({ length: 17 }, (_, n) => (
          <ellipse
            key={n}
            cx={200 + Math.sin(n * 0.7 + index) * 55}
            cy={90 + Math.cos(n * 0.6) * 20}
            rx={20 + n * 11}
            ry={10 + n * 5}
            opacity={0.12 + n / 30}
            strokeWidth="1"
            transform={`rotate(${index * 23 + n * 9} 200 90)`}
          />
        ))}
      </g>
      <path
        d={`M0 90 Q100 ${index % 2 ? 10 : 170} 200 90T400 90`}
        fill="none"
        stroke="var(--cm-cyan)"
        strokeWidth="1.5"
        opacity=".8"
      />
    </svg>
  );
}
function Visuals(p: StudioProps) {
  const [picked, setPicked] = useState(0);
  const [favourites, setFavourites] = useState([0, 2]);
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [hold, setHold] = useState(true);
  const [output, setOutput] = useState(false);
  const [duration, setDuration] = useState("30");
  const star = (i: number) => setFavourites(favourites.includes(i) ? favourites.filter((x) => x !== i) : [...favourites, i]);
  const shown = presets
    .map((x, i) => ({ ...x, i }))
    .filter((x) => (filter === "all" || favourites.includes(x.i)) && x.name.toLowerCase().includes(query.toLowerCase()));
  return (
    <div className="grid grid-cols-[minmax(0,1.4fr)_minmax(260px,1fr)] gap-4">
      <div className="space-y-4">
        <Section
          title="MilkDrop · προεπισκόπηση"
          aside={<span className="text-2xs text-cm-muted">Στατική σύνθεση δείγματος</span>}
        >
          <VisualArt index={picked} large />
          <div className="mt-3 flex items-center justify-between">
            <div>
              <div className="text-sm font-medium">{presets[picked].name}</div>
              <div className="mt-1 text-xs text-cm-muted">{presets[picked].mood}</div>
            </div>
            <Button
              aria-label="Αγαπημένο preset"
              aria-pressed={favourites.includes(picked)}
              variant="ghost"
              size="icon-sm"
              onClick={() => star(picked)}
            >
              <Star className={favourites.includes(picked) ? "fill-cm-amber text-cm-amber" : ""} />
            </Button>
          </div>
          <div className="mt-4 flex gap-2">
            <Button variant="outline" size="sm" aria-pressed={hold} onClick={() => setHold(!hold)}>
              {hold ? <Pause /> : <Play />}
              {hold ? "Κρατημένο preset" : "Αυτόματη αλλαγή"}
            </Button>
            <Button variant="outline" size="sm" onClick={() => setPicked((picked + 1) % presets.length)}>
              <SkipForward />
              Επόμενο
            </Button>
          </div>
        </Section>
        <Section title="Έξοδος εικόνας">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-sm">{output ? "Προβολή ενεργή στο δείγμα" : "Στην οθόνη του κοινού"}</div>
              <p className="mt-1 text-xs text-cm-muted">Χωρίς τα χειριστήρια του DJ.</p>
            </div>
            <Button size="sm" variant={output ? "soft" : "outline"} onClick={() => setOutput(!output)}>
              <Monitor />
              {output ? "Κλείσιμο" : "Προεπισκόπηση"}
            </Button>
          </div>
          {output && (
            <div className="mt-3">
              <VisualArt index={picked} />
            </div>
          )}
          <div className="mt-4 flex items-center justify-between border-t border-cm-border pt-3">
            <span className="text-xs text-cm-muted">Χρόνος ανά preset</span>
            <select
              aria-label="Χρόνος ανά preset"
              value={duration}
              onChange={(e) => setDuration(e.target.value)}
              className={field}
            >
              {["15", "30", "60", "120"].map((x) => (
                <option key={x} value={x}>
                  {x} δευτ.
                </option>
              ))}
            </select>
          </div>
        </Section>
      </div>
      <Section title="Η συλλογή των presets" aside={<span className="text-xs text-cm-muted">{favourites.length} αγαπημένα</span>}>
        <div className="mb-3">
          <ChoiceSwitch
            ariaLabel="Φίλτρο presets"
            value={filter}
            onChange={setFilter}
            options={[
              { value: "all", label: "Όλα" },
              { value: "stars", label: "Αγαπημένα" },
            ]}
          />
        </div>
        <Input
          aria-label="Αναζήτηση preset"
          placeholder="Όνομα ή δημιουργός…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="mt-4 grid grid-cols-2 gap-3">
          {shown.map((x) => (
            <div
              key={x.i}
              className={cn("min-w-0 overflow-hidden rounded-lg border", picked === x.i ? "border-cm-cyan" : "border-cm-border")}
            >
              <button
                className="block w-full text-left focus-visible:outline-2 focus-visible:outline-cm-cyan"
                aria-pressed={picked === x.i}
                onClick={() => setPicked(x.i)}
              >
                <VisualArt index={x.i} />
                <span className="block truncate px-2 pt-2 text-xs font-medium">{x.name}</span>
              </button>
              <div className="flex items-center justify-between px-2 pb-1">
                <span className="text-2xs text-cm-muted">{x.mood}</span>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Αγαπημένο: ${x.name}`}
                  aria-pressed={favourites.includes(x.i)}
                  onClick={() => star(x.i)}
                >
                  <Star className={favourites.includes(x.i) ? "fill-cm-amber text-cm-amber" : ""} />
                </Button>
              </div>
            </div>
          ))}
        </div>
        {shown.length === 0 && <p className="p-6 text-sm text-cm-muted">Κανένα preset με αυτά τα φίλτρα.</p>}
        <Button className="mt-4 w-full" size="sm" variant="ghost" onClick={() => p.go("decks")}>
          Επιστροφή στα decks
          <ArrowRight />
        </Button>
      </Section>
    </div>
  );
}
function Recording(p: StudioProps) {
  const [state, setState] = useState<"idle" | "on" | "saved">("idle");
  const [time, setTime] = useState(0);
  const [markers, setMarkers] = useState<{ time: number; label: string }[]>([]);
  const [format, setFormat] = useState("WAV");
  const [name, setName] = useState(`${p.setTitle} — πρόβα 01`);
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (state !== "on") return;
    const timer = window.setInterval(() => setTime((t) => t + 1), 1000);
    return () => clearInterval(timer);
  }, [state]);
  return (
    <div className="grid grid-cols-[minmax(0,1.4fr)_minmax(260px,1fr)] gap-4">
      <div className="space-y-4">
        <Section
          title="Εγγραφή της εξόδου του μίκτη"
          aside={
            <span className={cn("flex items-center gap-2 text-xs", state === "on" ? "text-cm-rose" : "text-cm-muted")}>
              <span className={cn("size-2 rounded-full", state === "on" ? "bg-cm-rose" : "bg-cm-muted")} />
              {state === "on" ? "Γράφει · προσομοίωση" : state === "saved" ? "Αποθηκεύτηκε στο δείγμα" : "Έτοιμο για εγγραφή"}
            </span>
          }
        >
          <div className="py-5 text-center">
            <div className="font-mono text-4xl font-semibold tabular-nums">{clock(time)}</div>
            <p className="mt-2 text-xs text-cm-muted">Master bus · {format} · 48 kHz</p>
          </div>
          <div className="space-y-2 rounded-lg bg-(--cm-well) p-4" aria-label="Ενδεικτικά επίπεδα εξόδου">
            {["L", "R"].map((side, j) => (
              <div key={side} className="flex items-center gap-3">
                <span className="font-mono text-2xs text-cm-faint">{side}</span>
                <div className="flex flex-1 gap-1">
                  {Array.from({ length: 40 }, (_, i) => (
                    <span
                      key={i}
                      className={cn(
                        "h-4 flex-1 rounded-sm",
                        state === "on" && i < 26 + j * 2 ? "bg-cm-chartreuse/70" : "bg-cm-muted/12",
                        state === "on" && i > 24 && i < 28 && "bg-cm-amber/70",
                      )}
                    />
                  ))}
                </div>
                <span className="font-mono text-2xs text-cm-muted">{state === "on" ? "−6.4" : "−∞"} dB</span>
              </div>
            ))}
          </div>
          <div className="mt-2 flex justify-between text-2xs text-cm-faint">
            <span>Ενδεικτικό meter</span>
            <span>Χωρίς clipping</span>
          </div>
          <div className="mt-5 flex gap-2">
            {state === "on" ? (
              <>
                <Button
                  className="flex-1"
                  variant={armed ? "default" : "outline"}
                  onClick={() => {
                    if (armed) {
                      setState("saved");
                      setArmed(false);
                    } else setArmed(true);
                  }}
                >
                  <StopSquare />
                  {armed ? "Επιβεβαίωση διακοπής" : "Διακοπή & αποθήκευση"}
                </Button>
                {armed && (
                  <Button variant="ghost" onClick={() => setArmed(false)}>
                    Ακύρωση
                  </Button>
                )}
              </>
            ) : (
              <Button
                className="flex-1"
                onClick={() => {
                  setState("on");
                  setTime(0);
                  setMarkers([]);
                }}
              >
                <span className="size-2 rounded-full bg-cm-rose" />
                {state === "saved" ? "Νέα εγγραφή δείγματος" : "Έναρξη εγγραφής δείγματος"}
              </Button>
            )}
            <Button
              variant="outline"
              disabled={state !== "on"}
              onClick={() => setMarkers([...markers, { time, label: `Σημείο ${markers.length + 1}` }])}
            >
              <Flag />
              Σημείο
            </Button>
          </div>
          {state === "saved" && <Note>Η προσομοίωση ολοκληρώθηκε. Δεν δημιουργήθηκε αρχείο ήχου.</Note>}
          <p className="mt-3 text-2xs text-cm-faint">Δείγμα χωρίς λήψη ή αποθήκευση πραγματικού ήχου.</p>
        </Section>
        <Section
          title="Σημεία για την επόμενη ακρόαση"
          aside={<span className="text-xs text-cm-muted">{markers.length} σημεία</span>}
        >
          {markers.length ? (
            <div className="divide-y divide-cm-border">
              {markers.map((m, i) => (
                <div className="flex items-center gap-3 py-2" key={i}>
                  <span className="font-mono text-xs text-cm-cyan">{clock(m.time)}</span>
                  <Input
                    aria-label={`Σημείωση στο ${clock(m.time)}`}
                    value={m.label}
                    onChange={(e) => setMarkers(markers.map((x, n) => (n === i ? { ...x, label: e.target.value } : x)))}
                  />
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Αφαίρεση σημείου ${i + 1}`}
                    onClick={() => setMarkers(markers.filter((_, n) => i !== n))}
                  >
                    <X />
                  </Button>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-cm-muted">Σημείωσε μια καλή αλλαγή ή κάτι που θέλεις να ξανακούσεις, όσο γράφεις.</p>
          )}
        </Section>
      </div>
      <div className="space-y-4">
        <Section title="Στοιχεία εγγραφής">
          <label className="block text-xs text-cm-muted">
            Όνομα
            <Input className="mt-1" value={name} onChange={(e) => setName(e.target.value)} disabled={state === "on"} />
          </label>
          <label className="mt-4 block text-xs text-cm-muted">
            Μορφή
            <select
              className={cn(field, "mt-1 w-full text-cm-text")}
              value={format}
              disabled={state === "on"}
              onChange={(e) => setFormat(e.target.value)}
            >
              <option>WAV</option>
              <option>FLAC</option>
              <option>MP3</option>
            </select>
          </label>
          <div className="mt-4 rounded-lg border border-cm-border bg-(--cm-well) p-3">
            <span className="text-xs font-medium">Φάκελος export</span>
            <div className="mt-1 truncate text-xs text-cm-muted">CrateMind / exports / recordings</div>
            <div className="mt-2 truncate font-mono text-2xs text-cm-cyan">
              {name}.{format.toLowerCase()}
            </div>
          </div>
          <p className="mt-3 text-xs text-cm-muted">
            Η εγγραφή συνεχίζεται όταν αλλάζεις οθόνη στην εφαρμογή. Στο Design Lab η προσομοίωση σταματά όταν φύγεις από αυτή την
            οθόνη.
          </p>
        </Section>
        <Section title="Συνέχισε τη μίξη">
          <Button variant="outline" size="sm" className="mb-4 w-full" onClick={() => p.go("video")}>
            <Monitor />
            Βίντεο του set
          </Button>
          <TrackName t={p.current} />
          <Button variant="outline" size="sm" className="mt-4 w-full" onClick={() => p.go("decks")}>
            <SlidersHorizontal />
            Στα decks
          </Button>
          <Button variant="ghost" size="sm" className="mt-2 w-full" onClick={() => p.go("sets")}>
            <Music2 />
            Το set μου
          </Button>
        </Section>
      </div>
    </div>
  );
}

/** Fixture-only DJ workbenches. No API, audio graph, file writes or native actions. */
export default function Performance(props: StudioProps) {
  const views: Record<string, ReactNode> = {
    tag: <Tagging {...props} />,
    prep: <Preparation {...props} />,
    sets: <Sets {...props} />,
    transition: <Transition {...props} />,
    decks: <Decks {...props} />,
    automix: <Automix {...props} />,
    gig: <Gig {...props} />,
    visuals: <Visuals {...props} />,
    recording: <Recording {...props} />,
  };
  return <div className="@container min-w-0">{views[props.screen] ?? views.sets}</div>;
}
