import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import SetChecks from "../src/components/SetChecks";
import { placeOf, riskLines, riskReasonText, warningLines, warningText, type SetWarning } from "../src/lib/setChecks";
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
    const page = readFileSync(new URL("../src/pages/SetBuilder.tsx", import.meta.url), "utf8");
    const listener = page.slice(page.indexOf("// A transition note was rated from the controller"), page.indexOf('window.removeEventListener("cratemind:pair-note", reload)'));
    expect(listener).toContain("api.listAllPairNotes()");
    expect(listener).toContain("if (id !== null) api.setAnalysis(id).then(next => { if (alive && activeSetId.current === id) setAnalysis(next); })");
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

describe("SetChecks", () => {
  test("nothing to show renders nothing", () => {
    expect(renderToString(<SetChecks analysis={analysis()} rows={rows} onJump={() => {}} />)).toBe("");
  });

  test("the two blocks show only when they have rows, each row a button that names the place and the reason", () => {
    const html = renderToString(<SetChecks rows={rows} onJump={() => {}} analysis={analysis({
      risky_tracks: [{ position: 2, track_id: 12, label: "Artist - Title", reason: "floor" }],
      transition_warnings: [warning({ from_position: 2, to_position: 5, from_bpm: 145, to_bpm: 156 })],
    })} />).replace(/<!-- -->/g, "");
    expect(html).toContain(">Ρίσκο<");
    expect(html).toContain(">Μεταβάσεις<");
    expect(html).toContain('title="2. Artist - Title"');
    expect(html).toContain(">ρίσκο για το floor<");
    expect(html).toContain(">2 → 3<");
    expect(html).toContain("Άλμα BPM 145 → 156");
    expect(html.match(/<button/g)).toHaveLength(2);
    expect(html).not.toContain("BPM jump");
    const onlyRisk = renderToString(<SetChecks rows={rows} onJump={() => {}} analysis={analysis({ risky_tracks: [{ position: 0, track_id: 10, label: "A - B", reason: "retired" }] })} />);
    expect(onlyRisk).toContain(">Ρίσκο<");
    expect(onlyRisk).not.toContain("Μεταβάσεις");
  });

  test("Set Builder shows it in the DJ profile only, and lands every jump the same way", () => {
    const page = readFileSync(new URL("../src/components/SetInfoCards.tsx", import.meta.url), "utf8");
    expect(page).toContain('{libraryProfile === "dj" && <SetChecks analysis={analysis} rows={rows} onJump={jumpToRow} />}');
    expect(page.match(/onJump=\{jumpToRow\}/g)).toHaveLength(2);
    expect(page.indexOf("<RepeatedArtists")).toBeLessThan(page.indexOf("<SetChecks"));
    expect(page.indexOf("<SetChecks")).toBeLessThan(page.indexOf("χωρίς ανθρώπινη έγκριση"));
    expect(readFileSync(new URL("../src/lib/labels.ts", import.meta.url), "utf8")).not.toContain("translateSetWarning");
  });
});
