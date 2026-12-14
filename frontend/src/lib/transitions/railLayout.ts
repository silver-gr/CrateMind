import { NARROW_WINDOW_PX } from "./dualWaveform";

const GAP = 8;
const WINDOW_INSET = 12;
const GRIP_ZONE = 8;
const GRIP_HALF_WIDTH = 4;
const PLAY_PADDING = 6;
/** Fixed width of the compact «+N» warning when the rail cannot fit all the chips. */
export const WARNING_OVERFLOW_WIDTH = 32;

interface RailInput {
  width: number;
  x0: number;
  x1: number;
  lengthWidth: number;
  playWidth: number;
  /** The warnings' uncollapsed width, from `data-natural-width`. */
  warningsNaturalWidth: number;
  introWidth: number;
}

/** CSS-pixel left edges, except `playX` (the button centre). A missing side group has width zero. */
export function railLayout({ width, x0, x1, lengthWidth, playWidth, warningsNaturalWidth, introWidth }: RailInput) {
  const end = width - GAP;
  const halfPlay = playWidth / 2;
  const hasGrips = x1 - x0 >= NARROW_WINDOW_PX;
  let zones = hasGrips ? [x0, x1] : [];
  const beforeIntro = introWidth ? GAP : 0;

  // Snap a group's left edge clear of the grip zones, in the direction of the push.
  function pushRight(x: number, size: number) {
    for (const grip of zones) {
      if (x + size > grip - GRIP_ZONE && x < grip + GRIP_ZONE) x = grip + GRIP_ZONE;
    }
    return x;
  }
  function pushLeft(x: number, size: number) {
    for (let i = zones.length - 1; i >= 0; i--) {
      const grip = zones[i];
      if (x + size > grip - GRIP_ZONE && x < grip + GRIP_ZONE) x = grip - GRIP_ZONE - size;
    }
    return x;
  }

  function bounds() {
    const firstLength = lengthWidth ? pushRight(GAP, lengthWidth) : GAP;
    const firstPlay = firstLength + lengthWidth + (lengthWidth ? GAP : 0);
    const lastIntro = introWidth ? pushLeft(end - introWidth, introWidth) : end;
    const warningLimit = lastIntro - beforeIntro;
    const fixedRoom = warningLimit - firstPlay - playWidth;

    // Find the widest uninterrupted warning slot between the other controls.
    let roomStart = firstPlay + playWidth + GAP;
    let maxRoom = 0;
    for (const grip of zones) {
      maxRoom = Math.max(maxRoom, Math.min(warningLimit, grip - GRIP_ZONE) - roomStart);
      roomStart = Math.max(roomStart, grip + GRIP_ZONE);
    }
    return { firstLength, firstPlay, lastIntro, warningLimit, fixedRoom, maxRoom: Math.max(maxRoom, warningLimit - roomStart) };
  }

  let edges = bounds();
  const minimumWarning = Math.min(warningsNaturalWidth, WARNING_OVERFLOW_WIDTH);
  // On a very crowded rail, a grip can split the space into pieces too small for a fixed control.
  // The grips are still reachable on the lanes. Keep as many rail grip zones clear as the controls permit.
  if (hasGrips && (edges.fixedRoom < 0 || edges.maxRoom < minimumWarning)) {
    zones = [x0];
    const startOnly = bounds();
    zones = [x1];
    edges = bounds();
    if (startOnly.maxRoom > edges.maxRoom || (startOnly.maxRoom === edges.maxRoom && startOnly.fixedRoom > edges.fixedRoom)) {
      zones = [x0];
      edges = startOnly;
    }
    if (edges.fixedRoom < 0 || edges.maxRoom < minimumWarning) {
      zones = [];
      edges = bounds();
    }
  }

  const { firstLength, firstPlay, lastIntro, warningLimit, maxRoom } = edges;
  const warningSize = Math.min(warningsNaturalWidth, maxRoom);
  const lastPlayEnd = warningSize
    ? pushLeft(warningLimit - warningSize, warningSize) - GAP
    : warningLimit;

  // Place play as near the window's centre as the ordered groups and rail edges permit.
  const playLeft = Math.max(firstPlay, Math.min((x0 + x1) / 2 - halfPlay, lastPlayEnd - playWidth));
  const playX = playLeft + halfPlay;
  const playEnd = playLeft + playWidth;

  const lengthIn = x0 + WINDOW_INSET;
  const lengthIdeal = lengthIn + lengthWidth + GAP <= playLeft ? lengthIn : x0 - WINDOW_INSET - lengthWidth;
  const lengthX = lengthWidth
    ? Math.max(firstLength, pushLeft(Math.min(lengthIdeal, playLeft - GAP - lengthWidth), lengthWidth))
    : GAP;

  const warningsX = warningSize ? pushRight(playEnd + GAP, warningSize) : playEnd;
  const firstIntro = warningsX + warningSize + GAP;
  const introIn = x1 - WINDOW_INSET - introWidth;
  const introIdeal = firstIntro <= introIn ? introIn : x1 + WINDOW_INSET;
  const introX = introWidth ? Math.min(lastIntro, pushRight(Math.max(firstIntro, introIdeal), introWidth)) : end;

  // The warnings get the whole contiguous room, even if they currently need less of it.
  let warningEnd = introX - beforeIntro;
  for (const grip of zones) {
    if (warningsX <= grip - GRIP_ZONE) warningEnd = Math.min(warningEnd, grip - GRIP_ZONE);
  }
  const warningsWidth = warningSize ? warningEnd - warningsX : 0;
  const showGrip = (x: number) => hasGrips && Math.abs(x - playX) > halfPlay + PLAY_PADDING + GRIP_HALF_WIDTH;
  return { lengthX, playX, warningsX, warningsWidth, introX, startGrip: showGrip(x0), endGrip: showGrip(x1) };
}

export const formatSeconds = (seconds: number) => `${seconds.toFixed(1).replace(".", ",")} s`;
