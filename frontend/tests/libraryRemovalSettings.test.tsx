import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { LibraryRemovalSettingsView, MISSING_LABEL, NO_MISSING, REMOVAL_TITLE, REMOVE_BUTTON, SHOW_MISSING } from "../src/components/LibraryRemovalSettingsView";
import { SETTINGS_ANCHORS, SETTINGS_SECTIONS, anchorDomId, matchSettingsAnchor, matchSettingsSections, resolveSettingsTarget } from "../src/lib/settingsSections";

const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

function render(props: Partial<Parameters<typeof LibraryRemovalSettingsView>[0]> = {}): string {
  return renderToString(
    <MemoryRouter>
      <LibraryRemovalSettingsView missing={12} onRemove={() => {}} {...props} />
    </MemoryRouter>,
  ).replace(/<!-- -->/g, "");
}

describe("Settings › Βιβλιοθήκη › «Αφαίρεση από τη βιβλιοθήκη»", () => {
  test("the card says that files are never touched and names the count before any button", () => {
    const html = render();
    expect(html).toContain(REMOVAL_TITLE);
    expect(html).toContain("Τα αρχεία ήχου δεν σβήνονται, δεν μετακινούνται και δεν αλλάζουν ποτέ");
    expect(html).toContain("αντίγραφο ασφαλείας");
    expect(html).toContain(MISSING_LABEL);
    expect(html).toContain("12 κομμάτια");
    expect(html).toContain(REMOVE_BUTTON);
    expect(html).toContain(`href="/library?q=missing"`);
    expect(html).toContain(SHOW_MISSING);
    expect(html).toContain(`id="${anchorDomId("removal")}"`);
    expect(html).not.toContain('role="status"');
  });

  test("with nothing missing there is no button", () => {
    const html = render({ missing: 0 });
    expect(html).toContain(NO_MISSING);
    expect(html).not.toContain(REMOVE_BUTTON);
    expect(html).not.toContain(SHOW_MISSING);
  });

  test("while the count loads, or when it cannot be read, no number and no button are shown", () => {
    const loading = render({ missing: null });
    expect(loading).toContain("Μέτρηση…");
    expect(loading).not.toContain(REMOVE_BUTTON);
    expect(loading).not.toContain(NO_MISSING);
    const failed = render({ missing: null, loadError: "Σφάλμα της υπηρεσίας" });
    expect(failed).toContain('role="alert"');
    expect(failed).toContain("Σφάλμα της υπηρεσίας");
    expect(failed).not.toContain(REMOVE_BUTTON);
    expect(failed).not.toContain(NO_MISSING);
  });

  test("a count on its way disables the button; the last removal shows its count and the backup's place", () => {
    expect(render({ busy: true })).toMatch(/<button[^>]*disabled=""[^>]*>.*Αφαίρεση…/s);
    const done = render({ missing: 0, last: { removed: 12, backup: "/data/backups/cratemind-20261201" } });
    expect(done).toContain('role="status"');
    expect(done).toContain("Αφαιρέθηκαν 12 κομμάτια από τη βιβλιοθήκη. Αντίγραφο ασφαλείας πριν από την αφαίρεση: /data/backups/cratemind-20261201");
  });

  test("the group is an anchor of «Βιβλιοθήκη» and the Settings search finds it", () => {
    expect(SETTINGS_ANCHORS.find(anchor => anchor.id === "removal")).toEqual({ id: "removal", section: "library", label: REMOVAL_TITLE });
    expect(resolveSettingsTarget("removal")).toEqual({ section: "library", anchor: "removal" });
    for (const query of ["αφαίρεση", "λείπουν"]) expect(matchSettingsSections(SETTINGS_SECTIONS, query).map(hit => hit.id)).toContain("library");
    expect(matchSettingsAnchor("library", "αφαιρεση βιβλιοθηκη")?.id).toBe("removal");
    expect(source("pages/Settings.tsx")).toContain("<LibraryRemovalSettings />");
  });

  test("a switched-off folder's row offers its tracks, and only then", () => {
    const folders = source("components/DesktopLibrarySettings.tsx");
    expect(folders).toContain("const held = root.enabled ? 0 : heldTracks[root.root_key] ?? 0;");
    expect(folders).toContain("{held > 0 && <Button");
    expect(folders).toContain('removal.request({ scope: "folder", root_key: root.root_key, path: root.logical_prefix })');
    expect(folders).toContain("Αφαίρεση κομματιών…");
    expect(folders).toContain("του μένουν στη βιβλιοθήκη και δεν παίζουν.");
  });

  test("Duplicates offers the same removal for a copy's record, on its row and after a resolve", () => {
    const page = source("pages/Duplicates.tsx");
    expect(page).toContain("const removal = useLibraryRemoval(load);");
    expect(page).toContain("onClick={() => removeCopy(t)}");
    expect(page).toContain("Η ομάδα σημειώθηκε ως λυμένη");
    expect(page).toContain('label: others.length === 1 ? "Αφαίρεσή της…" : "Αφαίρεσή τους…"');
    expect(page).toContain("λείπει το αρχείο");
    expect(page).toContain("ποτέ το αρχείο του");
  });
});
