import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { BAR_TEXT, PrepBatchBar, PrepList, PrepTrackView, type PrepTrackViewProps } from "../src/components/prep/PrepViews";
import { TooltipProvider } from "../src/components/ui/tooltip";
import type { BeatGrid } from "../src/lib/beatGrid";
import { advance, prepNeeds, startSession } from "../src/lib/prepQueue";
import { cueSuggestions, type TrackStructure } from "../src/lib/trackStructure";
import type { Track, TrackCue } from "../src/lib/types";

const at = (beat: number) => beat * 0.4;
const grid: BeatGrid = { kind: "straight", anchor: 0, period: 0.4, estimated: false, overridden: false, source: "cratemind", barConfidence: 0.3 };
const structure: TrackStructure = {
  track_id: 7, version: 4, quality: 0.9, phrases: [], anchors: [at(64), at(256)],
  sections: [
    { start_s: at(0), beats: 64, bass: false, level: 0.3 },
    { start_s: at(64), beats: 128, bass: true, level: 0.9 },
    { start_s: at(192), beats: 64, bass: false, level: 0.4 },
    { start_s: at(256), beats: 128, bass: true, level: 0.9 },
    { start_s: at(384), beats: 64, bass: false, level: 0.3 },
  ],
};
const duration = at(448);
const suggestions = cueSuggestions(structure, grid, duration);
const track = { id: 7, title: "Test Title", artist: "Test Artist", file_name: "t.mp3", duration } as Track;
const empty = () => Array(8).fill(null) as (number | null)[];

function view(props: Partial<PrepTrackViewProps> & { cues?: TrackCue[]; slots?: (number | null)[] } = {}) {
  const g = "grid" in props ? props.grid : grid;
  const cues = props.cues ?? [];
  const needs = props.needs ?? prepNeeds({ grid: g, downbeatReady: true, structure, suggestions: g ? cueSuggestions(structure, g, duration) : [], cues, cuesLoaded: true, slots: props.slots ?? empty() });
  return renderToString(
    <TooltipProvider>
      <PrepTrackView track={track} position="3 / 40" needs={needs} grid={g} structure={structure} duration={duration} bpm={150}
        cues={cues} cueError={null} downbeatValue={null} bassTarget={null} bassBeat={1} refS={at(64)} keeping={false}
        deckPlaying={{ A: null, B: null }} onToggleDeck={() => {}}
        run={() => {}} onNext={() => {}} onSkip={() => {}} {...props} />
    </TooltipProvider>,
  );
}

describe("one track of the walk", () => {
  test("a guessed bar line and four suggested cues: both named in amber, every action with its key cap", () => {
    const out = view();
    expect(out).toContain("Χρειάζεται downbeat");
    expect(out).toContain("4 προτεινόμενα cues");
    expect(out).toContain(BAR_TEXT.guess);
    for (const caps of ["D", "[", "]", "K", "Enter", "P", "A", "B"]) expect(out).toContain(`data-keys="${caps}"`);
    expect(out).not.toContain('data-keys="Space"');    // Space plays the deck that last started, not always this track's
    // K waits for the bar line: the cues would stay a beat off once it is fixed.
    expect(out).toMatch(/<button[^>]*disabled=""[^>]*>Κράτα τα cues/);
    expect(out).toContain("Πρώτα η αρχή του bar");
    expect(out.match(/θα κρατηθεί/g)).toHaveLength(4);
    expect(out).toContain("Track 3 / 40");
    expect(out).toContain("data-bar-ruler");
    expect(out).toMatch(/17\?</);     // the ruler numbers the bars with «?» while the bar line is a guess
    expect(out).not.toContain("Δεν λείπει τίποτα");
  });
  test("the cue keep button is off once every pad holds its cue", () => {
    const cues = suggestions.map((s, i) => ({ id: 100 + i, track_id: 7, position_ms: Math.round(s.time_s * 1000), kind: "cue", label: s.label, created_at: "", updated_at: "" }) as TrackCue);
    const slots = empty(); suggestions.forEach((s, i) => { slots[s.slot] = 100 + i; });
    const out = view({ cues, slots, grid: { ...grid, overridden: true }, downbeatValue: at(64) });
    expect(out).toContain("Δεν λείπει τίποτα");
    expect(out).toContain(BAR_TEXT.yours);
    expect(out.match(/υπάρχει ήδη cue/g)).toHaveLength(4);
    expect(out).toMatch(/<button[^>]*disabled=""[^>]*>Κράτα τα cues/);
    expect(out).toContain("Επαναφορά στο grid");
    expect(out).not.toMatch(/\d\?</);
  });
  test("audition controls name the loaded deck and reflect play or pause", () => {
    const empty = view();
    expect(empty).not.toContain('aria-label="Αναπαραγωγή στο Deck');
    expect(empty).toContain("πάτα «Αναπαραγωγή» δίπλα του");
    const deckB = view({ deckPlaying: { A: null, B: false } });
    expect(deckB).toContain('aria-label="Αναπαραγωγή στο Deck B"');
    expect(deckB).not.toContain('aria-label="Αναπαραγωγή στο Deck A"');
    const both = view({ deckPlaying: { A: false, B: true } });
    expect(both).toContain('aria-label="Αναπαραγωγή στο Deck A"');
    expect(both).toContain('aria-label="Παύση στο Deck B"');
  });
  test("«Το 1 στο μπάσο» only when the bass falls elsewhere, with the beat named", () => {
    expect(view()).not.toContain("Το 1 στο μπάσο");
    const out = view({ bassBeat: 3, bassTarget: at(66) });
    expect(out).toContain("Το 1 στο μπάσο");
    expect(out).toContain("πέφτει στο beat 3 του bar");
    expect(out).toContain('data-keys="M"');
  });
  test("no grid to act on: no bar controls, and no cue is offered", () => {
    const out = view({ grid: null, refS: null, bassBeat: null });
    expect(out).toContain(BAR_TEXT.none);
    expect(out).not.toContain('data-keys="D"');
    expect(out).toContain("δεν δίνει προτεινόμενα cues");
  });
  test("no beatgrid: unknown, never «Δεν λείπει τίποτα»", () => {
    const out = view({ grid: null, refS: null, bassBeat: null });
    expect(out).toContain("Άγνωστο");
    expect(out).not.toContain("Δεν λείπει τίποτα");
  });
  test("a failed downbeat read says so rather than loading for ever", () => {
    const needs = prepNeeds({ grid: undefined, downbeatReady: false, downbeatFailed: true, structure, suggestions: [], cues: [], cuesLoaded: true, slots: empty() });
    const out = view({ needs, grid: undefined });
    expect(out).toContain(BAR_TEXT.failed);
    expect(out).not.toContain("Φόρτωση beatgrid");
    expect(out).toContain("Άγνωστο");
  });
  test("while the cues load, no pad reads «υπάρχει ήδη cue»", () => {
    const needs = prepNeeds({ grid, downbeatReady: true, structure, suggestions, cues: [], cuesLoaded: false, slots: empty() });
    expect(view({ needs })).not.toContain("υπάρχει ήδη cue");
  });
  test("still loading: it says so and claims nothing", () => {
    const needs = prepNeeds({ grid: undefined, downbeatReady: false, structure: undefined, suggestions: [], cues: [], cuesLoaded: false, slots: empty() });
    const out = view({ needs, grid: undefined, structure: undefined });
    expect(out).toContain("Διαβάζονται τα στοιχεία του κομματιού");
    expect(out).not.toContain("Δεν λείπει τίποτα");
    expect(out).not.toContain("Χρειάζεται downbeat");
  });
});

describe("the cue keep and the bar line's chip", () => {
  test("once the bar line is the user's, K is offered", () => {
    const out = view({ grid: { ...grid, overridden: true }, downbeatValue: at(64) });
    expect(out).not.toMatch(/<button[^>]*disabled=""[^>]*>Κράτα τα cues/);
    expect(out).not.toContain("Πρώτα η αρχή του bar");
    expect(out).toContain("Αποθηκεύονται μόνο σε άδεια pads");
  });
  test("an unscored grid is not called «Χρειάζεται downbeat» (the «Mix» row says «άγνωστο» for it)", () => {
    const out = view({ grid: { ...grid, barConfidence: undefined } });
    expect(out).toContain("Αρχή του bar χωρίς έλεγχο");
    expect(out).not.toContain("Χρειάζεται downbeat");
    expect(out).toContain('data-keys="D"');
  });
  test("no button keeps the focus a click gives it, so Enter never presses it again", () => {
    const src = readFileSync(new URL("../src/components/prep/PrepViews.tsx", import.meta.url), "utf8");
    const buttons = src.match(/<(?:Button|button) [^>]*/g) ?? [];
    expect(buttons.length).toBeGreaterThan(8);
    for (const b of buttons) expect(b).toContain("onMouseDown={keepFocus}");
  });
});

describe("the walk's list", () => {
  test("marks each track done or skipped, and shows where the walk is", () => {
    const tracks = [1, 2, 3].map(id => ({ id, title: `T${id}`, artist: "A", file_name: `${id}.mp3` }) as Track);
    const session = advance(advance(startSession([1, 2, 3]), "done"), "skipped");
    const out = renderToString(<PrepList tracks={tracks} session={session} cut={false} onPick={() => {}} />);
    expect(out).toContain('aria-label="έτοιμο"');
    expect(out).toContain('aria-label="παραλείφθηκε"');
    const checked = advance(startSession([1, 2, 3]), "checked");
    expect(renderToString(<PrepList tracks={tracks} session={checked} cut={false} onPick={() => {}} />)).toContain('aria-label="ελέγχθηκε, δεν είναι έτοιμο"');
    expect(out.match(/aria-current="true"/g)).toHaveLength(1);
    expect(out).not.toContain("Μόνο τα πρώτα");
    expect(renderToString(<PrepList tracks={tracks} session={session} cut onPick={() => {}} />)).toContain("Μόνο τα πρώτα 500 κομμάτια");
  });
});

describe("the batch bar («Κράτα τα cues όλης της λίστας…»)", () => {
  const bar = (props: Partial<Parameters<typeof PrepBatchBar>[0]>) =>
    renderToString(<PrepBatchBar progress={null} last={null} onStop={() => {}} onUndo={() => {}} {...props} />);
  test("nothing while there is neither a batch nor a last one", () => {
    expect(bar({})).toBe("");
  });
  test("each phase with its line; «Διακοπή» only for the count and the write", () => {
    const count = bar({ progress: { phase: "count", done: 120, total: 468 } });
    expect(count).toContain("Έλεγχος 120 από 468…");
    expect(count).toContain("Διακοπή");
    expect(count).toContain('role="status"');
    expect(count).toContain("data-prep-batch");
    const write = bar({ progress: { phase: "write", done: 40, total: 61 }, last: { title: "Set «X»", cues: 3, tracks: 1 } });
    expect(write).toContain("Αποθήκευση 40 από 61…");
    expect(write).toContain("Διακοπή");
    expect(write).not.toContain("Αναίρεση</button>");
    const undo = bar({ progress: { phase: "undo", done: 10, total: 61 } });
    expect(undo).toContain("Αναίρεση 10 από 61…");
    expect(undo).not.toContain("Διακοπή");
  });
  test("the last batch of the run with «Αναίρεση»", () => {
    const out = bar({ last: { title: "Set «Friday 2026»", cues: 212, tracks: 61 } });
    expect(out).toContain("Τελευταίο μαζικό κράτημα");
    expect(out).toContain("Set «Friday 2026»");
    expect(out.replace(/<[^>]+>/g, "")).toContain("212 cues σε 61 κομμάτια");
    expect(out).toContain("Αναίρεση</button>");
    expect(bar({ last: { title: "Επιλογή", cues: 1, tracks: 1 } }).replace(/<[^>]+>/g, "")).toContain("1 cue σε 1 κομμάτι");
  });
});
