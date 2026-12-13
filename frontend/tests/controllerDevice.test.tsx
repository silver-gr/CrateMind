// What the UI shows per controller (lib/controllerUi.ts), and that the components that show it call the helpers.
// The device is set by hand through the store; no MIDI bridge is needed. TopBar.tsx and Settings.tsx are read as text.
import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { PadBox } from "../src/components/BankPads";
import { padBankMenuEntries } from "../src/lib/bankPads";
import { controllerCardText, controllerStatusName, showsFxButtons } from "../src/lib/controllerUi";
import { FLX4, MIXTRACK, getControllerDevice, setControllerDevice, type ControllerId } from "../src/lib/controllers";

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const DEVICES: (ControllerId | null)[] = [null, MIXTRACK, FLX4];
const DARK_MODES = "Αυτή η λειτουργία pads δεν κάνει τίποτα στο CrateMind. Πάτησε HOT CUE, PAD FX1, BEAT JUMP ή SAMPLER.";

afterEach(() => setControllerDevice(null));

describe("the top bar names the connected controller", () => {
  test("none, the Mixtrack (also when the shell names no device) and the DDJ-FLX4", () => {
    for (const device of DEVICES) expect(controllerStatusName(false, device)).toBeNull();
    expect(controllerStatusName(true, null)).toEqual({ short: "Mixtrack", rest: " Platinum FX" });
    expect(controllerStatusName(true, MIXTRACK)).toEqual({ short: "Mixtrack", rest: " Platinum FX" });
    expect(controllerStatusName(true, FLX4)).toEqual({ short: "DDJ-FLX4", rest: "" });
  });
  test("TopBar calls the helper, keeps the Mixtrack's markup and its tiers", () => {
    const bar = read("components/layout/TopBar.tsx");
    expect(bar).toContain("const name = controllerStatusName(useMidiConnected(), useControllerDevice());");
    expect(bar).toContain('{name ? <>{name.short}{name.rest && <span className={tiers.full}>{name.rest}</span>}</> : "Κανένα controller"}');
    expect(bar).toContain('const CONTROLLER_TIERS = { chip: "@max-[900px]/topbar:hidden", name: "@max-[1765px]/topbar:sr-only", full: "@max-[1805px]/topbar:sr-only" } as const;');
  });
});

describe("the six FX buttons are the Mixtrack's", () => {
  test("shown in the desktop app with the Mixtrack or none, hidden with the DDJ-FLX4 and off the desktop", () => {
    expect(DEVICES.map(device => showsFxButtons(true, device))).toEqual([true, true, false]);
    for (const device of DEVICES) expect(showsFxButtons(false, device)).toBe(false);
  });
  test("the deck FX picker and Settings call the helper", () => {
    expect(read("components/FxRackPicker.tsx")).toContain("buttons={pickerFxButtons(showsFxButtons(isDesktopRuntime(), device), fxPick, fxSaved)}");
    expect(read("pages/Settings.tsx")).toContain("{showsFxButtons(true, device) ? <>");
  });
});

describe("Settings › Controller", () => {
  test("the card names both controllers, says the FLX4 is untried and names the connected one", () => {
    const none = controllerCardText(null).description;
    expect(none).toContain("Numark Mixtrack Platinum FX");
    expect(none).toContain("Pioneer DJ DDJ-FLX4");
    expect(none).toContain("αδοκίμαστο");
    expect(none).not.toContain("Συνδεδεμένο");
    expect(controllerCardText(MIXTRACK).description).toEndWith(" Συνδεδεμένο: Mixtrack Platinum FX.");
    expect(controllerCardText(FLX4).description).toEndWith(" Συνδεδεμένο: DDJ-FLX4.");
  });
  test("the FLX4 help shows exactly where the FX buttons do not", () => {
    for (const device of DEVICES) expect(controllerCardText(device).help === null).toBe(showsFxButtons(true, device));
  });
  test("the Mixtrack's pad intro is today's; the FLX4's says the pads follow the screen and its SHIFT modes do nothing", () => {
    for (const device of [null, MIXTRACK]) {
      expect(controllerCardText(device).padIntro).toBe("Τα τέσσερα κουμπιά πάνω από τα pads διαλέγουν τι κάνουν τα οκτώ pads κάθε deck. Τα pads στην οθόνη δείχνουν την ομάδα που είναι ενεργή και κάνουν το ίδιο με κλικ· η ομάδα αλλάζει και με δεξί κλικ σε ένα pad.");
      expect(controllerCardText(device).padNote).toBeNull();
    }
    const flx4 = controllerCardText(FLX4);
    expect(flx4.padIntro).toContain("ακολουθούν την ομάδα που δείχνει η οθόνη");
    for (const button of ["HOT CUE", "PAD FX1", "BEAT JUMP", "SAMPLER"]) expect(flx4.padIntro).toContain(button);
    expect(flx4.padNote).toEndWith(DARK_MODES); // the decoder's toast, word for word
    for (const mode of ["KEYBOARD", "PAD FX2", "BEAT LOOP", "KEY SHIFT"]) expect(flx4.padNote).toContain(mode);
  });
  test("the FLX4 help says what differs from rekordbox, as built", () => {
    const help = controllerCardText(FLX4).help!.join("\n");
    expect(help).toContain("SHIFT + PLAY/PAUSE: key lock του deck.");
    expect(help).toContain("Το παρατεταμένο πάτημα δεν κάνει τίποτα.");
    expect(help).toContain("ON/OFF: ένα πάτημα ανάβει το εφέ, ξανά πάτημα το σβήνει.");
    expect(help).not.toMatch(/κρατάς, μένει/); // ON/OFF is a plain on/off: no hold
    expect(help).toContain("CH1&CH2");
    expect(help).toContain("deck που έπαιξε τελευταίο");
    expect(help).toContain("HEADPHONES LEVEL");
    expect(help).toContain("Πάτημα: αλλάζει λίστα. SHIFT + πάτημα: παίζει την επιλογή.");
    expect(help).not.toMatch(/Mixtrack|undefined|null/);
  });
  test("Settings calls the helpers for the card, the pad list's buttons, intro and note", () => {
    const settings = read("pages/Settings.tsx");
    for (const call of ["const device = useControllerDevice();", "const card = controllerCardText(device);", "const buttons = padBankButtons(device);",
      "description={card.description}", "{card.padIntro}", "{card.padNote && ", "{card.help.map(", "{buttons[row.bank]}", "PAD_MODE_HELP.map"]) expect(settings).toContain(call);
    expect(settings).not.toContain("PAD_BANK_BUTTON");
  });
});

describe("the pad-mode buttons follow the device", () => {
  const shortcuts = () => padBankMenuEntries("cue", () => {}).map(e => e.type === "radio" && e.shortcut);
  test("«Ομάδα pads» names the connected controller's buttons, the Mixtrack's with none", () => {
    expect(getControllerDevice()).toBeNull();
    expect(shortcuts()).toEqual(["CUE", "AUTO LOOP", "FADER CUTS", "SAMPLE"]);
    setControllerDevice(FLX4);
    expect(shortcuts()).toEqual(["HOT CUE", "PAD FX1", "BEAT JUMP", "SAMPLER"]);
    setControllerDevice(MIXTRACK);
    expect(shortcuts()).toEqual(["CUE", "AUTO LOOP", "FADER CUTS", "SAMPLE"]);
  });
  test("the bank rail's tooltips name them too", () => {
    const rail = () => renderToString(<PadBox deck="A" bank="cue"><span /></PadBox>);
    expect(rail()).toContain('data-tip="Βαθμολόγηση · κουμπί AUTO LOOP στον controller"');
    setControllerDevice(FLX4);
    const html = rail();
    expect(html).toContain('data-tip="Cue · κουμπί HOT CUE στον controller"');
    expect(html).toContain('data-tip="Βαθμολόγηση · κουμπί PAD FX1 στον controller"');
    expect(html).toContain('data-tip="Άλματα · κουμπί BEAT JUMP στον controller"');
    expect(html).toContain('data-tip="Κατάσταση · κουμπί SAMPLER στον controller"');
    expect(read("components/BankPads.tsx")).toContain("const buttons = usePadBankButtons();");
  });
  test("About credits the DDJ-FLX4 mapping's sources", () => {
    expect(read("components/AboutDialog.tsx")).toContain('{ role: "Η βάση για την αντιστοίχιση του DDJ-FLX4", names: "AlphaTheta (επίσημη λίστα MIDI) · Mixxx" }');
  });
});
