import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { SEARCH_FIELDS, clearSearchOnEscape } from "../src/lib/escapeClears";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

/** A stand-in for an input: its value lives behind a prototype setter, as an HTMLInputElement's does. */
class FakeField {
  #value: string;
  events: string[] = [];
  disabled = false;
  readOnly = false;
  constructor(value: string, private search = true) { this.#value = value; }
  get value() { return this.#value; }
  set value(next: string) { this.#value = next; }
  matches(selector: string) { return this.search && selector === SEARCH_FIELDS; }
  dispatchEvent(event: Event) { this.events.push(event.type); return true; }
}

const press = (target: unknown) => {
  const event = { target: target as EventTarget, prevented: false, preventDefault() { this.prevented = true; } };
  return { cleared: clearSearchOnEscape(event), event };
};

describe("Escape in a search field", () => {
  test("empties a field that holds text, tells its owner, and keeps the surface open", () => {
    const field = new FakeField("vapor");
    const { cleared, event } = press(field);
    expect(cleared).toBe(true);
    expect(event.prevented).toBe(true);
    expect(field.value).toBe("");
    expect(field.events).toEqual(["input"]);
  });

  test("an empty field, a plain text field and anything else let Escape close", () => {
    for (const target of [new FakeField(""), new FakeField("Νέο set", false), null, {}]) {
      const { cleared, event } = press(target);
      expect(cleared).toBe(false);
      expect(event.prevented).toBe(false);
    }
    const locked = new FakeField("x");
    locked.readOnly = true;
    expect(press(locked).cleared).toBe(false);
  });

  test("the shared dialog and popover contents ask it, after the caller's own handler", () => {
    for (const file of ["../src/components/ui/dialog.tsx", "../src/components/ui/popover.tsx"]) {
      expect(read(file)).toContain("onEscapeKeyDown={event => { onEscapeKeyDown?.(event); if (!event.defaultPrevented) clearSearchOnEscape(event); }}");
    }
    // The palette's and the pickers' fields are cmdk inputs; the app's own search field marks its wrapper.
    expect(SEARCH_FIELDS).toContain("input[cmdk-input]");
    expect(read("../src/components/ui/SearchField.tsx")).toContain('data-slot="search-field"');
  });
});
