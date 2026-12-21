import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import {
  canAccessRoute,
  DJ_HIDDEN_ROUTES,
  filterRoutes,
  THERAPY_HIDDEN_ROUTES,
  visibleNavGroups,
} from "../src/lib/capabilities";
import { NAV } from "../src/components/CommandPalette";
import { ProfileChooser } from "../src/components/ProfileChooser";
import { libraryPlaceholder, libraryPresets, quickPresets, toolsHeading } from "../src/lib/profileCopy";
import { hasOlderInstallKeys, resolveProfilePrefs } from "../src/lib/prefs";

const desktop = { identity: false, analysis: false, artist_enrichment: false, backup_import: true, complete_backup: false };
const python = { ...desktop, identity: true, analysis: true, artist_enrichment: true, backup_import: false, complete_backup: true };
const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

describe("therapy route policy", () => {
  test("therapy hides the DJ-only routes and their subpaths, keeps the rest", () => {
    expect(THERAPY_HIDDEN_ROUTES).toEqual(["/flow", "/key-harmony", "/collection-gaps", "/phrase-finder", "/prep", "/dj-stats"]);
    for (const route of THERAPY_HIDDEN_ROUTES) {
      expect(canAccessRoute(python, route, "therapy")).toBe(false);
      expect(canAccessRoute(python, `${route}/x?y=1`, "therapy")).toBe(false);
      expect(canAccessRoute(python, route, "dj")).toBe(true);
      expect(canAccessRoute(python, route)).toBe(true);
    }
    const kept = NAV.map(n => n.to).filter(to => !THERAPY_HIDDEN_ROUTES.includes(to));
    for (const route of [...kept, "/settings", "/tag", "/tag-cloud"]) {
      expect(canAccessRoute(python, route, "therapy")).toBe(true);
    }
  });

  test("the DJ profile hides the tag cloud page (it is the Library «Ετικέτες» drawer there); therapy keeps it", () => {
    expect(DJ_HIDDEN_ROUTES).toEqual(["/tag-cloud"]);
    expect(canAccessRoute(python, "/tag-cloud", "dj")).toBe(false);
    expect(canAccessRoute(python, "/tag-cloud")).toBe(false);
    expect(canAccessRoute(python, "/tag-cloud", "therapy")).toBe(true);
  });

  test("identity routes stay capability-gated in both profiles, «Πηγές» opens in both", () => {
    for (const profile of ["dj", "therapy"] as const) {
      expect(canAccessRoute(desktop, "/unified", profile)).toBe(false);
      expect(canAccessRoute(python, "/unified", profile)).toBe(true);
      expect(canAccessRoute(desktop, "/where", profile)).toBe(false);
      expect(canAccessRoute(python, "/where", profile)).toBe(true);
      expect(canAccessRoute(desktop, "/collections", profile)).toBe(true);
    }
  });

  test("filterRoutes drops exactly the hidden NAV entries in therapy", () => {
    const dj = filterRoutes(NAV, python, "dj");
    expect(NAV.filter(n => !dj.includes(n)).map(n => n.to)).toEqual(["/tag-cloud"]);
    const therapy = filterRoutes(NAV, python, "therapy");
    expect(NAV.filter(n => !therapy.includes(n)).map(n => n.to)).toEqual(["/prep", "/key-harmony", "/collection-gaps", "/phrase-finder", "/dj-stats"]);
  });

  test("visibleNavGroups filters items and sub-items and drops empty groups in order", () => {
    const groups = [
      { heading: "a", items: [{ to: "/library", subItems: [{ to: "/crates" }, { to: "/flow" }] }, { to: "/flow" }] },
      { heading: "b", items: [{ to: "/key-harmony" }, { to: "/phrase-finder" }] },
      { heading: "c", items: [{ to: "/settings" }] },
    ];
    expect(visibleNavGroups(groups, python, "dj")).toEqual(groups);
    expect(visibleNavGroups(groups, python, "therapy")).toEqual([
      { heading: "a", items: [{ to: "/library", subItems: [{ to: "/crates" }] }] },
      { heading: "c", items: [{ to: "/settings" }] },
    ]);
  });
});

describe("profile prefs", () => {
  test("fresh installs show the chooser, existing installs stay DJ", () => {
    expect(resolveProfilePrefs(null)).toEqual({ libraryProfile: "dj", profileChosen: false });
    expect(resolveProfilePrefs({})).toEqual({ libraryProfile: "dj", profileChosen: false });
    expect(resolveProfilePrefs({ density: "compact" })).toEqual({ libraryProfile: "dj", profileChosen: true });
    expect(resolveProfilePrefs({ libraryProfile: "therapy", profileChosen: true }))
      .toEqual({ libraryProfile: "therapy", profileChosen: true });
  });

  test("an install with only a table preference counts as existing", () => {
    // The sidebar theme toggle works while the chooser is up, so a theme alone is no sign of an older install.
    expect(hasOlderInstallKeys(key => (key === "cratemind-theme" ? "dark" : null))).toBe(false);
    expect(hasOlderInstallKeys(key => (key === "cratemind:table:full:v2" ? "{}" : null))).toBe(true);
    expect(hasOlderInstallKeys(() => null)).toBe(false);
    expect(resolveProfilePrefs(null, true)).toEqual({ libraryProfile: "dj", profileChosen: true });
    expect(resolveProfilePrefs(null, false)).toEqual({ libraryProfile: "dj", profileChosen: false });
  });
});

describe("profile wiring", () => {
  test("Sidebar, App and CommandPalette filter routes with the profile", () => {
    expect(source("components/layout/Sidebar.tsx")).toContain("visibleNavGroups(");
    expect(source("app/App.tsx")).toMatch(/canAccessRoute\([^)]*,[^)]*,\s*profile\)/);
    expect(source("components/CommandPalette.tsx")).toMatch(/filterRoutes\([^)]*,\s*profile\)/);
  });

  test("the command palette names the map like the sidebar and the page", () => {
    expect(source("components/CommandPalette.tsx")).toContain('item.to === "/energy-maps" ? { ...item, label: energyMapTitle(profile) } : item');
  });
});

describe("profile copy", () => {
  test("therapy copy has no DJ syntax", () => {
    expect(libraryPlaceholder("therapy")).toBe("Αναζήτηση τίτλου, καλλιτέχνη ή σκοπού — π.χ. χαλάρωση Χατζιδάκις");
    expect(quickPresets("therapy")).toEqual([
      { q: "status:approved,weapon", label: "Εγκεκριμένα" },
      { q: "untagged", label: "Χωρίς χαρακτηρισμό" },
      { q: "never_played", label: "Δεν παίχτηκαν ακόμη" },
      { q: "not_recent:30", label: "Χωρίς play 30η" },
    ]);
    for (const p of quickPresets("therapy")) expect(p.q).not.toMatch(/weapons|role:bridge/);
    expect(quickPresets("dj")).toEqual([
      { q: "weapons", label: "Bangers" },
      { q: "approved", label: "Εγκεκριμένα" },
      { q: "untagged", label: "Χωρίς χαρακτηρισμό" },
      { q: "role:bridge", label: "Γέφυρες" },
    ]);
    expect(toolsHeading("dj")).toBe("Εργαλεία DJ");
    expect(toolsHeading("therapy")).toBe("Εργαλεία");
  });

  test("therapy Library presets have no DJ queries and no flagship", () => {
    expect(libraryPresets("therapy")).toEqual([
      { label: "Όλα", q: "" },
      { label: "Χωρίς χαρακτηρισμό", q: "untagged" },
      { label: "Εγκεκριμένα", q: "status:approved,weapon" },
      { label: "Χωρίς play 30η", q: "not_recent:30" },
      { label: "Δεν παίχτηκαν ακόμη", q: "never_played" },
    ]);
    const dj = libraryPresets("dj");
    expect(dj).toEqual([
      { label: "Όλα", q: "" },
      { label: "Χωρίς χαρακτηρισμό", q: "untagged" },
      { label: "Εγκεκριμένα", q: "approved" },
      { label: "Bangers", q: "weapons" },
      { label: "Γέφυρα", q: "role:bridge" },
      { label: "Κορύφωση", q: "energy:9+ OR role:peak" },
      { label: "Ρίσκο", q: "risky" },
      { label: "Πρωινά", q: "darkness:0-2 melody:7+" },
      { label: "Νυχτερινά", q: "darkness:5-8" },
      { label: "Βαθιά νύχτα", q: "darkness:9+" },
      { label: "Για άνοιγμα", q: "role:opener" },
      { label: "Για κλείσιμο", q: "role:closer" },
      { label: "Χωρίς play 30η", q: "not_recent:30" },
      { label: "Ξεχασμένα εγκεκριμένα", q: "status:approved not_recent:90" },
      { label: "Ξεχασμένα διαμάντια", q: "status:approved,weapon not_recent:90 -missing" },
      { label: "Παίζονται συχνά", q: "played_recently:90 plays:3+ sort:-plays" },
      { label: "Αποσυρμένα για ξανά", q: "status:retired not_recent:180" },
      { label: "Δεν παίχτηκαν ποτέ", q: "never_played" },
      { label: "Bangers για γέφυρα κορύφωσης", q: "status:approved darkness:7+ energy:7+ bpm:150-160 role:bridge not_recent:30", flagship: true },
    ]);
    // No preset reads a field the editors no longer ask for.
    expect(dj.map(p => p.q).join(" ")).not.toMatch(/tolerance|dramatic|weirdness|confidence|intensity|break:/);
    expect(libraryPlaceholder("dj")).toBe("Αναζήτηση — π.χ. energy:7-10 darkness:5-8 role:bridge bpm:148-155 status:approved");
    expect(dj.filter(p => p.flagship).map(p => p.label)).toEqual(["Bangers για γέφυρα κορύφωσης"]);
    expect(source("pages/Library.tsx")).toContain("libraryPresets().map(");
    expect(source("pages/Library.tsx")).not.toContain("const PRESETS");
  });

  test("the first-launch chooser asks informally and offers both profiles", () => {
    const html = renderToString(<ProfileChooser />);
    expect(html).toContain("Πώς θα χρησιμοποιήσεις το CrateMind;");
    expect(html).toContain("DJ");
    expect(html).toContain("Μουσικοθεραπεία");
  });
});
