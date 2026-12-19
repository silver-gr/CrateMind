import { useEffect, useMemo, useState } from "react";
import { isDesktopRuntime } from "../lib/desktopRuntime";
import { usePref } from "../lib/prefs";
import type {
  SoundCloudCandidate,
  SoundCloudConfirmedMetadata,
  SoundCloudMatch,
  SoundCloudTrackSnapshot,
} from "../lib/types";
import { Link2, Radio } from "../lib/icons";
import { InspectorSection } from "./InspectorSection";
import { FileFact } from "./TrackFileFacts";
import { Artwork } from "./ui/Artwork";
import { GlassPanel } from "./ui/GlassPanel";
import { NumberCount } from "./ui/NumberCount";
import { SectionHeader } from "./ui/SectionHeader";
import { SmartChip } from "./ui/SmartChip";

function formatDuration(milliseconds?: number | null) {
  if (milliseconds == null) return "μη διαθέσιμη";
  const seconds = Math.round(milliseconds / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function formatDate(value?: string | null) {
  if (!value) return "μη διαθέσιμη";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("el-GR");
}

function formatConfidence(value: number) {
  const percent = value <= 1 ? value * 100 : value;
  return `${percent.toFixed(percent % 1 === 0 ? 0 : 1)}%`;
}

function matchConfidence(match: SoundCloudMatch) {
  return match.method === "canonical_recording" ? `${match.confidence.toFixed(1)}/100` : formatConfidence(match.confidence);
}

function ProviderArtwork({ snapshot, fallbackSeed }: {
  snapshot: SoundCloudTrackSnapshot;
  fallbackSeed: number;
}) {
  const [failed, setFailed] = useState(false);
  const artworkUrl = isDesktopRuntime() ? null : snapshot.artwork_url;

  useEffect(() => setFailed(false), [artworkUrl]);

  if (!artworkUrl || failed) {
    return <Artwork seed={fallbackSeed} className="h-20 w-20 rounded-xl" />;
  }

  return (
    <img
      src={artworkUrl}
      alt=""
      onError={() => setFailed(true)}
      className="h-20 w-20 shrink-0 rounded-xl border border-cm-contrast/10 object-cover"
    />
  );
}

const matchMethodLabels = new Map([
  ["canonical_recording", "Κανονική ταυτότητα CrateMind"],
  ["comment_identity", "Στοιχεία SoundCloud στο σχόλιο αρχείου"],
  ["exact_metadata", "Σύγκριση μεταδεδομένων"],
  ["manual_review", "Χειροκίνητη επιβεβαίωση"],
]);

function TrackIdentity({ track }: { track: SoundCloudTrackSnapshot }) {
  const title = track.display_title === undefined ? track.title : track.display_title;
  return (
    <>
      <p className="truncate text-sm font-medium text-cm-text">
        {title || "Άτιτλο SoundCloud track"}
      </p>
      <p className="truncate text-xs text-cm-muted">
        {track.display_artist || (track.uploader_username
          ? `Λογαριασμός ανάρτησης · ${track.uploader_username}`
          : "Άγνωστος καλλιτέχνης")}
      </p>
    </>
  );
}

function SourceDetails({ track, match, reasons = match?.reasons ?? [], embedded = false }: {
  track: SoundCloudTrackSnapshot;
  match?: SoundCloudMatch;
  reasons?: string[];
  /** The inspector keeps all source data inside the disclosure. The full card already shows the stats above it. */
  embedded?: boolean;
}) {
  if (!track.title && !match?.method && !reasons.length && !embedded) return null;
  return (
    <InspectorSection title="Στοιχεία πηγής">
      <div className="space-y-2.5 text-ui wrap-anywhere text-cm-text">
        {(track.title || embedded) && (
          <dl className="space-y-1.5">
            {track.title && <FileFact label="Αρχικός τίτλος">{track.title}</FileFact>}
            {embedded && (
              <>
                {track.uploader_username && <FileFact label="Λογαριασμός ανάρτησης">{track.uploader_username}</FileFact>}
                <FileFact label="Είδος">{track.genre || "χωρίς είδος"}</FileFact>
                <FileFact label="Διάρκεια">{formatDuration(track.full_duration_ms ?? track.duration_ms)}</FileFact>
              </>
            )}
          </dl>
        )}
        {embedded && <TrackStats track={track} />}
        {match && (
          <dl className="space-y-1.5">
            {match.method && <FileFact label="Τρόπος επιβεβαίωσης">{matchMethodLabels.get(match.method) ?? "Σύνδεση SoundCloud"}</FileFact>}
            {embedded && <FileFact label="Βαθμός αντιστοίχισης">{matchConfidence(match)}</FileFact>}
          </dl>
        )}
        {reasons.length > 0 && (
          <ul className="list-disc space-y-1 pl-4 text-xs leading-relaxed text-cm-muted">
            {reasons.map((reason) => <li key={reason}>{reason}</li>)}
          </ul>
        )}
      </div>
    </InspectorSection>
  );
}

function TrackFacts({ track }: { track: SoundCloudTrackSnapshot }) {
  return (
    <div className="mt-2 flex flex-wrap justify-center gap-1.5 text-2xs text-cm-faint">
      <span className="max-w-full wrap-anywhere">{track.genre || "χωρίς είδος"}</span>
      <span>·</span>
      <span>διάρκεια {formatDuration(track.full_duration_ms ?? track.duration_ms)}</span>
    </div>
  );
}

function TrackStats({ track }: { track: SoundCloudTrackSnapshot }) {
  return (
    <dl className="mt-2.5 space-y-1.5 border-y border-cm-border py-2.5">
      <FileFact label="Ανέβηκε">{formatDate(track.display_date ?? track.created_at)}</FileFact>
      <FileFact label="Στα αγαπημένα">
        {track.liked_by_me === true ? "Ναι" : track.liked_by_me === false ? "Όχι στο στιγμιότυπο" : formatDate(track.liked_at)}
        {track.liked_by_me && track.liked_at && <> · {formatDate(track.liked_at)}</>}
      </FileFact>
      {[
        { label: "Μου αρέσει", value: track.likes_count },
        { label: "Κοινοποιήσεις", value: track.reposts_count },
        { label: "Ακροάσεις", value: track.playback_count },
        { label: "Σχόλια", value: track.comment_count },
      ].map(({ label, value }) => (
        <FileFact key={label} label={label}>{value == null ? "μη διαθέσιμο" : <NumberCount value={value} />}</FileFact>
      ))}
    </dl>
  );
}

function PendingCandidate({ candidate, fallbackSeed, onReview }: {
  candidate: SoundCloudCandidate;
  fallbackSeed: number;
  onReview?: () => void;
}) {
  const track = candidate.soundcloud_track;
  return (
    <div className="flex gap-3">
      <ProviderArtwork snapshot={track} fallbackSeed={fallbackSeed} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <SmartChip tone="amber">Για έλεγχο</SmartChip>
          <span className="font-mono text-2xs tabular-nums text-cm-amber">
            {formatConfidence(candidate.score)}
          </span>
        </div>
        <div className="mt-2">
          <TrackIdentity track={track} />
        </div>
        {onReview && (
          <button
            type="button"
            onClick={onReview}
            className="mt-2 cursor-pointer text-xs font-medium text-cm-cyan transition hover:text-cm-blue"
          >
            Άνοιγμα ελέγχου SoundCloud
          </button>
        )}
        <SourceDetails track={track} reasons={candidate.reasons} />
      </div>
    </div>
  );
}

export function SoundCloudCard({
  soundcloud,
  candidates,
  fallbackSeed,
  onReview,
  embedded = false,
}: {
  embedded?: boolean;
  soundcloud: SoundCloudConfirmedMetadata | null;
  candidates: SoundCloudCandidate[];
  fallbackSeed: number;
  onReview?: () => void;
}) {
  const [hasSoundCloud] = usePref("hasSoundCloud");
  const bestCandidate = useMemo(
    () => candidates.filter((candidate) => candidate.status === "pending")
      .sort((a, b) => b.score - a.score)[0],
    [candidates],
  );

  if (embedded && !soundcloud) {
    if (!hasSoundCloud) return null; // a library with no SoundCloud record at all says nothing about it
    return (
      <GlassPanel className="@container/soundcloud flex min-w-0 items-center justify-center gap-1.5 p-3 text-center text-ui text-cm-muted">
        <Radio aria-hidden="true" className="size-4 shrink-0" />
        <span className="text-balance @max-[248px]/soundcloud:text-xs">Χωρίς συνδεδεμένη πηγή SoundCloud</span>
      </GlassPanel>
    );
  }

  if (!soundcloud && bestCandidate) {
    return (
      <GlassPanel className="p-4">
        <SectionHeader>SoundCloud</SectionHeader>
        <PendingCandidate candidate={bestCandidate} fallbackSeed={fallbackSeed} onReview={onReview} />
      </GlassPanel>
    );
  }

  if (!soundcloud) {
    return (
      <GlassPanel className="p-4">
        <SectionHeader>SoundCloud</SectionHeader>
        <div className="flex items-center justify-center gap-2 text-center text-xs text-cm-muted">
          <Radio className="h-4 w-4 text-cm-faint" />
          Δεν υπάρχει συσχετισμένο κομμάτι στο SoundCloud.
        </div>
      </GlassPanel>
    );
  }

  const { track, match } = soundcloud;
  const availability = (
    <SmartChip tone={track.available ? "cyan" : "muted"} className="@max-[280px]/soundcloud:px-2">
      {track.available ? "Διαθέσιμο" : "Μη διαθέσιμο"}
    </SmartChip>
  );
  const link = track.permalink_url && (
    <a
      href={track.permalink_url}
      target="_blank"
      rel="noreferrer"
      className="inline-flex min-h-6 items-center gap-1 text-ui font-medium text-cm-cyan underline-offset-2 hover:underline @max-[280px]/soundcloud:text-xs"
    >
      <Link2 aria-hidden="true" className="size-3.5 shrink-0" />
      Άνοιγμα στο SoundCloud
    </a>
  );

  if (embedded) {
    return (
      <GlassPanel className="@container/soundcloud min-w-0 divide-y divide-cm-border">
        <div className="flex flex-wrap items-center justify-center gap-1.5 px-2 py-3 text-center">
          {link || <span className="text-ui font-semibold text-cm-text">SoundCloud</span>}
          {availability}
        </div>
        <SourceDetails track={track} match={match} embedded />
      </GlassPanel>
    );
  }

  return (
    <GlassPanel className="p-4">
      <div className="flex items-center justify-between gap-3">
        <SectionHeader>SoundCloud</SectionHeader>
        <div className="mb-3 flex shrink-0 flex-wrap justify-end gap-1.5">
          {availability}
          <SmartChip tone="chartreuse">{matchConfidence(match)}</SmartChip>
        </div>
      </div>

      <div className="flex gap-3">
        <ProviderArtwork snapshot={track} fallbackSeed={fallbackSeed} />
        <div className="min-w-0 flex-1">
          <TrackIdentity track={track} />
          <TrackFacts track={track} />
          {link && <div className="mt-2 flex justify-center">{link}</div>}
        </div>
      </div>

      <TrackStats track={track} />
      <SourceDetails track={track} match={match} />
    </GlassPanel>
  );
}

export default SoundCloudCard;
