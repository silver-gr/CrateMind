import { expect, mock, spyOn, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Select as SelectPrimitive } from "radix-ui";
import SetSelect, { SetSelectItems } from "../src/components/SetSelect";
import * as selectComponents from "../src/components/ui/select";

const noop = () => {};

// The app's list portals to <body>, which a server render skips: render the entries in place.
function items(sets: { id: number; title: string }[], offerNew = false): string {
  return renderToStaticMarkup(
    <SelectPrimitive.Root open value="">
      <SelectPrimitive.Trigger />
      <SelectPrimitive.Content position="popper">
        <SelectPrimitive.Viewport>
          <SetSelectItems sets={sets} offerNew={offerNew} />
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

test("the trigger shows the placeholder without a set", () => {
  const html = renderToStaticMarkup(<SetSelect sets={[]} value={null} onChange={noop} placeholder="Φόρτωση…" />);
  expect(html).toContain("Φόρτωση…");
  expect(renderToStaticMarkup(<SetSelect sets={[]} value={null} onChange={noop} />)).toContain("Χωρίς sets");
});

test("the optional create option comes first with a full-width divider and is the only option in an empty list", () => {
  const html = items([{ id: 3, title: "Παρασκευή" }], true);
  expect(html).toMatch(/role="option"[\s\S]*?tabler-icon-playlist-add[\s\S]*?Νέο set[\s\S]*?data-slot="select-separator"[^>]*-mx-1\.5[\s\S]*?role="option"[\s\S]*?Παρασκευή/);
  const empty = items([], true);
  expect(empty.match(/role="option"/g)).toHaveLength(1);
  expect(empty).toContain("Νέο set");
  expect(empty).not.toContain('data-slot="select-separator"');
  const trigger = renderToStaticMarkup(<SetSelect sets={[]} value={null} onChange={noop} onNew={noop} />);
  expect(trigger).toContain("Χωρίς sets");
  expect(trigger).not.toMatch(/<button[^>]*disabled=""/);
});

test("the selector sends numeric ids to onChange and the create sentinel only to onNew", () => {
  const Select = selectComponents.Select;
  const props = spyOn(selectComponents, "Select").mockImplementation(Select);
  const onChange = mock();
  const onNew = mock();
  const sets = [{ id: 3, title: "Παρασκευή" }, { id: 1, title: "Σάββατο" }];
  try {
    renderToStaticMarkup(<SetSelect sets={sets} value={3} onChange={onChange} />);
    props.mock.lastCall![0].onValueChange!("1");
    expect(onChange).toHaveBeenCalledWith(1);
    onChange.mockClear();

    renderToStaticMarkup(<SetSelect sets={sets} value={3} onChange={onChange} onNew={onNew} />);
    const selection = props.mock.lastCall![0];
    selection.onValueChange!("new");
    expect(onNew).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
    expect(selection.value).toBe("3");
    selection.onValueChange!("1");
    expect(onChange).toHaveBeenCalledWith(1);
  } finally {
    props.mockRestore();
  }
});
