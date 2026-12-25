import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// The shell's own script (native/src-tauri/src/lib.rs, KEY_SCRIPT): WebView2 reloads the page on Ctrl+R, which stops both
// decks. It goes by the key and not by the letter, so the block must hold with the keyboard on Greek too.
const source = readFileSync(join(import.meta.dir, "../../native/src-tauri/src/lib.rs"), "utf8");
const script = /const KEY_SCRIPT: &str = "(.*)";/.exec(source)?.[1] ?? "";

type Press = { key: string; code: string; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean };

function blocked(press: Press): boolean {
  let listener: (event: unknown) => void = () => { throw new Error("KEY_SCRIPT added no listener"); };
  new Function("document", script)({ addEventListener: (_: string, added: typeof listener) => { listener = added; } });
  let stopped = false;
  listener({ ctrlKey: false, metaKey: false, shiftKey: false, ...press, preventDefault: () => { stopped = true; }, stopImmediatePropagation: () => {} });
  return stopped;
}

test("the shell stops a reload and the developer tools on every keyboard layout", () => {
  expect(blocked({ key: "r", code: "KeyR", ctrlKey: true })).toBe(true);
  expect(blocked({ key: "ρ", code: "KeyR", ctrlKey: true })).toBe(true); // Greek
  expect(blocked({ key: "Ρ", code: "KeyR", ctrlKey: true, shiftKey: true })).toBe(true);
  expect(blocked({ key: "r", code: "KeyO", ctrlKey: true })).toBe(true); // Dvorak: the letter, not the place
  for (const [key, code] of [["Ι", "KeyI"], ["Ξ", "KeyJ"], ["Ψ", "KeyC"], ["C", "KeyC"]]) {
    expect(blocked({ key, code, ctrlKey: true, shiftKey: true })).toBe(true);
  }
  expect(blocked({ key: "F5", code: "F5" })).toBe(true);
});

test("the shell leaves the app's own keys alone", () => {
  expect(blocked({ key: "ρ", code: "KeyR" })).toBe(false); // typing in Greek
  expect(blocked({ key: "ψ", code: "KeyC", ctrlKey: true })).toBe(false); // copy
  expect(blocked({ key: "κ", code: "KeyK", ctrlKey: true })).toBe(false); // the search palette
});
