import { TriangleAlert } from "../lib/icons";
import { holdWholeWidth } from "../lib/wholeWidth";

/** «⚠ λείπει» at the right end of a row's title, for a track whose file the last scan did not find. There, and held at a
 *  whole width, it stands on whole pixels; right after the title it stood wherever the title's text ended. The icon is
 *  inline, so the word keeps the title's baseline. */
export function MissingMark() {
  return (
    <span ref={holdWholeWidth} data-missing-mark title="Λείπει το αρχείο" className="ml-auto shrink-0 text-2xs whitespace-nowrap text-cm-amber">
      <TriangleAlert aria-hidden="true" className="mr-1 inline size-3 align-[-2px]" />λείπει
    </span>
  );
}
