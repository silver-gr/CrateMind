import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { bigFace } from "../src/components/BankPads";
import { CuePads } from "../src/components/CuePads";
import type { CueState } from "../src/components/PlayerCues";
import { PAD_BANK_SHORT, PAD_MODE_HELP, bankPadFaces, bankPadPress, padBankMenuEntries } from "../src/lib/bankPads";
import { JUMP_BAR_LABELS, PART_JUMP_LABELS } from "../src/lib/jumpPads";
import { createMidiState, decodeMidi } from "../src/lib/midi";
import { PAD_BANKS, PAD_BANK_BUTTON, PAD_BANK_CODE, PAD_BANK_LABEL, getPadBank, getPadShift, resetPadBanks, setPadBank, setPadShift, type PadBank } from "../src/lib/padBank";

const MODE_NOTE: Record<PadBank, number> = { cue: 0x00, tag: 0x0d, jump: 0x07, status: 0x0b };
const OTHER = ["tag", "jump", "status"] as const;
const state: CueState = { cues: [], loading: false, loaded: true, error: null, pendingKinds: new Set(), pendingCueIds: new Set(),
  createCue: async () => { throw new Error("unused"); }, updateCue: async () => { throw new Error("unused"); }, deleteCue: async () => {}, refresh: async () => {} };
const pads = (props: object = {}) => renderToString(<CuePads trackId={42} state={state} slots={Array(8).fill(null)} canCapture canSeek onCapture={() => {}} onSeek={() => {}} onAssign={() => {}} onCreate={async () => {}} {...props} />);

afterEach(resetPadBanks);

describe("pad bank store", () => {
  test("four banks in the controller's button order, each with a name, a button and its own code", () => {
    expect([...PAD_BANKS]).toEqual(["cue", "tag", "jump", "status"]);
    expect(PAD_BANKS.map(bank => PAD_BANK_BUTTON[bank])).toEqual(["CUE", "AUTO LOOP", "FADER CUTS", "SAMPLE"]);
    expect(new Set(PAD_BANKS.map(bank => PAD_BANK_CODE[bank])).size).toBe(4);
    expect(PAD_BANK_CODE.cue).toBe(0);
    for (const bank of PAD_BANKS) { expect(PAD_BANK_LABEL[bank]).toBeTruthy(); expect(PAD_BANK_SHORT[bank]).toBeTruthy(); }
  });
  test("a disconnect (reset) puts both decks back on Cue and lets go of Shift", () => {
    setPadBank("A", "jump"); setPadBank("B", "tag"); setPadShift(true);
    resetPadBanks();
    expect([getPadBank("A"), getPadBank("B"), getPadShift()]).toEqual(["cue", "cue", false]);
  });
});

describe("what the on-screen pads show and send", () => {
  test("a click sends exactly what the hardware pad sends, in every bank, plain and with Shift", () => {
    for (const bank of OTHER) {
      for (const shifted of [false, true]) {
        for (let pad = 0; pad < 8; pad++) {
          const s = createMidiState();
          decodeMidi([0x94, MODE_NOTE[bank], 127], s);
          const [out] = decodeMidi([0x94, 0x14 + pad + (shifted ? 8 : 0), 127], s) as Record<string, unknown>[];
          const press = bankPadPress(bank, pad, shifted, "dj");
          const sent = !out ? null : out.kind === "jump" ? { kind: "jump", pad: out.pad, shifted: out.shifted }
            : out.kind === "pair" ? { kind: "pair", rating: out.rating } : out.kind === "set-add" ? { kind: "set-add" } : { kind: "deck", cmd: out.cmd, value: out.value };
          expect(press as unknown).toEqual(sent);
          expect(bankPadFaces(bank, shifted, "dj")[pad].off).toBe(press === null);
        }
      }
    }
  });
  test("jump faces are the bar counts, and with Shift the parts; each tooltip names the other layer", () => {
    const plain = bankPadFaces("jump", false);
    expect(plain.map(face => face.label)).toEqual([...JUMP_BAR_LABELS]);
    expect(plain[0].title).toBe("32 bars πίσω · Shift + pad: Η πρώτη γραμμή bar του track");
    expect(plain[7].title).toContain("32 bars μπροστά");
    const parts = bankPadFaces("jump", true);
    expect(parts.map(face => face.label)).toEqual([...PART_JUMP_LABELS]);
    expect(parts[1].title).toContain("χωρίς Shift: 16 bars πίσω");
  });
  test("rating faces are the band names with the field under them; status faces are the status and role names, pad 8 off", () => {
    const energy = bankPadFaces("tag", false, "dj");
    expect(energy.map(face => face.label)).toEqual(["ηρεμία", "ζέσταμα", "ροή", "ώθηση", "αιχμή", "υφή", "μοτίβα", "μελωδικό"]);
    expect(energy.map(face => face.off)).toEqual(Array(8).fill(false));
    expect(energy[2]).toMatchObject({ caption: "ενέργεια", title: "ενέργεια ροή · Shift + pad: σκοτεινότητα αρκετό", off: false });
    expect(energy[6]).toMatchObject({ caption: "μελωδία", title: "μελωδία μοτίβα · Shift + pad: κατάσταση BANGER" });
    const upper = bankPadFaces("tag", true, "dj");
    expect(upper.map(face => face.label)).toEqual(["καθόλου", "λίγο", "αρκετό", "πολύ", "βαθύ σκοτάδι", "εγκεκριμένο", "BANGER", "απόφυγε"]);
    expect(upper[2]).toMatchObject({ caption: "σκοτεινότητα", title: "σκοτεινότητα αρκετό · χωρίς Shift: ενέργεια ροή" });
    expect(upper[5]).toMatchObject({ caption: "κατάσταση", title: "κατάσταση εγκεκριμένο · χωρίς Shift: μελωδία υφή", off: false });
    // Therapy keeps its digits: arousal, and valence with Shift.
    const arousal = bankPadFaces("tag", false, "therapy");
    expect(arousal.map(face => face.label)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8"]);
    expect(arousal[2]).toMatchObject({ caption: "διέγερση", title: "διέγερση 3 · Shift + pad: συναισθηματικό σθένος 3", off: false });
    const status = bankPadFaces("status", false, "dj");
    expect(status.map(face => face.label)).toEqual(["εγκεκριμένο", "BANGER", "απόφυγε", "γέφυρα", "άνοιγμα", "ανάσα", "κλείσιμο", ""]);
    expect(status[7].off).toBe(true);
    expect(status[3].title).toStartWith("ρόλος γέφυρα");
    const pair = bankPadFaces("status", true, "dj");
    expect(pair.map(face => [face.label, face.off])).toEqual([["1", false], ["2", false], ["3", false], ["4", false], ["5", false], ["Στο set", false], ["", true], ["", true]]);
    expect(pair[3]).toMatchObject({ caption: "μετάβαση", title: "βαθμολογία 4/5 για τη μετάβαση από το προηγούμενο track σε αυτό · χωρίς Shift: ρόλος γέφυρα" });
    expect(status[5].title).toBe("ρόλος ανάσα · Shift + pad: προσθήκη του track στο ενεργό set");
    // Therapy has no roles and no weapon: those pads are off, as on the controller.
    expect(bankPadFaces("status", false, "therapy").map(face => face.off)).toEqual([false, true, false, true, true, true, false, true]);
    expect(bankPadFaces("status", false, "therapy")[6].label).toBe("μελωδικό");
  });
  test("only a number takes the large face; every word, short ones included, is the 11 px size", () => {
    for (const label of [...JUMP_BAR_LABELS, "1", "8"]) expect(bigFace(label)).toBe(true);
    const words = [...bankPadFaces("tag", false, "dj"), ...bankPadFaces("tag", true, "dj"), ...bankPadFaces("status", false, "dj")]
      .map(face => face.label).filter(Boolean);
    expect(words).toContain("ροή");
    expect(words).toContain("υφή");
    for (const label of [...words, ...PART_JUMP_LABELS]) expect(bigFace(label)).toBe(false);
  });

  test("no face shows an internal key or an English reason", () => {
    for (const bank of OTHER) for (const shifted of [false, true]) for (const face of bankPadFaces(bank, shifted, "dj")) {
      expect(`${face.label} ${face.caption} ${face.title}`).not.toMatch(/undefined|null|set_role|personal_status|weapon|approved/);
    }
  });
  test("«Ομάδα pads» lists the four banks as radios with their controller buttons", () => {
    const chosen: PadBank[] = [];
    const entries = padBankMenuEntries("jump", bank => chosen.push(bank));
    expect(entries.map(e => e.type === "radio" && [e.label, e.shortcut, e.checked])).toEqual([["Cue", "CUE", false], ["Βαθμολόγηση", "AUTO LOOP", false], ["Jump", "FADER CUTS", true], ["Κατάσταση", "SAMPLE", false]]);
    for (const e of entries) if (e.type === "radio") e.onSelect();
    expect(chosen).toEqual(["cue", "tag", "jump", "status"]);
  });
  test("a radio group with icons keeps them in the icon column and marks the chosen row at its right end", () => {
    for (const e of padBankMenuEntries("cue", () => {})) expect(e.type === "radio" && e.icon).toBeTruthy();
    const menu = readFileSync(new URL("../src/components/ui/context-menu.tsx", import.meta.url), "utf8");
    expect(menu).toContain("const markEnd = group.some(r => r.icon)");
    expect(menu).toContain('const MARKED_END_CLASS = "pr-8 ');
    expect(menu).toContain('markEnd ? "absolute right-2.5 flex size-3.5 items-center justify-center" : "absolute left-2.5 flex size-3.5 items-center justify-center"');
    // The «…» button's menu draws the same rows.
    const dropdown = readFileSync(new URL("../src/components/ui/dropdown-menu.tsx", import.meta.url), "utf8");
    expect(dropdown).toContain("markEnd ? MARKED_END_CLASS : MARKED_CLASS");
    expect(dropdown).toContain("<Mark end={markEnd} />");
  });
  test("the controller help has one row per pad mode", () => {
    expect(PAD_MODE_HELP.map(row => row.bank)).toEqual([...PAD_BANKS]);
    for (const row of PAD_MODE_HELP) expect(row.text.length).toBeGreaterThan(20);
    const help = (bank: PadBank) => PAD_MODE_HELP.find(row => row.bank === bank)!.text;
    expect(help("tag")).toBe("Pads 1–5: ενέργεια (ηρεμία, ζέσταμα, ροή, ώθηση, αιχμή)· pads 6–8: μελωδία (υφή, μοτίβα, μελωδικό). Shift + pads 1–5: σκοτεινότητα (καθόλου έως βαθύ σκοτάδι)· Shift + pads 6–8: εγκεκριμένο, BANGER, απόφυγε.");
    expect(help("status")).toStartWith("Pads 1–7: εγκεκριμένο, BANGER, απόφυγε, ρόλος γέφυρα, άνοιγμα, ανάσα, κλείσιμο. Shift + pads 1–5: βαθμολογία 1–5");
    // The help's names are the pads' own faces.
    const middle = new Set(["λίγο", "αρκετό", "πολύ"]); // «καθόλου έως βαθύ σκοτάδι» names the ends only
    for (const shifted of [false, true]) for (const face of bankPadFaces("tag", shifted, "dj")) if (!middle.has(face.label)) expect(help("tag")).toContain(face.label);
    for (const face of bankPadFaces("status", false, "dj")) expect(help("status")).toContain(face.label);
    expect(PAD_BANK_SHORT.tag).toBe("Βαθμ.");
    const settings = readFileSync(new URL("../src/pages/Settings.tsx", import.meta.url), "utf8");
    expect(settings).toContain("PAD_MODE_HELP.map");
  });
});

describe("the pad grid follows the deck's bank", () => {
  test("on the cue bank the pads are the cue pads, byte for byte, with or without a deck", () => {
    const before = pads();
    expect(pads({ deck: "A" })).toBe(before);
    setPadBank("B", "jump");
    expect(pads({ deck: "A" })).toBe(before); // the other deck's bank changes nothing here
    expect(before).not.toContain("data-pad-bank-switch");
  });
  test("any other bank shows its eight pads, the switch with the bank marked, and no cue pad", () => {
    for (const bank of OTHER) {
      setPadBank("A", bank);
      const html = pads({ deck: "A", compact: true });
      expect(html.match(/data-bank-pad="\d"/g)).toHaveLength(8);
      expect(html).toContain(`data-pad-bank="${bank}"`);
      expect(html).toContain("data-pad-bank-switch");
      expect(html.match(/role="radio"/g)).toHaveLength(4);
      expect(html.match(/aria-checked="true"/g)).toHaveLength(1);
      expect(html).not.toContain("data-cue-pad=");
      expect(html).toContain("data-cue-pad-bank"); // the same box, so the dock's layout is the cue pads'
      for (const face of bankPadFaces(bank, false)) if (face.label) expect(html).toContain(`>${face.label}<`);
    }
  });
  test("with the controller's Shift held the pads show their Shift layer", () => {
    setPadBank("A", "jump"); setPadShift(true);
    const html = pads({ deck: "A" });
    for (const label of PART_JUMP_LABELS) expect(html).toContain(`>${label}<`);
    expect(html).not.toContain(">−32<");
  });
  test("a Control-click never presses a pad or the switch", () => {
    const source = readFileSync(new URL("../src/components/BankPads.tsx", import.meta.url), "utf8");
    expect(source).toMatch(/if \(event\.ctrlKey\) return;\s*press\(/);
    expect(source).toContain("if (!event.ctrlKey) setPadBank(deck, item)");
  });
  test("a dark pad is dimmed but never a disabled button, so Shift + click reaches its other layer", () => {
    setPadBank("A", "status");
    const html = pads({ deck: "A" });
    expect(html).not.toMatch(/<button[^>]* disabled/);
    expect(html.match(/aria-disabled="true"/g)).toHaveLength(1); // pad 8 has no plain action in the DJ profile
    expect(bankPadPress("status", 7, false, "dj")).toBeNull();
    // Therapy's pad 2 is off in the plain layer and rates a transition with Shift.
    expect(bankPadFaces("status", false, "therapy")[1].off).toBe(true);
    expect(bankPadPress("status", 1, true, "therapy")).toEqual({ kind: "pair", rating: 2 });
  });
  test("the cue pads' box classes are the bank pads' too, so the dock's constants hold", () => {
    const cue = readFileSync(new URL("../src/components/CuePads.tsx", import.meta.url), "utf8");
    const bank = readFileSync(new URL("../src/components/BankPads.tsx", import.meta.url), "utf8");
    const box = "flex h-[128px] max-h-full min-h-0 min-w-[240px] max-w-[664px] flex-[1_1_664px] self-center flex-col";
    expect(cue).toContain(`"${box}"`);
    expect(bank).toContain(`"${box}"`);
  });
  test("with two decks the switch stands above the box, so the eight pads keep the cue pads' place and size", () => {
    const grid = 'class="grid min-h-0 flex-1 grid-cols-4 grid-rows-2 gap-2 @max-4xl/player:gap-1.5"';
    const tag = (html: string, mark: string) => html.match(new RegExp(`<div[^>]*${mark}[^>]*>`))![0];
    const box = (html: string) => tag(html, "data-cue-pad-bank").match(/class="([^"]*)"/)![1];
    expect(pads({ compact: true })).toContain(grid);
    const cueBox = box(pads({ compact: true }));
    setPadBank("A", "tag");
    const two = pads({ deck: "A", compact: true });
    expect(two).toContain(grid);
    // The same box plus `relative`, with no gap: the switch is out of the flow, in the dock's inset above the pads.
    expect(box(two)).toBe(`${cueBox} relative`);
    expect(tag(two, "data-pad-bank-switch")).toContain("absolute inset-x-4 bottom-full mb-1");
    // One deck has no room above the box: the switch stays inside it.
    const one = pads({ deck: "A" });
    expect(box(one)).toBe(`${cueBox} gap-1`);
    expect(tag(one, "data-pad-bank-switch")).not.toContain("absolute");
  });
});
