import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { SoundFamilyChipView } from "../src/components/SoundFamilyChip";
import { api } from "../src/lib/api";
import { parseQueryChips } from "../src/lib/queryChips";
import { translateJobMessage } from "../src/lib/labels";
import {
  RETRY_AFTER_MS, TRAIT_WORDS, countAmong, invalidateSoundFamilies, loadSoundFamilies, onSoundFamilies, soundFamiliesWanted, namesOf, resetSoundFamilies, familyBpm, familyEnergy, familyName, familyNames, familyOfTrack, familyStyle, familyToken,
  type SoundFamiliesResult, type SoundFamily,
} from "../src/lib/soundFamilies";
import { FamilyTile, SubstyleMix, familiesNotice } from "../src/pages/SoundFamilies";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const python = read("../../backend/app/services/sound_families.py");

function family(over: Partial<SoundFamily> = {}): SoundFamily {
  return {
    id: 3, count: 30, track_ids: Array.from({ length: 30 }, (_, i) => 100 + i), bpm: [175, 185], bpm_median: 180,
    substyles: [{ key: "hi-tech", share: 0.7 }, { key: "darkpsy", share: 0.2 }], substyle_known: 0.9, energy_band: 4, energy_rated: 0.5,
    artists: [{ name: "Artist A", count: 12 }, { name: "Artist B", count: 4 }], traits: ["dense", "airy"],
    examples: [{ track_id: 100, artist: "Artist A", title: "First", bpm: 180 }, { track_id: 101, artist: null, title: "", file_name: "f.mp3", bpm: null }],
    ...over,
  };
}

test("the trait codes are the backend's, each with Greek words", () => {
  const block = /TRAITS: dict\[str, tuple\[str, int, str, str\]\] = \{([\s\S]*?)\n\}/.exec(python);
  expect(block).not.toBeNull();
  const codes = [...block![1].matchAll(/\("\w+", \d+, "(\w+)", "(\w+)"\)/g)].flatMap(m => [m[1], m[2]]);
  expect(codes.length).toBe(8);
  expect(Object.keys(TRAIT_WORDS).sort()).toEqual([...codes].sort());
  for (const { word, tip } of Object.values(TRAIT_WORDS)) {
    expect(word).toMatch(/[α-ω]/);
    expect(tip.length).toBeGreaterThan(10);
  }
});

test("a family is named by its sub-genre, its BPM range and its strongest trait", () => {
  expect(familyName(family())).toBe("Hi-Tech 175-185 · πυκνό");
  // shares are read among the tracks that have a sub-genre
  expect(familyStyle(family({ substyles: [{ key: "hi-tech", share: 0.3 }], substyle_known: 0.5 }))).toBe("Hi-Tech");
  expect(familyStyle(family({ substyles: [{ key: "full-on", share: 0.3 }, { key: "twilight", share: 0.3 }], substyle_known: 0.9 }))).toBe("Full-On / Twilight");
  expect(familyStyle(family({ substyles: [{ key: "full-on", share: 0.3 }, { key: "twilight", share: 0.1 }, { key: "goa", share: 0.1 }], substyle_known: 0.9 }))).toBe("Μικτό");
  // too few tracks with a sub-genre: the name goes without one
  expect(familyStyle(family({ substyles: [{ key: "forest", share: 0.2 }], substyle_known: 0.2 }))).toBeNull();
  expect(familyName(family({ substyles: [], substyle_known: 0, traits: [] }))).toBe("175-185");
  expect(familyBpm(family({ bpm: [145, 145] }))).toBe("145");
  expect(familyName(family({ substyles: [], substyle_known: 0, bpm: null, traits: ["clean"] }))).toBe("Οικογένεια 3 · καθαρό");
  expect(familyName(family({ substyles: [], substyle_known: 0, bpm: null, traits: [] }))).toBe("Οικογένεια 3");
  expect(familyEnergy(family())).toBe("ώθηση");
  expect(familyEnergy(family({ energy_band: null }))).toBeNull();
});

test("two families never share a name", () => {
  const twins = [family({ id: 1 }), family({ id: 2, traits: ["dense", "clean"] }), family({ id: 4, traits: ["dense", "airy"], artists: [] }),
    family({ id: 5, traits: ["dense", "airy"], artists: [] })];
  const names = familyNames(twins);
  expect(new Set(names.values()).size).toBe(4);
  expect(names.get(1)).toBe("Hi-Tech 175-185 · πυκνό · αέρινο · Artist A");
  expect(names.get(2)).toBe("Hi-Tech 175-185 · πυκνό · καθαρό");
  expect(names.get(4)).toBe("Hi-Tech 175-185 · πυκνό · αέρινο · #4");
  expect(familyNames([family()]).get(3)).toBe("Hi-Tech 175-185 · πυκνό");
});

test("counts among the search, the token and the track's family", () => {
  expect(countAmong(family(), new Set([100, 101, 5]))).toBe(2);
  expect(familyToken(7)).toBe("family:7");
  const data: SoundFamiliesResult = { method: "families-v1", measured: 60, assigned: 60, min_tracks: 50, families: [family(), family({ id: 9, track_ids: [7] })] };
  expect(familyOfTrack(data, 7)?.id).toBe(9);
  expect(familyOfTrack(data, 8)).toBeNull();
  expect(familyOfTrack(null, 7)).toBeNull();
});

test("the query chip and the job message speak Greek", () => {
  const [chip] = parseQueryChips("family:3,7", []);
  expect(chip.label).toBe("οικογένεια ήχου 3, 7");
  expect(translateJobMessage("analyzed 3, failed 0, sounds 12, families 18")).toBe("Αναλύθηκαν: 3, Απέτυχαν: 0, Ανάλυση ήχου: 12, Οικογένειες ήχου: 18");
  const worker = read("../../backend/app/jobs/worker.py");
  expect(worker).toContain('(f", families {families}" if families else "")');
});

test("a tile shows the name, counts, traits, the mix and the tracks nearest its centre", () => {
  const html = renderToStaticMarkup(<FamilyTile family={family()} name="Hi-Tech 175-185 · πυκνό" among={null} scoped={false} onShow={() => {}} onOpenTrack={() => {}} />);
  expect(html).toContain("Hi-Tech 175-185 · πυκνό");
  expect(html).toContain("#3");
  expect(html).toContain("ενέργεια <span class=\"text-cm-text\">ώθηση</span>");
  expect(html).toContain('data-trait="dense"');
  expect(html).toContain("πυκνό");
  expect(html).toContain("Ακούγεται σαν");
  expect(html).toContain("First");
  expect(html).toContain("f.mp3");                                  // no title: the file name
  expect(html).toContain("Προβολή 30 tracks");
  expect(html).toContain("</span> κομμάτια");                  // a count in a sentence says «κομμάτια»
  expect(html).not.toContain("στην αναζήτηση");
  // therapy rates another scale: no DJ energy band
  expect(renderToStaticMarkup(<FamilyTile family={family()} name="x" among={null} scoped={false} showEnergy={false} onShow={() => {}} onOpenTrack={() => {}} />))
    .not.toContain("· ενέργεια");
  const scoped = renderToStaticMarkup(<FamilyTile family={family()} name="x" among={0} scoped onShow={() => {}} onOpenTrack={() => {}} />);
  expect(scoped).toContain("στην αναζήτηση");
  expect(scoped).toContain("Προβολή 0 tracks");
  expect(scoped).toContain("disabled");
  const mix = renderToStaticMarkup(<SubstyleMix family={family()} />);
  expect(mix).toContain("Hi-Tech");
  expect(mix).toContain("70%");
  expect(mix).toContain("χωρίς υποείδος 10%");
  expect(renderToStaticMarkup(<SubstyleMix family={family({ substyles: [], substyle_known: 0 })} />)).toContain("Χωρίς υποείδος");
});

test("the view says why there are no families, and the chip shows only a track's own", () => {
  const base: SoundFamiliesResult = { method: "families-v1", measured: 0, assigned: 0, min_tracks: 50, families: [] };
  expect(familiesNotice(base)!.body).toContain("«BPM + Key · μόνο νέα»");
  expect(familiesNotice({ ...base, measured: 20 })!.body).toContain("τουλάχιστον 50");
  expect(familiesNotice({ ...base, measured: 400 })!.title).toBe("Οι οικογένειες δεν έχουν φτιαχτεί ακόμη");
  const data = { ...base, measured: 60, assigned: 60, families: [family()] };
  expect(familiesNotice(data)).toBeNull();
  const chip = renderToStaticMarkup(<SoundFamilyChipView data={data} trackId={101} onShow={() => {}} />);
  expect(chip).toContain('data-sound-family="3"');
  expect(chip).toContain("Hi-Tech 175-185 · πυκνό");
  expect(chip).toContain("<button");
  expect(chip).toContain('data-tip="Οικογένεια ήχου: δείξε τα 30 κομμάτια της"');
  expect(namesOf(data)).toBe(namesOf(data));                     // built once per answer
  expect(renderToStaticMarkup(<SoundFamilyChipView data={data} trackId={101} />)).not.toContain("<button");
  expect(renderToStaticMarkup(<SoundFamilyChipView data={data} trackId={5} onShow={() => {}} />)).toBe("");
  expect(renderToStaticMarkup(<SoundFamilyChipView data={null} trackId={101} />)).toBe("");
});

test("the card and the Library wire the chip to the family's search", () => {
  expect(read("../src/components/ProfileEditor.tsx")).toContain("<SoundFamilyChip trackId={detail.track.id} onShow={onSoundFamily} />");
  expect(read("../src/pages/Library.tsx")).toContain("onSoundFamily={family => queryFromView(familyToken(family))}");
  expect(read("../src/pages/SoundFamilies.tsx")).toContain("onQuery(narrowQuery(query, familyToken(family.id)))");
});

test("the shared answer is asked once, kept, and a failure waits before the next mount asks again", async () => {
  const real = api.getSoundFamilies;
  const answer: SoundFamiliesResult = { method: "families-v1", measured: 60, assigned: 60, min_tracks: 50, families: [family()] };
  let calls = 0;
  try {
    resetSoundFamilies();
    api.getSoundFamilies = () => { calls += 1; return Promise.resolve(answer); };
    expect(await loadSoundFamilies()).toBe(answer);
    await loadSoundFamilies();
    expect(calls).toBe(1);
    await loadSoundFamilies(true);
    expect(calls).toBe(2);
    resetSoundFamilies();
    api.getSoundFamilies = () => { calls += 1; return Promise.reject(new Error("down")); };
    await expect(loadSoundFamilies()).rejects.toThrow("down");
    await expect(loadSoundFamilies()).rejects.toThrow("recent failure");
    expect(calls).toBe(3);                                       // no second request within RETRY_AFTER_MS
    expect(RETRY_AFTER_MS).toBeGreaterThan(5000);
    await expect(loadSoundFamilies(true)).rejects.toThrow("down"); // «Ανανέωση» always asks
    expect(calls).toBe(4);
  } finally {
    api.getSoundFamilies = real;
    resetSoundFamilies();
  }
});

test("an analysis with no view mounted marks the answer stale: the next mount asks again, and a failure is heard", async () => {
  const real = api.getSoundFamilies;
  const first: SoundFamiliesResult = { method: "families-v1", measured: 60, assigned: 0, min_tracks: 50, families: [] };
  const second: SoundFamiliesResult = { ...first, assigned: 60, families: [family()] };
  let calls = 0;
  try {
    resetSoundFamilies();
    api.getSoundFamilies = () => { calls += 1; return Promise.resolve(calls === 1 ? first : second); };
    await loadSoundFamilies();
    expect(soundFamiliesWanted()).toBe(false);
    invalidateSoundFamilies();                                   // ANALYSIS_FINISHED while nothing listens
    expect(calls).toBe(1);
    expect(soundFamiliesWanted()).toBe(true);                    // so the next mount asks
    expect(await loadSoundFamilies()).toBe(second);
    expect(calls).toBe(2);
    expect(soundFamiliesWanted()).toBe(false);

    const heard: boolean[] = [];
    const off = onSoundFamilies(failed => heard.push(failed));
    api.getSoundFamilies = () => { calls += 1; return Promise.reject(new Error("down")); };
    invalidateSoundFamilies();                                   // a mounted view asks at once
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(calls).toBe(3);
    expect(heard).toEqual([true]);                               // the view can say the refresh failed
    expect(soundFamiliesWanted()).toBe(true);                    // still stale: a later mount tries again
    off();
  } finally {
    api.getSoundFamilies = real;
    resetSoundFamilies();
  }
});
