import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import EnergyDirectionControl, { ENERGY_DIRECTION_TIP } from "../src/components/EnergyDirectionControl";
import { ENERGY_DIRECTIONS, ENERGY_DIRECTION_LABEL, directionField, withDirection, type EnergyDirection } from "../src/lib/energyDirection";
import { RECS_LIMIT } from "../src/lib/paging";
import { recommendationSourceRequest } from "../src/lib/recommendationSource";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("the energy direction's request field", () => {
  test("«Ελεύθερα» sends nothing; the others send their word", () => {
    expect(directionField("free")).toEqual({});
    expect(directionField("hold")).toEqual({ energy_direction: "hold" });
    expect(directionField("up")).toEqual({ energy_direction: "up" });
    expect(directionField("down")).toEqual({ energy_direction: "down" });
  });

  test("on «Ελεύθερα» the next-track and bridge bodies are byte for byte the ones from before the control", () => {
    const next = recommendationSourceRequest({ source: "last", track: { id: 7, title: "t", file_name: "t.mp3" } });
    const bridge = { after_track_id: 7, before_track_id: 8, need_bridge: true, limit: RECS_LIMIT };
    expect(JSON.stringify(withDirection(next, "free"))).toBe(JSON.stringify(next));
    expect(JSON.stringify(withDirection(next, "free"))).toBe(`{"after_track_id":7,"limit":${RECS_LIMIT}}`);
    expect(JSON.stringify(withDirection(bridge, "free"))).toBe(JSON.stringify(bridge));
    expect(JSON.stringify(withDirection(bridge, "free"))).toBe(`{"after_track_id":7,"before_track_id":8,"need_bridge":true,"limit":${RECS_LIMIT}}`);
  });

  test("a new direction replaces the old one and keeps every other field", () => {
    const up = withDirection({ after_track_id: 7, limit: 96 }, "up");
    expect(up).toEqual({ after_track_id: 7, limit: 96, energy_direction: "up" });
    expect(withDirection(up, "down")).toEqual({ after_track_id: 7, limit: 96, energy_direction: "down" });
    expect(JSON.stringify(withDirection(up, "free"))).toBe('{"after_track_id":7,"limit":96}');
  });

  test("the four words are the backend's, in its order", () => {
    const schema = read("../../backend/app/schemas.py");
    expect(schema).toContain(`energy_direction: Literal[${ENERGY_DIRECTIONS.map(d => `"${d}"`).join(", ")}] = "free"`);
  });
});

describe("«Ενέργεια» over the suggestions", () => {
  const html = (value: EnergyDirection) => renderToString(<EnergyDirectionControl value={value} onChange={() => {}} />);
  const buttons = (markup: string) => markup.match(/<button[^>]*>[\s\S]*?<\/button>/g) ?? [];

  test("four choices in Greek, in a named group, lit on the value given", () => {
    const free = html("free");
    expect(free).toContain('aria-label="Κατεύθυνση ενέργειας"');
    expect(buttons(free).map(b => b.replace(/<[^>]*>/g, ""))).toEqual(["Ελεύθερα", "Κράτα", "Ανέβα", "Κατέβα"]);
    expect(buttons(free).map(b => /aria-pressed="true"/.test(b))).toEqual([true, false, false, false]);
    expect(buttons(html("down")).map(b => /aria-pressed="true"/.test(b))).toEqual([false, false, false, true]);
    expect(free).toContain(">Ενέργεια<");
    expect(free).toMatch(/<span[^>]*tabindex="0"[^>]*>Ενέργεια</);  // the explanation opens from the keyboard too
    expect(free).toContain(`data-tip="${ENERGY_DIRECTION_TIP.replace(/"/g, "&quot;")}"`);
    for (const word of ["free", "hold", "up", "down"]) expect(free.replace(/<[^>]*>/g, "")).not.toContain(word);
    expect(Object.keys(ENERGY_DIRECTION_LABEL)).toEqual([...ENERGY_DIRECTIONS]);
  });

  test("the switch hands the page the picked direction", () => {
    const source = read("../src/components/EnergyDirectionControl.tsx");
    expect(source).toContain("<ChoiceSwitch<EnergyDirection> value={value} options={OPTIONS} onChange={onChange}");
    expect(source).not.toMatch(/Sparkles|WandSparkles/);
  });

  test("Set Builder starts on «Ελεύθερα», mounts it in the DJ profile only and sends a direction only there", () => {
    const page = read("../src/pages/SetBuilder.tsx");
    expect(page).toContain('useState<EnergyDirection>("free")');
    expect(page).toContain('{libraryProfile === "dj" && <EnergyDirectionControl className="mt-3" value={direction} onChange={changeDirection} />}');
    expect(page).toContain('(libraryProfile === "dj" ? directionRef.current : "free")');
    // Not a preference: the choice is never stored.
    expect(read("../src/lib/prefs.ts")).not.toMatch(/energyDirection/i);
    // Every body the page builds goes through withDirection: next, bridge, the refill after an add, the re-run.
    expect(page.match(/withDirection\(/g)).toHaveLength(4);
    expect(page.indexOf("<KeyWheelSourceControl")).toBeLessThan(page.indexOf("<EnergyDirectionControl"));
    expect(page.indexOf("<EnergyDirectionControl")).toBeLessThan(page.indexOf("Πρότεινε επόμενο track"));
  });
});
