import { useState } from "react";
import { GlassPanel } from "./ui/GlassPanel";
import { SectionHeader } from "./ui/SectionHeader";
import { KeyWheel } from "./ui/KeyWheel";
import KeyWheelSourceControl from "./KeyWheelSourceControl";
import { setKeyStats } from "../lib/setStats";
import { canonicalCamelot, KEY_WHEEL_SOURCE_LABELS, resolveKeyWheelSource, type KeyWheelSource } from "../lib/keyWheelSource";
import type { Track } from "../lib/types";

/**
 * «Συμβατότητα key»: the set's keys on the wheel, lit around the playing, the selected or the last track's key.
 * Moved as it was from Set Builder's right panel, which renders it in place; the Library's «Sets» tab shows it for
 * the active set. `playingTrack` is undefined or null when nothing known plays, `selectedTrack` likewise.
 */
export default function SetKeyWheelCard({ setTracks, playingTrackId, playingTrack, selectedTrack }: {
  setTracks: Track[];
  playingTrackId: number | null;
  playingTrack: Track | null | undefined;
  selectedTrack: Track | null | undefined;
}) {
  const [keyWheelSource, setKeyWheelSource] = useState<KeyWheelSource>("last");
  const lastTrack = setTracks[setTracks.length - 1];
  const { counts: keyCounts } = setKeyStats(setTracks);
  const wheelKeys: Record<KeyWheelSource, string | null> = {
    playing: playingTrackId === null ? null : canonicalCamelot(playingTrack),
    selection: canonicalCamelot(selectedTrack),
    last: canonicalCamelot(lastTrack),
  };
  const activeWheelSource = resolveKeyWheelSource(keyWheelSource, wheelKeys);
  const wheelTrack = activeWheelSource === "playing" ? playingTrack
    : activeWheelSource === "selection" ? selectedTrack : lastTrack;
  return (
    <>
      {/* key compatibility */}
      <GlassPanel className="p-4">
        <SectionHeader>Συμβατότητα key</SectionHeader>
        <KeyWheelSourceControl value={activeWheelSource} keys={wheelKeys} onChange={setKeyWheelSource}
          unavailable={{
            playing: playingTrackId === null ? "Δεν παίζει κομμάτι" : !playingTrack ? "Το κομμάτι δεν είναι διαθέσιμο" : "Χωρίς αναγνωρισμένο key",
            selection: selectedTrack ? "Χωρίς αναγνωρισμένο key" : "Επίλεξε κομμάτι",
            last: lastTrack ? "Χωρίς αναγνωρισμένο key" : "Το set είναι άδειο",
          }} />
        {activeWheelSource || setTracks.length > 0 ? (
          <div className="mt-3 flex flex-col items-center gap-2">
            <KeyWheel counts={keyCounts} selected={activeWheelSource ? wheelKeys[activeWheelSource] : null} size={236} />
            <div aria-live="polite" className="w-full text-center text-2xs text-cm-muted">
              {activeWheelSource ? <>
                <div className="truncate" title={wheelTrack?.title || wheelTrack?.file_name}>
                  {KEY_WHEEL_SOURCE_LABELS[activeWheelSource]}: {wheelTrack?.title || wheelTrack?.file_name}
                </div>
                <span className="font-mono text-cm-cyan">{wheelKeys[activeWheelSource]}</span> — τα τονισμένα ταιριάζουν αρμονικά
              </> : "Επίλεξε κομμάτι με αναγνωρισμένο key για να δεις συμβατότητα."}
            </div>
          </div>
        ) : (
          <div aria-live="polite" className="mt-3 text-xs text-cm-faint">Πρόσθεσε, επίλεξε ή παίξε κομμάτι με αναγνωρισμένο key για να δεις το wheel.</div>
        )}
      </GlassPanel>
    </>
  );
}
