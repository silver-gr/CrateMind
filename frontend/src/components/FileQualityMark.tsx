import { cn } from "../lib/cn";
import { qualityTitle, QUALITY_LABEL, suspectQuality } from "../lib/fileQuality";
import { FileAudio } from "../lib/icons";
import type { Track } from "../lib/types";
import { Tip } from "./ui/tooltip";

/** A set row's mark for a file that asks for a better copy (the owner, 2026-12-22: "a warning in the set track list"): the
 *  track card's file icon in a round outline, without a word, since in some sets nearly every row has it; the words and the numbers are in the tooltip.
 *  Nothing for a file that is fine or not measured yet (the set's stats line counts those). */
export function FileQualityMark({ track }: { track: Track }) {
  const verdict = suspectQuality(track);
  if (!verdict) return null;
  const bad = verdict === "transcode" || verdict === "damaged";
  return (
    <Tip text={`${QUALITY_LABEL[verdict]}. ${qualityTitle(track)}`}>
      <span role="img" aria-label={`Αρχείο: ${QUALITY_LABEL[verdict]}`} data-file-quality={verdict}
        className={cn("grid size-7 shrink-0 place-items-center rounded-full border", bad ? "border-cm-rose/60 text-cm-rose" : "border-cm-amber/60 text-cm-amber")}>
        <FileAudio aria-hidden="true" className="size-[18px]" />
      </span>
    </Tip>
  );
}
