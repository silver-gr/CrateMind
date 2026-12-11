import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { statusText, stripTitle } from "../src/components/MixStatusStrip";
import { getMixSession, type MixSession } from "../src/lib/mix/mixSession";
import { AUTOMIX_NOW_TITLE } from "../src/lib/mix/mixStart";
import { PRESET_LABELS, presetLabel } from "../src/lib/transitions/copy";
import type { SetTransition } from "../src/lib/transitions/types";
import type { Track } from "../src/lib/types";

const track = (id: number): Track => ({ id, title: `T${id}`, file_name: `t${id}.mp3` }) as Track;
const blend: SetTransition = {
  id: null, set_id: 7, from_track_id: 1, to_track_id: 2, persisted: false, resolved_preset: "blend", reasons: [], updated_at: null,
  preset: "auto", bars: 8, volume_curve: "overlap", eq_curve: "three_band", filter_curve: "none", loop_beats: null,
  out_anchor_s: null, in_anchor_s: null, tempo_match: true,
};
const session = (o: Partial<MixSession> = {}): MixSession => ({
  ...getMixSession(), id: 1, status: "playing", mode: "set", setId: 7, setTitle: "Βράδυ",
  queue: [{ trackId: 1, track: track(1), transition: blend }, { trackId: 2, track: track(2), transition: null }], index: 0,
  transitionAt: null, forceCut: false, plain: false, endless: false, ...o,   // another file's session may still be in the store
});

describe("the mix strip", () => {
  test("its title names the mix, the plain play and the preview", () => {
    expect(stripTitle(session())).toBe("Μίξη: Βράδυ");
    expect(stripTitle(session({ plain: true }))).toBe("Αναπαραγωγή: Βράδυ");
    expect(stripTitle(session({ mode: "preview" }))).toBe("Προεπισκόπηση");
  });

  test("Automix is a standalone title for a list session", () => {
    expect(stripTitle(session({ setId: null, setTitle: AUTOMIX_NOW_TITLE }))).toBe("Automix");
    expect(stripTitle(session({ setTitle: AUTOMIX_NOW_TITLE }))).toBe("Μίξη: Automix");
  });

  test("a plain session always reads «Ξεθώριασμα», even with a transition on its entry", () => {
    expect(statusText(session({ plain: true }), 0).endsWith(PRESET_LABELS.fade)).toBe(true);
    const label = presetLabel(blend.preset, blend.resolved_preset);
    expect(label).not.toBe(PRESET_LABELS.fade);
    expect(statusText(session(), 0).endsWith(label)).toBe(true);
  });
});

describe("the strip and «Συνέχεια με προτάσεις»", () => {
  test("an endless list session on its last track is looking for the next one", () => {
    const last = { queue: [{ trackId: 1, track: track(1), transition: null }], setId: null };
    expect(statusText(session({ ...last, endless: true }), 0)).toBe("ψάχνω επόμενο…");
    expect(statusText(session({ ...last, endless: false }), 0)).toBe("τελευταίο track");
  });

  test("the toggle is pressed while endless is on and flips it", () => {
    const text = readFileSync(new URL("../src/components/MixStatusStrip.tsx", import.meta.url), "utf8");
    expect(text).toContain("aria-pressed={s.endless}");
    expect(text).toContain("setMixEndless(!s.endless)");
  });
});
