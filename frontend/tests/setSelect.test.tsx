import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { Select as SelectPrimitive } from "radix-ui";
import SetSelect, { NEW_SET_VALUE, SetSelectItems } from "../src/components/SetSelect";

const noop = () => {};

// The app's list portals to <body>, which a server render skips: render the entries in place.
function items(sets: { id: number; title: string }[]): string {
  return renderToStaticMarkup(
    <SelectPrimitive.Root open value="">
      <SelectPrimitive.Trigger />
      <SelectPrimitive.Content position="popper">
        <SelectPrimitive.Viewport>
          <SetSelectItems sets={sets} />
        </SelectPrimitive.Viewport>
      </SelectPrimitive.Content>
    </SelectPrimitive.Root>,
  );
}

test("«Νέο set» first, a line across the whole list, then every set, each with an icon before its text", () => {
  const html = items([{ id: 3, title: "Παρασκευή" }, { id: 1, title: "Σάββατο" }]);
  const options = html.match(/<div role="option"[\s\S]*?<\/div>/g) ?? [];
  expect(options.map(option => option.replace(/<[^>]+>/g, "").trim())).toEqual(["Νέο set", "Παρασκευή", "Σάββατο"]);
  for (const option of options) expect(option).toMatch(/<svg[\s\S]*<\/svg>[\s\S]*<span/);
  const separator = html.indexOf("-mx-1.5");
  expect(separator).toBeGreaterThan(html.indexOf("Νέο set"));
  expect(separator).toBeLessThan(html.indexOf("Παρασκευή"));
  expect(html).not.toContain("-mx-1 ");
});

test("with no sets, «Νέο set» alone and no line", () => {
  const html = items([]);
  expect((html.match(/role="option"/g) ?? []).length).toBe(1);
  expect(html).toContain("Νέο set");
  expect(html).not.toContain("-mx-1.5");
});

test("the trigger shows the placeholder without a set; «Νέο set» calls onNew, never onChange", () => {
  const html = renderToStaticMarkup(<SetSelect sets={[]} value={null} onChange={noop} onNew={noop} placeholder="Φόρτωση…" />);
  expect(html).toContain("Φόρτωση…");
  expect(renderToStaticMarkup(<SetSelect sets={[]} value={null} onChange={noop} onNew={noop} />)).toContain("Χωρίς sets");
  const source = readFileSync(new URL("../src/components/SetSelect.tsx", import.meta.url), "utf8");
  expect(NEW_SET_VALUE).toBe("new");
  expect(source).toContain("onValueChange={next => { if (next === NEW_SET_VALUE) onNew(); else onChange(Number(next)); }}");
});
