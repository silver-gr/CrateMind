import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { StatusBadge } from "../src/components/ui/StatusBadge";
import { statusLabel } from "../src/lib/labels";
import { STATUS_VALUES } from "../src/lib/types";

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

describe("status labels", () => {
  test("the six statuses the app offers keep their labels", () => {
    expect([...STATUS_VALUES]).toEqual(["unknown", "testing", "approved", "weapon", "retired", "avoid"]);
    expect(STATUS_VALUES.map(status => statusLabel(status, "dj"))).toEqual(["άγνωστο", "δοκιμή", "εγκεκριμένο", "banger", "αποσυρμένο", "απόφυγε"]);
  });

  test("the two leftover statuses no list offers have no label and no tone of their own", () => {
    expect(statusLabel("needs_review", "dj")).not.toBe("έλεγχος");
    expect(statusLabel("overplayed", "dj")).not.toBe("πολυπαιγμένο");
    const badge = read("components/ui/StatusBadge.tsx");
    const tones = badge.slice(badge.indexOf("const STATUS"), badge.indexOf("};"));
    expect([...tones.matchAll(/^\s+(\w+): \{ tone/gm)].map(match => match[1])).toEqual([...STATUS_VALUES]);
    // A stored one (an import) still shows, in the muted tone of an unknown word.
    const [old, unknown] = [renderToString(<StatusBadge status="overplayed" />), renderToString(<StatusBadge status="unknown" quietUnknown={false} />)];
    expect(old).toContain("overplayed");
    expect(old.match(/class="([^"]*)"/)![1]).toBe(unknown.match(/class="([^"]*)"/)![1]);
  });

  test("the six offered statuses keep their tones", () => {
    const badge = read("components/ui/StatusBadge.tsx");
    for (const line of ['unknown: { tone: "muted" }', 'testing: { tone: "blue" }', 'approved: { tone: "cyan" }', 'weapon: { tone: "chartreuse" }', 'retired: { tone: "muted" }', 'avoid: { tone: "rose" }']) {
      expect(badge).toContain(line);
    }
  });

  test("the Dashboard's «Bangers» says «δοκιμασμένα» on both its tile and its queue, with no «σιγουριά»", () => {
    const page = read("pages/Dashboard.tsx");
    expect(page).not.toContain("υψηλή σιγουριά");
    expect(page).not.toContain("σιγουριά");
    expect(page.match(/hint: "δοκιμασμένα",/g)).toHaveLength(2);
  });
});
