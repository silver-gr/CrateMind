// The Greek of the set analysis's risk list and transition warnings (GET /sets/{id}/analysis). Pure.
import type { SetAnalysis } from "./types";

export type RiskyTrack = SetAnalysis["risky_tracks"][number];
export type SetWarning = SetAnalysis["transition_warnings"][number];

const RISK_REASON: Record<string, string> = { retired: "αποσυρμένο", avoid: "απόφυγε", floor: "ρίσκο για το floor" };

/** Why a track is on the risk list; null for a reason this build does not know (the row is then not shown). */
export const riskReasonText = (reason: string): string | null => RISK_REASON[reason] ?? null;

/** One warning between two neighbours; null for a kind this build does not know (never shown, never in English). */
export function warningText(warning: SetWarning): string | null {
  switch (warning.kind) {
    case "bpm_jump":
      return typeof warning.from_bpm === "number" && typeof warning.to_bpm === "number"
        ? `Άλμα BPM ${Math.round(warning.from_bpm)} → ${Math.round(warning.to_bpm)}` : null;
    case "same_artist": return warning.artist ? `Ο ίδιος καλλιτέχνης στη σειρά: ${warning.artist}` : null;
    case "two_vocals": return "Δύο φωνητικά στη σειρά";
    case "noted_clash": return typeof warning.rating === "number" ? `Σημειωμένο clash (${warning.rating}/5)` : null;
    default: return null;
  }
}

/** A stored position's place in the timeline (1-based); positions can have gaps. Null when the row is not there. */
export function placeOf(positions: readonly number[], position: number): number | null {
  const index = positions.indexOf(position);
  return index < 0 ? null : index + 1;
}

export type RiskLine = { position: number; place: number; label: string; reason: RiskyTrack["reason"]; text: string };
export type WarningLine = { position: number; from: number; to: number; text: string };

/** The risk list's rows, in set order; a row with an unknown reason or outside the loaded rows is left out. */
export function riskLines(analysis: Pick<SetAnalysis, "risky_tracks">, positions: readonly number[]): RiskLine[] {
  return (analysis.risky_tracks ?? []).flatMap(track => {
    const [place, text] = [placeOf(positions, track.position), riskReasonText(track.reason)];
    return place == null || text == null ? [] : [{ position: track.position, place, label: track.label.replace(/^ - /, ""), reason: track.reason, text }];
  });
}

/** The warnings' rows; a click goes to the incoming track (`position`). */
export function warningLines(analysis: Pick<SetAnalysis, "transition_warnings">, positions: readonly number[]): WarningLine[] {
  return (analysis.transition_warnings ?? []).flatMap(warning => {
    const [from, to, text] = [placeOf(positions, warning.from_position), placeOf(positions, warning.to_position), warningText(warning)];
    return from == null || to == null || text == null ? [] : [{ position: warning.to_position, from, to, text }];
  });
}
