import { describe, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import SetInfoCards from "../src/components/SetInfoCards";
import SetKeyWheelCard from "../src/components/SetKeyWheelCard";
import SetStatsLine from "../src/components/SetStatsLine";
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
    const tiles = html.match(/<div class="grid grid-cols-2 gap-2.5">.*?<\/div><\/div><\/div>/)?.[0] ?? "";
    expect([...tiles.matchAll(/<\/svg>([^<]+)<\/div><div class="[^"]+">([^<]+)<\/div>/g)].map(([, label, value]) => [label, value]))
      .toEqual([["Διάρκεια", "14&#x27;"], ["Tracks", "2"], ["BPM", "145–146"], ["Keys", "2"]]);
    // The warnings between neighbours stand on Set Builder's pair rows, and the approval count is gone.
    expect(html).not.toContain("Μεταβάσεις");
    expect(html).not.toContain("Άλμα BPM");
    expect(html).not.toContain("έγκριση");
  });

  test("with therapy props: arousal and no checks", () => {
    const html = renderToString(<SetInfoCards setId={7} loadedSetId={7} rows={rows} analysis={analysis} libraryProfile="therapy"
      savingOrder={false} jumpToRow={() => {}} clockPlan={null} />);
    expect(html).toContain("Καμπύλη διέγερσης");
    expect(html).toContain("Στατιστικά set");
    expect(html).not.toContain("Μεταβάσεις");
    expect(html).not.toContain("Καμπύλη ενέργειας");
  });

  test("the Library leaves the key path and checks in the card and puts the four readings in one compact line", () => {
    const withRisk = { ...analysis, risky_tracks: [{ position: 0, track_id: 1, label: "T1", reason: "avoid" as const }] };
    const cards = renderToString(<SetInfoCards setId={7} loadedSetId={7} rows={rows} analysis={withRisk} libraryProfile="dj"
      showStatTiles={false} savingOrder={false} jumpToRow={() => {}} clockPlan={null} />);
    expect(cards).toContain("Στατιστικά set");
    expect(cards).toContain("Μετάβαση στο track 1: 8A");
    expect(cards).toContain("data-set-checks");
    const statsCard = cards.slice(cards.indexOf("Στατιστικά set"), cards.indexOf('aria-label="Διαδρομή key"'));
    expect(statsCard).not.toContain("grid grid-cols-2 gap-2.5");

    // Each reading's text after its icon (the value is its own bold span since 2026-12-12, the unit beside it).
    const readings = (html: string) => html.split('role="group"').slice(1).map(chunk => {
      const [, name, title] = /aria-label="([^"]+)" title="([^"]+)"/.exec(chunk)!;
      return [name, title, chunk.slice(chunk.indexOf("</svg>") + 6).replace(/<[^>]+>/g, "").replace(/<span\s*$/, "")];
    });
    expect(readings(renderToString(<SetStatsLine analysis={analysis} rows={rows} />))).toEqual([
      ["Tracks", "Tracks", "2"], ["Διάρκεια", "Διάρκεια", "14&#x27;"], ["BPM", "BPM", "145–146 BPM"], ["Keys", "Keys", "2"],
    ]);
    const empty = { ...analysis, track_count: 0, total_duration: 0, bpm_curve: [null] };
    expect(readings(renderToString(<SetStatsLine analysis={empty} rows={[]} />))).toEqual([
      ["Tracks", "Tracks", "0"], ["Διάρκεια", "Διάρκεια", "0&#x27;"], ["BPM", "BPM", "—"], ["Keys", "Keys", "0"],
    ]);
    expect(renderToString(<SetStatsLine analysis={analysis} rows={rows} />)).toContain('<span class="font-semibold text-cm-cyan">145–146</span>');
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
