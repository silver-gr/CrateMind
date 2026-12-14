import { describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { MixStatusLine, statusParts, statusText, stripTitle } from "../src/components/MixStatusStrip";
import { SplitMixControls } from "../src/components/library/SplitMixControls";
import { hostMixInSplit, mixInSplit } from "../src/lib/mix/mixHost";
import * as mixSession from "../src/lib/mix/mixSession";
import { AUTOMIX_NOW_TITLE } from "../src/lib/mix/mixStart";
import { registerMixView } from "../src/lib/mix/mixViewOpener";
import { PRESET_LABELS, presetLabel } from "../src/lib/transitions/copy";
import type { SetTransition } from "../src/lib/transitions/types";
import type { Track } from "../src/lib/types";

const track = (id: number): Track => ({ id, title: `T${id}`, file_name: `t${id}.mp3` }) as Track;
const blend: SetTransition = {
  id: null, set_id: 7, from_track_id: 1, to_track_id: 2, persisted: false, resolved_preset: "blend", reasons: [], updated_at: null,
  preset: "auto", bars: 8, volume_curve: "overlap", eq_curve: "three_band", filter_curve: "none", loop_beats: null,
  out_anchor_s: null, in_anchor_s: null, tempo_match: true,
};
const session = (o: Partial<mixSession.MixSession> = {}): mixSession.MixSession => ({
  ...mixSession.getMixSession(), id: 1, status: "playing", mode: "set", setId: 7, setTitle: "Βράδυ",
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

describe("the mix inside the set split (2026-12-12)", () => {
  test("the line: a faint lead, the timer white and bold, ⚡ for Αυτόματο, the link for any other", () => {
    const counting = session({ transitionAt: 147 });
    expect(statusParts(counting, 0)).toEqual({ lead: "μετάβαση σε", clock: "2:27", label: presetLabel(blend.preset, blend.resolved_preset), auto: true });
    const html = renderToStaticMarkup(<MixStatusLine s={counting} now={0} />);
    expect(html).toMatch(/text-cm-muted">μετάβαση σε<\/span><span class="[^"]*font-mono font-bold tabular-nums text-cm-text">2:27</);
    expect(html).toContain("tabler-icon-bolt");
    const own = { ...blend, preset: "blend" } as SetTransition;
    const manual = session({ transitionAt: 147, queue: [{ trackId: 1, track: track(1), transition: own }, { trackId: 2, track: track(2), transition: null }] });
    expect(statusParts(manual, 0).auto).toBe(false);
    expect(renderToStaticMarkup(<MixStatusLine s={manual} now={0} />)).toContain("tabler-icon-link");
    expect(statusParts(session({ status: "loading" }), 0)).toEqual({ lead: "φόρτωση…", clock: null, label: null, auto: true });
  });

  test("while the split hosts the mix, the shell leaves its strip and its height out", () => {
    expect(mixInSplit()).toBe(false);
    const release = hostMixInSplit();
    expect(mixInSplit()).toBe(true);
    release(); release();
    expect(mixInSplit()).toBe(false);
    const shell = readFileSync(new URL("../src/components/layout/AppShell.tsx", import.meta.url), "utf8");
    expect(shell).toContain('const mixActive = useMixStatus() !== "idle" && !mixInSplit;');
  });

  test("the split's controls: the line, skip and «Επεξεργασία μετάβασης» over its play/stop, «Πίσω» when another set is open", () => {
    const controls = readFileSync(new URL("../src/components/library/SplitMixControls.tsx", import.meta.url), "utf8");
    expect(controls).toContain('const listMix = s.mode === "set" && s.setId === null && s.status !== "idle";');
    expect(controls).toContain("const hosting = shown && (setMix || listMix);");
    expect(controls).toContain("const own = hosting && setMix && s.setId === activeSetId;");
    expect(controls).toContain("useEffect(() => (hosting ? hostMixInSplit() : undefined), [hosting]);");
    // With no mix running, the set's own «Αναπαραγωγή ως μίξη» button still shows (it vanished with the bar on 2026-12-12).
    expect(controls).toContain('if (!hosting) return mixButton && layout === "column" ? <div className={MIX_COLUMN}>{mixButton}</div> : null;');
    expect(controls).toContain('aria-label="Πίσω στο set που παίζει"');
    expect(controls).toContain('{...backGlyph.hover} onClick={() => { backGlyph.play(); onActiveSetChange(s.setId!); }}');
    expect(controls).toContain('aria-label="Επεξεργασία μετάβασης"');
    expect(controls).toContain('{...editGlyph.hover} onClick={() => { editGlyph.play(); editor.editTransition(pair); }}');
    expect(controls).toContain("onClick={skippable ? () => { skipGlyph.play(); skipToTransition(); } : undefined}");
    const split = readFileSync(new URL("../src/components/library/SetSplitColumn.tsx", import.meta.url), "utf8");
    expect(split).toContain("<SplitMixControls shown={room !== null && !covered} editor={editor} activeSetId={activeSetId}");
  });

  test("Automix and the other list mixes use the split's line too, with «Συνέχεια με προτάσεις» and «Διακοπή»", () => {
    const controls = readFileSync(new URL("../src/components/library/SplitMixControls.tsx", import.meta.url), "utf8");
    expect(controls).toContain("{listMix && <ListLead s={s} />}");
    expect(controls).toContain('aria-label="Συνέχεια με προτάσεις" aria-pressed={s.endless}');
    expect(controls).toContain("onClick={() => { endlessGlyph.play(); setMixEndless(!s.endless); }}");
    expect(controls).toContain('onClick={() => { stopGlyph.play(); stopMixSession("user"); }}');
    expect(stripTitle(session({ setId: null, setTitle: AUTOMIX_NOW_TITLE }))).toBe(AUTOMIX_NOW_TITLE);
  });

  test("the registered mix view is the first shared FAB for the visible set or list mix", () => {
    const live = spyOn(mixSession, "useMixSession").mockReturnValue(session());
    const render = (layout: "row" | "column", shown = true) => renderToStaticMarkup(<SplitMixControls shown={shown} layout={layout} />);
    const closed = registerMixView(() => {}, false);
    try {
      for (const layout of ["row", "column"] as const) {
        const html = render(layout);
        const fab = html.match(/<button[^>]*data-mix-view[^>]*>/)?.[0];
        expect(fab).toContain('aria-label="Προβολή μίξης"');
        expect(fab).toContain('aria-pressed="false"');
        expect(fab).toContain('aria-controls="library-pane-mix-drawer"');
        expect(fab).toContain('data-tip="Προβολή μίξης"');
        expect(fab).not.toContain("disabled");
        expect(html).toContain("tabler-icon-blend-mode");
        expect(html.indexOf("data-mix-view")).toBeLessThan(html.indexOf("data-mix-skip"));
        expect(render(layout, false)).not.toContain("data-mix-view");
      }
      const open = registerMixView(() => {}, true);
      try {
        live.mockReturnValue(session({ setId: null, endless: true }));
        const html = render("row");
        expect(html).toMatch(/<button[^>]*data-mix-view[^>]*aria-pressed="true"/);
        expect(html.indexOf("data-mix-view")).toBeLessThan(html.indexOf("data-mix-endless"));
        for (const inactive of [session({ status: "idle" }), session({ mode: "preview" })]) {
          live.mockReturnValue(inactive);
          expect(render("row")).not.toContain("data-mix-view");
        }
      } finally {
        open();
      }
      live.mockReturnValue(session());
      expect(render("row")).not.toContain("data-mix-view");
    } finally {
      closed();
      live.mockRestore();
    }
  });

  test("the mix view toggles the drawer and can edit the matching pair while the column bar is covered", () => {
    const controls = readFileSync(new URL("../src/components/library/SplitMixControls.tsx", import.meta.url), "utf8");
    expect(controls).toContain('const opener = useMixViewOpener();');
    expect(controls).toContain('{...viewGlyph.hover} onClick={() => { viewGlyph.play(); opener.toggle(); }}');
    expect(controls).toContain('FAB, FAB_PLAIN, FAB_TONE.blue');
    expect(controls).toContain('const editPair = setMix && s.setId === activeSetId && editor && current && next');
    expect(controls).toContain('editor.rows.findIndex((row, i) => row.track.id === current.track.id && editor.rows[i + 1]?.track.id === next.track.id)');
    expect(controls).toMatch(/if \(!editor \|\| editor\.loadedSetId !== activeSetId \|\| editPair < 0\) return;\s*return registerMixEdit\(\(\) => editor\.editTransition\(editPair\)\);[\s\S]*?if \(!hosting\) return/);
  });
});
