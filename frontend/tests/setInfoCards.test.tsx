import { describe, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import SetInfoCards from "../src/components/SetInfoCards";
import SetKeyWheelCard from "../src/components/SetKeyWheelCard";
import type { SetAnalysis, SetTrackRow, Track } from "../src/lib/types";

const analysis: SetAnalysis = {
  track_count: 2, total_duration: 840, bpm_curve: [145, 146], energy_curve: [6, 8], darkness_curve: [4, 6],
  valence_curve: [5, 6], repeated_artists: {}, risky_tracks: [], not_approved: [],
  transition_warnings: [{ kind: "bpm_jump", from_position: 0, to_position: 1, message: "BPM jump", from_bpm: 145, to_bpm: 156 }], style_breaks: [],
};
const track = (id: number, key: string): Track => ({ id, title: `T${id}`, file_name: `t${id}.mp3`, key_text: key, duration: 420 }) as unknown as Track;
const rows: SetTrackRow[] = [
  { position: 0, track: track(1, "8A"), profile: null },
  { position: 1, track: track(2, "9A"), profile: null },
];

describe("the set's information cards, shared by Set Builder and the Library", () => {
  test("with Set Builder's props: the curve, the statistics and the clock", () => {
    const html = renderToString(<SetInfoCards setId={7} loadedSetId={7} rows={rows} analysis={analysis} libraryProfile="dj"
      savingOrder={false} jumpToRow={() => {}} clockPlan={null} />);
    expect(html).toContain("Καμπύλη ενέργειας");
    expect(html).toContain("Στατιστικά set");
    expect(html).toContain("Ρολόι βραδιάς");
    // The warnings between neighbours stand on Set Builder's pair rows, and the approval count is gone.
    expect(html).not.toContain("Μεταβάσεις");
    expect(html).not.toContain("Άλμα BPM");
    expect(html).not.toContain("έγκριση");
  });

  test("with the Library's props, in therapy: arousal and no checks", () => {
    const html = renderToString(<SetInfoCards setId={7} loadedSetId={7} rows={rows} analysis={analysis} libraryProfile="therapy"
      savingOrder={false} jumpToRow={() => {}} clockPlan={null} />);
    expect(html).toContain("Καμπύλη διέγερσης");
    expect(html).toContain("Στατιστικά set");
    expect(html).not.toContain("Μεταβάσεις");
    expect(html).not.toContain("Καμπύλη ενέργειας");
  });

  test("a set not loaded yet shows no analysis", () => {
    const html = renderToString(<SetInfoCards setId={8} loadedSetId={7} rows={rows} analysis={null} libraryProfile="dj"
      savingOrder={false} jumpToRow={() => {}} clockPlan={null} />);
    expect(html).toContain("Διάλεξε set για να δεις ανάλυση.");
    expect(html).not.toContain("Στατιστικά set");
  });

  test("the key wheel card renders for both pages' kinds of props", () => {
    const tracks = rows.map(row => row.track);
    expect(renderToString(<SetKeyWheelCard setTracks={tracks} playingTrackId={null} playingTrack={null} selectedTrack={undefined} />))
      .toContain("Συμβατότητα key");
    expect(renderToString(<SetKeyWheelCard setTracks={[]} playingTrackId={null} playingTrack={null} selectedTrack={null} />))
      .toContain("Συμβατότητα key");
  });
});
