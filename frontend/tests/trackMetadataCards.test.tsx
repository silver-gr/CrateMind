import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import CanonicalTrackCard from "../src/components/CanonicalTrackCard";
import { InspectorSection } from "../src/components/InspectorSection";
import { TrackFileFacts } from "../src/components/TrackFileFacts";
import { TrackNotes } from "../src/components/TrackNotes";
import { SoundCloudCard } from "../src/components/SoundCloudCard";
import { getPref, setPref } from "../src/lib/prefs";
import type { LiveCardLine } from "../src/lib/liveLists";
import type { SoundCloudConfirmedMetadata, Track } from "../src/lib/types";

const file: Track = {
  id: 21, file_name: "Paper Sea - Glass Current.flac", extension: "flac", absolute_path: "",
  missing: false, play_count: 0,
};

test("the full filename leads the file facts, with original values and analysis below", () => {
  const file_name = "ΜεγάλοΌνομα".repeat(12) + ".flac";
  const html = renderToStaticMarkup(<TrackFileFacts track={{
    ...file, file_name, original_title: "Glass Current", original_artist: "Paper Sea", bpm_grid: 146,
  }} />);
  const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  expect(text).toContain(`Όνομα αρχείου ${file_name} Αρχικός τίτλος Glass Current Αρχικός καλλιτέχνης Paper Sea Προέλευση BPM από το beatgrid του CrateMind`);
  expect(html).toContain("select-text wrap-anywhere");
  expect(html).not.toContain("truncate");
});

test("missing originals leave no blank rows and only analysis adds provenance to a tag BPM", () => {
  const render = (fields: Partial<Track>) => renderToStaticMarkup(<TrackFileFacts track={{ ...file, ...fields }} />);
  expect(render({ bpm: 142 }).match(/<dt\b/g)).toHaveLength(1);
  expect(render({ bpm: 142, key_analyzed: "4B" })).toContain("Ανάλυση ήχου");
  expect(render({ bpm_analyzed: 142, bpm_analyzed_confidence: 0.924 })).toContain("Ανάλυση ήχου (92% βεβαιότητα)");
});

const soundcloud: SoundCloudConfirmedMetadata = {
  track: {
    soundcloud_track_id: 7,
    urn: "soundcloud:7",
    permalink_url: "https://soundcloud.com/example/track",
    available: true,
    playback_count: 12345,
    title: "RAW_UPLOAD_TITLE_150BPM",
    display_title: "Clean Title",
    display_artist: "Credited Artist",
    uploader_username: "Label Account",
  },
  match: {
    track_id: 9,
    soundcloud_track_id: 7,
    confidence: 98,
    method: "canonical_recording",
    reasons: ["local:9 ↔ soundcloud:7"],
  },
};

const canonical = { artist: "Paper Sea", title: "Glass Current", recording_id: "local:21", credits: [], providers: [{
  id: "local:21", service: "local", url: null, popularity: null, liked_in: [] }] };
const live = { service: "youtube" as const, url: "https://www.youtube.com/watch?v=made-up", liked: true, lists: ["Πρωινό set", "Forest"], expires_at: Date.now() / 1000 + 86400 };

test("«Άλλες πηγές» shows the live line of each service, also with no other source, and no line that has expired", () => {
  const draw = (lines?: LiveCardLine[]) => renderToStaticMarkup(<MemoryRouter><CanonicalTrackCard value={canonical} live={lines} /></MemoryRouter>);
  expect(draw()).not.toContain("Άλλες πηγές");
  expect(draw([])).not.toContain("Άλλες πηγές");
  const html = draw([live, { ...live, service: "spotify", url: "javascript:alert(1)", liked: false, lists: ["Goa"] }]);
  expect(html).toContain("Άλλες πηγές");
  expect(html).toMatch(/<a href="https:\/\/www\.youtube\.com\/watch\?v=made-up" target="_blank" rel="noreferrer"[^>]*>YouTube · στα Likes · στη λίστα «Πρωινό set» και σε 1 ακόμη<\/a>/);
  expect(html).toContain("Spotify · στη λίστα «Goa»</span>");   // an address that is not the service's own opens nothing
  expect(draw([{ ...live, expires_at: Date.now() / 1000 - 1 }])).not.toContain("Άλλες πηγές");
});

const inspectorSource = (snapshot: SoundCloudConfirmedMetadata | null) =>
  renderToStaticMarkup(<SoundCloudCard embedded soundcloud={snapshot} candidates={[]} fallbackSeed={9} />);

test("the centered SoundCloud card stays out of collections with no SoundCloud history", () => {
  const previous = getPref("hasSoundCloud");
  try {
    setPref("hasSoundCloud", false);
    expect(inspectorSource(null)).toBe("");
    setPref("hasSoundCloud", true);
    const empty = inspectorSource(null);
    expect(empty).toContain("glass ");
    expect(empty).toContain("justify-center");
    expect(empty).toContain("Χωρίς συνδεδεμένη πηγή SoundCloud");
    expect(empty).not.toContain("<details");
  } finally {
    setPref("hasSoundCloud", previous);
  }
});

test("the centered link and availability precede the collapsed SoundCloud facts", () => {
  const html = inspectorSource({ ...soundcloud, track: {
    ...soundcloud.track, full_duration_ms: 375000, duration_ms: 30000, likes_count: 0, liked_by_me: false,
  } });
  const [header, disclosure] = html.split("<details");
  expect(header).toContain("glass ");
  expect(header).toContain("justify-center");
  expect(header).toContain(`href="${soundcloud.track.permalink_url}"`);
  expect(header).toContain("Άνοιγμα στο SoundCloud");
  expect(header).toContain("Διαθέσιμο");
  expect(html).not.toMatch(/<details[^>]*\sopen(?:\s|=|>)/);
  const text = disclosure.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  for (const pair of [
    "Αρχικός τίτλος RAW_UPLOAD_TITLE_150BPM", "Λογαριασμός ανάρτησης Label Account", "Διάρκεια 6:15",
    "Στα αγαπημένα Όχι στο στιγμιότυπο", "Μου αρέσει 0", "Σχόλια μη διαθέσιμο",
    "Τρόπος επιβεβαίωσης Κανονική ταυτότητα CrateMind", "Βαθμός αντιστοίχισης 98.0/100",
  ]) expect(text).toContain(pair);
  const offline = inspectorSource({ ...soundcloud, track: { ...soundcloud.track, available: false, permalink_url: null } });
  expect(offline).toContain("Μη διαθέσιμο");
  expect(offline).not.toContain("<a ");
});

test("SoundCloud puts the clean identity first and keeps raw evidence collapsed", () => {
  const html = renderToStaticMarkup(<SoundCloudCard soundcloud={soundcloud} candidates={[]} fallbackSeed={9} />);
  const [main, sourceDetails] = html.split("<details");

  expect(main).toContain("Clean Title");
  expect(main).toContain("Credited Artist");
  expect(main).not.toContain("Label Account");
  expect(main).not.toContain("RAW_UPLOAD_TITLE_150BPM");
  expect(main).not.toContain("local:9");
  expect(sourceDetails).toContain("Στοιχεία πηγής");
  expect(sourceDetails).toContain("RAW_UPLOAD_TITLE_150BPM");
  expect(sourceDetails).toContain("local:9");
  expect(sourceDetails).toContain("Κανονική ταυτότητα CrateMind");
  expect(html).not.toContain("canonical_recording");
  expect(html).not.toMatch(/<details[^>]*\sopen(?:\s|=|>)/);
});

test("SoundCloud identifies the posting account when a legacy snapshot has no credited artist", () => {
  const legacy = {
    ...soundcloud,
    track: { ...soundcloud.track, display_title: undefined, display_artist: undefined },
  };
  const html = renderToStaticMarkup(<SoundCloudCard soundcloud={legacy} candidates={[]} fallbackSeed={9} />);
  const main = html.split("<details")[0];

  expect(main).toContain("RAW_UPLOAD_TITLE_150BPM");
  expect(main).toContain("Λογαριασμός ανάρτησης · Label Account");
});

test("embedded source context shows one link per source and keeps extra statistics collapsed", () => {
  const canonical = {
    artist: "Credited Artist",
    title: "Clean Title",
    recording_id: "recording-id",
    credits: [],
    providers: [{
      id: "soundcloud:7",
      service: "soundcloud",
      url: "https://soundcloud.com/example/track",
      popularity: { playback_count: 12345, likes_count: 0 },
      liked_in: [{ provenance: { account: "9999999" } }],
    }, {
      id: "soundcloud:8",
      service: "soundcloud",
      url: "https://soundcloud.com/example/alternate",
      popularity: { playback_count: 8000, likes_count: 0 },
      liked_in: [{ provenance: { account: "8888888" } }],
    }, {
      id: "spotify:1",
      service: "spotify",
      url: "https://open.spotify.com/track/1",
      popularity: null,
      liked_in: [],
    }],
  };

  for (const snapshot of [soundcloud, { ...soundcloud, counter_source_id: "soundcloud:7", track: { ...soundcloud.track, urn: undefined } }]) {
    // The card's two in-app links are router links, so it renders inside a router, as in the app.
    const html = renderToStaticMarkup(<MemoryRouter>
      <CanonicalTrackCard value={canonical} soundcloud={snapshot} />
      <SoundCloudCard embedded soundcloud={snapshot} candidates={[]} fallbackSeed={9} />
    </MemoryRouter>);
    const defaultContent = html.replace(/<details\b[\s\S]*?<\/details>/g, "");
    const playbackCount = new Intl.NumberFormat("el-GR").format(12345);

    expect(html).not.toContain("Clean Title");
    expect(html).not.toContain("Credited Artist");
    expect(defaultContent).toContain("Άνοιγμα στο SoundCloud");
    expect(defaultContent).toContain("Διαθέσιμο");
    expect(defaultContent).toContain("/canonical?id=recording-id");
    expect(defaultContent).toContain("/provenance?recording=recording-id");
    expect(defaultContent).not.toContain("RAW_UPLOAD_TITLE_150BPM");
    expect(defaultContent).not.toContain(playbackCount);
    expect(defaultContent).not.toContain("https://soundcloud.com/example/alternate");
    expect(html.match(/https:\/\/soundcloud\.com\/example\/track/g)).toHaveLength(1);
    expect(html.split(`>${playbackCount}<`)).toHaveLength(2);
    expect(html).toContain("https://soundcloud.com/example/alternate");
    expect(html).toContain("https://open.spotify.com/track/1");
    expect(html).toContain("Αποθηκευμένο στα αγαπημένα");
    expect(html).not.toContain("9999999");
    expect(html).not.toContain("8888888");
    expect(html).not.toMatch(/<details[^>]*\sopen(?:\s|=|>)/);
  }
});

test("source comments stay separate from the editable personal notes", () => {
  const track = { comment: "Original file comment", metadata_comments: [{ kind: "mastering", text: "Χωρίς mastering" }] };
  for (const notes of ["", "Existing personal note"]) {
    const html = renderToStaticMarkup(<TrackNotes track={track} notes={notes} onChange={() => {}} />);
    const textarea = html.match(/<textarea[^>]*>([\s\S]*?)<\/textarea>/)?.[1];

    expect(textarea).toBe(notes);
    expect(html).toContain("Σχόλιο αρχείου");
    expect(html).toContain("Original file comment");
    expect(html).toContain("Χωρίς mastering");
  }
});

test("advanced inspector rows start collapsed with the editing fields still mounted", () => {
  const html = renderToStaticMarkup(
    <InspectorSection title="Προφίλ μετάβασης" description="Ρόλος και ανοχή BPM">
      <input aria-label="Δοκιμαστική τιμή" defaultValue="Πρόχειρο" />
    </InspectorSection>,
  );

  expect(html).toContain("<details");
  expect(html).not.toMatch(/<details[^>]*\sopen(?:\s|=|>)/);
  const [summary, controls] = html.split("</summary>");
  expect(summary).toContain("Προφίλ μετάβασης");
  expect(summary).toContain("Ρόλος και ανοχή BPM");
  expect(controls).toContain('value="Πρόχειρο"');
});
