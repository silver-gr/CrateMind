import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { BulkTagBar } from "../src/components/BulkTagBar";
import { ChoiceGroup } from "../src/components/settings/SettingRow";
import { ChoiceSwitch, thumbInset, wraps } from "../src/components/ui/ChoiceSwitch";
import { preferenceStorage } from "../src/lib/preferenceStorage";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const OPTIONS = [{ value: "smooth", label: "Ομαλό" }, { value: "cut", label: "Απότομο" }, { value: "off", label: "Ανενεργό" }] as const;
type Curve = (typeof OPTIONS)[number]["value"];
const buttons = (html: string) => [...html.matchAll(/<button[^>]*>/g)].map(m => m[0]);

describe("Settings' ChoiceGroup is the sliding switch", () => {
  test("same props, same group: the 28 px wrapping switch, with every value, label and disabled state as given", () => {
    const group = (disabled?: boolean) => renderToString(<ChoiceGroup<Curve> value="cut" options={OPTIONS} onChange={() => {}} ariaLabel="Crossfader" disabled={disabled} />);
    const direct = renderToString(<ChoiceSwitch<Curve> value="cut" options={OPTIONS} onChange={() => {}} ariaLabel="Crossfader" size="sm" />);
    expect(group()).toBe(direct);
    expect(group()).toContain('data-slot="choice-switch"');
    expect(group()).toContain('role="group" aria-label="Crossfader"');
    expect(buttons(group()).map(b => /aria-pressed="(\w+)"/.exec(b)![1])).toEqual(["false", "true", "false"]);
    expect(buttons(group()).every(b => b.includes('type="button"') && b.includes("h-7"))).toBe(true);
    expect(group()).toContain("flex-wrap");
    expect(buttons(group(true)).every(b => b.includes('disabled=""'))).toBe(true);
    expect(buttons(group()).some(b => b.includes('disabled=""'))).toBe(false);
    for (const label of ["Ομαλό", "Απότομο", "Ανενεργό"]) expect(group()).toContain(`>${label}</button>`);
  });
  test("it works on any number of options, and the page's uses did not change", () => {
    const five = ["a", "b", "c", "d", "e"].map(value => ({ value, label: value.toUpperCase() }));
    expect(buttons(renderToString(<ChoiceGroup value="d" options={five} onChange={() => {}} ariaLabel="Πέντε" />)).length).toBe(5);
    const row = read("../src/components/settings/SettingRow.tsx");
    expect(row).toContain('return <ChoiceSwitch value={value} options={options} onChange={onChange} ariaLabel={ariaLabel} disabled={disabled} size="sm" />;');
    expect(row).not.toContain("aria-pressed:bg-cm-cyan/14"); // one lit look, in ChoiceSwitch
    expect((read("../src/pages/Settings.tsx").match(/<ChoiceGroup\b/g) ?? []).length).toBe(15);
  });
  test("options that wrap onto two lines get no sliding box: each lights in place, as before", () => {
    expect(wraps([2, 2, 34])).toBe(true);
    expect(wraps([2, 2, 2])).toBe(false);
    const source = read("../src/components/ui/ChoiceSwitch.tsx");
    expect(source).toContain("const wrapped = vertical ? wraps(buttons.map(b => b.offsetLeft)) : wraps(buttons.map(b => b.offsetTop));");
    expect(source).toContain('thumb ? "transition-[color]" : cn("transition-[background-color,color,box-shadow]", LIT_PRESSED[option.tone ?? "cyan"])');
  });
});

describe("the bulk editor's two switches", () => {
  let storageSpy: ReturnType<typeof spyOn> | undefined;
  afterEach(() => storageSpy?.mockRestore());
  const bar = (selected: number[]) => {
    storageSpy = spyOn(preferenceStorage, "getItem").mockImplementation(() => null);
    return renderToString(<BulkTagBar selectedIds={new Set(selected)} query="" onApplied={() => {}} />);
  };
  const group = (html: string, name: string) => html.match(new RegExp(`<div[^>]*aria-label="${name}"[^>]*>.*?</div>`))?.[0] ?? "";

  test("«Εύρος αλλαγής»: 24 px, cyan, the selection's count in its label", () => {
    const scope = group(bar([1, 2]), "Εύρος αλλαγής");
    expect(scope).toContain('data-slot="choice-switch"');
    expect(scope).not.toContain("flex-wrap");
    const [selected, all] = buttons(scope);
    expect(selected).toContain('aria-pressed="true"');
    expect(selected).toContain("h-6");
    expect(selected).toContain("aria-pressed:text-cm-cyan");
    expect(all).toContain('aria-pressed="false"');
    expect(scope).toContain("Επιλεγμένα (2)");
    expect(scope).toContain("Όλα τα αποτελέσματα (");
  });
  test("with nothing selected «Επιλεγμένα» alone is disabled and «Όλα τα αποτελέσματα» is the pressed one", () => {
    const [selected, all] = buttons(group(bar([]), "Εύρος αλλαγής"));
    expect(selected).toContain('disabled=""');
    expect(selected).toContain('aria-pressed="false"');
    expect(all).not.toContain("disabled=");
    expect(all).toContain('aria-pressed="true"');
  });
  test("«Τύπος αλλαγής»: violet for adding, rose for removing", () => {
    const [add, remove] = buttons(group(bar([1]), "Τύπος αλλαγής"));
    expect(add).toContain('aria-pressed="true"');
    expect(add).toContain("aria-pressed:text-cm-violet");
    expect(remove).toContain("aria-pressed:text-cm-rose");
  });
  test("closed section: a switch that is not laid out has no box, and gets one (with no slide) when it shows", () => {
    expect(thumbInset({ left: 0, top: 0, width: 0, height: 0 }, 0)).toBeNull();
    expect(thumbInset({ left: 2, top: 2, width: 96, height: 24 }, 260)).toEqual({ left: 2, right: 162, top: 2, height: 24 });
    const source = read("../src/components/ui/ChoiceSwitch.tsx");
    expect(source).toContain("observer.observe(group);");
    expect(source).toContain("const slide = last.current !== null && last.current.value !== value;");
    expect(read("../src/components/BulkTagBar.tsx")).not.toContain("SEG_GROUP");
  });
});
