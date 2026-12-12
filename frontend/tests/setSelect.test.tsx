import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { Select as SelectPrimitive } from "radix-ui";
import SetSelect, { SetSelectItems } from "../src/components/SetSelect";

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

test("the picker lists only existing sets, in order, each with an icon before its text", () => {
  const html = items([{ id: 3, title: "Παρασκευή" }, { id: 1, title: "Σάββατο" }]);
  const options = html.match(/<div role="option"[\s\S]*?<\/div>/g) ?? [];
  expect(options.map(option => option.replace(/<[^>]+>/g, "").trim())).toEqual(["Παρασκευή", "Σάββατο"]);
  for (const option of options) expect(option).toMatch(/<svg[\s\S]*<\/svg>[\s\S]*<span/);
  expect(html).not.toMatch(/Νέο set|role="separator"/);
});

test("with no sets, the picker has no options or create action", () => {
  const html = items([]);
  expect(html).not.toMatch(/role="option"|role="separator"|Νέο set/);
  expect(renderToStaticMarkup(<SetSelect sets={[]} value={null} onChange={noop} />)).toMatch(/<button[^>]*disabled=""/);
});

test("the trigger shows the placeholder without a set and sends the selected set's numeric id", () => {
  const html = renderToStaticMarkup(<SetSelect sets={[]} value={null} onChange={noop} placeholder="Φόρτωση…" />);
  expect(html).toContain("Φόρτωση…");
  expect(renderToStaticMarkup(<SetSelect sets={[]} value={null} onChange={noop} />)).toContain("Χωρίς sets");
  const source = readFileSync(new URL("../src/components/SetSelect.tsx", import.meta.url), "utf8");
  expect(source).toContain("onValueChange={next => onChange(Number(next))}");
});
