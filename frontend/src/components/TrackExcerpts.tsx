import { useId, useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react";
import { buildBeatGrid, gridBpm, useBeatGridDtoState } from "../lib/beatGrid";
import { cn } from "../lib/cn";
import { excerptTrackGain } from "../lib/excerptPreview";
import { excerptListeningVolume, excerptPreview, getExcerptBlock, getExcerptLevel, setExcerptLevel,
  subscribeExcerptBlock, subscribeExcerptLevel } from "../lib/excerptPreviewOutput";
import { ChevronRight, Headphones, Play, StopSquare } from "../lib/icons";
import { audioUrl } from "../lib/player";
import { quantizeGrid } from "../lib/quantize";
import { effectiveBpm } from "../lib/tempo";
import { useDownbeat } from "../lib/trackDownbeat";
import { trackExcerpts, type TrackExcerpt } from "../lib/trackExcerpts";
import { formatClock } from "../lib/trackStructure";
import { useTrackStructureState } from "../lib/trackStructureStore";
import type { Track } from "../lib/types";
import { Button } from "./ui/button";
import { Slider } from "./ui/slider";

const LABEL: Record<TrackExcerpt["kind"], string> = {
  groove: "Κύριο μέρος",
  contrast: "Αλλαγή",
  return: "Επιστροφή μπάσου",
};

const BLOCK_TEXT = {
  deck: "Σταμάτησε την αναπαραγωγή στα decks για ακρόαση αποσπασμάτων.",
  recording: "Η ακρόαση αποσπασμάτων δεν είναι διαθέσιμη κατά την εγγραφή.",
  mix: "Η ακρόαση αποσπασμάτων δεν είναι διαθέσιμη κατά τη μίξη.",
  hidden: null,
} as const;

const nothing = () => null;

/** The disclosure preserves the Track card's existing action row and opens no media on its own. */
export function TrackExcerpts({ track, open, onOpenChange }: { track: Track; open: boolean; onOpenChange(open: boolean): void }) {
  const id = useId();
  return (
    <div data-track-excerpts data-local-space className="mt-3 min-w-0 border-t border-cm-border pt-1.5">
      <Button type="button" size="xs" variant="ghost" className="group/excerpts w-full justify-start gap-1.5 px-1 text-cm-muted"
        aria-expanded={open} aria-controls={id} onClick={() => onOpenChange(!open)}>
        <ChevronRight aria-hidden="true" className="group-aria-expanded/excerpts:rotate-90" />
        <Headphones aria-hidden="true" />
        Αποσπάσματα
      </Button>
      <div id={id} hidden={!open}>
        {open && <TrackExcerptControls key={`${track.id}:${track.modified_time}`} track={track} />}
      </div>
    </div>
  );
}

function TrackExcerptControls({ track }: { track: Track }) {
  const dto = useBeatGridDtoState(track.id, { freshOnly: true });
  const downbeat = useDownbeat(track.id);
  const structure = useTrackStructureState(track.id);
  const bpm = effectiveBpm(track);
  const clips = useMemo(() => {
    if (dto === undefined || !downbeat.ready) return [];
    const grid = buildBeatGrid(dto, bpm, null, downbeat.value);
    return trackExcerpts(quantizeGrid(grid, gridBpm(grid, bpm) ?? bpm), structure, track.duration);
  }, [dto, downbeat.ready, downbeat.value, bpm, structure, track.duration]);

  const [owner] = useState(() => Symbol());
  const snapshot = useSyncExternalStore(excerptPreview.subscribe, excerptPreview.getSnapshot, nothing);
  const block = useSyncExternalStore(subscribeExcerptBlock, getExcerptBlock, nothing);
  const blockText = block ? BLOCK_TEXT[block] : null;
  const level = useSyncExternalStore(subscribeExcerptLevel, getExcerptLevel, getExcerptLevel);
  const preview = snapshot?.owner === owner ? snapshot : null;
  // Changed maps, track selection, hiding either panel and unmounts revoke the passage synchronously with the layout commit.
  useLayoutEffect(() => () => { excerptPreview.release(owner); }, [clips, owner]);
  const request = (passages: readonly TrackExcerpt[]) => {
    const trackGain = excerptTrackGain(track.loudness_lufs, track.loudness_peak_db);
    return { owner, url: audioUrl(track.id), clips: passages,
      gain: () => trackGain * (getExcerptLevel() / 100) * excerptListeningVolume() };
  };

  if (!clips.length) {
    const loading = dto === undefined || structure === undefined || (!downbeat.ready && !downbeat.failed);
    return <p role="status" className="mt-1 px-1 text-xs text-cm-muted">
      {blockText ?? (loading ? "Φόρτωση ανάλυσης…" : "Δεν υπάρχουν διαθέσιμα αποσπάσματα από την ανάλυση.")}
    </p>;
  }

  const playing = preview?.status === "playing" || preview?.status === "continuing";
  const active = playing || preview?.status === "loading";
  const status = blockText ?? (preview?.status === "continuing" ? "Ακρόαση ολόκληρου κομματιού"
    : preview?.status === "playing" ? `Ακούς · ${LABEL[preview.clip.kind]}`
    : preview?.status === "loading" ? "Προετοιμασία ακρόασης…"
    : preview?.status === "error" ? "Δεν ήταν δυνατή η αναπαραγωγή του αποσπάσματος." : null);
  return (
    <div className="mt-1 space-y-1.5">
      <div className="flex flex-wrap gap-1">
        {clips.map(clip => (
          <Button key={clip.kind} type="button" size="xs" variant="outline"
            className={cn("max-w-full gap-1.5 whitespace-normal", active && preview?.clip === clip && "border-cm-cyan/50 text-cm-cyan")}
            aria-label={`Ακρόαση · ${LABEL[clip.kind]} · ${formatClock(clip.start)}`}
            disabled={!!block}
            onClick={() => excerptPreview.start(request([clip]))}>
            {LABEL[clip.kind]} <span className="font-mono text-2xs tabular-nums text-cm-muted">{formatClock(clip.start)}</span>
          </Button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-1">
        {clips.length > 1 && <Button type="button" size="xs" variant="soft" disabled={!!block} onClick={() => excerptPreview.start(request(clips))}>
          <Play aria-hidden="true" /> Ακρόαση σειράς
        </Button>}
        <Button type="button" size="xs" variant="ghost" disabled={!active} onClick={() => excerptPreview.stop(owner)}>
          <StopSquare aria-hidden="true" /> Στοπ
        </Button>
        <Button type="button" size="xs" variant="ghost" disabled={!!block || !preview || preview.status === "continuing"}
          onClick={() => { if (preview) excerptPreview.continue(request([preview.clip])); }}>
          Συνέχεια από εδώ
        </Button>
      </div>
      <div className="flex items-center gap-2 px-1 text-xs text-cm-muted">
        <span className="shrink-0">Ένταση</span>
        <Slider className="w-20" value={[level]} onValueChange={([value]) => setExcerptLevel(value)}
          aria-label="Ένταση αποσπασμάτων" aria-valuetext={`${level}%`} />
        <span className="font-mono text-2xs tabular-nums">{level}%</span>
      </div>
      <p role="status" className="px-1 text-xs text-cm-muted">
        {status || (clips.length < 3 ? (clips.length === 1 ? "Βρέθηκε 1 απόσπασμα." : "Βρέθηκαν 2 αποσπάσματα.") : null)}
      </p>
    </div>
  );
}
