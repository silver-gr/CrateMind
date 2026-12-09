import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { DEFAULT_PREFS, moveOldDefaultBackground } from "../src/lib/prefs";
import { BACKGROUND_OPTIONS, QUIET_BACKGROUNDS } from "../src/components/backgrounds/backgrounds";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const KEY = "cratemind:prefs:v1";

function storage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return { values, getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
}
const background = (store: ReturnType<typeof storage>) => JSON.parse(store.getItem(KEY) ?? "{}").background;

describe("Quiet Void, the still CSS background, is the default", () => {
  test("for anyone who has not chosen one, and the shell and the picker fall back to it", () => {
    expect(DEFAULT_PREFS.background).toBe("quiet");
    expect(read("../src/components/layout/SoftAuroraBackground.tsx")).toContain("isBackgroundId(selected) ? selected : DEFAULT_PREFS.background");
    expect(read("../src/components/backgrounds/BackgroundPicker.tsx")).toContain("isBackgroundId(background) ? background : DEFAULT_PREFS.background");
  });

  test("it is the first choice in the picker, with its drift twin right after it", () => {
    expect(BACKGROUND_OPTIONS.slice(0, 2).map(option => option.value)).toEqual(["quiet", "quiet-drift"]);
    expect([...QUIET_BACKGROUNDS]).toEqual(["quiet", "quiet-drift"]);
  });

  test("the default mounts no renderer: no canvas, no WebGL import in the main bundle, every renderer lazy", () => {
    const shell = read("../src/components/layout/SoftAuroraBackground.tsx");
    expect(shell).not.toMatch(/^import \w+ from "\.\.\/(backgrounds\/(?!grain)\w+|SoftAurora)";/m);
    expect(shell).toContain('const Grainient = lazy(() => import("../backgrounds/Grainient"));');
    expect(shell).toContain('const SoftAurora = lazy(() => import("../SoftAurora"));');
    expect(shell).toContain('const Balatro = lazy(() => import("../backgrounds/Balatro"));');
    // Quiet Void is drawn before the reduced-motion and hidden-page fallbacks are even considered.
    // (Paused too while «Οπτικά» covers the window.)
    expect(shell).toContain('{isQuiet(background) ? <QuietBackground drift={background === "quiet-drift" && !reduce} paused={!visible || covered} />');
    expect(shell).toMatch(/default: return <Grainient colors=\{\["#090a20", "#4a1fb5", "#00d8f0", "#e6fcb8"\]\}/);
    expect(shell).toMatch(/case "balatro": return <Balatro /);
  });

  test("drift is one slow transform that reduced motion and a hidden page hold still; the grain never moves", () => {
    const css = read("../src/components/backgrounds/Backgrounds.css");
    expect(css).toContain(".cm-background-quiet[data-drift] .cm-background-quiet-wash { animation: cm-quiet-drift 150s ease-in-out infinite alternate;");
    expect(css).toContain(".cm-background-quiet[data-paused] .cm-background-quiet-wash { animation-play-state: paused; }");
    expect(css).toContain("@media (prefers-reduced-motion: reduce) { .cm-background-quiet-wash { animation: none !important; } }");
    expect(css).toContain(":root[data-reduce-motion] .cm-background-quiet-wash { animation: none !important; }");
    expect(css.match(/\.cm-background-quiet-grain \{[^}]*\}/)?.[0]).not.toContain("animation");
    // Both themes have their own washes.
    expect(read("../src/index.css").split("--cm-aurora-static:").length - 1).toBe(2);
  });

  test("a stored earlier default, saved with every other preference, becomes the new default once", () => {
    for (const old of ["soft-aurora", "balatro", "grainient-neon"]) {
      const store = storage({ [KEY]: JSON.stringify({ background: old, density: "compact" }) });
      moveOldDefaultBackground(store);
      expect(background(store)).toBe("quiet");
      expect(JSON.parse(store.getItem(KEY)!).density).toBe("compact");
      // Picked again afterwards, it stays.
      store.setItem(KEY, JSON.stringify({ background: old }));
      moveOldDefaultBackground(store);
      expect(background(store)).toBe(old);
    }
  });

  test("an install that already made the earlier moves moves on from Neon Aurora once", () => {
    const store = storage({ "cratemind:background-balatro": "1", "cratemind:background-grainient-neon": "1", [KEY]: JSON.stringify({ background: "grainient-neon" }) });
    moveOldDefaultBackground(store);
    expect(background(store)).toBe("quiet");
    // A Balatro picked after its own move was a choice: it stays.
    const chosen = storage({ "cratemind:background-balatro": "1", "cratemind:background-grainient-neon": "1", [KEY]: JSON.stringify({ background: "balatro" }) });
    moveOldDefaultBackground(chosen);
    expect(background(chosen)).toBe("balatro");
  });

  test("any other stored background is kept, and nothing is written for a fresh install", () => {
    for (const id of ["threads", "iridescence-violet", "grainient-aurora", "heatwave", "quiet-drift"]) {
      const store = storage({ [KEY]: JSON.stringify({ background: id }) });
      moveOldDefaultBackground(store);
      expect(background(store)).toBe(id);
    }
    const fresh = storage();
    moveOldDefaultBackground(fresh);
    expect(fresh.getItem(KEY)).toBeNull();
    const broken = storage({ [KEY]: "{not json" });
    moveOldDefaultBackground(broken);
    expect(broken.getItem(KEY)).toBe("{not json");
  });

  test("main.tsx moves it right after the preferences load, before anything reads them", () => {
    const main = read("../src/main.tsx");
    const load = main.indexOf("await loadPreferences();");
    const move = main.indexOf("moveOldDefaultBackground(preferenceStorage);");
    expect(load).toBeGreaterThan(-1);
    expect(move).toBeGreaterThan(load);
    expect(move).toBeLessThan(main.indexOf("getPref(", load));
  });
});
