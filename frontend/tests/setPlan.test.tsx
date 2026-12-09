import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { AutoSetForm, PlanArcCurve, SetPlanView } from "../src/components/AutoSetDialog";
import {
  DEFAULT_PLAN_FORM, PLAN_MAX_MINUTES, PLAN_MAX_TRACKS, PLAN_MIN_MINUTES, SET_PLAN_ARCS, SET_PLAN_ARC_LABEL,
  defaultPlanTitle, energyBandName, planClock, planKey, planReasonText, planRequest, planShortText, planSummaryText,
} from "../src/lib/setPlan";
import type { SetPlan, SetPlanRow, Track } from "../src/lib/types";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/g, " ");

function row(id: number, patch: Partial<SetPlanRow> = {}): SetPlanRow {
  return {
    track_id: id, artist: `Artist ${id}`, title: `Title ${id}`, file_name: `${id}.wav`, bpm: 145, key: "A minor",
    key_uncertain: false, energy: null, energy_band: null, personal_status: "approved", set_role: null, style: null,
    duration: 420, start_seconds: (id - 1) * 420, score: id > 1 ? 30 : null, match: id > 1 ? 88 : null,
    reasons: id > 1 ? ["+ BPM close: 145->145", "+ key match 8a", "+ energy band on target: 4"] : [],
    target_band: 4, into_end: false, ...patch,
  };
}

const plan: SetPlan = {
  rows: [row(1, { energy_band: 2, target_band: 2 }), row(2, { energy_band: 4 }), row(3, { into_end: true,
    reasons: ["+ → into B key adjacent 8a->9a", "- played recently"] }), row(4)],
  summary: {
    track_count: 4, duration_seconds: 1680, short: false, capped: false, arc: "journey", key_pairs: 3, key_compatible: 3,
    bpm_min: 145, bpm_max: 145, mean_match: 88, energy_rated: 2, on_arc: 1, milliseconds: 120,
  },
};

describe("the planner's twins", () => {
  test("the arcs are the backend's, in its order", () => {
    const route = read("../../backend/app/api/set_plan.py");
    const service = read("../../backend/app/services/set_planner.py");
    const literal = `Literal[${SET_PLAN_ARCS.map(a => `"${a}"`).join(", ")}]`;
    expect(route).toContain(`arc: ${literal} = "journey"`);
    expect(service).toContain(`ARCS = (${SET_PLAN_ARCS.map(a => `"${a}"`).join(", ")})`);
    expect(Object.keys(SET_PLAN_ARC_LABEL)).toEqual([...SET_PLAN_ARCS]);
  });

  test("the length limits are the backend's", () => {
    const service = read("../../backend/app/services/set_planner.py");
    expect(service).toContain(`MAX_TRACKS = ${PLAN_MAX_TRACKS}\n`);
    expect(service).toContain(`MAX_MINUTES = ${PLAN_MAX_MINUTES}\n`);
    expect(service).toContain(`not ${PLAN_MIN_MINUTES} <= opts.minutes <= MAX_MINUTES`);
  });
});

describe("the request", () => {
  const form = { ...DEFAULT_PLAN_FORM, startId: 7 };

  test("the defaults: 90 minutes on the journey arc, ±4 BPM, nothing left out", () => {
    expect(planRequest(form)).toEqual({ start_track_id: 7, arc: "journey", bpm_drift: 4, minutes: 90,
      exclude_in_sets: false, approved_only: false, energy_rated_only: false });
  });

  test("every option reaches the body", () => {
    expect(planRequest({ ...form, endId: 9, lengthKind: "tracks", tracks: "12", drift: "free", played: "30",
      arc: "rising", excludeInSets: true, approvedOnly: true, energyRatedOnly: true })).toEqual({
      start_track_id: 7, end_track_id: 9, track_count: 12, arc: "rising", bpm_drift: null, exclude_played_days: 30,
      exclude_in_sets: true, approved_only: true, energy_rated_only: true });
    expect(planRequest({ ...form, endId: 7 })).not.toHaveProperty("end_track_id");
  });

  test("a form that cannot be sent says why, in Greek", () => {
    expect(planRequest({ ...form, startId: null })).toBe("Διάλεξε αρχικό track.");
    expect(planRequest({ ...form, minutes: "5" })).toContain("από 10 έως 600 λεπτά");
    expect(planRequest({ ...form, minutes: "9a" })).toContain("λεπτά");
    expect(planRequest({ ...form, lengthKind: "tracks", tracks: "81" })).toContain("από 2 έως 80");
    expect(planRequest({ ...form, lengthKind: "tracks", tracks: "2", endId: 9 })).toContain("από 3 έως 80");
  });
});

describe("the words", () => {
  test("summary, clock, keys, bands and reasons", () => {
    expect(planSummaryText(plan.summary)).toBe("4 κομμάτια · 28' · BPM 145 · συμβατά key 3/3 · μέσο ταίριασμα 88");
    expect(planClock(65)).toBe("1:05");
    expect(planClock(3725)).toBe("1:02:05");
    expect(planKey({ key: "A minor", key_uncertain: true })).toBe("8A?");
    expect(planKey({ key: null, key_uncertain: false })).toBe("—");
    expect(energyBandName(5)).toBe("αιχμή");
    expect(energyBandName(null)).toBe("—");
    expect(planReasonText("+ → into B key adjacent 8a->9a")).toBe("+ → προς το τελικό track: γειτονικό key 8A→9A");
    expect(planReasonText("+ BPM between A and B: 140->142->144")).toBe("+ BPM ανάμεσα στο προηγούμενο και στο τελικό track: 140→142→144");
    expect(planReasonText("+ noted this→B worked: 4/5")).toBe("+ σημείωση αυτό→τελικό track δούλεψε: 4/5");
    expect(planReasonText("- σημειώθηκε ότι η μετάβαση A→αυτό δεν δούλεψε")).toBe("- σημειώθηκε ότι η μετάβαση από το προηγούμενο σε αυτό δεν δούλεψε");
    expect(defaultPlanTitle(new Date(2026, 11, 9))).toBe("Αυτόματο set · 9/12");
  });

  test("a short plan says so; a whole one says nothing", () => {
    expect(planShortText(plan.summary, false)).toBeNull();
    const short = planShortText({ ...plan.summary, short: true }, true)!;
    expect(short).toContain("μόνο 4 κομμάτια");
    expect(short).toContain("τελικό track");
    const capped = planShortText({ ...plan.summary, short: true, capped: true, track_count: 80 }, true)!;
    expect(capped).toContain("όριο των 80 κομματιών");
    expect(capped).not.toContain("απόκλιση BPM");
  });
});

describe("the dialog's parts", () => {
  test("the plan lists every row with its Greek reasons, and the curve draws the rated tracks", () => {
    const html = renderToStaticMarkup(<SetPlanView plan={plan} withEnd />);
    expect(html.match(/data-plan-row/g)).toHaveLength(4);
    const words = text(html);
    expect(words).toContain("Αρχή του set");
    expect(words).toContain("ενέργεια στον στόχο: ώθηση");
    expect(words).toContain("προς το τελικό track");
    expect(words).toContain("παίχτηκε πρόσφατα");
    for (const english of ["energy band", "into B", "played recently", "key match"]) expect(words).not.toContain(english);
    expect(renderToStaticMarkup(<PlanArcCurve plan={plan} />).match(/data-plan-dot/g)).toHaveLength(2);
  });

  test("the form is Greek, and without a track to start from it says where to find one", () => {
    const none = text(renderToStaticMarkup(<AutoSetForm form={DEFAULT_PLAN_FORM} starts={[]} onChange={() => {}} />));
    expect(none).toContain("φόρτωσέ το σε deck");
    for (const word of ["Αρχικό track", "Καμπύλη ενέργειας", "Απόκλιση BPM", "Να μείνουν έξω", "απόφυγε"]) expect(none).toContain(word);
    const track = { id: 3, title: "T", artist: "A", file_name: "t.wav" } as Track;
    const some = renderToStaticMarkup(<AutoSetForm form={{ ...DEFAULT_PLAN_FORM, startId: 3 }}
      starts={[{ key: "deck-a", label: "Deck A", track }]} onChange={() => {}} />);
    expect(text(some)).not.toContain("φόρτωσέ το σε deck");
  });

  test("only the DJ profile offers it, from the set menu", () => {
    const actions = read("../src/components/SetActions.tsx");
    expect(actions).toContain('label: "Αυτόματο set…"');
    expect(actions).toContain("...(onAutoSet ?");
    const page = read("../src/pages/SetBuilder.tsx");
    expect(page).toContain('onAutoSet={libraryProfile === "dj" ? () => setAutoSet(true) : undefined}');
    expect(page).toContain('{libraryProfile === "dj" && (\n      <AutoSetDialog');
  });
});
