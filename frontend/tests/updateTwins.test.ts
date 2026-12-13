// The updater's pairs that must stay in step (AGENTS: twins get a test): the shell's phases and reasons
// (native/src-tauri/src/update_flow.rs) and the page's parser and Greek lines; the shared version vectors; the
// preference the shell reads (storage.rs) and the page saves (prefs.ts); the rhythm in the code, in the help and in
// docs/PRIVACY.md and the README's «Ενημερώσεις», each with its English twin.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  CHECK_GAP_S, UPDATE_AUTO_HELP, UPDATE_FAILURES, UPDATE_FAILURE_TEXT, UPDATE_PHASES, parseUpdateState, updateVersionText,
} from "../src/lib/appUpdate";
import { DEFAULT_PREFS } from "../src/lib/prefs";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const flow = read("native/src-tauri/src/update_flow.rs");
const variants = (name: string) => {
  const body = new RegExp(`pub enum ${name} \\{([^}]*)\\}`).exec(flow)?.[1];
  if (!body) throw new Error(`enum ${name} not found in update_flow.rs`);
  return body.split(",").map(part => part.trim()).filter(Boolean).map(part => part.toLowerCase());
};

describe("the shell and the page agree", () => {
  test("on the phases and the reasons, and every reason has its Greek line", () => {
    expect(flow).toContain('#[serde(rename_all = "lowercase")]');
    expect(variants("Phase")).toEqual([...UPDATE_PHASES]);
    expect(variants("Failure")).toEqual([...UPDATE_FAILURES]);
    expect(Object.keys(UPDATE_FAILURE_TEXT).sort()).toEqual([...UPDATE_FAILURES].sort());
    // The fields the page reads are the struct's, in its order.
    const fields = /pub struct UpdateState \{([^}]*)\}/.exec(flow)?.[1].match(/pub (\w+):/g)?.map(f => f.slice(4, -1));
    expect(fields).toEqual(["phase", "version", "percent", "error", "needs_password", "checked_at"]);
  });
  test("on which versions exist and how the bar names them", () => {
    const { vectors } = JSON.parse(read("backend/tests/fixtures/twins/update_versions.json")) as { vectors: { version: string; with_hook: boolean; text: string }[] };
    expect(vectors.length).toBeGreaterThanOrEqual(10);
    for (const v of vectors) {
      expect(updateVersionText(v.version)).toBe(v.text);
      // The page takes every version the shell may send (a hook allows -rc.N) and nothing else.
      const parsed = parseUpdateState({ phase: "ready", version: v.version, percent: null, error: null, needs_password: false, checked_at: null });
      expect(parsed !== null).toBe(v.with_hook);
    }
  });
  test("on the switch the shell reads", () => {
    const storage = read("native/src-tauri/src/storage.rs");
    const prefs = read("frontend/src/lib/prefs.ts");
    const key = /pub const PREFS_KEY: &str = "([^"]+)";/.exec(storage)?.[1];
    const field = /pub const UPDATE_SWITCH: &str = "([^"]+)";/.exec(storage)?.[1];
    expect(prefs).toContain(`const KEY = "${key}";`);
    expect(field).toBe("updateCheck");
    expect(DEFAULT_PREFS.updateCheck).toBe(true);
    // «Αυτόματη λήψη ενημερώσεων» (2026-12-13): the shell reads this field at each find; missing means on, as the default.
    const download = /pub const UPDATE_DOWNLOAD: &str = "([^"]+)";/.exec(storage)?.[1];
    expect(download).toBe("updateDownload");
    expect(DEFAULT_PREFS.updateDownload).toBe(true);
  });
  test("on the rhythm the help names", () => {
    const seconds = (name: string) => {
      const match = new RegExp(`pub const ${name}: Duration = Duration::from_secs\\(([^)]+)\\);`).exec(flow)?.[1];
      if (!match) throw new Error(`${name} not found`);
      return match.split("*").map(n => Number(n.trim())).reduce((a, b) => a * b, 1);
    };
    expect(seconds("CHECK_DELAY")).toBe(10);
    expect(UPDATE_AUTO_HELP).toContain("δέκα δευτερόλεπτα");
    expect(seconds("RECHECK_EVERY")).toBe(24 * 3600);
    expect(UPDATE_AUTO_HELP).toContain("μία φορά τη μέρα");
    expect(UPDATE_AUTO_HELP).not.toContain("και την κατεβάζει");
    expect(seconds("WAKE_GAP")).toBe(CHECK_GAP_S);
  });
  test("on the rhythm docs/PRIVACY and the README name, in both languages", () => {
    const seconds = (name: string) => {
      const match = new RegExp(`pub const ${name}: Duration = Duration::from_secs\\(([^)]+)\\);`).exec(flow)?.[1];
      if (!match) throw new Error(`${name} not found`);
      return match.split("*").map(n => Number(n.trim())).reduce((a, b) => a * b, 1);
    };
    // The words each length is written with; a changed constant fails until its words are added here and in the docs.
    const WORDS: Record<number, [el: string, en: string]> = {
      10: ["δέκα δευτερόλεπτα", "ten seconds"],
      [24 * 3600]: ["μία φορά τη μέρα", "once a day"],
      3600: ["μία ώρα αργότερα", "an hour later"],
    };
    // Only the part about updates, so the words elsewhere in a file do not count.
    const part = (path: string, head: string, next: string) => {
      const text = read(path);
      const start = text.indexOf(head);
      if (start < 0) throw new Error(`${head} not found in ${path}`);
      const end = text.indexOf(next, start + head.length);
      return text.slice(start, end < 0 ? undefined : end);
    };
    const docs: { el: string; en: string; names: string[] }[] = [
      { el: part("docs/PRIVACY.md", "**Ενημερώσεις", "\n**"), en: part("docs/PRIVACY.en.md", "**Updates", "\n**"),
        names: ["CHECK_DELAY", "RECHECK_EVERY", "RETRY_AFTER"] },
      { el: part("README.md", "### Ενημερώσεις", "\n## "), en: part("README.en.md", "### Updates", "\n## "),
        names: ["CHECK_DELAY", "RECHECK_EVERY"] },
    ];
    for (const { el, en, names } of docs) {
      for (const label of ["Αυτόματος έλεγχος για ενημερώσεις", "Αυτόματη λήψη ενημερώσεων"]) expect(el).toContain(label);
      for (const label of ["Automatically check for updates", "Automatically download updates"]) expect(en).toContain(label);
      for (const name of names) {
        const words = WORDS[seconds(name)];
        expect(words, `no words for ${name} = ${seconds(name)} s`).toBeDefined();
        expect(el).toContain(words[0]);
        expect(en).toContain(words[1]);
      }
    }
  });
});
