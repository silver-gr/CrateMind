import { describe, expect, test } from "bun:test";
import { filterGlossary, GLOSSARY_ALL as GLOSSARY, glossaryFor, glossaryHref } from "../src/lib/glossary";
import { eqDb, LOW_KILL_START, PITCH_RANGES, trimDb } from "../src/lib/mixer";
import { PRESET_LABELS } from "../src/lib/transitions/copy";
import { MAX_TEMPO_DEVIATION, STRETCH_WARN } from "../src/lib/transitions/planner";
import { isOldType } from "../src/lib/transitions/presetGuide";
import { HAND_RECIPES } from "../src/lib/transitions/presets";
import { PRESET_KEYS } from "../src/lib/transitions/types";
import { NEXT_PART_SOON_BARS } from "../src/lib/deckFacts";
import { PEAK_HOLD_MS } from "../src/lib/masterMeter";
import { KEY_SHIFT_MAX, shiftCamelot, shiftedCode } from "../src/lib/keyShift";
import { PHRASE_FALLBACK_BARS } from "../src/lib/phraseSync";
import { BLOCK_BARS } from "../src/lib/phraseBlocks";
import { QUEUE_MAX } from "../src/lib/preTrigger";
import { readFileSync } from "node:fs";
import { NAME_STATUSES, NAME_STATUS_COUNT_LABEL, NAMES_TOKENS, UNKNOWN_ARTIST } from "../src/lib/namesLabels";
import { SETTINGS_ANCHORS, SETTINGS_SECTIONS } from "../src/lib/settingsSections";
import { statusLabel } from "../src/lib/labels";
import { PAD_BANK_LABEL } from "../src/lib/padBank";
import { STATUS_PAD_KEYS, optionKeyName, queueShortcuts, ratingBankPad, statusBankAction } from "../src/lib/tagKeys";
import {
  BANDS, BAND_SCALES, FLOOR_RISK_LABEL, RISK_WEIRDNESS_MIN, SCALE_MEANING, STATUS_MEANING, bandCount, bandRange,
} from "../src/lib/tasteProfile";

const byId = (id: string) => GLOSSARY.find(t => t.id === id)!;
const text = (id: string) => { const t = byId(id); return `${t.what} ${t.hear} ${t.act}`.replace(/−/g, "-"); };

test("an entry names only transition types the picker still offers", () => {
  const old = PRESET_KEYS.filter(isOldType).map(key => `«${PRESET_LABELS[key]}»`);
  for (const { id } of GLOSSARY) for (const name of old) expect(text(id)).not.toContain(name);
  // The two whose curves turn the FILTER by themselves.
  expect(byId("filter").act).toContain(`τύποι όπως «${PRESET_LABELS.journey}» και «${PRESET_LABELS.short_lull}»`);
  for (const key of ["journey", "short_lull"] as const) expect(HAND_RECIPES[key].filter_curve).not.toBe("none");
});

describe("the taste profile's entries", () => {
  const TASTE_IDS = ["status", "energy", "darkness", "melody", "set-role", "voice", "floor-risk"];

  test("the seven are in the DJ profile's glossary and absent from therapy's", () => {
    for (const maximizer of [true, false]) {
      const dj = glossaryFor(maximizer, "dj").map(t => t.id);
      const therapy = glossaryFor(maximizer, "therapy").map(t => t.id);
      for (const id of TASTE_IDS) {
        expect(dj).toContain(id);
        expect(therapy).not.toContain(id);
      }
      expect(dj.length - therapy.length).toBe(TASTE_IDS.length);
      expect(glossaryFor(maximizer).map(t => t.id)).toEqual(dj); // the DJ profile is the default
    }
    expect(GLOSSARY.filter(t => t.djOnly).map(t => t.id)).toEqual(TASTE_IDS);
  });

  test("anchors and cross-references hold in both profiles", () => {
    for (const profile of ["dj", "therapy"] as const) for (const maximizer of [true, false]) {
      const terms = glossaryFor(maximizer, profile);
      const ids = terms.map(t => t.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const id of ids) expect(id).toMatch(/^[a-z][a-z0-9-]*$/);
      for (const t of terms) for (const id of t.see ?? []) {
        expect(ids).toContain(id);
        expect(id).not.toBe(t.id);
      }
    }
    // a DJ-only entry is linked only from DJ-only entries, so therapy never loses a link
    for (const t of GLOSSARY) if (!t.djOnly) for (const id of t.see ?? []) expect(TASTE_IDS).not.toContain(id);
  });

  test("each scale's entry names its bands with their meanings and their stored ranges", () => {
    for (const scale of BAND_SCALES) {
      const entry = byId(scale);
      expect(entry.what).toBe(SCALE_MEANING[scale]);
      expect(entry.hear.split("\n")).toHaveLength(bandCount(scale));
      BANDS[scale].forEach((band, i) => {
        expect(entry.hear).toContain(`${band.name}: ${band.meaning}`);
        expect(entry.act).toContain(`«${band.name}» ${bandRange(scale, i + 1).join("–")}`);
      });
    }
    expect(byId("energy").act).toContain("«ηρεμία» 0–2, «ζέσταμα» 3–4, «ροή» 5–6, «ώθηση» 7–8, «αιχμή» 9–10");
    expect(byId("melody").act).toContain("«υφή» 0–3, «μοτίβα» 4–6, «μελωδικό» 7–10");
  });

  test("the status entry names only offered DJ statuses, the role entry the four roles and the three older ones", () => {
    const status = byId("status").hear;
    for (const label of ["δοκιμή", "εγκεκριμένο", "banger", "απόφυγε"]) expect(status).toContain(`${label}: `);
    expect(status.split("\n")).toHaveLength(4);
    for (const value of ["testing", "approved", "weapon", "avoid"]) expect(status).toContain(`${statusLabel(value, "dj")}: ${STATUS_MEANING[value]}`);
    for (const label of ["άγνωστο", "αποσυρμένο"]) expect(status).not.toContain(`${label}: `);
    const role = byId("set-role");
    for (const label of ["άνοιγμα", "γέφυρα", "ανάσα", "κλείσιμο"]) expect(role.hear).toContain(`${label}: `);
    for (const label of ["κορύφωση", "χτίσιμο", "afterhours"]) expect(role.act).toContain(`«${label}»`);
    for (const label of ["χωρίς φωνή", "ομιλία / samples", "φωνητικό"]) expect(byId("voice").hear).toContain(`${label}: `);
  });

  test("the floor-risk entry gives the code's threshold and the search token", () => {
    expect(byId("floor-risk").term).toBe(FLOOR_RISK_LABEL);
    expect(byId("floor-risk").hear).toContain(`«Ιδιορρυθμία» ${RISK_WEIRDNESS_MIN} ή πάνω`);
    expect(byId("floor-risk").act).toContain("`risky`");
  });

  test("the five rated entries name their keys and pads, as the key table and the pad help do", () => {
    const rows = queueShortcuts("dj", optionKeyName()).flatMap(section => section.rows);
    const keysOf = (label: string) => rows.filter(row => row.label.startsWith(label)).map(row => row.keys.join(" + "));
    expect(keysOf("ενέργεια")).toEqual(["1–5", `${optionKeyName()} + 1–8`]);
    expect(byId("energy").act).toContain(`Πλήκτρα 1–5 στο «Χαρακτηρισμός tracks» (${optionKeyName()} + 1–5 όσο ένα deck έχει κομμάτι)· pads 1–5 της «${PAD_BANK_LABEL.tag}».`);
    expect(keysOf("σκοτεινότητα")).toEqual(["Shift + 1–5"]);
    expect(byId("darkness").act).toContain(`Shift + 1–5· Shift + pads 1–5 της «${PAD_BANK_LABEL.tag}».`);
    expect(keysOf("μελωδία")).toEqual(["6–8", "M", "Shift + M"]);
    expect(byId("melody").act).toContain(`Πλήκτρα 6–8 στο «Χαρακτηρισμός tracks» (${optionKeyName()} + 6–8 όσο ένα deck έχει κομμάτι), M για μελωδικό, Shift + M για υφή· pads 6–8 της «${PAD_BANK_LABEL.tag}».`);
    expect(rows.filter(row => ["banger", "εγκεκριμένο", "απόφυγε"].includes(row.label)).map(row => row.keys[0])).toEqual(["W", "A", "X"]);
    expect(byId("status").act).toContain(`Πλήκτρα W, A, X· στον controller pads 1–3 της ομάδας «${PAD_BANK_LABEL.status}» ή Shift + pads 6–8 της «${PAD_BANK_LABEL.tag}».`);
    const roles = queueShortcuts("dj").find(section => section.section === "Ρόλος")!.rows;
    expect(roles.map(row => row.keys[0])).toEqual(["O", "B", "R", "L"]);
    // The pads the entries name are the pads that write those values.
    expect(STATUS_PAD_KEYS.slice(3)).toEqual(["b", "o", "r", "l"]);
    expect(byId("set-role").act).toContain(`Πλήκτρα O, B, R, L· pads 4–7 της ομάδας «${PAD_BANK_LABEL.status}» (${[3, 4, 5, 6].map(pad => statusBankAction(pad, "dj")!.label.replace("ρόλος ", "")).join(", ")}).`);
    for (let pad = 0; pad < 5; pad++) {
      expect(Object.keys(ratingBankPad(pad, "dj")!.action.patch)).toEqual(["energy"]);
      expect(Object.keys(ratingBankPad(pad + 8, "dj")!.action.patch)).toEqual(["darkness"]);
    }
    for (let pad = 5; pad < 8; pad++) {
      expect(Object.keys(ratingBankPad(pad, "dj")!.action.patch)).toEqual(["melody"]);
      expect(Object.keys(ratingBankPad(pad + 8, "dj")!.action.patch)).toEqual(["personal_status"]);
    }
    for (let pad = 0; pad < 3; pad++) expect(Object.keys(statusBankAction(pad, "dj")!.patch)).toEqual(["personal_status"]);
  });

  test("no entry shows a stored word outside search syntax", () => {
    for (const id of TASTE_IDS) {
      const t = byId(id);
      const prose = `${t.term} ${t.what} ${t.hear} ${t.act}`.split("`").filter((_, i) => i % 2 === 0).join(" ");
      expect(prose).not.toMatch(/\b(opener|weapon|closer|set_role|crowd_risk|vocal_density|personal_status|undefined|null)\b/);
    }
  });
});

describe("glossary", () => {
  test("every term has a name and all three parts", () => {
    expect(GLOSSARY.length).toBeGreaterThanOrEqual(20);
    for (const t of GLOSSARY) {
      expect(t.term.trim()).not.toBe("");
      for (const part of [t.what, t.hear, t.act]) expect(part.trim().length).toBeGreaterThan(20);
    }
  });

  test("anchors are unique, URL-safe, and every cross-reference exists, with and without the Maximizer", () => {
    for (const terms of [glossaryFor(true), glossaryFor(false)]) {
      const ids = terms.map(t => t.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const id of ids) expect(id).toMatch(/^[a-z][a-z0-9-]*$/);
      for (const t of terms) for (const id of t.see ?? []) {
        expect(ids).toContain(id);
        expect(id).not.toBe(t.id);
      }
    }
    expect(glossaryHref("lufs")).toBe("/glossary#lufs");
  });

  test("a build without the Maximizer never mentions it", () => {
    const terms = glossaryFor(false);
    expect(terms.map(t => t.id)).not.toContain("maximizer");
    for (const t of terms) expect(`${t.what} ${t.hear} ${t.act}`).not.toContain("«MAX»");
    expect(terms.find(t => t.id === "safety-limiter")!.act).toEndWith("ή άνοιξε το Auto Gain.");
    expect(glossaryFor(true).find(t => t.id === "safety-limiter")!.act).toContain("«MAX»");
  });

  test("the requested terms are all there", () => {
    for (const id of ["db", "peak", "clipping", "headroom", "lufs", "gain-trim", "auto-gain", "limiter", "safety-limiter", "maximizer",
      "eq", "filter", "crossfader", "bpm", "beatgrid", "phrase", "key", "sync", "quantize", "loop", "hot-cue", "stretch", "key-shift", "phrase-sync", "section-end", "echo-out", "fingerprint"]) {
      expect(byId(id)).toBeDefined();
    }
  });

  test("numbers match the code", async () => {
    expect(text("gain-trim")).toContain(`-${trimDb(1)} έως +${trimDb(1)} dB`);
    expect(text("eq")).toContain(`${eqDb(-1)} έως +${eqDb(1)} dB`);
    expect(text("eq")).toContain(`${Math.round((1 + LOW_KILL_START) * 100)}%`);
    expect(text("sync")).toContain(PITCH_RANGES.map(r => r * 100).join(" → "));
    expect(text("stretch")).toContain(`${STRETCH_WARN * 100}%`);
    expect(text("stretch")).toContain(`${MAX_TEMPO_DEVIATION * 100}%`);
    // Auto Gain (services/playback_loudness.py) and the limiters' ceiling (lib/audio/peak-limiter-core.js), read from the source.
    const loudness = await Bun.file(`${import.meta.dir}/../../backend/app/services/playback_loudness.py`).text();
    const target = /^TARGET_LUFS = (-?\d+)$/m.exec(loudness)![1];
    const truePeak = /^TRUE_PEAK_CEILING = (-?\d+)$/m.exec(loudness)![1];
    const [, low, high] = /gain = max\((-?\d+)(?:\.0)?, min\((\d+)(?:\.0)?, gain\)\)/.exec(loudness)!;
    const limiter = await Bun.file(`${import.meta.dir}/../src/lib/audio/peak-limiter-core.js`).text();
    const ceiling = /this\.ceiling = Math\.pow\(10, (-?\d+) \/ 20\)/.exec(limiter)![1];
    expect(text("auto-gain")).toContain(`${target} LUFS`);
    expect(text("auto-gain")).toContain(`${truePeak} dB`);
    expect(text("auto-gain")).toContain(`${low} έως +${high} dB`);
    expect(text("safety-limiter")).toContain(`${ceiling} dB`);
    // The meter's peak hold (lib/masterMeter.ts) and the facts row's amber count (lib/deckFacts.ts).
    expect(text("peak")).toContain(`${PEAK_HOLD_MS / 1000} δευτερόλεπτο`);
    expect(text("phrase")).toContain(`Από τα ${NEXT_PART_SOON_BARS} bars και κάτω`);
    // The phrase blocks (lib/phraseBlocks.ts): their usual length.
    expect(BLOCK_BARS).toBe(16);
    expect(text("phrase")).toContain(`συνήθως των ${BLOCK_BARS} bars`);
    // The file-quality check (services/audio_quality.py), read from the source.
    const quality = await Bun.file(`${import.meta.dir}/../../backend/app/services/audio_quality.py`).text();
    const walls = Object.fromEntries([...(/^ENCODER_WALLS = \{([^}]*)\}/m.exec(quality)![1]).matchAll(/(\d+): (\d+)_(\d+)/g)]
      .map(([, kbps, k, rest]) => [kbps, Number(k + rest)]));
    const khz = (hz: number) => (hz / 1000).toLocaleString("el-GR", { maximumFractionDigits: 1 });
    expect(text("file-quality")).toContain(`στα 128 kbps γύρω στα ${khz(walls["128"])} kHz, στα 320 kbps γύρω στα ${khz(walls["320"])} kHz`);
    const margin = Number(/^TRANSCODE_MARGIN_HZ = (\d+)_(\d+)/m.exec(quality)!.slice(1).join(""));
    const lossless = Number(/^LOSSLESS_WALL_HZ = (\d+)_(\d+)/m.exec(quality)!.slice(1).join(""));
    const lowKbps = /^LOW_KBPS = (\d+)/m.exec(quality)![1];
    expect(text("file-quality")).toContain(`τείχος πάνω από ${khz(margin)} kHz κάτω`);
    expect(text("file-quality")).toContain(`τείχος κάτω από τα ${khz(lossless)} kHz`);
    expect(text("file-quality")).toContain(`κάτω από ${lowKbps} kbps`);
    // «Μετατόπιση τονικότητας» (lib/keyShift.ts): the largest shift, the wheel steps a semitone moves, and the example.
    expect(text("key-shift")).toContain(`κατά 1 ή ${KEY_SHIFT_MAX} ημιτόνια`);
    expect((shiftCamelot({ n: 1, side: "A" }, 1).n - 1)).toBe(7);
    expect(text("key-shift")).toContain("επτά θέσεις στον τροχό Camelot");
    expect(text("key-shift")).toContain(`το 5A με +1 γίνεται ${shiftedCode("5A", 1)}`);
    // «Sync φράσης» (lib/phraseSync.ts): the phrase length without a sure structure; «Ενέργειες στο τέλος του μέρους»
    // (lib/preTrigger.ts): how many actions a deck's queue holds.
    expect(text("phrase-sync")).toContain(`φράσεις των ${PHRASE_FALLBACK_BARS} bars`);
    expect(text("section-end")).toContain(`έως ${QUEUE_MAX} ενέργειες`);
  });

  test("«εκτός master» names the way out the REC refusal gives", () => {
    // Read from the source: importing lib/recorder.ts here would load the audio graph into every test file's process.
    const source = readFileSync(new URL("../src/lib/recorder.ts", import.meta.url), "utf8");
    const OUTSIDE_MASTER_REFUSAL = source.match(/OUTSIDE_MASTER_REFUSAL = "([^"]+)"/)?.[1] ?? "";
    expect(OUTSIDE_MASTER_REFUSAL).toContain("εκτός master");
    for (const way of ["δεύτερο deck", "Auto Gain", "φόρτωσε ξανά"]) {
      expect(OUTSIDE_MASTER_REFUSAL).toContain(way);
      expect(text("outside-master")).toContain(way);
    }
  });

  test("«Καθαρά ονόματα» names every status the app shows, the Settings section and its search tokens", () => {
    const entry = text("clean-names");
    for (const status of NAME_STATUSES) expect(entry).toContain(`«${NAME_STATUS_COUNT_LABEL[status]}»`);
    expect(entry).toContain(`«${UNKNOWN_ARTIST}»`);
    const group = SETTINGS_ANCHORS.find(a => a.id === "names")!;
    const section = SETTINGS_SECTIONS.find(s => s.id === group.section)!;
    expect(entry).toContain(`Ρυθμίσεις › ${section.label}, «${group.label}»`);
    for (const token of [NAMES_TOKENS.look, NAMES_TOKENS.open, NAMES_TOKENS.new]) expect(entry).toContain(`\`${token}\``);
    expect(filterGlossary(GLOSSARY, "για ματιά").map(t => t.id)).toContain("clean-names");
  });

  test("search ignores case and accents and needs every word", () => {
    expect(filterGlossary(GLOSSARY, "")).toHaveLength(GLOSSARY.length);
    expect(filterGlossary(GLOSSARY, "lufs").map(t => t.id)).toContain("lufs");
    expect(filterGlossary(GLOSSARY, "ΤΟΝΙΚΟΤΗΤΑ").map(t => t.id)).toContain("key");
    expect(filterGlossary(GLOSSARY, "camelot 8a").map(t => t.id)).toEqual(["key"]);
    expect(filterGlossary(GLOSSARY, "zzzz")).toEqual([]);
  });
});
