/** Today's strip of a track's parts, in a box of `w` pixels. */
import { useMemo, type ComponentProps } from "react";
import { PartStripView } from "../../components/structure/PartStrip";

/**
 * The strip places its chips by shares of the width: moved to the nearest pixel, none stands on a fraction (a hair more, since WebKit
 * cuts a share down to a 64th of a pixel). A name begins at the left and not in the middle (`.one-parts`), so it needs a little more
 * room before it is written in full.
 */
export function WholeParts({ chips, duration, w, ...strip }: Omit<ComponentProps<typeof PartStripView>, "width" | "rootRef"> & { w: number }) {
  const whole = useMemo(() => {
    const at = (seconds: number, hair: number) => (Math.round(seconds / duration * w) + hair) * duration / w;
    return chips.map(chip => ({ ...chip, start_s: at(chip.start_s, .01), end_s: at(chip.end_s, .02) }));
  }, [chips, duration, w]);
  return <PartStripView {...strip} chips={whole} duration={duration} width={w * .94} />;
}
