/**
 * Where the DJ wants the energy of the next suggestion to go, against the last track (Set Builder, DJ profile).
 * The backend's `RecommendQuery.energy_direction` takes the same four words; "free" is its default and is never sent,
 * so a request on «Ελεύθερα» is byte for byte the request from before the control.
 */
export const ENERGY_DIRECTIONS = ["free", "hold", "up", "down"] as const;
export type EnergyDirection = (typeof ENERGY_DIRECTIONS)[number];

export const ENERGY_DIRECTION_LABEL: Record<EnergyDirection, string> = {
  free: "Ελεύθερα",
  hold: "Κράτα",
  up: "Ανέβα",
  down: "Κατέβα",
};

/** The request field for a direction: nothing for "free". */
export function directionField(direction: EnergyDirection): { energy_direction?: Exclude<EnergyDirection, "free"> } {
  return direction === "free" ? {} : { energy_direction: direction };
}

/** `body` asking for `direction`, whatever direction it asked for before; every other field stays, in its place. */
export function withDirection(body: Record<string, unknown>, direction: EnergyDirection): Record<string, unknown> {
  const { energy_direction: _before, ...rest } = body;
  return { ...rest, ...directionField(direction) };
}
