import { describe, expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import { StatusBadge } from "../src/components/ui/StatusBadge";
import { statusLabel } from "../src/lib/labels";
import { Ban, CheckCircle2, CircleDashed, Crosshair, Headphones, Zzz } from "../src/lib/icons";
import { STATUS_LOOK } from "../src/lib/roleLook";
import { STATUS_MEANING } from "../src/lib/tasteProfile";
import { STATUS_VALUES } from "../src/lib/types";
import { getPref, setPref } from "../src/lib/prefs";

describe("status labels", () => {
  test("the six stored statuses keep their labels", () => {
    expect([...STATUS_VALUES]).toEqual(["unknown", "testing", "approved", "weapon", "retired", "avoid"]);
    expect(STATUS_VALUES.map(status => statusLabel(status, "dj"))).toEqual(["άγνωστο", "δοκιμή", "εγκεκριμένο", "banger", "αποσυρμένο", "απόφυγε"]);
  });

  test("Therapy's approved and legacy weapon pills fit a short Greek label and expose the full label", () => {
    const previous = getPref("libraryProfile");
    try {
      setPref("libraryProfile", "therapy");
      for (const status of ["approved", "weapon"]) {
        const pill = renderToString(<StatusBadge status={status} solid />);
        expect(pill).toContain('title="Εγκεκριμένο"');
        expect(pill).toContain('aria-hidden="true">Έγκριση</span>');
        expect(pill).toContain('class="sr-only">Εγκεκριμένο</span>');
        expect(renderToString(<StatusBadge status={status} />)).toContain("Εγκεκριμένο");
      }
    } finally { setPref("libraryProfile", previous); }
  });

  test("unrecognized stored statuses use the Greek unknown badge for each profile", () => {
    for (const profile of ["dj", "therapy"] as const) {
      const unknown = renderToString(<StatusBadge status="unknown" profile={profile} quietUnknown={false} />);
      expect(unknown).toContain(statusLabel("unknown", profile));
      for (const status of ["needs_review", "overplayed", "candidate"]) {
        expect(renderToString(<StatusBadge status={status} profile={profile} />)).toBe(unknown);
      }
    }
  });

  test("all six stored statuses use their shared tones and their profile's full label", () => {
    for (const status of STATUS_VALUES) {
      for (const profile of ["dj", "therapy"] as const) {
        const outline = renderToString(<StatusBadge status={status} profile={profile} quietUnknown={false} />);
        expect(outline).toContain(`>${statusLabel(status, profile)}<`);
      }
      const pill = renderToString(<StatusBadge status={status} profile="dj" quietUnknown={false} solid />);
      expect(pill).toContain(`bg-cm-${STATUS_LOOK[status].tone}`);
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
