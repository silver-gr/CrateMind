/**
 * «Προτάσεις από τον ήχο»: the payload of `GET /tracks/{id}/rating-hints` (backend/app/api/tracks.py
 * get_rating_hints, services/rating_hints.py) and the hook the rating meters read it through.
 *
 * A hint is only ever shown: a meter with no value draws the suggested band as a dashed outline, and only a press (or a
 * key or a pad, as today) writes a rating. Nothing here writes. The switch is `Prefs.ratingHints`.
 */
import { useEffect, useState } from "react";
import { api } from "./api";
import { PROFILE_UPDATED } from "./profileUpdates";
import type { BandScale } from "./tasteProfile";
import type { BandHint } from "../components/ui/BandMeter";

export type RatingHints = {
  track_id: number;
  /** One per suggestion type that is on and has an answer for this track; a type that is off is never sent. */
  hints: Partial<Record<BandScale, BandHint>>;
};

/** «Προτάσεις από τον ήχο»: what the switch does, and that it never writes (lib/ratingHints.ts). */
export const RATING_HINTS_HELP =
  "Όταν ένα κομμάτι δεν έχει ακόμα «Σκοτεινότητα», η ζώνη που προτείνουν τα πιο κοντινά βαθμολογημένα κομμάτια σου (στον ήχο και στο BPM, πρώτα του ίδιου καλλιτέχνη) φαίνεται με διακεκομμένο περίγραμμα, στο «Χαρακτηρισμός tracks» και στην «Αξιολόγηση track». Δεν γράφεται τίποτα μόνο του: μόνο το πάτημά σου κρατά μια τιμή. Η ενέργεια και η μελωδία δεν έχουν ακόμα πρόταση, γιατί στις μετρήσεις δεν βγήκαν αρκετά καλές.";

const cache = new Map<number, RatingHints>();
let listening = false;

/** Ratings changed somewhere: every suggestion may move, so ask again. */
function listen() {
  if (listening || typeof window === "undefined") return;
  listening = true;
  window.addEventListener(PROFILE_UPDATED, () => cache.clear());
}

/** Keep only well-formed hints (a band 1..5 and a share 0..1); anything else is dropped, never shown. */
export function parseHints(raw: unknown): RatingHints | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as { track_id?: unknown; hints?: unknown };
  if (typeof r.track_id !== "number") return null;
  const hints: Partial<Record<BandScale, BandHint>> = {};
  if (r.hints && typeof r.hints === "object") {
    for (const scale of ["energy", "darkness", "melody"] as const) {
      const h = (r.hints as Record<string, unknown>)[scale] as { band?: unknown; confidence?: unknown } | undefined;
      if (h && Number.isInteger(h.band) && typeof h.confidence === "number" && h.confidence >= 0 && h.confidence <= 1) {
        hints[scale] = { band: h.band as number, confidence: h.confidence };
      }
    }
  }
  return { track_id: r.track_id, hints };
}

/** The track's suggestions while `enabled` (the switch on, the DJ profile); null while loading, off or on a failed read. */
export function useRatingHints(trackId: number | null | undefined, enabled: boolean): RatingHints | null {
  const [state, setState] = useState<RatingHints | null>(() => (trackId != null && enabled ? cache.get(trackId) ?? null : null));
  const [version, setVersion] = useState(0);
  useEffect(() => {
    listen();
    const bump = () => setVersion(v => v + 1);
    window.addEventListener(PROFILE_UPDATED, bump);
    return () => window.removeEventListener(PROFILE_UPDATED, bump);
  }, []);
  useEffect(() => {
    if (trackId == null || !enabled) { setState(null); return; }
    const kept = cache.get(trackId);
    if (kept) { setState(kept); return; }
    // No setState(null) here: after a rating write (a version bump) the old answer for this track stays until the new
    // one lands, so the dashed band does not blink on every press; another track's answer is never returned (below).
    let live = true;
    api.getRatingHints(trackId).then(raw => {
      const parsed = parseHints(raw);
      if (!live || !parsed) return;
      cache.set(trackId, parsed);
      setState(parsed);
    }).catch(() => { if (live) setState(null); });
    return () => { live = false; };
  }, [trackId, enabled, version]);
  return enabled && state?.track_id === trackId ? state : null;
}
