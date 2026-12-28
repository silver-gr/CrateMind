/**
 * A ref callback that holds a box at the next whole pixel of width once it is laid out (.claude/rules/whole-pixels.md).
 * A menu is as wide as its widest row and a key cap as its word, so both are a fraction of a pixel wide, and whatever
 * stands at their right edge or centred inside them stands on that fraction: on a 1x display its edges draw soft.
 * It reads the computed width, which a scale during an entrance does not change, and leaves a whole width alone.
 */
export function holdWholeWidth(box: HTMLElement | null): void {
  if (!box) return;
  const width = Number.parseFloat(getComputedStyle(box).width);
  if (width > 0 && Math.abs(width - Math.round(width)) > 0.01) box.style.minWidth = `${Math.ceil(width)}px`;
}
