import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { availabilityLabels } from "../src/components/CompletenessControls";
import { SERVICE_LABELS, serviceLabel } from "../src/components/collections/kit";
import { collectionOriginLabel, relationshipLabels } from "../src/lib/collectionLabels";
import { PROVIDERS, PROVIDER_LABELS, isProviderLink } from "../src/lib/providers";
import { parseQueryChips } from "../src/lib/queryChips";
import { SEARCH_WORDS } from "../src/lib/askLibrary";

// The same file backend/tests/test_provider_registry.py feeds identity_library.PROVIDERS and library_completeness.
const VECTORS_PATH = fileURLToPath(new URL("../../backend/tests/fixtures/twins/provider_vectors.json", import.meta.url));
if (!existsSync(VECTORS_PATH)) {
  throw new Error(`UNKNOWN: the shared vectors file is missing (${VECTORS_PATH}); the twin cannot be compared`);
}
type Case = { case: string; state: string | null; providers: string[]; likes: Record<string, boolean>; lists: { relationships: string[] }[] };
const VECTORS: {
  providers: Record<string, { label: string; hosts: string[] }>;
  relationships: Record<string, string>;
  links: { url: string; opens: boolean }[];
  cases: Case[];
} = JSON.parse(readFileSync(VECTORS_PATH, "utf8"));
const greek = /[\u0370-\u03ff]/;

describe("the music services, against the backend's registry", () => {
  test("the same services in the same order, with the same names and link hosts", () => {
    expect(Object.keys(PROVIDERS)).toEqual(Object.keys(VECTORS.providers));
    for (const [service, { label, hosts }] of Object.entries(VECTORS.providers)) {
      expect([service, PROVIDERS[service].label, [...PROVIDERS[service].hosts]]).toEqual([service, label, hosts]);
      expect(serviceLabel(service)).toBe(label);
    }
    // The services the pages already named keep their place: local files first, CrateMind last.
    expect(Object.keys(SERVICE_LABELS)).toEqual(["local", "spotify", "soundcloud", "youtube", "cratemind"]);
    expect(collectionOriginLabel({ service: "youtube" })).toBe("YouTube");
  });

  test("a record link opens only on its service's own site", () => {
    for (const { url, opens } of VECTORS.links) expect([url, isProviderLink(url)]).toEqual([url, opens]);
    expect(isProviderLink(null)).toBe(false);
  });

  test("every state, service, Like token and list relationship of the cases reads in Greek or by its service name", () => {
    expect(VECTORS.cases.length).toBeGreaterThanOrEqual(30);
    for (const c of VECTORS.cases) {
      if (c.state) expect([c.case, availabilityLabels[c.state] ?? ""]).toEqual([c.case, expect.stringMatching(greek)]);
      for (const service of c.providers) expect([c.case, PROVIDER_LABELS[service]]).toEqual([c.case, VECTORS.providers[service].label]);
      for (const token of Object.keys(c.likes)) {
        expect(SEARCH_WORDS.has(token)).toBe(true);
        const [chip] = parseQueryChips(token, [], "dj");
        expect([token, chip.label]).toEqual([token, `${PROVIDER_LABELS[token.replace(/_like$/, "")]} Like`]);
      }
      for (const list of c.lists) expect(relationshipLabels(list.relationships)).not.toBe("");
    }
    for (const [key, label] of Object.entries(VECTORS.relationships)) expect(relationshipLabels([key])).toBe(label);
    expect(availabilityLabels.REMOTE_ONLY_YOUTUBE).toBe("YouTube — χωρίς αποδεκτή τοπική σύνδεση");
    expect(availabilityLabels.REMOTE_ONLY_SEVERAL).toBe("Δύο ή περισσότερες πηγές — χωρίς αποδεκτή τοπική σύνδεση");
  });
});
