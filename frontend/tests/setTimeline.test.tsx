import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import SetTimeline from "../src/components/SetTimeline";
import type { SetTrackRow } from "../src/lib/types";
import { MIX_COPY, describeAuto } from "../src/lib/transitions/copy";
import { pairKey, type SetTransition } from "../src/lib/transitions/types";

const rows: SetTrackRow[] = [0, 1].map((position) => ({
  position,
  note: `Occurrence ${position}`,
  profile: null,
  track: {
    id: 7,
    file_name: "repeat.mp3",
    absolute_path: "/fixture/repeat.mp3",
    extension: ".mp3",
    title: "Repeated track",
    play_count: 0,
    missing: false,
  },
}));

function render(disabled = false, tracks = rows, playingTrackId: number | null = null) {
  const noop = () => {};
  return renderToString(
    <SetTimeline rows={tracks} pairNotes={{}} disabled={disabled} playingTrackId={playingTrackId}
      onReorder={noop} onMove={noop} onRemove={noop} onPlay={noop}
      onBridge={noop} />,
  );
}

test("repeated track occurrences each render a touch-safe, focusable drag handle", () => {
  const html = render();
  const handles = html.match(/<button[^>]*aria-label="Αλλαγή θέσης:[^>]*>/g) ?? [];
  expect(handles).toHaveLength(2);
  for (const handle of handles) {
    expect(handle).toContain('touch-action:none');
    expect(handle).not.toContain('disabled=""');
  }
  expect(html.match(/aria-label="Μετακίνηση πάνω"/g)).toHaveLength(2);
  expect(html.match(/aria-label="Ακρόαση track"/g)).toHaveLength(2);
});

test("pending saves disable movement and removal while keeping playback available", () => {
  const buttons = render(true).match(/<button[^>]*>/g) ?? [];
  const mutations = buttons.filter((button) => /aria-label="(?:Αλλαγή θέσης:|Μετακίνηση|Αφαίρεση)/.test(button));
  expect(mutations).toHaveLength(8);
  for (const button of mutations) expect(button).toContain('disabled=""');
  const playback = buttons.filter((button) => button.includes('aria-label="Ακρόαση track"'));
  expect(playback).toHaveLength(2);
  for (const button of playback) expect(button).not.toContain('disabled=""');
});

test("an empty set retains the Greek empty state", () => {
  const html = render(false, []);
  expect(html).toContain("Άδειο set");
  expect(html).not.toContain('aria-label="Αλλαγή θέσης:');
});


test("only the audible track keeps the row tint and glowing play button", () => {
  const tracks = [rows[0], { ...rows[1], track: { ...rows[1].track, id: 8 } }];
  const html = render(false, tracks, 7);
  expect(html.match(/data-playing="true"/g)).toHaveLength(1);
  const playButtons = html.match(/<button[^>]*aria-label="Ακρόαση track"[^>]*>/g) ?? [];
  expect(playButtons[0]).toContain('data-playback-toggle="true"');
  // The button lies over the row's cover: always shown, cyan and glowing, on the audible row; under the pointer elsewhere.
  expect(playButtons[0]).toContain('text-cm-cyan opacity-100 shadow-');
  expect(playButtons[1]).not.toContain('text-cm-cyan opacity-100 shadow-');
  expect(playButtons[1]).toContain('opacity-0 group-hover/row:opacity-100');
  expect(render(false, tracks)).not.toContain('data-playing="true"');
});

test("timeline selection has its own keyboard control and does not mark paused tracks as playing", () => {
  const noop = () => {};
  const tracks = [rows[0], { ...rows[1], track: { ...rows[1].track, id: 8 } }];
  const html = renderToString(<SetTimeline rows={tracks} pairNotes={{}} selectedTrackId={7} onSelect={noop}
    onReorder={noop} onMove={noop} onRemove={noop} onPlay={noop} onBridge={noop} />);
  const selectionButtons = html.match(/<button[^>]*aria-label="Επιλογή track:[^>]*>/g) ?? [];
  expect(selectionButtons).toHaveLength(2);
  expect(selectionButtons[0]).toContain('aria-pressed="true"');
  expect(selectionButtons[1]).toContain('aria-pressed="false"');
  expect(html.match(/data-selected="true"/g)).toHaveLength(1);
  expect(html).not.toContain('data-playing="true"');
});

test("the selected row gets the candidates-list look (cyan wash, inset bar) and unselected rows keep the quiet border", () => {
  const noop = () => {};
  const tracks = [rows[0], { ...rows[1], track: { ...rows[1].track, id: 8 } }];
  const html = renderToString(<SetTimeline rows={tracks} pairNotes={{}} selectedTrackId={8} onSelect={noop}
    onReorder={noop} onMove={noop} onRemove={noop} onPlay={noop} onBridge={noop} />);
  const [first, second] = html.match(/<div[^>]*data-set-position="\d"[^>]*>/g) ?? [];
  expect(second).toContain("bg-cm-cyan/12");
  expect(second).toContain("shadow-[inset_2px_0_0_var(--color-cm-cyan)]");
  expect(second).not.toContain("border-black/10");
  expect(first).not.toContain("bg-cm-cyan/12");
  expect(first).toContain("border-black/10");
});

// ---- transition pill (set transitions, Task 9) ----------------------------

const pair = [rows[0], { ...rows[1], track: { ...rows[1].track, id: 8 } }];

function transition(over: Partial<SetTransition> = {}): SetTransition {
  return {
    id: null, set_id: 1, from_track_id: 7, to_track_id: 8, persisted: false,
    preset: "auto", resolved_preset: "blend", bars: 8, volume_curve: "overlap", eq_curve: "three_band",
    filter_curve: "none", loop_beats: null, out_anchor_s: null, in_anchor_s: null, tempo_match: true,
    reasons: [], updated_at: null, ...over,
  };
}

function renderPills(t: SetTransition | null, mixable: Record<number, boolean> = { 7: true, 8: true }, rowsIn = pair) {
  const noop = () => {};
  return renderToString(
    <SetTimeline rows={rowsIn} pairNotes={{}} onReorder={noop} onMove={noop} onRemove={noop} onPlay={noop}
      onBridge={noop}
      transitions={t ? { [pairKey(t.from_track_id, t.to_track_id)]: t } : {}} mixable={mixable}
      onEditTransition={noop} onPreviewTransition={noop} />,
  );
}

const pillOf = (html: string) => html.match(/<button[^>]*data-transition-pill[^>]*>[\s\S]*?<\/button>/)?.[0] ?? "";
/** Visible text plus the title/aria-label attributes: where a raw key would leak to the user. */
const userFacing = (html: string) => [html.replace(/<[^>]*>/g, ""), ...(html.match(/(?:title|aria-label)="[^"]*"/g) ?? [])].join(" ");
const previewOf = (html: string) => html.match(/<button[^>]*aria-label="Προεπισκόπηση μετάβασης"[^>]*>/)?.[0] ?? "";

test("a persisted named preset shows its Greek name on the pill", () => {
  const html = renderPills(transition({ persisted: true, id: 3, preset: "blend", resolved_preset: null }));
  const pill = pillOf(html);
  expect(pill).toContain("Ανάμειξη");
  expect(pill).not.toContain("Αυτόματο");
  expect(pill).toContain('data-tip="Αποθηκευμένη μετάβαση"');
  expect(pill).toContain('aria-label="Επεξεργασία μετάβασης: Ανάμειξη"');
  expect(userFacing(pill)).not.toContain("blend");
});

test("an Auto row shows the resolved preset and explains the choice in its title", () => {
  const html = renderPills(transition({ resolved_preset: "slam", bars: 1, reasons: ["bpm_out_of_range", "key_clash"] }));
  const pill = pillOf(html);
  expect(pill).toContain("Αυτόματο · Κόψιμο");
  expect(pill).toContain(`data-tip="${describeAuto(["bpm_out_of_range", "key_clash"])}"`);
  expect(pill).toContain("BPM εκτός εύρους pitch");
  expect(userFacing(pill)).not.toContain("bpm_out_of_range");
  expect(userFacing(pill)).not.toContain("slam");
});

test("a pair with an unmixable track shows «χωρίς μίξη» in rose and disables the preview", () => {
  for (const mixable of [{ 7: false, 8: true }, { 7: true, 8: false }]) {
    const html = renderPills(transition(), mixable);
    const pill = pillOf(html);
    expect(pill).toContain("χωρίς μίξη");
    expect(pill).toContain("text-cm-rose");
    expect(pill).toContain("tabler-icon-ban");
    expect(previewOf(html)).toContain('disabled=""');
  }
  const mixed = renderPills(transition());
  expect(pillOf(mixed)).not.toContain("χωρίς μίξη");
  expect(previewOf(mixed)).not.toContain('disabled=""');
});

test("the preview button is labelled and revealed on keyboard focus and on touch screens", () => {
  const preview = previewOf(renderPills(transition()));
  expect(preview).toContain('aria-label="Προεπισκόπηση μετάβασης"');
  expect(preview).toContain("focus-visible:opacity-100");
  expect(preview).toContain("[@media(hover:none)]:opacity-100");
});

test("the pill is the first chip of the connector row", () => {
  const html = renderPills(transition());
  const connector = html.slice(html.indexOf("data-set-connector"));
  expect(connector.indexOf("data-transition-pill")).toBeGreaterThan(-1);
  expect(connector.indexOf("data-transition-pill")).toBeLessThan(connector.indexOf("γέφυρα"));
});

test("without transitions the connector renders no pill and does not crash", () => {
  const html = render(false, pair);
  expect(html).not.toContain("data-transition-pill");
  expect(html).not.toContain("Προεπισκόπηση μετάβασης");
  expect(html).toContain("γέφυρα");
  expect(renderPills(null)).not.toContain("data-transition-pill");
});

test("a pair with an AIFF track gets an ordinary pill", () => {
  const aiffPair = [pair[0], { ...pair[1], track: { ...pair[1].track, extension: "aiff" } }];
  expect(pillOf(renderPills(transition(), { 7: true, 8: true }, aiffPair))).toBe(pillOf(renderPills(transition(), { 7: true, 8: true })));
});

test("stretch chips after the pill: amber over 8 % with tempo match on, rose over 16 %, none on «Χωρίς μετάβαση»", () => {
  const at = (from: number, to: number) => [{ ...pair[0], track: { ...pair[0].track, bpm: from } }, { ...pair[1], track: { ...pair[1].track, bpm: to } }];
  expect(renderPills(transition(), undefined, at(140, 125))).toContain("Stretch 12%");
  expect(renderPills(transition({ tempo_match: false }), undefined, at(140, 125))).not.toContain("Stretch");
  expect(renderPills(transition(), undefined, at(140, 132))).not.toContain("Stretch");
  expect(renderPills(transition({ resolved_preset: "slam", tempo_match: false }), undefined, at(98, 160))).toContain("Χωρίς ταίριασμα tempo");
  expect(renderPills(transition({ preset: "none", bars: 0, persisted: true }), undefined, at(98, 160))).not.toContain("Χωρίς ταίριασμα tempo");
  expect(renderPills(transition(), undefined, at(75, 150))).not.toContain("Stretch");   // half / double: no stretch
});

test("the energy meter rates only with onRateEnergy, and then carries the no-drag marker", () => {
  const noop = () => {};
  const rated = renderToString(
    <SetTimeline rows={rows} pairNotes={{}} onReorder={noop} onMove={noop} onRemove={noop} onPlay={noop}
      onBridge={noop} onRateEnergy={noop} />,
  );
  expect(rated.match(/data-set-column="energy" data-no-track-drag=""/g)).toHaveLength(2);
  // The DJ profile rates in five bands, each a button named by its band.
  expect(rated.match(/aria-label="Ενέργεια: [^"]+" aria-pressed/g)).toHaveLength(10);
  expect(rated).toContain('aria-label="Ενέργεια: αιχμή"');
  expect(rated).not.toMatch(/aria-label="Ενέργεια \d+"/);
  const plain = render();
  expect(plain).not.toContain("data-no-track-drag");
  expect(plain).not.toMatch(/aria-label="Ενέργεια: [^"]+" aria-pressed/);
  // Both rows explicitly say that energy, darkness and melody are unrated.
  expect(plain.match(/>χωρίς τιμή<\/span>/g)).toHaveLength(6);
  expect(plain).not.toContain('role="meter"');
});

test("the energy meter: a band press gives the band's write in the DJ profile, therapy keeps ten steps", () => {
  const noop = () => {};
  // What a press writes is BandMeter's press rule and bandAction, each tested on its own (bandMeter, tagKeys tests).
  const one: SetTrackRow[] = [{ ...rows[0], profile: { track_id: 7, energy: 7 } as SetTrackRow["profile"] }];
  const tree = (profile: "dj" | "therapy") => (
    <SetTimeline rows={one} pairNotes={{}} onReorder={noop} onMove={noop} onRemove={noop} onPlay={noop}
      onBridge={noop} profile={profile} onRateEnergy={noop} />
  );
  const dj = renderToString(tree("dj"));
  // A stored 7 reads in «ώθηση» and is not rewritten.
  expect(dj).toMatch(/aria-label="Ενέργεια: ώθηση" aria-pressed="true"/);
  expect(dj).toContain("ώθηση · αποθηκευμένη τιμή 7");
  const therapy = renderToString(tree("therapy"));
  expect(therapy.match(/aria-label="Διέγερση \d+"/g)).toHaveLength(10);
  expect(therapy).not.toContain("ώθηση");
  expect(therapy).toContain("Διέγερση 7 · κλικ για βαθμολογία");
});

test("«Απότομη αλλαγή τονικότητας»: not between two «υφή» rows in the DJ profile; therapy and one «υφή» side keep it", () => {
  const keyed = (melodies: [number | null, number | null]): SetTrackRow[] => pair.map((row, i) => ({
    ...row, track: { ...row.track, key_text: i ? "3B" : "8A" }, profile: { track_id: row.track.id, melody: melodies[i] } as SetTrackRow["profile"],
  }));
  const long = transition({ persisted: true, preset: "custom", bars: 16, eq_curve: "none" });
  const noop = () => {};
  const html = (melodies: [number | null, number | null], profile: "dj" | "therapy" = "dj") => renderToString(
    <SetTimeline rows={keyed(melodies)} pairNotes={{}} onReorder={noop} onMove={noop} onRemove={noop} onPlay={noop}
      onBridge={noop} transitions={{ [pairKey(7, 8)]: long }} mixable={{ 7: true, 8: true }}
      onEditTransition={noop} onPreviewTransition={noop} profile={profile} />,
  );
  const flag = "Απότομη αλλαγή τονικότητας";
  expect(html([null, null])).toContain(flag);
  expect(html([2, 2])).not.toContain(flag);
  expect(html([2, 5])).toContain(flag);
  expect(html([2, null])).toContain(flag);
  expect(html([2, 2], "therapy")).toContain(flag);
});

test("a set row shows a voice chip for «φωνητικό» and «ομιλία» in the DJ profile only", () => {
  const noop = () => {};
  const row = (vocal_density: string | null): SetTrackRow[] => [{ ...rows[0], profile: { track_id: 7, vocal_density } as SetTrackRow["profile"] }];
  const html = (voice: string | null, profile: "dj" | "therapy" = "dj") => renderToString(
    <SetTimeline rows={row(voice)} pairNotes={{}} onReorder={noop} onMove={noop} onRemove={noop} onPlay={noop}
      onBridge={noop} profile={profile} />,
  );
  expect(html("vocal")).toContain(">φωνητικό<");
  expect(html("samples")).toContain(">ομιλία<");
  expect(html("none")).not.toMatch(/φωνητικό|ομιλία/);
  expect(html(null)).not.toMatch(/φωνητικό|ομιλία/);
  expect(html("vocal", "therapy")).not.toContain("φωνητικό");
});

test("an unsaved pair that another set has tuned shows «Ρυθμισμένη στο set «…»» and «Χρήση»; a saved pair does not", () => {
  const noop = () => {};
  const offer = {
    from_track_id: 7, to_track_id: 8, source_set_id: 4, source_set_title: "Παρασκευή", updated_at: "2026-11-27T10:00:00+00:00",
    transition: { preset: "slam" as const, bars: 1, volume_curve: "cut_fade" as const, eq_curve: "none" as const,
      filter_curve: "none" as const, loop_beats: null, out_anchor_s: null, in_anchor_s: null, tempo_match: true },
  };
  const html = (t: SetTransition, elsewhere = [offer]) => renderToString(
    <SetTimeline rows={pair} pairNotes={{}} onReorder={noop} onMove={noop} onRemove={noop} onPlay={noop}
      onBridge={noop} transitions={{ [pairKey(7, 8)]: t }} elsewhere={elsewhere} onUseCarried={noop} />,
  );
  const unsaved = html(transition());
  expect(unsaved).toContain("data-carry-offer");
  expect(unsaved).toContain("Ρυθμισμένη στο set «Παρασκευή»");
  expect(unsaved).toMatch(/<button[^>]*>Χρήση<\/button>/);
  expect(html(transition({ persisted: true, id: 3, preset: "fade" }))).not.toContain("data-carry-offer");
  expect(html(transition(), [])).not.toContain("data-carry-offer");
});

test("the row's end controls show only under the pointer or the focus, over the key and BPM columns (2026-12-12)", () => {
  const source = readFileSync(new URL("../src/components/SetTimeline.tsx", import.meta.url), "utf8");
  expect(source).toContain('className={cn("group/row glass relative ');
  const actions = source.slice(source.indexOf("data-set-row-actions"), source.indexOf('aria-label="Αφαίρεση από set"'));
  for (const part of ["absolute inset-y-px right-px", "opacity-0", "group-hover/row:opacity-100", "focus-within:opacity-100", "[@media(hover:none)]:opacity-100", "moveByChevron(i, i - 1)", "rowAction?.(row.track)"]) {
    expect(actions).toContain(part);
  }
});

test("a pair's pills say what matches: ✓ green, ! amber for a risk, ! rose for no match (2026-12-17)", () => {
  const noop = () => {};
  type Side = { bpm?: number; key_text?: string; key_analyzed?: string; melody?: number };
  const pills = (from: Side, to: Side, profile: "dj" | "therapy" = "dj") => {
    const html = renderToString(
      <SetTimeline profile={profile} rows={[from, to].map(({ melody, ...track }, i) => ({ ...rows[i],
        profile: { track_id: 7 + i, melody } as SetTrackRow["profile"], track: { ...rows[i].track, id: 7 + i, ...track } }))}
        pairNotes={{}} onReorder={noop} onMove={noop} onRemove={noop} onPlay={noop} onBridge={noop} transitions={{ [pairKey(7, 8)]: auto }} />,
    ).replaceAll("<!-- -->", "")
      // The cells that keep the numbers and the keys in columns.
      .replace(/<span class="inline-block min-w-\[[\d.]+ch\][^"]*">([^<]*)<\/span>/g, "$1").replace(/<span class="whitespace-nowrap tabular-nums">([^<]*)<\/span>/g, "$1");
    const area = html.slice(html.indexOf("data-pair-pills"), html.indexOf('data-set-position="1"'));
    return [...area.matchAll(/data-variant="outline" class="([^"]*)"[^>]*>(<svg.*?<\/svg>)?(?:<span class="sr-only">[^<]*<\/span>)?([^<]+)<\/span>/g)].map(([, look, icon = "", text]) =>
      `${icon.includes("exclamation-mark") ? "!" : icon.includes("icon-check") ? "✓" : "·"} ${/ text-cm-(\w+)/.exec(look)?.[1]} ${text}`);
  };
  const auto = { preset: "auto", tempo_match: true, reasons: [], persisted: false, resolved_preset: "fade" } as unknown as SetTransition;
  // Written as the rows' badges write them, whatever the files' tags say; analysed keys count too.
  expect(pills({ key_text: "Bm" }, { key_text: "D#m" })).toEqual(["! amber 10A → 2A"]);
  expect(pills({ key_text: "6m" }, { key_analyzed: "A minor" })).toEqual(["! amber 1A → 8A"]);
  expect(pills({ key_text: "Am" }, { key_text: "Em" })).toEqual(["✓ chartreuse 8A → 9A"]);
  expect(pills({ key_text: "Am" }, {})).toEqual([]);
  // The tempo pill agrees with the stretch pill beside it.
  expect(pills({ bpm: 140 }, { bpm: 145 })).toEqual(["✓ chartreuse +5 BPM"]);
  expect(pills({ bpm: 140 }, { bpm: 149 })).toEqual(["! amber +9 BPM"]);
  expect(pills({ bpm: 140 }, { bpm: 170 })).toEqual(["! rose Χωρίς ταίριασμα tempo", "! rose +30 BPM"]);
  // Two «υφή» neighbours: the key does not count, so it gets no verdict (as in the transition flags).
  expect(pills({ key_text: "8A", melody: 1 }, { key_text: "2A", melody: 1 })).toEqual(["· muted 8A → 2A"]);
});

test("the pair pills stand centred under the cards' BPM and key, halfway between the two cards (2026-12-18)", () => {
  const source = readFileSync(new URL("../src/components/SetTimeline.tsx", import.meta.url), "utf8");
  const px = (name: string) => Number(new RegExp(`const ${name} = "(?:min-)?w-\\[(\\d+)px\\]`).exec(source)?.[1]);
  const [key, tempo, bpmPill] = [px("KEY_WIDTH"), px("TEMPO_WIDTH"), px("BPM_PILL")];
  // Both lines end 11 px from the card's edge. From there: the card's columns stand 10 px apart (gap-2.5), the pills 6 (gap-1.5).
  expect(key + 10 + tempo / 2).toBe(key + 6 + bpmPill / 2);
  expect(source).toContain("const KEY_PILL = `${KEY_WIDTH} justify-center`;");
  expect(source).toMatch(/cn\("hidden shrink-0 justify-center", KEY_WIDTH, show\.key\)/);
  expect(source).toMatch(/cn\("hidden shrink-0 flex-col items-center [^"]+", TEMPO_WIDTH, show\.tempo\)/);
  // 7 px above the pills, 1 px and the rows' own 6 px (space-y-1.5) below them.
  expect(source).toContain("data-set-connector onPointerDown={e => e.stopPropagation()} className=\"group/connector flex items-start pt-[7px] pb-px\"");
  expect(source).toContain('className="space-y-1.5 p-2"');
  // A pair without both keys keeps the key's column, so its BPM pill does not move to the edge.
  expect(render(false, pair.map((r, i) => ({ ...r, track: { ...r.track, bpm: 140 + i, key_text: null } })))).toContain("data-pair-key-blank");
});
