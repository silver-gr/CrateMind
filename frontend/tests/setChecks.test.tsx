import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import SetChecks from "../src/components/SetChecks";
import SetTimeline from "../src/components/SetTimeline";
import { pairWarnings, placeOf, riskLines, riskReasonText, warningLines, warningText, type SetWarning } from "../src/lib/setChecks";
import type { SetAnalysis, SetTrackRow } from "../src/lib/types";

const warning = (over: Partial<SetWarning>): SetWarning => ({ kind: "bpm_jump", from_position: 0, to_position: 1, message: "BPM jump 145->156", ...over });
const analysis = (over: Partial<SetAnalysis> = {}): SetAnalysis => ({
  track_count: 3, total_duration: 0, bpm_curve: [], energy_curve: [], darkness_curve: [], repeated_artists: {},
  risky_tracks: [], not_approved: [], transition_warnings: [], style_breaks: [], ...over,
} as SetAnalysis);
const rows = [0, 2, 5].map(position => ({ position, track: { id: position + 10 }, profile: null }) as unknown as SetTrackRow);

describe("the set's risk list and warnings, in Greek", () => {
  test("each reason and each warning has its Greek text", () => {
    expect(["retired", "avoid", "floor"].map(riskReasonText)).toEqual(["αποσυρμένο", "απόφυγε", "ρίσκο για το floor"]);
    expect(warningText(warning({ from_bpm: 145, to_bpm: 156.4 }))).toBe("Άλμα BPM 145 → 156");
    expect(warningText(warning({ kind: "same_artist", artist: "One" }))).toBe("Ο ίδιος καλλιτέχνης στη σειρά: One");
    expect(warningText(warning({ kind: "two_vocals" }))).toBe("Δύο φωνητικά στη σειρά");
    expect(warningText(warning({ kind: "noted_clash", rating: 1 }))).toBe("Σημειωμένο clash (1/5)");
    expect(warningText(warning({ kind: "noted_clash", rating: 2 }))).toBe("Σημειωμένο clash (2/5)");
    expect(warningText(warning({ kind: "noted_clash" }))).toBeNull(); // a server that sent no rating
    expect(warningLines({ transition_warnings: [warning({ kind: "noted_clash", rating: 2, from_position: 2, to_position: 5, message: "noted clash 2/5" })] }, [0, 2, 5]))
      .toEqual([{ position: 5, from: 2, to: 3, text: "Σημειωμένο clash (2/5)" }]);
  });

  test("a pair note rated from the controller reloads the open set's analysis too", () => {
    // The open set's listeners live in the hook «Χτίσιμο set» shares with the Library's set column.
    const page = readFileSync(new URL("../src/lib/useSetEditor.ts", import.meta.url), "utf8");
    const listener = page.slice(page.indexOf("// A transition note was rated from the controller"), page.indexOf('window.removeEventListener("cratemind:pair-note", reload)'));
    expect(listener).toContain("api.listAllPairNotes()");
    expect(listener).toContain("if (id !== null) api.setAnalysis(id).then(next => { if (alive && activeSetId.current === id) { setAnalysis(next); setAnalysisRows(rowsRef.current); } })");
  });

  test("an unknown reason or kind, or a warning without its numbers, is never shown and never falls back to English", () => {
    expect(riskReasonText("weirdness")).toBeNull();
    expect(warningText(warning({ kind: "note_clash" }))).toBeNull();
    expect(warningText(warning({}))).toBeNull(); // a bpm_jump from a server that sent no tempos
    expect(warningText(warning({ kind: "same_artist" }))).toBeNull();
    const lines = warningLines({ transition_warnings: [warning({ kind: "note_clash" }), warning({ kind: "two_vocals", to_position: 2 })] }, [0, 2, 5]);
    expect(lines).toEqual([{ position: 2, from: 1, to: 2, text: "Δύο φωνητικά στη σειρά" }]);
    for (const text of [...["retired", "avoid", "floor"].map(riskReasonText), warningText(warning({ from_bpm: 1, to_bpm: 2 })), warningText(warning({ kind: "two_vocals" }))]) {
      expect(text).not.toMatch(/jump|same artist|back-to-back|vocal|risky|retired|avoid/);
    }
  });

  test("a row's number is its place in the timeline, whatever gaps its stored position has", () => {
    expect([placeOf([0, 2, 5], 0), placeOf([0, 2, 5], 5), placeOf([0, 2, 5], 3)]).toEqual([1, 3, null]);
    const risks = riskLines({ risky_tracks: [
      { position: 5, track_id: 1, label: "Artist - Title", reason: "floor" },
      { position: 2, track_id: 2, label: " - Untitled", reason: "avoid" },
      { position: 9, track_id: 3, label: "gone", reason: "retired" },
      { position: 0, track_id: 4, label: "odd", reason: "other" as "floor" },
    ] }, [0, 2, 5]);
    expect(risks).toEqual([
      { position: 5, place: 3, label: "Artist - Title", reason: "floor", text: "ρίσκο για το floor" },
      { position: 2, place: 2, label: "Untitled", reason: "avoid", text: "απόφυγε" },
    ]);
  });
});

describe("the pair rows' warning chips", () => {
  const set = [0, 2, 5].map((position, i) => ({ position, track: { id: [10, 11, 12][i] } }));
  test("keyed by the two tracks, with the list's own words; a BPM jump is the row's ± BPM pill, so no chip", () => {
    const chips = pairWarnings({ transition_warnings: [
      warning({ from_position: 0, to_position: 2, from_bpm: 140, to_bpm: 150 }),
      warning({ kind: "same_artist", artist: "One", from_position: 0, to_position: 2 }),
      warning({ kind: "two_vocals", from_position: 2, to_position: 5 }),
      warning({ kind: "noted_clash", rating: 1, from_position: 2, to_position: 5 }),
      warning({ kind: "note_clash", from_position: 2, to_position: 5 }),
      warning({ kind: "two_vocals", from_position: 5, to_position: 9 }),
    ] }, set);
    expect(chips).toEqual({
      "10-11": [{ kind: "same_artist", text: "Ο ίδιος καλλιτέχνης στη σειρά: One", tone: "amber" }],
      "11-12": [{ kind: "two_vocals", text: "Δύο φωνητικά στη σειρά", tone: "amber" }, { kind: "noted_clash", text: "Σημειωμένο clash (1/5)", tone: "rose" }],
    });
    expect(pairWarnings(null, set)).toEqual({});
  });

  test("the timeline shows them on the pair row, in the DJ profile only", () => {
    const noop = () => {};
    const tracks = [10, 11].map((id, position) => ({ position, profile: null, track: { id, file_name: `${id}.mp3`, title: `T${id}`, absolute_path: "/x", extension: ".mp3", play_count: 0, missing: false } })) as unknown as SetTrackRow[];
    const chips = { "10-11": [{ kind: "two_vocals", text: "Δύο φωνητικά στη σειρά", tone: "amber" as const }] };
    const html = (profile: "dj" | "therapy") => renderToString(<SetTimeline rows={tracks} pairNotes={{}} onReorder={noop} onMove={noop}
      onRemove={noop} onPlay={noop} onBridge={noop} warnings={chips} profile={profile} />);
    expect(html("dj")).toContain('data-pair-warning="two_vocals"');
    expect(html("dj")).toContain("Δύο φωνητικά στη σειρά");
    expect(html("therapy")).not.toContain("Δύο φωνητικά στη σειρά");
  });
});

describe("SetChecks", () => {
  test("nothing to show renders nothing", () => {
    expect(renderToString(<SetChecks analysis={analysis()} rows={rows} onJump={() => {}} />)).toBe("");
  });

  test("the risk list only, each row a button that names the place and the reason; the warnings are on the pair rows", () => {
    const html = renderToString(<SetChecks rows={rows} onJump={() => {}} analysis={analysis({
      risky_tracks: [{ position: 2, track_id: 12, label: "Artist - Title", reason: "floor" }],
      transition_warnings: [warning({ from_position: 2, to_position: 5, from_bpm: 145, to_bpm: 156 })],
    })} />).replace(/<!-- -->/g, "");
    expect(html).toContain(">Ρίσκο<");
    expect(html).toContain('title="2. Artist - Title"');
    expect(html).toContain(">ρίσκο για το floor<");
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).not.toContain("Μεταβάσεις");
    expect(html).not.toContain("Άλμα BPM");
    const onlyWarnings = renderToString(<SetChecks rows={rows} onJump={() => {}} analysis={analysis({ transition_warnings: [warning({ from_bpm: 1, to_bpm: 20 })] })} />);
    expect(onlyWarnings).toBe("");
  });

  test("Set Builder shows it in the DJ profile only, and lands every jump the same way", () => {
    const page = readFileSync(new URL("../src/components/SetInfoCards.tsx", import.meta.url), "utf8");
    expect(page).toContain('{libraryProfile === "dj" && <SetChecks analysis={analysis} rows={rows} onJump={jumpToRow} />}');
    expect(page.match(/onJump=\{jumpToRow\}/g)).toHaveLength(2);
    expect(page.indexOf("<RepeatedArtists")).toBeLessThan(page.indexOf("<SetChecks"));
    // The count of tracks without a human approval is gone: each row shows its status.
    expect(page).not.toContain("χωρίς ανθρώπινη έγκριση");
    expect(page).not.toContain("not_approved");
    expect(readFileSync(new URL("../src/lib/labels.ts", import.meta.url), "utf8")).not.toContain("translateSetWarning");
  });
});
