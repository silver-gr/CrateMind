import { useMemo } from "react";
import { Artwork } from "@/components/ui/Artwork";
import { Button } from "@/components/ui/button";
import { TipWithKey } from "@/components/ui/KeyboardHint";
import { Tip } from "@/components/ui/tooltip";
import { KeyPill } from "@/components/ui/KeyBadge";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { SpectralOverview } from "@/components/ui/SpectralOverview";
import { CueMarkers } from "@/components/PlayerCues";
import { lastSeconds, timeLeftText } from "@/lib/deckFacts";
import { formatClock } from "@/lib/trackStructure";
import { AudioWaveform, PauseFilled, Play, SkipBack, SkipForward } from "@/lib/icons";
import type { Track } from "@/lib/types";
import { cn } from "@/lib/cn";
import { cuesFor, spectrum } from "./fixtures";

export type Layout = "dense" | "audition" | "balanced";
export type Transport = { track: Track; time: number; playing: boolean };
type Controls = {
  onToggle: () => void;
  onSeek: (time: number) => void;
  onSkip: (step: number) => void;
  onReveal: () => void;
};

export function Player({ track, time, playing, layout, controls }: Transport & { layout: Layout; controls?: Controls }) {
  const large = layout === "audition";
  const small = layout === "dense";
  const duration = track.duration!;
  const data = useMemo(() => spectrum(track), [track]);
  const cues = useMemo(() => cuesFor(track), [track]);
  const progress = time / duration;
  const transport = <div className="flex items-center gap-1">
    <Button size="icon-sm" variant="ghost" aria-label="Προηγούμενο track" disabled={!controls} onClick={() => controls?.onSkip(-1)}><SkipBack /></Button>
    <Tip text={<TipWithKey shortcut="Διάστημα">Αναπαραγωγή / παύση</TipWithKey>}>
      <Button data-playback-toggle className="rounded-full" size={small ? "icon" : "icon-lg"} disabled={!controls} onClick={controls?.onToggle}
        aria-label={playing ? "Παύση" : "Αναπαραγωγή"}>{playing ? <PauseFilled /> : <Play className="fill-current" />}</Button>
    </Tip>
    <Button size="icon-sm" variant="ghost" aria-label="Επόμενο track" disabled={!controls} onClick={() => controls?.onSkip(1)}><SkipForward /></Button>
  </div>;
  const facts = <div className="flex items-center gap-2 whitespace-nowrap font-mono text-xs text-cm-muted">
    {track.bpm ?? "—"} BPM <KeyPill track={track} />
  </div>;
  const clock = <div className={cn("flex items-baseline gap-2 font-mono tabular-nums", !large && "flex-col items-end gap-0")}>
    <span className={cn("font-semibold", large ? "text-xl" : "text-base", lastSeconds(duration, time) && "text-cm-rose")}>
      {timeLeftText(duration, time)}
    </span>
    <span className="whitespace-nowrap text-2xs text-cm-muted">{formatClock(time)} / {formatClock(duration)}</span>
  </div>;

  return <section aria-label="MiniPlayer" className={cn("lab-player cm-dock-fill flex shrink-0 items-center gap-4 bg-cm-bg-2 px-6",
    large ? "border-b border-cm-border py-4" : "rounded-t-2xl", small ? "py-3" : !large && "py-4")}>
    <Artwork seed={track.id} size={large ? 156 : 80} className={large ? "size-36 xl:size-40" : small ? "size-14" : "size-20"} />
    <div className={cn("flex shrink-0 flex-col items-start", large ? "w-56 gap-2 xl:w-72" : "w-44 xl:w-56")}>
      <div className="flex items-center gap-1.5 text-xs font-medium text-cm-cyan">
        <AudioWaveform className="size-4" />{playing ? "Παίζει τώρα" : "Σε παύση"}
      </div>
      <Tip text="Εμφάνιση στα Αρχεία">
        <button type="button" className="w-full cursor-pointer text-left hover:underline disabled:cursor-default"
          disabled={!controls} onClick={controls?.onReveal}>
          <span className={cn("block truncate font-semibold", large ? "text-xl" : "text-sm")}>{track.title}</span>
          <span className={cn("block truncate text-cm-muted", large ? "text-sm" : "text-xs")}>{track.artist}</span>
        </button>
      </Tip>
      {!small && <div className="mt-1 flex items-center gap-2">{facts}<StatusBadge status={track.personal_status} /></div>}
      {large && transport}
    </div>
    {!large && transport}
    <div className="min-w-0 flex-1">
      {large && <div className="mb-1 flex items-center justify-between">
        <span className="micro-label text-cm-muted">Κυματομορφή</span>{clock}
      </div>}
      <div data-player-waveform className={cn("relative rounded-md", small ? "h-12" : large ? "h-24" : "h-20")}>
        <SpectralOverview data={data} progress={progress} className="absolute inset-0" />
        <div className="pointer-events-none absolute inset-y-0 z-10 w-0.5 bg-cm-cyan" style={{ left: progress * 100 + "%" }} />
        <CueMarkers compact={small} cues={cues} duration={duration} canSeek={!!controls} onSeek={ms => controls?.onSeek(ms / 1000)} />
        <input type="range" min={0} max={duration} step={0.1} value={time} disabled={!controls}
          className="cm-overview-seek absolute inset-0 z-20 h-full w-full cursor-pointer opacity-0"
          aria-label="Μετακίνηση στο track" aria-valuetext={formatClock(time)} onChange={event => controls?.onSeek(+event.target.value)} />
      </div>
      {large && <div className="mt-2 flex gap-2">{cues.map(cue =>
        <Button key={cue.id} size="xs" variant="outline" onClick={() => controls?.onSeek(cue.position_ms / 1000)}>
          {cue.label} <span className="font-mono text-cm-muted">{formatClock(cue.position_ms / 1000)}</span>
        </Button>)}</div>}
    </div>
    {!large && clock}
    {small && facts}
  </section>;
}
