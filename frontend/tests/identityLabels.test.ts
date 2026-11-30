import { expect, test } from "bun:test";
import {
  IDENTITY_CONFLICT_OTHER, IDENTITY_REASON_OTHER, identityConflictLabel, identityReasonLabel, translateApiError,
} from "../src/lib/labels";

const backend = (file: string) => Bun.file(import.meta.dir + "/../../backend/app/services/" + file).text();
const greek = /[\u0370-\u03ff]/;

test("every conflict code the backend can send has a Greek label, and an unknown one never shows its code", async () => {
  const matching = await backend("identity_matching.py");
  const manual = await backend("manual_identity.py");
  const codes = new Set([
    ...[...matching.matchAll(/flags\.append\('(\w+)'\)/g)].map((m) => m[1]),
    ...[...manual.matchAll(/'conflict':'(\w+)'/g)].map((m) => m[1]),
    ...[...manual.matchAll(/canonical_blocks VALUES \(\?,\?,'(\w+)'\)/g)].map((m) => m[1]),
    ...[...manual.matchAll(/block\[0\] in \{([^}]+)\}/g)].flatMap((m) => [...m[1].matchAll(/'(\w+)'/g)].map((x) => x[1])),
  ]);
  // The reader found the codes it is there for; fewer means the backend moved and this test measures nothing.
  for (const code of ["human_rejection", "historical_rejection", "contradictory_isrc", "version_mismatch", "artist_conflict",
    "previously_rejected", "inactive_asset"]) expect([...codes]).toContain(code);
  expect(codes.size).toBeGreaterThanOrEqual(12);
  for (const code of codes) {
    expect([code, identityConflictLabel(code) !== IDENTITY_CONFLICT_OTHER]).toEqual([code, true]);
    expect(identityConflictLabel(code)).toMatch(greek);
  }
  expect(identityConflictLabel("some_new_code")).toBe("Άλλη διαφορά");
});

test("every reason the comparison gives for a hand decision reads in Greek", async () => {
  const manual = await backend("manual_identity.py");
  const reasons = [...manual.matchAll(/reasons\.append\((.*)\)\n/g)].flatMap((m) => [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]));
  expect(reasons.length).toBe(3);
  for (const reason of reasons) {
    expect([reason, identityReasonLabel(reason) !== IDENTITY_REASON_OTHER]).toEqual([reason, true]);
    expect(identityReasonLabel(reason)).toMatch(greek);
  }
  expect(identityReasonLabel("A new English sentence.")).toBe(IDENTITY_REASON_OTHER);
});

test("the refusals of a hand link, rejection or undo reach the dialog in Greek", async () => {
  const manual = await backend("manual_identity.py");
  const start = manual.indexOf("def comparison("), end = manual.indexOf("def retire(");
  const hand = manual.slice(start, manual.indexOf("def link_automatic(")) + manual.slice(manual.indexOf("def reject("), end);
  const refusals = [...hand.matchAll(/raise ValueError\('([^']+)'\)/g)].map((m) => m[1]);
  expect(refusals.length).toBeGreaterThanOrEqual(7);
  const sync = await backend("identity_sync.py");
  const mirror = [...sync.matchAll(/raise ValueError\('([^']*(?:mirror|SoundCloud source observation)[^']*)'\)/g)].map((m) => m[1]);
  expect(mirror.length).toBeGreaterThanOrEqual(4);
  for (const text of [...refusals, ...mirror.filter((m) => !m.startsWith("An authoritative"))]) {
    const shown = translateApiError(400, text);
    expect([text, shown !== "Το αίτημα δεν είναι έγκυρο"]).toEqual([text, true]);
    expect(shown).toMatch(greek);
    expect(shown.replace(/ISRC|SoundCloud/g, "")).not.toMatch(/[A-Za-z]{3,}/);
  }
  // The joined hard blocks of a refused link: ids and codes go, the labels stay, each once.
  expect(translateApiError(400, "local:1 ↔ soundcloud:tracks:1: human_rejection; local:1 ↔ spotify:track:a: version_mismatch; local:2 ↔ soundcloud:tracks:1: human_rejection"))
    .toBe("Η σύνδεση δεν γίνεται · Την έχεις απορρίψει ως διαφορετική ηχογράφηση · Διαφορετική έκδοση");
  expect(translateApiError(400, "Retired or historical asset: select its current surviving asset.")).toBe("Η σύνδεση δεν γίνεται · Παλιά ή αποσυρμένη τοπική εγγραφή");
  // The desktop's own refusal is Greek already and passes through.
  const refusal = /"detail": "([^"]+)"/.exec(await Bun.file(import.meta.dir + "/../../backend/app/app_factory.py").text())![1];
  expect(refusal).toContain("web εφαρμογή");
  expect(translateApiError(501, refusal)).toBe(refusal);
});

test("the link dialog and the unified library print labels, never the backend's own strings", async () => {
  const dialog = await Bun.file(import.meta.dir + "/../src/components/IdentityLinker.tsx").text();
  expect(dialog).toContain("translateApiError(response.status");
  expect(dialog).toContain("comparison.automatic_reasons.map(identityReasonLabel)");
  expect(dialog).toContain("identityConflictLabel(block.conflict)");
  expect(dialog).not.toMatch(/\.\.\.comparison\.hard_blocks\]/);
  const page = await Bun.file(import.meta.dir + "/../src/pages/UnifiedLibrary.tsx").text();
  expect(page).toContain("c.evidence.conflicts.map(identityConflictLabel)");
  expect(page).not.toContain('c.evidence.conflicts.join(" · ")');
});
