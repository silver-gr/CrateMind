// Settings › «Σύστημα» › «Διαδρομές»: choosing the export folder (desktop app). The backend's checks are tested in
// backend/tests/test_export_folder.py; here the row's words, its states and what the page sends.
import { describe, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { ExportFolderView } from "../src/components/ExportFolderView";
import {
  CHANGE_FOLDER,
  DEFAULT_FOLDER,
  EXPORT_FOLDER_LABEL,
  EXPORT_REPLACES,
  exportFolderAway,
  exportFolderHelp,
  exportFolderMoved,
  OPEN_FOLDER,
  RECORDING_HOLDS,
  type ExportFolder,
} from "../src/lib/exportFolder";
import { matchSettingsSections, SETTINGS_SECTIONS } from "../src/lib/settingsSections";

const repo = fileURLToPath(new URL("../../", import.meta.url));
const read = (path: string) => readFileSync(repo + path, "utf8");

const OWN: ExportFolder = {
  path: "/Users/dj/Library/Application Support/app/datasets/g1/exports",
  default_path: "/Users/dj/Library/Application Support/app/datasets/g1/exports",
  chosen: false,
  available: true,
};
const CHOSEN: ExportFolder = { ...OWN, path: "/Volumes/Gig/Sets", chosen: true };

function render(props: Partial<Parameters<typeof ExportFolderView>[0]> = {}): string {
  return renderToString(
    <ExportFolderView folder={OWN} busy={false} recording={false} error="" note=""
      onOpen={() => {}} onChoose={() => {}} onReset={() => {}} {...props} />,
  ).replace(/<!-- -->/g, "");
}

function button(html: string, label: string): string {
  const found = html.match(new RegExp(`<button[^>]*>${label}</button>`))?.[0];
  if (!found) throw new Error(`no button «${label}»`);
  return found;
}
/** The attribute, not the class names (`disabled:opacity-50` is in every button's classes). */
const DISABLED = ' disabled=""';

describe("the row", () => {
  test("the app's own folder: open and change, no way back to offer, and the promise that nothing moves", () => {
    const html = render();
    expect(html).toContain(EXPORT_FOLDER_LABEL);
    expect(button(html, CHANGE_FOLDER)).not.toContain(DISABLED);
    expect(html).not.toContain(DEFAULT_FOLDER);
    expect(html).toContain("ο φάκελος της εφαρμογής");
    expect(html).toContain("τίποτα δεν μετακινείται ή σβήνεται");
  });

  test("a chosen folder offers the way back", () => {
    const html = render({ folder: CHOSEN });
    expect(html).toContain("ένας φάκελος που διάλεξες");
    expect(button(html, DEFAULT_FOLDER)).not.toContain(DISABLED);
  });

  test("while a set records, or a change is on its way, or before the folder is known, nothing can change it", () => {
    for (const props of [{ recording: true }, { busy: true }, { folder: null }]) {
      const html = render({ ...props, folder: props.folder === null ? null : CHOSEN });
      expect(button(html, CHANGE_FOLDER)).toContain(DISABLED);
      if (props.folder !== null) expect(button(html, DEFAULT_FOLDER)).toContain(DISABLED);
      expect(button(html, OPEN_FOLDER)).not.toContain(DISABLED);
    }
    expect(render({ recording: true })).toContain(RECORDING_HOLDS);
  });

  test("a chosen folder that is away, a refusal and a change are said in words", () => {
    const away = render({ folder: { ...CHOSEN, available: false } });
    expect(away).toContain('role="alert"');
    expect(away).toContain("Ο φάκελος δεν βρέθηκε: /Volumes/Gig/Sets");
    const refused = render({ error: "Αυτός είναι φάκελος μουσικής της συλλογής." });
    expect(refused).toMatch(/role="alert"[^>]*>Αυτός είναι φάκελος μουσικής/);
    const moved = render({ folder: CHOSEN, note: exportFolderMoved(OWN, CHOSEN)! });
    expect(moved).toContain('role="status"');
    expect(moved).toContain(`Ό,τι γράφτηκε ως τώρα έμεινε στο ${OWN.path}.`);
  });
});

describe("the words", () => {
  test("help names what lands there and which folder it is", () => {
    expect(exportFolderHelp(null)).toContain("Εδώ γράφονται οι εξαγωγές (M3U8, CSV, Markdown, JSON, Rekordbox XML) και οι εγγραφές των sets.");
    expect(exportFolderHelp(null)).not.toContain("Τώρα");
    expect(exportFolderAway(OWN)).toBeNull();
    expect(exportFolderAway(CHOSEN)).toBeNull();
    expect(exportFolderMoved(OWN, OWN)).toBeNull();
    expect(exportFolderMoved(OWN, CHOSEN)).toBe(
      `Οι επόμενες εξαγωγές και εγγραφές γράφονται στο /Volumes/Gig/Sets. Ό,τι γράφτηκε ως τώρα έμεινε στο ${OWN.path}.`);
  });

  test("help says that an export replaces its own file of the same name and a recording never replaces one", () => {
    for (const folder of [null, OWN, CHOSEN]) expect(exportFolderHelp(folder)).toContain(EXPORT_REPLACES);
    expect(render({ folder: CHOSEN })).toContain(EXPORT_REPLACES);
    // What the words say, in the code: every export the pages ask for replaces its file, and a recording's file is
    // only ever opened as a new one. A change to either side must change the words.
    for (const page of ["frontend/src/pages/Settings.tsx", "frontend/src/pages/SetBuilder.tsx",
      "frontend/src/components/library/SetSplitColumn.tsx",
      "frontend/src/lib/rekordboxExport.ts"]) {
      expect(read(page)).toContain("overwrite: true");
    }
    expect(read("backend/app/services/recorder.py")).toContain('open(path, "xb")');
  });

  test("the backend's refusal names the way-back button by its label (services/export_folder.py)", () => {
    const backend = read("backend/app/services/export_folder.py");
    expect(backend).toContain(`«${DEFAULT_FOLDER}»`);
    expect(backend).toContain('CONFIG_KEY = "export_dir"');
  });

  test("the Settings search finds it", () => {
    for (const query of ["φάκελος εξαγωγών", "αλλαγή φακέλου", "διαδρομές"]) {
      expect(matchSettingsSections(SETTINGS_SECTIONS, query).map(section => section.id)).toContain("system");
    }
  });
});

describe("what the page sends", () => {
  test("three requests, none of them with a path: the backend opens the dialog itself", () => {
    const api = read("frontend/src/lib/api.ts");
    expect(api).toContain('exportFolder: () => req<ExportFolder>("/export-folder")');
    expect(api).toContain('chooseExportFolder: () => req<ExportFolderChoice>("/export-folder", { method: "POST" })');
    expect(api).toContain('resetExportFolder: () => req<ExportFolder>("/export-folder", { method: "DELETE" })');
    const component = read("frontend/src/components/ExportFolderSettings.tsx");
    expect(component).not.toContain("nativeAction");
    expect(component).not.toContain("pick_export_dir");
    expect(read("backend/app/api/export_folder.py")).toContain('protocol.request("pick_export_dir", {})');
  });

  test("the row stands in «Διαδρομές» on desktop only; the web runner keeps the path read-only", () => {
    const settings = read("frontend/src/pages/Settings.tsx");
    const card = settings.slice(settings.indexOf('<SettingsCard title="Διαδρομές">'));
    expect(card.slice(0, card.indexOf("</SettingsCard>"))).toContain("{isDesktopRuntime() && <ExportFolderSettings onChanged={load} />}");
    expect(card).toContain('<dt className="text-cm-muted">Φάκελος export</dt>');
  });
});
