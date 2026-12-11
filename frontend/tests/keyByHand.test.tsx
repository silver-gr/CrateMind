import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { KeyPickerBody } from "../src/components/KeyPicker";
import { KeyPill } from "../src/components/ui/KeyBadge";
import { KeyWheel } from "../src/components/ui/KeyWheel";
import { BPM_UPDATED, applyBpmFields, queryFollowsUpdate, queryHasBpmFilter } from "../src/lib/bpmUpdates";
import { ALL_CAMELOT, CAMELOT_TO_MUSICAL, formatKey, keySourceText, shownKey, uncertainKey } from "../src/lib/camelot";
import { handKey, keyChangeText, keyFieldsOf, keyUndoPlan } from "../src/lib/keyUpdates";
import { deckMatchTerms } from "../src/lib/libraryExtras";
import { attachBlankListListeners, blankList, clearBlankList, storeBlankList } from "../src/lib/libraryListCache";
import { applyBpmToPlays } from "../src/lib/playHistory";
import { patchQueueRow } from "../src/lib/queuePaging";
import { setKeyStats } from "../src/lib/setStats";
import { effectiveBpm } from "../src/lib/tempo";
import { keyOrder } from "../src/lib/trackSort";
import type { Track } from "../src/lib/types";

const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const track = (id: number, over: Partial<Track> = {}): Track => ({
  id, file_name: `t${id}.mp3`, absolute_path: `/fixture/t${id}.mp3`, extension: ".mp3", title: `T${id}`, play_count: 0, missing: false, ...over,
});
// A tag and three analyses that all say something else than the hand key of these tests.
const OTHER = { key_text: "Am", key_djay: "E minor", key_traktor: "Bb minor", key_analyzed: "C major", key_analyzed_confidence: 0.4, key_analyzed_method: "cqt-octave-trained-v2" };

describe("a key picked by hand: the pure parts", () => {
  test("the update event carries only the one field, and applying it leaves the BPM fields alone", () => {
    const before = track(7, { ...OTHER, bpm_consensus: 145, bpm_consensus_sources: "manual:typed" });
    const fields = keyFieldsOf({ track_id: 7, key_manual: "5A", effective_key: "5A" });
    expect(fields).toEqual({ key_manual: "5A" });
    const after = applyBpmFields(before, fields);
    expect(after).toEqual({ ...before, key_manual: "5A" });
    expect(shownKey(after)).toBe("5A");
    expect(effectiveBpm(after)).toBe(145);
    // A reset empties it, and the tag decides again.
    expect(shownKey(applyBpmFields(after, keyFieldsOf({ track_id: 7, key_manual: null, effective_key: "Am" })))).toBe("Am");
    // A BPM change, the other way round, never touches the hand key.
    expect(applyBpmFields(after, { bpm_consensus: 72.5, bpm_consensus_sources: "manual:octave" }).key_manual).toBe("5A");
  });

  test("undo picks the earlier hand key again, or removes the pick when there was none", () => {
    expect(keyUndoPlan("8A")).toEqual({ value: "8A" });
    expect(keyUndoPlan(" 8A ")).toEqual({ value: "8A" });
    for (const none of [null, undefined, "", "  "]) expect(keyUndoPlan(none)).toBe("reset");
    expect(handKey({ key_manual: " 5A " })).toBe("5A");
    expect([handKey({}), handKey({ key_manual: null }), handKey({ key_manual: " " })]).toEqual([null, null, null]);
  });

  test("the toast says what was done, with the key shown before and the key shown now", () => {
    expect(keyChangeText({ value: "8A" }, "C minor", "8A")).toBe("Key με το χέρι: 5A → 8A");
    expect(keyChangeText({ value: "8A" }, null, "8A")).toBe("Key με το χέρι: — → 8A");
    expect(keyChangeText("reset", "8A", "C minor")).toBe("Αυτόματο key: 8A → 5A");
    expect(keyChangeText("reset", "8A", null)).toBe("Αυτόματο key: 8A → —");
    expect(keyChangeText({ value: "8A" }, "5A", "8A", "musical")).toBe("Key με το χέρι: Cm → Am");
  });

  test("a pick of the key already shown names it once, and so does a reset that changes nothing", () => {
    expect(keyChangeText({ value: "8A" }, "8A", "8A")).toBe("Key με το χέρι: 8A");
    expect(keyChangeText({ value: "8A" }, "A minor", "8A")).toBe("Key με το χέρι: 8A");
    expect(keyChangeText({ value: "8A" }, "8A", "8A", "musical")).toBe("Key με το χέρι: Am");
    expect(keyChangeText("reset", "8A", "8A")).toBe("Αυτόματο key: 8A");
    expect(keyChangeText("reset", "8A", "A minor", "musical")).toBe("Αυτόματο key: Am");
  });

  test("a list under a `key:` filter reloads after a key write, one under a `bpm:` filter after a BPM write, as before", () => {
    const key = { key_manual: "5A" }, reset = { key_manual: null }, bpm = { bpm_consensus: 140, bpm_consensus_sources: "manual:octave" };
    for (const query of ["key:8A", "energy:7-9 -key:5A", "KEY:8A,9A"]) {
      expect([queryFollowsUpdate(query, key), queryFollowsUpdate(query, reset), queryFollowsUpdate(query, bpm)]).toEqual([true, true, false]);
    }
    for (const query of ["", "bpm:140-150", "status:approved", "sort:key", "key"]) expect(queryFollowsUpdate(query, key)).toBe(false);
    for (const query of ["", "bpm:140-150", "-bpm:170", "key:8A", "energy:7-9"]) expect(queryFollowsUpdate(query, bpm)).toBe(queryHasBpmFilter(query));
  });
});

describe("a key picked by hand: every view of the track follows", () => {
  const picked = track(1, { ...OTHER, key_manual: "5A" });
  test("the pill, its tooltip, the mark, sorting, the set's key path and the deck's match terms read the hand key", () => {
    expect(shownKey(picked)).toBe("5A");
    expect(uncertainKey({ ...OTHER, key_text: null })).toBe(true);
    expect(uncertainKey({ ...OTHER, key_text: null, key_manual: "5A" })).toBe(false);
    expect(keySourceText(picked)).toBe("Key με το χέρι");
    const pill = renderToStaticMarkup(<KeyPill track={picked} title={keySourceText(picked)} tip />);
    expect(pill).toContain('data-key-pill="sure"');
    expect(pill).toContain('data-tip="Key με το χέρι"');
    expect(pill).toContain(">5A<");
    expect(setKeyStats([picked, track(2, OTHER)]).path).toEqual(["5A", "8A"]);
    expect(keyOrder(picked)).toBe(keyOrder(track(2, { key_text: "Cm" })));
    expect(keyOrder(picked)).not.toBe(keyOrder(track(2, OTHER)));
    expect(deckMatchTerms(picked).find(term => term.startsWith("key:"))).toBe("key:5A,6A,4A,5B");
  });

  test("the Library's cached list, the history rows and the tagging queue's rows take the key from the event", () => {
    clearBlankList();
    const target = new EventTarget();
    const detach = attachBlankListListeners(target);
    storeBlankList([track(1, OTHER), track(2, OTHER)]);
    target.dispatchEvent(new CustomEvent(BPM_UPDATED, { detail: { trackId: 1, fields: { key_manual: "5A" } } }));
    expect(blankList()!.rows.map(row => formatKey(shownKey(row)))).toEqual(["5A", "8A"]);
    target.dispatchEvent(new CustomEvent(BPM_UPDATED, { detail: { trackId: 1, fields: { key_manual: null } } }));
    expect(blankList()!.rows.map(row => formatKey(shownKey(row)))).toEqual(["8A", "8A"]);
    detach();
    clearBlankList();
    const plays = [{ id: 1, track: track(1, OTHER) }, { id: 2, track: track(2, OTHER) }] as Parameters<typeof applyBpmToPlays>[0];
    expect(applyBpmToPlays(plays, { trackId: 2, fields: { key_manual: "5A" } }).map(play => shownKey(play.track))).toEqual(["Am", "5A"]);
    expect(patchQueueRow([track(1, OTHER)], 1, { key_manual: "5A" }).map(row => shownKey(row))).toEqual(["5A"]);
  });

  test("the decks, the continue drawer, the Library and the two history lists apply the event's fields whole", () => {
    for (const file of ["lib/player.tsx", "components/library/ContinuePanel.tsx", "pages/Library.tsx", "lib/libraryListCache.ts", "lib/playHistory.ts"]) {
      expect([file, source(file).includes("applyBpmFields(")]).toEqual([file, true]);
    }
    expect(source("pages/TaggingQueue.tsx")).toContain("patchQueueRow(rows, detail.trackId, detail.fields)");
    expect(source("pages/Library.tsx")).toContain("if (queryFollowsUpdate(q, fields)) void load(q, true);");
  });
});

describe("the picker", () => {
  test("the wheel in pick mode: 24 buttons named without a count, the shown key pressed, arrows move the focus only", () => {
    const html = renderToStaticMarkup(<KeyWheel pick selected="C minor" onSelect={() => {}} size={236} />);
    expect(html.match(/role="button"/g)).toHaveLength(24);
    expect(html).not.toContain('role="radio"');
    // Named by code and key alone: no count and no noun after them, whatever word the counted wheel uses.
    expect(html.match(/aria-label="\d{1,2}[AB][^"]*"/g)?.toSorted()).toEqual(
      ALL_CAMELOT.map(code => `aria-label="${code}, ${CAMELOT_TO_MUSICAL[code]}"`).toSorted());
    expect(html.match(/<title>[^<]*<\/title>/g)?.every(title => /^<title>\d{1,2}[AB] · [^·]+<\/title>$/.test(title))).toBe(true);
    for (const code of ALL_CAMELOT) expect(html).toContain(`data-key="${code}"`);
    expect(html).toContain('aria-pressed="true" aria-label="5A, Cm" tabindex="0"');
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(html.match(/stroke-dasharray/g)).toBeNull(); // no neighbours' line: it chooses, it does not suggest
    expect(source("components/ui/KeyWheel.tsx")).toContain("if (!(marks || pick) || target === code) onSelect(target);");
    // The wheel's other two uses are as they were.
    const counted = renderToStaticMarkup(<KeyWheel counts={{ "8A": 3 }} selected="8A" onSelect={() => {}} />);
    expect(counted.match(/role="radio"/g)).toHaveLength(24);
    // The count's noun belongs to the wheel's own wording («tracks», or «κομμάτια» once the app's words change):
    // this lane pins only that the counted wheel still names its count.
    expect(counted).toMatch(/aria-label="8A, Am, 3 (tracks|κομμάτια)"/);
  });

  test("«Επαναφορά key» stands only while the track holds a key picked by hand", () => {
    const without = renderToStaticMarkup(<KeyPickerBody track={track(1, OTHER)} onAct={() => {}} />);
    const withKey = renderToStaticMarkup(<KeyPickerBody track={track(1, { ...OTHER, key_manual: "5A" })} onAct={() => {}} />);
    expect(without).toContain("Key με το χέρι");
    expect(without).not.toContain("Επαναφορά key");
    expect(without).toContain('aria-pressed="true" aria-label="8A, Am"'); // lit on the key the track shows: its tag
    expect(withKey).toContain("Επαναφορά key");
    expect(withKey).toContain('aria-pressed="true" aria-label="5A, Cm"');
    for (const html of [without, withKey]) expect(html).toContain("Αποθηκεύεται μόνο στο CrateMind, όχι στα tags ή στο djay");
  });

  test("it stands beside the key pill in the inspector's card and nowhere else; a pick writes at once and announces itself", () => {
    const card = source("components/ProfileEditor.tsx");
    expect(card.match(/<KeyPicker /g)).toHaveLength(1);
    // On the pill's outer side: pencil, key pill, BPM pill, the BPM's buttons (the two filled pills stay together).
    expect(card.indexOf("<KeyPicker ")).toBeLessThan(card.indexOf("<KeyPill track={detail.track}"));
    expect(card.indexOf("<KeyPill track={detail.track}")).toBeLessThan(card.indexOf("data-bpm-pill"));
    expect(card.indexOf("data-bpm-pill")).toBeLessThan(card.indexOf("<BpmOctaveButtons"));
    for (const file of ["components/MiniPlayer.tsx", "pages/TaggingQueue.tsx", "components/DeckFacts.tsx", "lib/menus/trackMenu.ts"]) {
      expect([file, source(file).includes("KeyPicker")]).toEqual([file, false]);
    }
    const picker = source("components/KeyPicker.tsx");
    expect(picker).toContain("notifyBpmUpdated(result.track_id, keyFieldsOf(result))");
    expect(picker).toContain('action: { label: "Αναίρεση", onClick: () => undo(request) }');
    expect(picker).toContain("<Tip text={`Διάλεξε το key με το χέρι. ${SAFE}`} off={open}>");
    expect(picker).toContain("aria-expanded:border-cm-cyan/40");
    expect(picker).not.toContain("data-[state=open]");
    const api = source("lib/api.ts");
    expect(api).toContain('req<KeyUpdate>(`/tracks/${trackId}/key`, { method: "POST", body: JSON.stringify({ value }) })');
    expect(api).toContain('req<KeyUpdate>(`/tracks/${trackId}/key`, { method: "DELETE" })');
  });

  test("Key & Harmony counts the keys picked by hand, in a cell that shows once there is one", () => {
    const view = source("pages/KeyHarmony.tsx");
    expect(view).toContain('...(byHand > 0 ? [["Με το χέρι", byHand] as const] : [])');
    expect(view).toContain("const byHand = stats?.manual ?? 0;");
  });
});
