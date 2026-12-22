// The set's list says which files ask for a better copy: a mark per row and one total, never a word about a file that is
// fine, and never a silence about files that were not measured.
import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { FileQualityMark } from "../src/components/FileQualityMark";
import SetStatsLine from "../src/components/SetStatsLine";
import SetTimeline from "../src/components/SetTimeline";
import { listQuality, QUALITY_VERDICTS, suspectQuality } from "../src/lib/fileQuality";
import type { SetAnalysis, SetTrackRow, Track } from "../src/lib/types";

const track = (quality: string | null, over: Partial<Track> = {}): Track => ({
  id: 1, file_name: "a.mp3", absolute_path: "/fixture/a.mp3", extension: ".mp3", title: "Made up", play_count: 0, missing: false, codec: "mp3",
  quality, quality_kbps: 320, quality_cutoff_hz: 16_538, ...over } as Track);
const rows = (...qualities: (string | null)[]): SetTrackRow[] =>
  qualities.map((quality, position) => ({ position, note: null, profile: null, track: track(quality, { id: position + 1 }) }) as unknown as SetTrackRow);
const analysis = { track_count: 3, total_duration: 600, bpm_curve: [] } as unknown as SetAnalysis;

test("a mark for the four verdicts that ask for a better copy, and for no other", () => {
  expect(QUALITY_VERDICTS.filter(quality => suspectQuality({ quality }))).toEqual(["transcode", "clipped", "damaged", "low"]);
  expect(renderToStaticMarkup(<FileQualityMark track={track("transcode")} />)).toContain('aria-label="Αρχείο: Ύποπτο transcode"');
  for (const quality of ["ok", "unknown", null]) expect(renderToStaticMarkup(<FileQualityMark track={track(quality)} />)).toBe("");
});

test("while one row has the mark, every row keeps its place for it", () => {
  const noop = () => {};
  const list = (...qualities: (string | null)[]) => renderToStaticMarkup(
    <SetTimeline rows={rows(...qualities)} pairNotes={{}} disabled={false} playingTrackId={null}
      onReorder={noop} onMove={noop} onRemove={noop} onPlay={noop} onBridge={noop} />);
  const mixed = list("transcode", "ok", null);
  expect(mixed.match(/data-set-column="file"/g)).toHaveLength(3);
  expect(mixed.match(/data-file-quality=/g)).toHaveLength(1);
  expect(list("ok", null)).not.toContain('data-set-column="file"');
});

test("the set's total names the kinds and what was not measured", () => {
  expect(listQuality(rows("transcode", "transcode", "low", "ok", null).map(row => row.track))).toEqual({
    suspect: 3, text: "3 από 5 αρχεία ύποπτης ποιότητας: 2 ύποπτα transcode, 1 χαμηλής ποιότητας. 1 δεν έχει μετρηθεί ακόμη." });
  expect(listQuality(rows("ok", null).map(row => row.track))).toBeNull();
  const html = renderToStaticMarkup(<SetStatsLine analysis={analysis} rows={rows("damaged", "ok", "clipped")} />);
  expect(html).toContain('data-set-quality="2"');
  expect(html).toContain("2 από 3 αρχεία ύποπτης ποιότητας: 1 χαλασμένο, 1 με clipping.");
  expect(renderToStaticMarkup(<SetStatsLine analysis={analysis} rows={rows("ok", "ok")} />)).not.toContain("data-set-quality");
});
