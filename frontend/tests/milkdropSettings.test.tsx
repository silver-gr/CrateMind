import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToString } from "react-dom/server";
import { MilkdropSettingsView, jobEndText, jobLine, jobShare, type MilkdropSettingsViewProps } from "../src/components/MilkdropSettings";
import type { MilkdropJob } from "../src/lib/projectm";
import { SETTINGS_ANCHORS, matchSettingsSections, SETTINGS_SECTIONS, resolveSettingsTarget } from "../src/lib/settingsSections";

const src = (path: string) => readFileSync(join(import.meta.dir, "../src", path), "utf8");
const noop = () => {};
const base: MilkdropSettingsViewProps = {
  overview: { folder: "/Users/x/Library/Application Support/gr.x3lixi.cratemind.preview/milkdrop", count: 10184, textures: 67, favourites: [], job: null },
  unreadable: null, desktop: true, seconds: 30, fps: 60, resolution: "full",
  onSeconds: noop, onFps: noop, onResolution: noop, onOpenFolder: noop, onDownload: noop, onStop: noop,
};
const render = (part: Partial<MilkdropSettingsViewProps> = {}) => renderToString(<MilkdropSettingsView {...base} {...part} />);
const job = (part: Partial<MilkdropJob>): MilkdropJob => ({
  pack: "cream", state: "running", phase: "download", published: 0, skipped: 0, bytes: 0, expected: 0, message: "", ...part,
});

describe("Settings › «Εμφάνιση» › «MilkDrop»", () => {
  test("the folder, its count, the flash warning, the three downloads and the three settings, in Greek", () => {
    const html = render();
    expect(html).toContain('id="settings-milkdrop"');
    expect(html).toContain("10.184 presets · 67 εικόνες");
    expect(html).toContain("Λήψη των εικόνων");
    expect(html).toContain("υποφάκελο textures");
    expect(html).toContain("gr.x3lixi.cratemind.preview/milkdrop");
    expect(html).toContain("δεν έχουν ελεγχθεί για αναλαμπές");
    expect(html).toContain("φωτοευαισθησία");
    expect(html).toContain("Λήψη των αρχικών presets του MilkDrop");
    expect(html).toContain("Λήψη του Cream of the Crop");
    expect(html).toContain("Κατέβασε ξανά τα πακέτα presets για να εμφανιστούν οι κατηγορίες τους.");
    expect(html).toContain("Αρχεία από άλλο πακέτο που δεν ταιριάζουν κρατούν την κατηγορία που είχαν, αν είχαν κάποια.");
    expect(html).toContain("Χρόνος ανά preset");
    expect(html).toContain("30 δευτερόλεπτα");
    expect(html).toContain("Ρυθμός καρέ");
    expect(html).toContain("60 fps");
    expect(html).toContain("Ανάλυση");
    for (const label of ["Ένα τέταρτο", "Μισή", "Πλήρης"]) expect(html).toContain(label);
  });

  test("«Άνοιγμα φακέλου» only on desktop, with its line", () => {
    expect(render()).toContain("Άνοιγμα φακέλου");
    expect(render()).toContain("Πρόσθεσε αρχεία .milk σε αυτόν τον φάκελο.");
    expect(render({ desktop: false })).not.toContain("Άνοιγμα φακέλου");
    expect(src("components/MilkdropSettings.tsx")).toContain('nativeAction("reveal_path", { milkdrop: true })');
  });

  test("a running download: the backend's line, a bar in the download phase, «Διακοπή», the buttons off", () => {
    const running = render({ overview: { ...base.overview!, job: job({ bytes: 5_000_000, expected: 10_000_000, message: "Λήψη: 4,8 από 9,5 MB" }) } });
    expect(running).toContain("Λήψη: 4,8 από 9,5 MB");
    expect(running).toContain('role="progressbar"');
    expect(running).toContain('aria-valuenow="50"');
    expect(running).toContain("Διακοπή");
    expect(running.match(/data-milkdrop-download="[a-z]+"[^>]*disabled=""|disabled=""[^>]*data-milkdrop-download/g)?.length).toBe(3);
    expect(jobShare(job({ phase: "publish", bytes: 1, expected: 2 }))).toBeNull();
    expect(jobShare(job({ expected: 0 }))).toBeNull();
    expect(jobLine(job({ published: 3, bytes: 1_048_576 }))).toBe("Λήψη του Cream of the Crop: 1 MB, 3 νέα presets");
  });

  test("the end of a download says the backend's line, else the counts", () => {
    expect(src("components/MilkdropSettings.tsx")).toMatch(/if \(was === "running" && next\.job && next\.job\.state !== "running"\) \{\s+announceMilkdropFolder\(\);/);
    expect(jobEndText(job({ state: "failed", message: "Δεν υπάρχει σύνδεση." }))).toBe("Δεν υπάρχει σύνδεση.");
    expect(jobEndText(job({ state: "done", published: 552, skipped: 0, pack: "original" })))
      .toBe("Η λήψη των αρχικών presets του MilkDrop τελείωσε: 552 νέα presets, 0 υπήρχαν ήδη.");
  });

  test("a folder that cannot be read shows the backend's reason", () => {
    const html = render({ overview: null, unreadable: "Ο φάκελος των presets είναι σύνδεσμος." });
    expect(html).toContain("Ο φάκελος των presets είναι σύνδεσμος.");
    expect(html).not.toContain("Λήψη του Cream of the Crop");
  });

  test("its anchor lands in «Εμφάνιση», the search finds it, and Settings mounts it outside the pinned choice groups", () => {
    expect(SETTINGS_ANCHORS.find(anchor => anchor.id === "milkdrop")?.section).toBe("appearance");
    expect(resolveSettingsTarget("milkdrop")).toEqual({ section: "appearance", anchor: "milkdrop" });
    for (const word of ["milkdrop", "projectm", "presets", "οπτικά"]) {
      expect(matchSettingsSections(SETTINGS_SECTIONS, word).map(section => section.id)).toContain("appearance");
    }
    expect(src("pages/Settings.tsx")).toContain("<MilkdropSettings />");
  });
});
