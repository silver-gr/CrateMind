import { expect, test } from "bun:test";
import { listenForVisualsKeys } from "../src/components/visuals/VisualsMode";
import { hasOpenSurface, suppressPlaybackShortcut } from "../src/lib/keyboardGuard";
import type { VisualsKeyAction } from "../src/lib/visualsKeys";

type KeyState = ReturnType<Parameters<typeof listenForVisualsKeys>[1]>;
const insidePresetList = {
  tagName: "BUTTON",
  closest: (selector: string) => selector === "[data-milkdrop-list]" ? {} : null,
} as unknown as EventTarget;

function mountedKeys(run: (harness: {
  state: KeyState;
  actions: string[];
  openTimeList: () => void;
  send: (key: string, over?: Partial<KeyboardEvent>) => boolean;
  unmount: () => void;
}) => void) {
  let handler: ((event: KeyboardEvent) => void) | null = null;
  const fakeWindow = {
    addEventListener(type: string, callback: (event: KeyboardEvent) => void, capture: boolean) {
      expect([type, capture]).toEqual(["keydown", true]);
      handler = callback;
    },
    removeEventListener(type: string, callback: (event: KeyboardEvent) => void, capture: boolean) {
      expect([type, capture]).toEqual(["keydown", true]);
      expect(handler).toBe(callback);
      handler = null;
    },
  };
  const actions: string[] = [];
  let timeList = false;
  let shortcuts = true;
  let fullscreen = true;
  const state: KeyState = {
    scene: "milkdrop",
    fullscreenKnown: true,
    clearPresetSearch: () => false,
    closePresetList: () => false,
    closeShortcuts() {
      if (!shortcuts) return false;
      shortcuts = false;
      actions.push("close shortcuts");
      return true;
    },
    exitFullscreen() {
      if (!fullscreen) return false;
      fullscreen = false;
      actions.push("leave full screen");
      return true;
    },
    onExit: () => { actions.push("close visuals"); },
    onAction: (action: VisualsKeyAction) => { actions.push(action); },
  };
  const original = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: { querySelector(selector: string) {
      const current = [timeList && '[data-state="open"][role="listbox"]', shortcuts && '[role="note"]'];
      return selector.split(", ").some(part => current.includes(part)) ? {} : null;
    } },
  });
  const off = listenForVisualsKeys(fakeWindow as unknown as Window, () => state);
  const unmount = () => { if (handler) off(); };
  function send(key: string, over: Partial<KeyboardEvent> = {}) {
    let prevented = false;
    let stopped = false;
    handler?.({
      key, code: key, isTrusted: true, repeat: false, defaultPrevented: false,
      metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...over,
      preventDefault: () => { prevented = true; },
      stopPropagation: () => { stopped = true; },
    } as KeyboardEvent);
    expect(stopped).toBe(prevented);
    // The time list's own Escape handler runs after the window capture phase.
    if (!prevented && key === "Escape" && timeList) { timeList = false; actions.push("close time list"); }
    return prevented;
  }
  try {
    run({ state, actions, openTimeList: () => { timeList = true; }, send, unmount });
  } finally {
    unmount();
    if (original) Object.defineProperty(globalThis, "document", original);
    else Reflect.deleteProperty(globalThis, "document");
  }
}

test("the mounted listener handles physical Greek keys, both question mark inputs, F1 and Alt+Enter", () => {
  mountedKeys(({ actions, send, state, unmount }) => {
    expect(send("ν", { code: "KeyN" })).toBe(true);
    expect(send("η", { code: "KeyH" })).toBe(true);
    expect(send("φ", { code: "KeyF" })).toBe(true);
    expect(send("?", { code: "Semicolon", shiftKey: true })).toBe(true);
    expect(send("/", { code: "Slash", shiftKey: true })).toBe(true);
    expect(send("F1")).toBe(true);
    expect(send("Enter", { altKey: true })).toBe(true);
    expect(actions).toEqual(["next", "cut", "favourite", "shortcuts", "shortcuts", "shortcuts", "fullscreen"]);
    state.fullscreenKnown = false;
    expect(send("Enter", { altKey: true })).toBe(false);
    unmount();
    expect(send("F1")).toBe(false);
    expect(actions).toHaveLength(7);
  });
});

test("the mounted listener ignores synthetic keys; a trusted owned repeat is consumed without acting", () => {
  mountedKeys(({ actions, send }) => {
    expect(send("w", { code: "KeyW", isTrusted: false })).toBe(false);
    expect(send("ρ", { code: "KeyR", isTrusted: false })).toBe(false);
    expect(send("F1", { isTrusted: false })).toBe(false);
    expect(send("F1", { defaultPrevented: true })).toBe(false);
    expect(send("ArrowRight")).toBe(true);
    expect(send("ArrowRight", { repeat: true })).toBe(true);
    expect(send("ArrowRight", { repeat: true })).toBe(true);
    expect(send("λ", { code: "KeyL", shiftKey: true })).toBe(false);
    expect(send("?", { code: "Slash" })).toBe(false);
    for (const code of ["KeyI", "KeyO", "KeyC", "Digit1", "Numpad8", "Space"]) expect(send(code)).toBe(false);
    expect(actions).toEqual(["next"]);
  });
});

test("the mounted listener takes trusted W only in the layer", () => {
  mountedKeys(({ actions, state, send }) => {
    expect(send("ς", { code: "KeyW" })).toBe(true);
    expect(send("ς", { code: "KeyW", repeat: true })).toBe(true);
    state.host = "window";
    expect(send("ς", { code: "KeyW" })).toBe(false);
    expect(actions).toEqual(["moveOut"]);
  });
});

test("Escape yields to the time list, then clears search, closes presets and shortcuts, leaves full screen and exits", () => {
  mountedKeys(({ actions, send, openTimeList, state }) => {
    let query = "aurora";
    let listOpen = true;
    state.clearPresetSearch = () => {
      if (!query) return false;
      query = "";
      actions.push("clear preset search");
      return true;
    };
    state.closePresetList = () => {
      if (!listOpen) return false;
      listOpen = false;
      actions.push("close presets");
      return true;
    };
    expect(hasOpenSurface()).toBe(false);
    openTimeList();
    expect(hasOpenSurface()).toBe(true);
    expect(send("F1")).toBe(false);
    expect(send("Escape")).toBe(false);
    expect(hasOpenSurface()).toBe(false);
    expect(send("Escape", { target: insidePresetList })).toBe(true);
    expect(send("Escape", { repeat: true })).toBe(true);
    expect(send("Escape")).toBe(true);
    expect(send("Escape")).toBe(true);
    expect(send("Escape")).toBe(true);
    expect(send("Escape")).toBe(true);
    expect(actions).toEqual(["close time list", "clear preset search", "close presets", "close shortcuts", "leave full screen", "close visuals"]);
  });
});

test("B opens the list on MilkDrop; when focus is inside the list, keys belong to the list", () => {
  mountedKeys(({ actions, send, state }) => {
    expect(send("β", { code: "KeyB" })).toBe(true);
    for (const [key, code] of [["b", "KeyB"], ["f", "KeyF"], ["ArrowDown", "ArrowDown"], [" ", "Space"]]) {
      expect(send(key, { code, target: insidePresetList })).toBe(false);
    }
    state.scene = "line-spiral";
    expect(send("b", { code: "KeyB" })).toBe(false);
    expect(actions).toEqual(["presetList"]);
  });
});

test("the playback guard gives the list Space, arrows, Home/End, cue pads and cue capture keys", () => {
  for (const code of ["Space", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "Digit1", "Numpad8", "KeyI", "KeyO", "KeyC"]) {
    expect(suppressPlaybackShortcut(insidePresetList, code)).toBe(true);
  }
});
