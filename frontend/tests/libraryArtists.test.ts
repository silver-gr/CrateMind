import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { artistGenre, awaitingReview, filterArtists, isConfirmedArtist } from "../src/lib/libraryArtists";
import type { ArtistProfile, ArtistResearch } from "../src/lib/types";

const research: ArtistResearch = {
  model: "gpt-6-luna", reasoning_effort: "max", workflow: "artist-genre-research-v1", status: "classified",
  reason: "Η επίσημη κυκλοφορία τεκμηριώνει το μουσικό είδος.",
  sources: [{ url: "https://label.example/artist", evidence: "Επίσημη αναφορά στο είδος." }],
  outside_genre: null,
};

function artist(id: number, name: string, review?: "ready" | "confirmed"): ArtistProfile {
  const row: ArtistProfile = {
    id, normalized_name: name.toLowerCase(), canonical_name: name, track_count: 3, needs_review: false,
  };
  if (review === "ready") row.review = { state: "ready", current: { ...row }, candidate: { primary_subgenre: "Forest", research } };
  if (review === "confirmed") {
    Object.assign(row, { primary_subgenre: "Darkpsy", research });
    row.review = { state: "confirmed", current: { ...row }, confirmed_choice: "candidate" };
  }
  return row;
}

test("awaitingReview is true only for an unconfirmed Luna result", () => {
  expect(awaitingReview(artist(1, "Waiting", "ready"))).toBe(true);
  expect(awaitingReview(artist(2, "Confirmed", "confirmed"))).toBe(false);
  expect(awaitingReview(artist(3, "Plain"))).toBe(false);
});

test("a genre confirmed before findings had sources still shows, canonical, and the row counts as confirmed", () => {
  // Fele in the owner's library: confirmed in September, no research envelope, stored as "hi-tech".
  const fele: ArtistProfile = {
    id: 9, normalized_name: "fele", canonical_name: "Fele", track_count: 6, needs_review: false, primary_subgenre: "hi-tech",
    research: null, confirmed: true, confirmed_genre: "Hi-Tech",
    review: { state: "confirmed", current: { id: 9, normalized_name: "fele", canonical_name: "Fele", track_count: 6, needs_review: false } },
  };
  expect(isConfirmedArtist(fele)).toBe(true);
  expect(awaitingReview(fele)).toBe(false);
  expect(artistGenre(fele)).toBe("Hi-Tech");
  expect(artistGenre({ ...fele, confirmed_genre: "Futureprog" })).toBe("Futureprog");
  // A waiting finding shows its genre; an artist without research shows none and is not confirmed.
  const waiting = artist(1, "Waiting", "ready");
  expect(isConfirmedArtist({ ...waiting, confirmed: false })).toBe(false);
  expect(artistGenre(waiting)).toBe("Forest");
  expect(artistGenre(artist(3, "Plain"))).toBeNull();
  expect(isConfirmedArtist(artist(3, "Plain"))).toBe(false);
  expect(artistGenre(artist(2, "Confirmed", "confirmed"))).toBe("Darkpsy");
});

test("filterArtists matches names without accents or case and keeps the server order", () => {
  const rows = [artist(1, "Ελεύθερος"), artist(2, "Astral Projection"), artist(3, "Άστρο"), artist(4, "Infected Mushroom")];
  expect(filterArtists(rows, "")).toBe(rows);
  expect(filterArtists(rows, "   ")).toBe(rows);
  expect(filterArtists(rows, "ASTR").map(row => row.id)).toEqual([2]);
  expect(filterArtists(rows, "αστρ").map(row => row.id)).toEqual([3]);
  expect(filterArtists(rows, " ελευθεροσ ").map(row => row.id)).toEqual([1]);
  expect(filterArtists(rows, "room").map(row => row.id)).toEqual([4]);
  expect(filterArtists(rows, "zzz")).toEqual([]);
});

test("the tab never reads the URL and the page keeps its URL-driven search", () => {
  const hook = readFileSync(new URL("../src/lib/useArtists.ts", import.meta.url), "utf8");
  const page = readFileSync(new URL("../src/pages/Artists.tsx", import.meta.url), "utf8");
  expect(hook).not.toContain("useSearchParams");
  expect(page).toContain("useArtists({ enabled: true, q: query, toastOnError: true })");
});

test("the tab hooks latch their first load: a later enabled: false never refetches or drops the rows", () => {
  for (const file of ["useArtists.ts", "usePlayHistoryList.ts"]) {
    const hook = readFileSync(new URL(`../src/lib/${file}`, import.meta.url), "utf8");
    expect(hook).toContain("if (enabled && !started) setStarted(true);");
    // `enabled` itself is never an effect dependency, so switching tabs back and forth fetches nothing.
    expect(hook).not.toMatch(/\[[^\]]*\benabled\b[^\]]*\]\);/);
  }
  expect(readFileSync(new URL("../src/lib/useArtists.ts", import.meta.url), "utf8")).toMatch(
    /if \(!started\) return;\s*const unsubscribe = subscribeArtistsChanged\(oneTrack, load\);\s*void load\(\);\s*return unsubscribe;\s*}, \[started, load, oneTrack\]\);/,
  );
});

test("the counts live in the pills, and «1 κομμάτι» reads its own list in both places", () => {
  const page = readFileSync(new URL("../src/pages/Artists.tsx", import.meta.url), "utf8");
  const panel = readFileSync(new URL("../src/components/library/LibraryArtists.tsx", import.meta.url), "utf8");
  const hook = readFileSync(new URL("../src/lib/useArtists.ts", import.meta.url), "utf8");
  // The heading's count chip is gone; every pill on the page carries its count.
  expect(page).not.toMatch(/title="Καλλιτέχνες"\s*count=/);
  for (const label of ["Όλα", "Προς επιβεβαίωση", "Επιβεβαιωμένα", "1 κομμάτι"]) expect(page).toContain(`label: "${label}"`);
  expect(page).toContain("useArtists({ enabled: true, q: query, oneTrack: true })");
  // The panel: «Όλοι» without a count (the total is the line above), the two states and «1 κομμάτι» with one.
  expect(panel).toContain('["all", "Όλοι", null]');
  expect(panel).toContain('["review", "Προς επιβεβαίωση", unconfirmedRows.length], ["confirmed", "Επιβεβαιωμένα", confirmedRows.length]');
  expect(panel).toContain('["one", "1 κομμάτι",');
  expect(panel).toContain("useArtists({ enabled: active, oneTrack: true })");
  expect(hook).toContain("min_track_count: 1, max_track_count: 1, limit: ALL_ARTISTS");
});

test("a one-track artist shows only a confirmed genre, and therapy hides a confirmed genre without denying it", () => {
  const page = readFileSync(new URL("../src/pages/Artists.tsx", import.meta.url), "utf8");
  const panel = readFileSync(new URL("../src/components/library/LibraryArtists.tsx", import.meta.url), "utf8");
  // The panel's «1 κομμάτι» rows never take a waiting finding's genre (artistGenre would), as the page's list.
  expect(panel).toContain("...single.rows.map(row => [row.id, row.confirmed_genre ?? null] as const)");
  expect(panel).not.toContain("[...rows, ...single.rows].map(row => [row.id, artistGenre(row)])");
  // The plain card's line follows the stored genre; therapy only hides the genre itself.
  expect(page).toContain("confirmed ? (artist.confirmed_genre ? ");
});
