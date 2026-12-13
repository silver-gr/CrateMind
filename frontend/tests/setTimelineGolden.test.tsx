import { expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import SetTimeline from "../src/components/SetTimeline";
import type { PairNote, SetAnalysis, SetTrackRow, TrackProfile } from "../src/lib/types";
import type { SetTransition, TransitionParams } from "../src/lib/transitions/types";
import type { CarriedTransition } from "../src/lib/transitions/carry";
import { pairWarnings } from "../src/lib/setChecks";

// The set rows as «Χτίσιμο set» draws them, recorded from the code before the set column was shared with «Αρχεία»
// (.omc/plans/2026-12-10-library-set-split.md §6), with the compact Therapy status wording from the 1.0 audit.

const noop = () => {};

function row(position: number, id: number, bpm: number, key: string, profile: Partial<TrackProfile>): SetTrackRow {
  return {
    position,
    note: null,
    profile: { track_id: id, ...profile } as TrackProfile,
    track: {
      id,
      file_name: `track-${id}.mp3`,
      absolute_path: `/fixture/track-${id}.mp3`,
      extension: ".mp3",
      title: `Title ${id}`,
      artist: `Artist ${id}`,
      bpm,
      key_text: key,
      duration: 360 + id,
      play_count: 0,
      missing: false,
    },
  };
}

const rows: SetTrackRow[] = [
  row(0, 11, 140, "8A", { energy: 6, darkness: 4, melody: 8, personal_status: "approved", set_role: "opener", vocal_density: "vocal" }),
  row(1, 12, 143, "9A", { energy: 8, darkness: 7, melody: 2, personal_status: "weapon", vocal_density: "vocal" }),
  row(2, 13, 155, "3B", { energy: 10, darkness: 9, melody: 5, personal_status: "testing", set_role: "peak" }),
];

const params: TransitionParams = {
  preset: "blend", bars: 16, volume_curve: "smooth", eq_curve: "bass_swap_center", filter_curve: "none",
  loop_beats: null, out_anchor_s: null, in_anchor_s: null, tempo_match: true,
};

const transitions: Record<string, SetTransition> = {
  "11-12": { ...params, id: 1, set_id: 5, from_track_id: 11, to_track_id: 12, persisted: true, resolved_preset: null, reasons: [], updated_at: "2026-12-01T10:00:00" },
  "12-13": { ...params, preset: "auto", id: null, set_id: 5, from_track_id: 12, to_track_id: 13, persisted: false, resolved_preset: "fade", reasons: ["bpm_far", "key_clash"], updated_at: null },
};

const elsewhere: CarriedTransition[] = [
  { from_track_id: 12, to_track_id: 13, source_set_id: 9, source_set_title: "Friday", updated_at: "2026-11-30T20:00:00", transition: { ...params, preset: "slam", bars: 4 } },
];

const pairNotes: Record<string, PairNote> = {
  "11-12": { id: 1, from_track_id: 11, to_track_id: 12, rating: 4, transition_type: "blend", notes: "Μπάσα έξω στο 16ο" } as PairNote,
  "12-13": { id: 2, from_track_id: 12, to_track_id: 13, rating: 2, transition_type: null, notes: null } as PairNote,
};

const analysis = {
  transition_warnings: [
    { kind: "same_artist", from_position: 0, to_position: 1, message: "", artist: "Artist 11" },
    { kind: "two_vocals", from_position: 0, to_position: 1, message: "" },
    { kind: "noted_clash", from_position: 1, to_position: 2, message: "", rating: 2 },
    { kind: "bpm_jump", from_position: 1, to_position: 2, message: "", from_bpm: 143, to_bpm: 155 },
  ],
} as unknown as Pick<SetAnalysis, "transition_warnings">;

function render(profile: "dj" | "therapy") {
  return renderToString(
    <SetTimeline rows={rows} pairNotes={pairNotes} profile={profile}
      onReorder={noop} onMove={noop} onRemove={noop} onPlay={noop} onBridge={noop}
      onSaveNote={noop} editingNote={null} onEditingNote={noop}
      warnings={profile === "dj" ? pairWarnings(analysis, rows) : undefined}
      playingTrackId={12} selectedTrackId={13} onSelect={noop}
      transitions={transitions} mixable={{ 11: true, 12: true, 13: false }}
      onEditTransition={noop} onPreviewTransition={noop} elsewhere={elsewhere} onUseCarried={noop}
      rowAction={(track) => <span data-row-action={track.id}>+</span>}
      onRateEnergy={noop}
      clockPlan={{ setId: 5, start: "02:00", end: "03:00", overlap: 16 }}
      clockDrift={{ position: 1, drift: { tone: "behind", text: "πίσω 1:20", seconds: 80, approx: false } as never }} />,
  );
}

test("the DJ profile's set rows render exactly as before", () => {
  expect(render("dj")).toMatchSnapshot();
});

test("therapy's set rows render exactly as before", () => {
  expect(render("therapy")).toMatchSnapshot();
});
