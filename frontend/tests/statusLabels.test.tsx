import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { StatusBadge } from "../src/components/ui/StatusBadge";
import { statusLabel } from "../src/lib/labels";
import { Ban, CheckCircle2, CircleDashed, Crosshair, Headphones, Zzz } from "../src/lib/icons";
import { STATUS_LOOK } from "../src/lib/roleLook";
import { STATUS_MEANING } from "../src/lib/tasteProfile";
import { STATUS_VALUES } from "../src/lib/types";

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

describe("status labels", () => {
  test("the six stored statuses keep their labels", () => {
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

  test("the six stored statuses keep their tones", () => {
    const badge = read("components/ui/StatusBadge.tsx");
    for (const line of ['unknown: { tone: "muted" }', 'testing: { tone: "blue" }', 'approved: { tone: "cyan" }', 'weapon: { tone: "chartreuse" }', 'retired: { tone: "muted" }', 'avoid: { tone: "rose" }']) {
      expect(badge).toContain(line);
    }
  });

  test("status glyphs distinguish listening, approval, a banger and avoidance while older values keep their look", () => {
    expect(STATUS_LOOK).toEqual({
      unknown: { tone: "muted", icon: CircleDashed },
      testing: { tone: "blue", icon: Headphones },
      approved: { tone: "cyan", icon: CheckCircle2 },
      weapon: { tone: "chartreuse", icon: Crosshair },
      retired: { tone: "muted", icon: Zzz },
      avoid: { tone: "rose", icon: Ban },
    });
    expect(STATUS_MEANING.unknown).toBe("Δεν το έχεις κρίνει ακόμη.");
    expect(STATUS_MEANING.retired).toBe("Δούλεψε κάποτε, το ξεκουράζεις για τώρα.");
    expect(renderToString(<StatusBadge status="retired" />)).toContain("αποσυρμένο");
    expect(renderToString(<StatusBadge status="unknown" quietUnknown={false} />)).toContain("άγνωστο");
  });

});
