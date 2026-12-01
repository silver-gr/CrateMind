import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToString } from "react-dom/server";
import { BackupListView } from "../src/components/BackupList";
import {
  BACKUP_ORIGINS,
  JSON_EXPORT_LABEL,
  KEPT_NOTE,
  LIST_EMPTY,
  PIN_UNREADABLE,
  RESTARTING,
  RESTART_BY_HAND,
  backupDate,
  backupFacts,
  backupSize,
  jsonExportHelp,
  outcomeText,
  pendingLine,
  restoreConfirm,
  type BackupBundle,
  type BackupsOverview,
  type RestoreOutcome,
} from "../src/lib/backups";

const ROOT = join(import.meta.dir, "..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const ATHENS = "Europe/Athens";

function bundle(patch: Partial<BackupBundle> = {}): BackupBundle {
  return {
    name: "cratemind-20261130T071200000000Z", created_at: "2026-11-30T07:12:00+00:00", origin: "launch",
    size: 190_840_832, tracks: 4526, identity: true, kept: false, ...patch,
  };
}

function overview(patch: Partial<BackupsOverview> = {}): BackupsOverview {
  return {
    backups: [
      bundle({ name: "cratemind-20261201T101500000000Z", created_at: "2026-12-01T10:15:00+00:00", origin: "pre_restore", kept: true }),
      bundle(),
      bundle({ name: "cratemind-20261129T060000000000Z", created_at: "2026-11-29T06:00:00+00:00", origin: null, tracks: null }),
    ],
    folder: "/data/backups", identity: true, pending: null, outcome: null, pin_unreadable: false, ...patch,
  };
}

function render(data: BackupsOverview, restart: "automatic" | "manual" | null = null): string {
  return renderToString(<BackupListView overview={data} restart={restart} onAsk={() => {}} onReveal={() => {}} />)
    .replace(/<!-- -->/g, "");
}

const count = (html: string, text: string) => html.split(text).length - 1;

describe("the words of a backup", () => {
  test("date, size and facts read in Greek, and an unknown fact is left out", () => {
    expect(backupDate("2026-11-30T07:12:00+00:00", ATHENS)).toBe("30 Νοεμβρίου 2026, 09:12");
    expect(backupDate("not a date")).toBe("not a date");
    expect(backupSize(190_840_832)).toBe("182 MB");
    expect(backupSize(1_503_238_553)).toBe("1,4 GB");
    expect(backupSize(655_360)).toBe("640 KB");
    expect(backupFacts(bundle())).toBe("Στο άνοιγμα της εφαρμογής · 4.526 κομμάτια · 182 MB");
    expect(backupFacts(bundle({ origin: "upgrade", tracks: 1 }))).toBe("Πριν από αναβάθμιση · 1 κομμάτι · 182 MB");
    expect(backupFacts(bundle({ origin: null, tracks: null }))).toBe("182 MB");
    // A cause this build has no words for (a newer backend) says nothing rather than its key.
    expect(backupFacts(bundle({ origin: "something" as never }))).toBe("4.526 κομμάτια · 182 MB");
  });

  test("every cause the backend writes has Greek, and the other way round", () => {
    const source = read("../backend/app/services/restore.py");
    const tuple = /^ORIGINS = \(([^)]*)\)/m.exec(source);
    expect(tuple).not.toBeNull();
    const backend = [...tuple![1].matchAll(/"([a-z_]+)"/g)].map(match => match[1]);
    expect(backend.length).toBeGreaterThan(0);
    expect([...BACKUP_ORIGINS].sort()).toEqual([...backend].sort());
    for (const origin of BACKUP_ORIGINS) expect(backupFacts(bundle({ origin }))).toMatch(/^[Α-ΩΆ-Ώ]/);
  });
});

describe("«Επαναφορά…»: the dialog says what happens and what this bundle holds", () => {
  test("names the moment, the loss and the copy of today", () => {
    const text = restoreConfirm(bundle(), true);
    const when = backupDate(bundle().created_at);
    expect(text.paragraphs[0]).toBe(
      `Η βιβλιοθήκη γυρίζει όπως ήταν στις ${when}· ό,τι άλλαξες μετά χάνεται από τη βιβλιοθήκη, αλλά πρώτα κρατιέται νέο αντίγραφο της σημερινής.`,
    );
    const all = text.paragraphs.join(" ");
    for (const word of ["cues", "downbeats", "beatgrids", "sets", "crates", "ιστορικό"]) expect(all).toContain(word);
    // Exact: the «Καθαρά ονόματα» switch is a row of the catalog (names_switch.py), so it goes back with the bundle.
    expect(all).toContain("Δεν αλλάζουν: τα αρχεία μουσικής, οι φάκελοι μουσικής, οι εξαγωγές, οι εγγραφές σου και οι ρυθμίσεις "
      + "(εκτός από τον διακόπτη «Καθαρά ονόματα», που γυρίζει μαζί με τη βιβλιοθήκη).");
    expect(read("../backend/app/services/names_switch.py")).toContain('KIND = "setting"');
    // The kept copy's protection has an end, and the dialog names it as the list's note does.
    expect(all).toContain("να κρατιούνται, μέχρι την επόμενη επαναφορά:");
    expect(all).toContain("το CrateMind κλείνει και ανοίγει ξανά");
    expect(text.button).toBe("Επαναφορά και επανεκκίνηση");
  });

  test("the pair: the identity library is named only when the bundle holds it", () => {
    const withIdentity = restoreConfirm(bundle({ identity: true }), true);
    expect(withIdentity.paragraphs[1]).toContain("οι συλλογές με τους συνδέσμους πηγών");
    expect(withIdentity.warning).toBeNull();
    const without = restoreConfirm(bundle({ identity: false }), false);
    expect(without.paragraphs.join(" ")).not.toContain("συλλογές");
    expect(without.warning).toBeNull();
    // A bundle from before the library had one: the restored library will not have it, and the dialog says so.
    const older = restoreConfirm(bundle({ identity: false }), true);
    expect(older.warning).toContain("Μετά την επαναφορά δεν θα υπάρχουν");
    expect(older.warning).toContain("μένουν στο αντίγραφο της σημερινής βιβλιοθήκης");
  });
});

describe("what the next start says", () => {
  const base: RestoreOutcome = {
    ok: true, at: "2026-12-01T10:16:00+00:00", bundle: "cratemind-20261130T071200000000Z",
    bundle_created_at: "2026-11-30T07:12:00+00:00", kept: "cratemind-20261201T101500000000Z", reason: null, left: [], old_folder: null,
  };

  test("a restore that was made names both moments", () => {
    const text = outcomeText(base, overview().backups);
    expect(text.ok).toBe(true);
    expect(text.title).toBe(`Η βιβλιοθήκη γύρισε όπως ήταν στις ${backupDate(base.bundle_created_at)}`);
    expect(text.description).toContain(`στο αντίγραφο με ημερομηνία ${backupDate("2026-12-01T10:15:00+00:00")}`);
    expect(text.description).not.toContain("Δεν μεταφέρθηκαν");
  });

  test("files that stayed behind are named with their folder", () => {
    const text = outcomeText({ ...base, left: ["exports"], old_folder: "/data/datasets/abc" }, overview().backups);
    expect(text.description).toContain("Δεν μεταφέρθηκαν και έμειναν στον φάκελο /data/datasets/abc: exports.");
    // The tidying stopped before it could say which: the folder is still named.
    const unknown = outcomeText({ ...base, left: [], old_folder: "/data/datasets/abc" }, overview().backups);
    expect(unknown.ok).toBe(true);
    expect(unknown.description).toContain("μπορεί να έμειναν στον φάκελο /data/datasets/abc.");
  });

  test("a restore that was not made gives the backend's reason and says the library is as it was", () => {
    const text = outcomeText({ ...base, ok: false, reason: "Το αντίγραφο αυτό είναι κατεστραμμένο ή ελλιπές και δεν μπορεί να επαναφερθεί." }, []);
    expect(text.ok).toBe(false);
    expect(text.title).toBe("Η επαναφορά δεν έγινε");
    expect(text.description).toBe("Το αντίγραφο αυτό είναι κατεστραμμένο ή ελλιπές και δεν μπορεί να επαναφερθεί. Η βιβλιοθήκη σου έμεινε όπως ήταν.");
    expect(outcomeText({ ...base, ok: false, reason: null }, []).description).toContain("Η βιβλιοθήκη σου έμεινε όπως ήταν.");
  });
});

describe("Settings › «Σύστημα» › «Αντίγραφα ασφαλείας»", () => {
  test("one row per bundle, newest first, each with «Επαναφορά…» and no internal key", () => {
    const html = render(overview());
    const dates = overview().backups.map(item => backupDate(item.created_at));
    expect(dates.map(date => html.indexOf(date)).every((at, index, all) => at > 0 && (index === 0 || at > all[index - 1]))).toBe(true);
    expect(count(html, "Επαναφορά…")).toBe(3 + 1);  // three buttons and the help line's «Επαναφορά…»
    expect(count(html, "Άνοιγμα φακέλου")).toBe(1);
    expect(count(html, KEPT_NOTE)).toBe(1);
    expect(html).toContain("Πριν από επαναφορά · 4.526 κομμάτια · 182 MB");
    for (const key of ["pre_restore", "launch", "cratemind-2026"]) expect(html).not.toContain(key);
    expect(html).not.toContain('disabled=""');
    expect(html).not.toContain('role="status"');
  });

  test("no bundle yet: the row says when the first one is made and offers nothing", () => {
    const html = render(overview({ backups: [] }));
    expect(html).toContain(LIST_EMPTY);
    expect(html).not.toContain("Επαναφορά…");
    expect(html).not.toContain("Άνοιγμα φακέλου");
  });

  test("a damaged pin file is said, since no old copy is deleted while it stands", () => {
    expect(render(overview())).not.toContain(PIN_UNREADABLE);
    const html = render(overview({ pin_unreadable: true }));
    expect(html).toContain(PIN_UNREADABLE);
    expect(html).toContain('role="alert"');
  });

  test("while a restore waits or the app restarts, no second one can be asked for", () => {
    const pending = { bundle: "cratemind-20261130T071200000000Z", bundle_created_at: "2026-11-30T07:12:00+00:00", requested_at: null, kept: null };
    const waiting = render(overview({ pending }));
    expect(waiting).toContain(pendingLine(pending));
    expect(waiting).toContain(RESTART_BY_HAND);
    expect(count(waiting, "disabled=\"\"")).toBe(3);
    expect(count(waiting, "Περιμένει ήδη μια επαναφορά.")).toBe(3);

    const restarting = render(overview(), "automatic");
    expect(restarting).toContain(RESTARTING);
    expect(count(restarting, "disabled=\"\"")).toBe(3);
    // The shell did not restart the app: the user is told to do it.
    expect(render(overview(), "manual")).toContain(RESTART_BY_HAND);
  });
});

describe("the JSON export is named for what it is", () => {
  test("its name and help say it is no full backup and where the real ones are", () => {
    expect(JSON_EXPORT_LABEL).toBe("Εξαγωγή metadata (JSON)");
    for (const desktop of [true, false]) {
      const help = jsonExportHelp(desktop);
      expect(help).toContain("Δεν έχει cues, downbeats, beatgrids ή crates, άρα δεν είναι πλήρες αντίγραφο ασφαλείας.");
      expect(help).toContain("«.bundles»");
    }
    expect(jsonExportHelp(true)).toContain("από εκεί γίνεται η επαναφορά");
    expect(jsonExportHelp(false)).toContain("από την εφαρμογή desktop");
  });

  test("no screen calls the JSON a backup any more", () => {
    const settings = read("src/pages/Settings.tsx");
    expect(settings).not.toContain("Πλήρες backup");
    expect(settings).not.toContain("Το backup γράφτηκε");
    expect(settings).toContain("<SettingRow label={JSON_EXPORT_LABEL} help={jsonExportHelp(isDesktopRuntime())}>");
    expect(read("src/lib/menus/setMenu.ts")).not.toContain("αντίγραφο ασφαλείας");
  });

  test("the list is in the desktop app only, and the start-up toast is mounted in the shell", () => {
    expect(read("src/pages/Settings.tsx")).toContain("{isDesktopRuntime() && <BackupRestoreSettings />}");
    expect(read("src/components/layout/AppShell.tsx")).toContain("useRestoreOutcome();");
    expect(read("src/lib/useRestoreOutcome.ts")).toContain("if (!isDesktopRuntime()) return;");
  });
});
