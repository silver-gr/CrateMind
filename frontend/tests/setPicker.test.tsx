import { expect, mock, spyOn, test } from "bun:test";
import * as React from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { Select as SelectPrimitive } from "radix-ui";
import { toast } from "sonner";
import LabSetSelect, { SetSelectItems } from "../design-lab/LabSetSelect";
import * as setsList from "../src/components/ManageSetsList";
import SetPicker from "../src/components/library/SetPicker";
import * as popover from "../src/components/ui/popover";
import * as selectComponents from "../src/components/ui/select";
import { SearchField } from "../src/components/ui/SearchField";
import { api } from "../src/lib/api";
import type { DJSet, SetSummary } from "../src/lib/types";

const summaries: SetSummary[] = [
  { id: 8, title: "Παρασκευή", date: null, created_at: "2026-12-10T12:00:00", track_count: 7, duration_seconds: 2400 },
  { id: 9, title: "Σάββατο", date: "2026-12-13", created_at: "2026-12-01T12:00:00", track_count: 0, duration_seconds: 0 },
  { id: 10, title: "Σάββατο αργά", date: null, created_at: "2026-12-12T12:00:00", track_count: 0, duration_seconds: 0 },
];

type Element = React.ReactElement<{ children?: React.ReactNode }>;

function find<P>(tree: React.ReactNode, type: React.ElementType, matches: (props: P) => boolean = () => true): P | undefined {
  for (const child of React.Children.toArray(tree)) {
    if (!React.isValidElement(child)) continue;
    const element = child as Element;
    if (element.type === type && matches(element.props as P)) return element.props as P;
    const nested = find(element.props.children, type, matches);
    if (nested) return nested;
  }
}

// SSR has no portal or effects. Render the content in place and seed the list states that would come from the API
// and the user's input. The tests invoke the actual rendered handlers.
function renderPicker({ rows = summaries, filter = "", draft = null, selected = [] }: {
  rows?: SetSummary[];
  filter?: string;
  draft?: string | null;
  selected?: number[];
} = {}) {
  const onPick = mock();
  const onCreated = mock();
  const onOpenChange = mock();
  let contents!: React.ComponentProps<typeof popover.PopoverContent>;
  let list!: Element;
  const content = spyOn(popover, "PopoverContent").mockImplementation(props => {
    contents = props;
    return <div>{props.children}</div>;
  });
  const ManageSetsList = setsList.ManageSetsList;
  const listSpy = spyOn(setsList, "ManageSetsList").mockImplementation(props => {
    const useState = React.useState;
    let nullState = 0;
    const state = spyOn(React, "useState").mockImplementation((initial: unknown) => {
      if (initial === null) {
        nullState += 1;
        if (nullState === 1) return useState(rows);
        if (nullState === 2) return useState(draft);
      }
      if (initial === "") return useState(filter);
      if (initial instanceof Set) return useState(new Set(selected));
      if (initial === true) return useState(false);
      return useState(initial);
    });
    try {
      list = ManageSetsList(props);
      return list;
    } finally {
      state.mockRestore();
    }
  });
  try {
    const html = renderToStaticMarkup(<SetPicker open sets={[{ id: 8, title: "Παρασκευή" }]} setsState="ready"
      activeSetId={8} title="Παρασκευή" triggerRef={null} onOpenChange={onOpenChange} onPick={onPick}
      pickerPending={false} onPickerAck={mock()} onCreated={onCreated} onChanged={() => {}} />);
    return { html, contents, list, onPick, onCreated, onOpenChange };
  } finally {
    listSpy.mockRestore();
    content.mockRestore();
  }
}

test("the picker trigger names the active set and the first control takes focus on open", () => {
  const { html, contents } = renderPicker();
  expect(html).toMatch(/aria-label="Ενεργό set"[^>]*data-set-picker-trigger[^>]*>[\s\S]*?Παρασκευή/);
  const body = html.split('data-manage-sets="popover"')[1];
  expect(body.match(/<(?:input|button)\b[^>]*>/)?.[0]).toContain('aria-label="Φίλτρο sets"');
  expect(contents.align).toBe("start");
  expect(contents.className).toContain("w-[clamp(320px,var(--radix-popover-trigger-width),480px)]");
  expect(contents.className).toContain("max-h-[min(560px,var(--radix-popover-content-available-height))]");
  const focus = mock();
  const querySelector = mock(() => ({ focus }));
  const preventDefault = mock();
  contents.onOpenAutoFocus!({ target: { querySelector }, preventDefault } as unknown as Event);
  expect(querySelector).toHaveBeenCalledWith('input[type="search"]');
  expect(preventDefault).toHaveBeenCalledTimes(1);
  expect(focus).toHaveBeenCalledWith({ preventScroll: true });
});

test("the trigger shows each catalog placeholder and can open an empty or failed catalog", () => {
  for (const [setsState, label] of [
    ["loading", "Φόρτωση…"], ["ready", "Χωρίς sets"], ["failed", "Τα sets δεν φορτώθηκαν"],
  ] as const) {
    const html = renderToStaticMarkup(<SetPicker open={false} sets={[]} setsState={setsState}
      activeSetId={null} title="" triggerRef={null} onOpenChange={mock()} pickerPending={false} onPickerAck={mock()}
      onPick={mock()} onCreated={mock()} onChanged={mock()} />);
    expect(html).toMatch(/<button[^>]*data-set-picker-trigger/);
    expect(html).not.toMatch(/<button[^>]* disabled=""/);
    expect(html).toContain(label);
  }
});

test("a pending picker request opens once when delivered and is consumed across remounts", async () => {
  const column = await Bun.file(new URL("../src/components/library/SetSplitColumn.tsx", import.meta.url)).text();
  expect(column).toMatch(/\{room !== null && \([\s\S]*?<SetPicker[\s\S]*?pickerPending=\{pickerPending && \(!paneDrawer \|\| mode === "column"\)\} onPickerAck=\{onPickerAck\}/);
  const library = await Bun.file(new URL("../src/pages/Library.tsx", import.meta.url)).text();
  expect(library).toContain("pickerPending={pickerPending && drawer === null} onPickerAck={onPickerAck}");

  const onOpenChange = mock();
  const onPickerAck = mock();
  function Probe({ pending }: { pending: boolean }) {
    SetPicker({
      sets: [], setsState: "ready", activeSetId: null, title: "", open: false, triggerRef: null,
      pickerPending: pending, onPickerAck, onOpenChange, onPick: mock(), onCreated: mock(), onChanged: mock(),
    });
    return null;
  }
  const doc = Object.assign(new EventTarget(), { nodeType: 9, activeElement: null });
  const globals = { document: doc, window: { document: doc, HTMLIFrameElement: class {} }, IS_REACT_ACT_ENVIRONMENT: true };
  const saved = Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  const container = Object.assign(new EventTarget(), {
    nodeType: 1, tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: doc,
  });
  const root = createRoot(container as unknown as Element);
  const render = (visible: boolean, pending: boolean) => React.act(async () => root.render(
    <React.StrictMode>{visible && <Probe pending={pending} />}</React.StrictMode>,
  ));
  try {
    await render(false, true);
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(onPickerAck).not.toHaveBeenCalled();
    await render(true, true);
    expect(onOpenChange.mock.calls).toEqual([[true]]);
    expect(onPickerAck).toHaveBeenCalledTimes(1);
    await render(true, false);
    await render(false, false);
    await render(true, false);
    expect(onOpenChange).toHaveBeenCalledTimes(1);
    expect(onPickerAck).toHaveBeenCalledTimes(1);
    await render(true, true);
    expect(onOpenChange.mock.calls).toEqual([[true], [true]]);
    expect(onPickerAck).toHaveBeenCalledTimes(2);
  } finally {
    try { await React.act(async () => root.unmount()); }
    finally {
      for (const [key, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      }
    }
  }
});

test("Enter in the search opens the first shown summary and closes the picker", () => {
  const { list, onPick, onOpenChange, onCreated } = renderPicker({ filter: "Σάββατο αργά" });
  const search = find<React.ComponentProps<typeof SearchField>>(list, SearchField)!;
  const preventDefault = mock();
  search.onKeyDown!({ key: "Enter", nativeEvent: {}, preventDefault } as unknown as React.KeyboardEvent<HTMLInputElement>);
  expect(preventDefault).toHaveBeenCalledTimes(1);
  expect(onPick).toHaveBeenCalledTimes(1);
  expect(onPick).toHaveBeenCalledWith(summaries[2]);
  expect(onOpenChange).toHaveBeenCalledWith(false);
  expect(onCreated).not.toHaveBeenCalled();
});

test("the new-set row stays above the grid, which sorts API summaries by own date then creation date", () => {
  const { html } = renderPicker();
  expect(html).toMatch(/data-set-picker-new[\s\S]*?tabler-icon-playlist-add[\s\S]*?Νέο set[\s\S]*?<ul role="grid"/);
  const grid = html.split('<ul role="grid"')[1].split("</ul>")[0];
  expect([...grid.matchAll(/<span id="[^"]+" title="([^"]+)"/g)].map(match => match[1]))
    .toEqual(["Σάββατο", "Σάββατο αργά", "Παρασκευή"]);
  expect(grid.match(/data-current="true"/g)).toHaveLength(1);
  expect(grid).toMatch(/data-current="true"[^>]*>[\s\S]*?aria-current="true"[^>]*>[\s\S]*?title="Παρασκευή"/);
});

test("the picker centres both empty messages in the list box", () => {
  for (const [html, message] of [
    [renderPicker({ rows: [] }).html, "Δεν υπάρχουν sets."],
    [renderPicker({ filter: "ανύπαρκτο" }).html, "Κανένα set δεν ταιριάζει στο φίλτρο."],
  ]) {
    expect(html).toMatch(/min-h-40[^>]*grid place-items-center[^>]*><p[^>]*text-center/);
    expect(html).toContain(message);
    expect(html).not.toMatch(/role="grid"|data-set-selection-bar|Επιλογή κενών/);
    expect(html).toMatch(/<button[^>]*data-set-picker-new[^>]*>[\s\S]*?Νέο set<\/button>/);
  }
});

test("the quiet last row selects empties and the footer only appears with a selection", () => {
  const { html } = renderPicker();
  expect(html).not.toContain("data-set-selection-bar");
  expect(html).toMatch(/<\/ul><button[^>]*data-variant="ghost"[^>]*data-size="xs"[^>]*>Επιλογή κενών \(2\)/);
  const withSelection = renderPicker({ selected: [8] }).html;
  expect(withSelection).toMatch(/<\/ul><\/div><\/div><div data-set-selection-bar[\s\S]*Επιλογή κενών \(2\)[\s\S]*Επιλεγμένα:/);
  expect(withSelection.match(/Επιλογή κενών/g)).toHaveLength(1);
});

test("blur with text followed by a save click submits once and never picks the created set", async () => {
  const created: DJSet = { id: 11, title: "Δοκιμή" };
  let finish!: (set: DJSet) => void;
  const create = spyOn(api, "createSet").mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const success = spyOn(toast, "success").mockImplementation(() => "");
  try {
    const { html, list, onCreated, onPick, onOpenChange } = renderPicker({ draft: " Δοκιμή " });
    expect(html).toMatch(/<form data-set-picker-new[\s\S]*aria-label="Τίτλος νέου set"[^>]*placeholder="Τίτλος set"/);
    expect(html).toMatch(/<button[^>]*data-size="xs"[^>]*type="submit">Αποθήκευση<\/button>/);
    const form = find<React.ComponentProps<"form"> & { "data-set-picker-new"?: boolean }>(
      list, "form", props => !!props["data-set-picker-new"],
    )!;
    form.onBlur!({ currentTarget: { contains: () => false }, relatedTarget: null } as unknown as React.FocusEvent<HTMLFormElement>);
    expect(create).not.toHaveBeenCalled();
    const event = { preventDefault() {} } as React.FormEvent<HTMLFormElement>;
    const saving = form.onSubmit!(event);
    form.onSubmit!(event);
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith("Δοκιμή");
    finish(created);
    await saving;
    expect(success).toHaveBeenCalledWith("Δημιουργήθηκε το set «Δοκιμή»");
    expect(onCreated).toHaveBeenCalledTimes(1);
    expect(onCreated).toHaveBeenCalledWith(created);
    expect(onPick).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
  } finally {
    create.mockRestore();
    success.mockRestore();
  }
});

test("a contextmenu inside the content stops before the parent and preserves the text field's menu", () => {
  const { contents } = renderPicker();
  const parent = mock();
  for (const inTextField of [false, true]) {
    const event = new Event("contextmenu", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "target", { value: { closest: () => inTextField ? {} : null } });
    contents.onContextMenu!(event as unknown as React.MouseEvent<HTMLDivElement>);
    if (!event.cancelBubble) parent(event);
    expect(event.cancelBubble).toBe(true);
    expect(event.defaultPrevented).toBe(!inTextField);
  }
  expect(parent).not.toHaveBeenCalled();
});

test("the fixture select keeps its icons, source order and optional dedicated create row", () => {
  const contents = (sets: DJSet[], offerNew = false) => renderToStaticMarkup(
    <SelectPrimitive.Root open value="">
      <SelectPrimitive.Trigger />
      <SelectPrimitive.Content position="popper">
        <SelectPrimitive.Viewport>
          <SetSelectItems sets={sets} offerNew={offerNew} />
        </SelectPrimitive.Viewport>
      </SelectPrimitive.Content>
    </SelectPrimitive.Root>,
  );
  const sortedByFixture = [summaries[1], summaries[0]];
  const options = contents(sortedByFixture).match(/<div role="option"[\s\S]*?<\/div>/g) ?? [];
  expect(options.map(option => option.replace(/<[^>]+>/g, "").trim())).toEqual(["Σάββατο", "Παρασκευή"]);
  for (const option of options) expect(option).toMatch(/<svg[\s\S]*<\/svg>[\s\S]*<span/);
  expect(contents(sortedByFixture)).not.toMatch(/Νέο set|role="separator"/);
  expect(contents([])).not.toMatch(/role="option"|role="separator"|Νέο set/);
  expect(contents(sortedByFixture, true)).toMatch(/role="option"[\s\S]*?tabler-icon-playlist-add[\s\S]*?Νέο set[\s\S]*?data-slot="select-separator"[^>]*-mx-1\.5[\s\S]*?role="option"/);
  expect(contents([], true).match(/role="option"/g)).toHaveLength(1);
  expect(contents([], true)).toContain("Νέο set");
  expect(contents([], true)).not.toContain('data-slot="select-separator"');
  expect(renderToStaticMarkup(<LabSetSelect sets={[]} value={null} onChange={mock()} />)).toMatch(/<button[^>]*disabled=""/);
  const canCreate = renderToStaticMarkup(<LabSetSelect sets={[]} value={null} onChange={mock()} onNew={mock()} />);
  expect(canCreate).toContain("Χωρίς sets");
  expect(canCreate).not.toMatch(/<button[^>]*disabled=""/);
});

test("the fixture select sends numeric ids to onChange and the create sentinel only to onNew", () => {
  const select = spyOn(selectComponents, "Select");
  const onChange = mock();
  const onNew = mock();
  try {
    renderToStaticMarkup(<LabSetSelect sets={summaries} value={8} onChange={onChange} onNew={onNew} />);
    const selection = select.mock.lastCall![0];
    selection.onValueChange!("new");
    expect(onNew).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
    expect(selection.value).toBe("8");
    selection.onValueChange!("9");
    expect(onChange).toHaveBeenCalledWith(9);
  } finally {
    select.mockRestore();
  }
});
