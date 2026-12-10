import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { SetReorderView } from "../src/components/SetReorderDialog";
import { setMenuEntries } from "../src/lib/menus/setMenu";
import {
  DEFAULT_REORDER, JUMP_PERCENT, NEW_ORDER_SUFFIX, moveLabel, moveText, nothingBetter, reorderQuery, rowName, statLines, stepText,
  type OrderProposal, type ReorderSummary,
} from "../src/lib/setReorder";

const noop = () => {};

function summary(over: Partial<ReorderSummary> = {}): ReorderSummary {
  return {
    transitions: 3, key_known: 3, key_compatible: 1, key_share: 0.333, jumps: 2, mean_match: 40, score: 10,
    moved: 0, max_shift: 0, mean_shift: 0, arc_off: 0, arc_rated: 0, ...over,
  };
}

const step = (from_row: number, to_row: number, compatible: boolean | null, jump = false) =>
  ({ from_row, to_row, compatible, match: 50, bpm_step_pct: jump ? 5.2 : 0.4, jump, same: false, score: 1 });

const proposal: OrderProposal = {
  set_id: 1,
  rows: [0, 1, 2, 3].map(row => ({
    row, position: row * 10, track_id: row + 1, artist: `Artist ${row}`, title: `Title ${row}`, file_name: `f${row}.wav`, bpm: 145, key: "8A", energy: null,
  })),
  keep_ends: true,
  free_rows: 2,
  order: [0, 2, 1, 3],
  before: summary(),
  after: summary({ key_compatible: 3, key_share: 1, jumps: 0, mean_match: 70, moved: 2, max_shift: 1, mean_shift: 0.5 }),
  transitions_before: [step(0, 1, false, true), step(1, 2, true), step(2, 3, false, true)],
  transitions_after: [step(0, 2, true), step(2, 1, true), step(1, 3, true)],
  pinned: [],
  elapsed_ms: 5,
};

test("the query sends the options as the route reads them", () => {
  expect(reorderQuery(DEFAULT_REORDER, "dj")).toBe("keep_ends=true&max_shift=8");
  expect(reorderQuery({ keepEnds: false, shift: "free", pinned: [10, 30] }, "therapy"))
    .toBe("keep_ends=false&free=true&pinned=10&pinned=30&profile=therapy");
});

test("a row's move reads up or down from where it was", () => {
  expect(moveLabel(4, 1)).toBe("↑3");
  expect(moveLabel(1, 3)).toBe("↓2");
  expect(moveLabel(2, 2)).toBeNull();
  expect(moveText(2, 1)).toBe("1 θέση νωρίτερα");
  expect(moveText(1, 4)).toBe("3 θέσεις αργότερα");
});

test("the four numbers say which got better", () => {
  const lines = statLines(proposal);
  expect(lines.map(line => line.label)).toEqual(["Συμβατά keys", "Άλματα BPM πάνω από 4%", "Μέσο ταίριασμα", "Μετακινήσεις"]);
  expect(lines[2].after).toBe("70%");
  expect(lines.map(line => line.better)).toEqual([true, true, true, null]);
  expect(lines[0].before).toBe("1/3 · 33%");
  expect(lines[0].after).toBe("3/3 · 100%");
  expect([lines[3].after, lines[3].detail, lines[3].before]).toEqual(["2 κομμάτια", "έως 1 θέση", null]);
  expect(statLines({ before: summary(), after: summary() })[3].after).toBe("καμία");
  expect(nothingBetter({ after: summary() })).toBe(true);
  // A match that reads the same after rounding is not marked better.
  expect(statLines({ before: summary({ mean_match: 55.8 }), after: summary({ mean_match: 56.2 }) })[2].better).toBeNull();
});

test("a step says its key and its tempo in Greek", () => {
  expect(stepText(step(0, 1, true))).toBe("συμβατό key · BPM +0,4%");
  expect(stepText(step(0, 1, false, true))).toBe("σύγκρουση key · άλμα BPM +5,2%");
  expect(stepText({ ...step(0, 1, null), bpm_step_pct: null })).toBe("key άγνωστο");
  expect(stepText({ ...step(0, 2, null), same: true })).toBe("το ίδιο κομμάτι δύο φορές στη σειρά");
});

test("an untagged row shows its file's name", () => {
  expect(rowName({ title: "T", artist: "A", file_name: "x.wav" })).toBe("T · A");
  expect(rowName({ title: "", artist: null, file_name: "untagged.aiff" })).toBe("untagged.aiff");
  expect(rowName({ title: null, artist: null, file_name: "" })).toBe("Χωρίς τίτλο");
});

test("the jump label's percent is the backend's JUMP_SHARE", () => {
  const source = readFileSync(join(import.meta.dir, "../../backend/app/services/set_reorder.py"), "utf8");
  const share = Number(/^JUMP_SHARE = ([0-9.]+)$/m.exec(source)?.[1]);
  expect(share * 100).toBeCloseTo(JUMP_PERCENT, 9);
});

test("the dialog asks once per change, aborts a stale question and never saves past an error", () => {
  // The dialog's effects need a DOM, which bun test here has not: these read its source (as taggingQueueGroups does).
  const source = readFileSync(join(import.meta.dir, "../src/components/SetReorderDialog.tsx"), "utf8");
  expect(source).toContain("if (setId === null) { setOptions(DEFAULT_REORDER); setProposal(null); setError(null); setLoading(false); asked.current = false; }");
  expect(source).toContain("return () => { clearTimeout(timer); ask.abort(); };");
  // An option change waits OPTION_PAUSE_MS for the next one; the first question of an opening goes at once.
  expect(source).toContain("const wait = asked.current ? OPTION_PAUSE_MS : 0;");
  expect(source).toContain("api.orderProposal(setId, options, ask.signal)");
  expect(source).toMatch(/disabled=\{saving \|\| loading \|\| error !== null \|\|/);
  expect(source).toContain("if (shift !== options.shift)");
});

test("the new set's suffix is the backend's", () => {
  const source = readFileSync(join(import.meta.dir, "../../backend/app/api/set_reorder.py"), "utf8");
  expect(source).toContain(`NEW_ORDER_SUFFIX = "${NEW_ORDER_SUFFIX}"`);
});

test("the set menu offers it only when the page passes it", () => {
  const base = { exportAs: noop, duplicate: noop, rename: noop, remove: noop };
  const labels = (entries: ReturnType<typeof setMenuEntries>) => entries.flatMap(e => ("label" in e ? [e.label] : []));
  expect(labels(setMenuEntries(base))).not.toContain("Βελτίωση σειράς…");
  expect(labels(setMenuEntries({ ...base, improveOrder: { disabled: false, run: noop } }))).toContain("Βελτίωση σειράς…");
});

test("the view shows both orders, marks the moved rows and pins the ends", () => {
  const html = renderToStaticMarkup(
    <SetReorderView proposal={proposal} options={DEFAULT_REORDER} onOptions={noop} loading={false} error={null} />,
  );
  expect(html).toContain('aria-label="Τώρα"');
  expect(html).toContain('aria-label="Νέα σειρά"');
  expect((html.match(/data-moved=""/g) ?? []).length).toBe(2);
  expect(html).toContain("↑1");
  expect(html).toContain("↓1");
  // The ends are held while «Πρώτο και τελευταίο» is on: their pins are pressed and disabled.
  const pins = html.match(/<button[^>]*aria-label="(Ξεκαρφίτσωμα|Καρφίτσωμα στη θέση του|Καρφιτσωμένο)[^"]*"[^>]*>/g) ?? [];
  expect(pins.length).toBe(4);
  expect(pins.filter(pin => pin.includes('aria-pressed="true"')).length).toBe(2);
  const disabled = pins.filter(pin => pin.includes(" disabled=\"\""));
  expect(disabled.length).toBe(2);
  // A disabled pin keeps its reason as a native title; the others name themselves in the app's bubble.
  expect(disabled.every(pin => pin.includes('title="Το πρώτο και το τελευταίο μένουν στη θέση τους"'))).toBe(true);
  expect(pins.filter(pin => pin.includes('data-tip="Καρφίτσωμα στη θέση του"')).length).toBe(2);
  // The move mark and the step dots explain themselves in the app's bubble too, never a native title.
  expect(html).toContain('data-tip="1 θέση νωρίτερα"');
  expect(html).toContain('data-tip="συμβατό key');
  expect(html).not.toContain("Δεν βρέθηκε καλύτερη σειρά");
});

test("the view says when too few rows were free to move", () => {
  const held = { ...proposal, order: [0, 1, 2, 3], after: summary(), free_rows: 1 };
  const html = renderToStaticMarkup(
    <SetReorderView proposal={held} options={DEFAULT_REORDER} onOptions={noop} loading={false} error={null} />,
  );
  expect(html).toContain("Λιγότερα από δύο κομμάτια μένουν ελεύθερα");
  expect(html).not.toContain("Δεν βρέθηκε καλύτερη σειρά");
});

test("the new order shows the pins it was made with while a newer question runs", () => {
  const made = { ...proposal, pinned: [] as number[] };
  const html = renderToStaticMarkup(
    <SetReorderView proposal={made} options={{ ...DEFAULT_REORDER, pinned: [20] }} onOptions={noop} loading error={null} />,
  );
  const newColumn = html.slice(html.indexOf('aria-label="Νέα σειρά"'));
  // Only the two ends carry a pin mark in the new order; row 20 is pinned in the options alone.
  expect((newColumn.match(/aria-label="καρφιτσωμένο"/g) ?? []).length).toBe(2);
});

test("the view says when nothing is better, and waits without a proposal", () => {
  const same = { ...proposal, order: [0, 1, 2, 3], after: summary() };
  const html = renderToStaticMarkup(
    <SetReorderView proposal={same} options={{ ...DEFAULT_REORDER, pinned: [10] }} onOptions={noop} loading={false} error={null} />,
  );
  expect(html).toContain("Δεν βρέθηκε καλύτερη σειρά");
  expect((html.match(/aria-pressed="true"/g) ?? []).length).toBeGreaterThanOrEqual(3);
  const waiting = renderToStaticMarkup(<SetReorderView proposal={null} options={DEFAULT_REORDER} onOptions={noop} loading error={null} />);
  expect(waiting).toContain("Υπολογισμός νέας σειράς…");
  const failed = renderToStaticMarkup(<SetReorderView proposal={null} options={DEFAULT_REORDER} onOptions={noop} loading={false} error="x" />);
  expect(failed).toContain('role="alert"');
});

test("the four numbers: each box's value is its large line, under its caption, with the set as it is under it", () => {
  const html = renderToStaticMarkup(
    <SetReorderView proposal={proposal} options={DEFAULT_REORDER} onOptions={noop} loading={false} error={null} />,
  ).replace(/<!-- -->/g, "");
  const stats = html.slice(html.indexOf("data-reorder-stats"), html.indexOf("</dl>"));
  const values = [...stats.matchAll(/<span data-stat-value="true" class="([^"]*)">([^<]*)<\/span>/g)];
  expect(values.map(match => match[2])).toEqual(["3/3 · 100%", statLines(proposal)[1].after, "70%", "2 κομμάτια"]);
  for (const [, cls] of values) expect(cls).toContain("text-xl");
  expect(stats).toContain("πριν: 1/3 · 33%");
  expect(stats).toContain("έως 1 θέση");
  // The box never shrinks in the dialog's column: it clipped its values away on a long set.
  expect(html.match(/<dl [^>]*>/)?.[0]).toContain("shrink-0");
});

test("both lists' rows have one fixed height and the dialog stands on whole pixels", () => {
  const source = readFileSync(join(import.meta.dir, "../src/components/SetReorderDialog.tsx"), "utf8");
  const html = renderToStaticMarkup(
    <SetReorderView proposal={proposal} options={DEFAULT_REORDER} onOptions={noop} loading={false} error={null} />,
  );
  const rows = html.match(/<li [^>]*data-row="\d+"[^>]*>/g) ?? [];
  expect(rows.length).toBe(8);
  for (const row of rows) {
    expect(row).toContain("h-9 ");
    expect(row).not.toMatch(/\bpy-/);
  }
  expect(source).toContain('export const ROW_HEIGHT = "h-9"');
  expect(source).toContain("inset-0 m-auto flex h-fit max-h-[88vh] translate-x-0 translate-y-0");
});

test("inside the h-fit dialog nothing grows from a 0% basis, which WebKit reads as 0 and collapses the dialog", () => {
  const html = renderToStaticMarkup(
    <SetReorderView proposal={proposal} options={DEFAULT_REORDER} onOptions={noop} loading={false} error={null} />,
  );
  // The two boxes that grow down the dialog's column: the view itself and the scrolling lists (a row's title is flex-1
  // across the row, which is fine).
  const view = html.match(/^<div class="([^"]*)"/)?.[1] ?? "";
  const lists = html.match(/<div class="([^"]*overflow-y-auto[^"]*)"/)?.[1] ?? "";
  for (const cls of [view, lists]) {
    expect(cls).toContain("min-h-0 flex-auto");
    expect(cls).not.toMatch(/\bflex-1\b/);
  }
});
