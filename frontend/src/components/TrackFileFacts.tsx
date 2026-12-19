import type { ReactNode } from "react";
import { keyFromAnalysis } from "../lib/camelot";
import { FileAudio } from "../lib/icons";
import { bpmDescription, bpmSource } from "../lib/tempo";
import type { Track } from "../lib/types";

/** Keep the file fields and the tag values on the same column, including when a label wraps. */
export function FileFact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[min(44%,7.25rem)_minmax(0,1fr)] items-baseline gap-x-3 wrap-anywhere">
      <dt className="text-xs text-cm-muted">{label}</dt>
      <dd className="select-text text-ui font-medium text-cm-text">{children}</dd>
    </div>
  );
}

export function TrackFileFacts({ track }: { track: Track }) {
  const source = bpmSource(track);
  return (
    <dl className="space-y-1.5">
      <div>
        <dt className="sr-only">Όνομα αρχείου</dt>
        <dd className="flex items-start gap-2 pb-1 text-sm font-medium text-cm-text">
          <FileAudio aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-cm-muted" />
          <span className="min-w-0 select-text wrap-anywhere">{track.file_name}</span>
        </dd>
      </div>
      {track.original_title && <FileFact label="Αρχικός τίτλος">{track.original_title}</FileFact>}
      {track.original_artist && <FileFact label="Αρχικός καλλιτέχνης">{track.original_artist}</FileFact>}
      {((source != null && source !== "metadata") || keyFromAnalysis(track)) && (
        <FileFact label="Προέλευση">
          {source && source !== "metadata" && source !== "local" ? bpmDescription(track) : "Ανάλυση ήχου"}
          {source === "local" && track.bpm_analyzed_confidence
            ? ` (${Math.round(track.bpm_analyzed_confidence * 100)}% βεβαιότητα)`
            : ""}
        </FileFact>
      )}
    </dl>
  );
}
