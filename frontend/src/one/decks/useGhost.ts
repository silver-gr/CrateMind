/** The preview: beside a loaded deck the empty one shows the current row of the active pane, as it would stand there. */
import { useEffect, useMemo, useState } from "react";
import { buildBeatGrid, useBeatGridDto, type BeatGrid } from "../../lib/beatGrid";
import { useMixStatus } from "../../lib/mix/mixSession";
import { usePlayer, type DeckId } from "../../lib/player";
import { effectiveBpm } from "../../lib/tempo";
import { useDownbeat } from "../../lib/trackDownbeat";
import type { Track } from "../../lib/types";
import { useCurrentRow } from "../keys";

/** `settled`: he stayed on the row, so its waves, parts and beats may be asked for. */
export interface Ghost { deck: DeckId; track: Track; grid: BeatGrid | null; settled: boolean }
const REST_MS = 300;

export function useGhost(): Ghost | null {
  const { A, B } = usePlayer().slots;
  const idle = useMixStatus() === "idle";
  const row = useCurrentRow();
  const deck: DeckId | null = A.track && !B.track ? "B" : B.track && !A.track ? "A" : null;
  const track = deck && idle && row && row.id !== (A.track ?? B.track)?.id ? row : null;
  const id = track?.id ?? null;
  const [rested, setRested] = useState<number | null>(null);
  useEffect(() => {
    if (id === null) return;
    const timer = setTimeout(() => setRested(id), REST_MS);
    return () => clearTimeout(timer);
  }, [id]);
  const settled = id !== null && rested === id;
  const dto = useBeatGridDto(settled ? id : null), downbeat = useDownbeat(settled ? id : null).value;
  return useMemo(() => deck && track && {
    deck, track, settled, grid: settled ? buildBeatGrid(dto, effectiveBpm(track), null, downbeat) : null,
  }, [deck, track, settled, dto, downbeat]);
}
