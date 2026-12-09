import { useMemo } from "react";
import { Clusters } from "../lib/icons";
import { familyNames, familyOfTrack, useSoundFamilies, type SoundFamiliesResult } from "../lib/soundFamilies";
import { Tip } from "./ui/tooltip";

const CHIP = "inline-flex max-w-full items-center gap-1 rounded-md border border-cm-violet/40 bg-cm-violet/10 px-2 text-xs leading-[22px] text-cm-violet";

/** The chip as drawn, from the families' answer: nothing when the track has no family. */
export function SoundFamilyChipView({ data, trackId, onShow }: { data: SoundFamiliesResult | null; trackId: number; onShow?: (id: number) => void }) {
  const family = familyOfTrack(data, trackId);
  const name = useMemo(() => (data && family ? familyNames(data.families).get(family.id) : undefined), [data, family]);
  if (!family || !name) return null;
  const body = <><Clusters aria-hidden="true" className="size-3.5 shrink-0" /><span className="truncate">{name}</span></>;
  return (
    <div data-sound-family={family.id} className="mt-1.5 flex justify-center">
      {onShow ? (
        <Tip text={`Οικογένεια ήχου: δείξε τα ${family.count.toLocaleString("el-GR")} tracks της`}>
          <button type="button" className={`${CHIP} hover:bg-cm-violet/20 focus-visible:outline-2 focus-visible:outline-cm-cyan`}
            aria-label={`Οικογένεια ήχου ${name}: δείξε τα tracks της`} onClick={() => onShow(family.id)}>{body}</button>
        </Tip>
      ) : <span className={CHIP} title={`Οικογένεια ήχου: ${name}`}>{body}</span>}
    </div>
  );
}

/** The track card's «Οικογένειες ήχου» chip (both profiles): the family's name; a press shows the family's tracks. */
export function SoundFamilyChip({ trackId, onShow }: { trackId: number; onShow?: (id: number) => void }) {
  const { data } = useSoundFamilies();
  return <SoundFamilyChipView data={data} trackId={trackId} onShow={onShow} />;
}
