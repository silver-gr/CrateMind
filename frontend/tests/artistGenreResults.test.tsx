import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ARTIST_GENRES, canCorrectGenre, canSetGenreByHand, genreChoices, genrePickerStart, getLunaGenreResult, isPlaceholderArtist } from "../src/lib/artistGenreResults";
import { ArtistGenreByHand } from "../src/components/ArtistGenreByHand";
import { readFileSync } from "node:fs";
import { ArtistGenreResultCard } from "../src/components/ArtistGenreResultCard";
import { OneTrackArtists } from "../src/components/OneTrackArtists";
import type { ArtistProfile, ArtistResearch } from "../src/lib/types";

const research = (status: ArtistResearch["status"] = "classified"): ArtistResearch => ({
  model: "gpt-6-luna", reasoning_effort: "max", workflow: "artist-genre-research-v1", status,
  reason: "Η επίσημη κυκλοφορία τεκμηριώνει το μουσικό είδος.",
  sources: [{ url: "https://label.example/artist", evidence: "Επίσημη αναφορά στο είδος." }],
  outside_genre: status === "outside_list" ? "Glitch-Hop" : null,
});

function artist(candidate: Partial<ArtistProfile> | null = { primary_subgenre: "Forest", secondary_subgenres_json: '["Darkpsy"]', confidence_label: "high", research: research() }): ArtistProfile {
  const row: ArtistProfile = {
    id: 1, normalized_name: "example", canonical_name: "Example", track_count: 12, needs_review: true,
    primary_subgenre: "OLD_GENRE", secondary_subgenres_json: '["OLD_SECONDARY"]',
    scene_cluster: "OLD_SCENE", confidence_label: "OLD_CONFIDENCE", notes: "OLD_BIOGRAPHY",
    typical_bpm_min: 999, energy_min: 999,
  };
  row.review = { state: "ready", current: { ...row }, candidate };
  return row;
}

function render(row: ArtistProfile) {
  const result = getLunaGenreResult(row);
  expect(result).not.toBeNull();
  return renderToStaticMarkup(<ArtistGenreResultCard artist={row} result={result!} onLibrary={() => {}} onConfirm={() => {}} />);
}

test("selector uses only the ready research finding and never old active metadata", () => {
  const result = getLunaGenreResult(artist());
  expect(result?.primaryGenre).toBe("Forest");
  expect(result?.secondaryGenres).toEqual(["Darkpsy"]);
  expect(result?.confidence).toBe("high");
  expect(result?.choice).toBe("candidate");
  expect(result?.confirmed).toBe(false);
  for (const model of ["", " ", undefined, 7]) {
    expect(getLunaGenreResult(artist({ primary_subgenre: "Forest", research: { ...research(), model: model as string } }))).toBeNull();
  }
  // A finding counts whichever configured model made it (the owner moved from GPT-6 Luna to Claude).
  for (const model of ["claude-opus-5-5", "gpt-6-luna"]) {
    expect(getLunaGenreResult(artist({ primary_subgenre: "Forest", research: { ...research(), model } }))?.research.model).toBe(model);
  }
  expect(getLunaGenreResult(artist({ primary_subgenre: "Forest", notes: "Legacy" }))).toBeNull();
  expect(getLunaGenreResult(artist(null))).toBeNull();
});

test("pending, error and rejected candidates cannot reappear as final findings", () => {
  for (const state of ["pending", "error", "skipped"]) {
    const row = artist();
    row.review!.state = state;
    expect(getLunaGenreResult(row)).toBeNull();
  }
  const rejected = artist();
  rejected.review!.state = "confirmed";
  rejected.review!.confirmed_choice = "current";
  expect(getLunaGenreResult(rejected)).toBeNull();
  rejected.research = { ...research(), model: "" };
  expect(getLunaGenreResult(rejected)).toBeNull();
});

test("confirmed results come from active research metadata and preserve human genre corrections", () => {
  const row = artist();
  row.review!.state = "confirmed";
  row.review!.confirmed_choice = "candidate";
  row.research = research();
  row.primary_subgenre = "Psydub";
  row.secondary_subgenres_json = '["Forest"]';
  const result = getLunaGenreResult(row);
  expect(result?.primaryGenre).toBe("Psydub");
  expect(result?.confirmed).toBe(true);
  expect(result?.choice).toBe("current");
  row.research = { ...research("outside_list"), manual_genre: "Glitch-Hop" };
  expect(getLunaGenreResult(row)?.primaryGenre).toBe("Glitch-Hop");
  expect(getLunaGenreResult(row)?.secondaryGenres).toEqual([]);
  expect(getLunaGenreResult(row)?.confidence).toBeNull();
});

test("completed outside-list and unresolved findings never inherit old genre or confidence", () => {
  for (const status of ["outside_list", "unresolved"] as const) {
    const row = artist({ primary_subgenre: "OLD_CANDIDATE_GENRE", confidence_label: "high", research: research(status) });
    const result = getLunaGenreResult(row);
    expect(result).not.toBeNull();
    expect(result?.primaryGenre).toBeNull();
    expect(result?.secondaryGenres).toEqual([]);
    expect(result?.confidence).toBeNull();
    const html = render(row);
    expect(html).toContain("Ορισμός είδους");
    expect(html).not.toContain("OLD_CANDIDATE_GENRE");
    expect(html).not.toContain("Επιβεβαίωση είδους");
    expect(html).toContain(status === "outside_list" ? "Είδος εκτός της διαθέσιμης λίστας" : "Δεν προέκυψε ασφαλής ταξινόμηση");
  }
});

test("malformed secondary JSON is harmless and valid genres are deduplicated", () => {
  for (const secondary_subgenres_json of ["broken", "null", "{}", "123", '"Forest"']) {
    const result = getLunaGenreResult(artist({ primary_subgenre: "Forest", secondary_subgenres_json, research: research() }));
    expect(result?.secondaryGenres).toEqual([]);
  }
  const result = getLunaGenreResult(artist({ primary_subgenre: "Forest", research: research(), secondary_subgenres_json: '["Forest",null,"Darkpsy","Darkpsy",123,"OTHER"]' }));
  expect(result?.secondaryGenres).toEqual(["Darkpsy"]);
  expect(ARTIST_GENRES).toHaveLength(12);
  expect(ARTIST_GENRES).toContain("Psytrance");
  expect(ARTIST_GENRES).not.toContain("Psydub" as never);
});

test("a stored Psydub finding and a stored Psydub secondary still load and show", () => {
  const found = artist({ primary_subgenre: "Psydub", secondary_subgenres_json: '["Prog-psy"]', confidence_label: "high", research: research() });
  expect(getLunaGenreResult(found)?.primaryGenre).toBe("Psydub");
  expect(render(found)).toContain("Psydub");
  const second = artist({ primary_subgenre: "Prog-psy", secondary_subgenres_json: '["Goa Trance","Psydub"]', confidence_label: "high", research: research() });
  expect(getLunaGenreResult(second)?.secondaryGenres).toEqual(["Goa Trance", "Psydub"]);
  expect(render(second)).toContain("Goa Trance · Psydub");
});

test("the correction offers Psydub only when it is the current genre", () => {
  expect(genreChoices("Forest")).toEqual([...ARTIST_GENRES]);
  expect(genreChoices(null)).toEqual([...ARTIST_GENRES]);
  expect(genreChoices("Glitch-Hop")).toEqual([...ARTIST_GENRES]);
  expect(genreChoices("Psydub")).toEqual([...ARTIST_GENRES, "Psydub"]);
});

test("active unreviewed research results require a genuine matching raw research envelope", () => {
  const row = artist();
  delete row.review;
  row.research = research();
  row.primary_subgenre = "Forest";
  expect(getLunaGenreResult(row)).toBeNull();
  row.raw_llm_json = JSON.stringify({ research: research() });
  expect(getLunaGenreResult(row)?.choice).toBe("current");
  row.raw_llm_json = JSON.stringify({ research: { ...research(), model: "another-model" } });
  expect(getLunaGenreResult(row)).toBeNull();  // the envelope must match the row's research
  // A placeholder credit, as the backend serves it, never gets a genre card.
  row.placeholder = true;
  expect(isPlaceholderArtist(row)).toBe(true);
  expect(getLunaGenreResult(row)).toBeNull();
});

test("incomplete or unsupported research metadata does not produce a result", () => {
  for (const invalid of [
    { ...research(), reason: " " }, { ...research(), workflow: "legacy" },
    { ...research(), sources: [] }, { ...research(), sources: [{ url: "javascript:alert(1)", evidence: "Unsafe" }] },
  ]) expect(getLunaGenreResult(artist({ primary_subgenre: "Forest", research: invalid }))).toBeNull();
  expect(getLunaGenreResult(artist({ primary_subgenre: "OLD_GENRE", research: research() }))).toBeNull();
});

test("single-result card keeps evidence and correction controls collapsed and excludes old profile data", () => {
  const html = render(artist());
  expect(html).toContain("Example");
  expect(html).toContain("Αρχεία");
  expect(html).toContain("Forest");
  expect(html).toContain("Συγγενικά είδη: Darkpsy");
  expect(html).toContain("Βεβαιότητα έρευνας: υψηλή");
  expect(html).toContain("Επιβεβαίωση είδους");
  expect(html).toContain("Διόρθωση");
  expect(html).toContain("Αιτιολόγηση και πηγές (1)");
  expect(html).toContain('<details class=');
  expect(html).not.toMatch(/<details[^>]*\sopen(?:\s|=|>)/);
  expect(html).not.toContain('role="combobox"');
  expect(html).not.toContain("Άλλο μουσικό είδος");
  expect(html).toContain('href="https://label.example/artist"');
  for (const absent of ["OLD_GENRE", "OLD_SECONDARY", "OLD_SCENE", "OLD_CONFIDENCE", "OLD_BIOGRAPHY", "BPM", "Ενέργεια", "Διατήρηση:", "Νέο:"]) expect(html).not.toContain(absent);
});

test("confirmed manual card keeps sources, displays its seal and has no acceptance controls", () => {
  const row = artist();
  row.review!.state = "confirmed";
  row.review!.confirmed_choice = "manual";
  row.research = { ...research("outside_list"), manual_genre: "Glitch-Hop" };
  const html = render(row);
  expect(html).toContain("Glitch-Hop");
  expect(html).toContain("Επιβεβαιωμένο · δεν το αλλάζει νέα έρευνα");
  expect(html).toContain("Χειροκίνητα επιβεβαιωμένο είδος: Glitch-Hop");
  expect(html).toContain('href="https://label.example/artist"');
  expect(html).not.toContain("Επιβεβαίωση είδους");
  expect(html).not.toContain("Διόρθωση");
  expect(html).not.toContain("Βεβαιότητα έρευνας");
});

test("a genre is set by hand on an artist without a finding, with no AI model", () => {
  const bare: ArtistProfile = { id: 7, normalized_name: "fresh", canonical_name: "Fresh", track_count: 3, needs_review: false };
  expect(getLunaGenreResult(bare)).toBeNull(); // so the page draws the plain card
  expect(canSetGenreByHand(bare, false)).toBe(true);
  expect(canSetGenreByHand(bare, true)).toBe(false); // therapy has no genre work
  expect(canSetGenreByHand({ ...bare, normalized_name: "unknown artist", placeholder: true }, false)).toBe(false);
  // The backend says which credits are no artist (Various Artists, an act: key, …), with a review row or without.
  expect(canSetGenreByHand({ ...bare, normalized_name: "act:variousartists", placeholder: true }, false)).toBe(false);
  expect(canSetGenreByHand({ ...bare, placeholder: true, review: { state: "skipped", current: bare } }, false)).toBe(false);
  expect(canSetGenreByHand({ ...bare, placeholder: false }, false)).toBe(true);
  expect(canSetGenreByHand({ ...bare, confirmed: true }, false)).toBe(false);
  expect(canSetGenreByHand({ ...bare, review: { state: "confirmed", current: bare } }, false)).toBe(false);
  // A failed research still leaves the hand choice.
  expect(canSetGenreByHand({ ...bare, review: { state: "failed", error: "x", current: bare } }, false)).toBe(true);
  // Once confirmed by hand (no research envelope), the row is still a plain card, now with its genre.
  expect(getLunaGenreResult({ ...bare, primary_subgenre: "Forest", confirmed: true, confirmed_genre: "Forest", review: { state: "confirmed", current: bare, confirmed_choice: "manual" } })).toBeNull();

  const html = renderToStaticMarkup(<ArtistGenreByHand onConfirm={() => {}} />);
  expect(html).toContain("Ορισμός είδους");
  expect(html).not.toContain("<form");
  const page = readFileSync(new URL("../src/pages/Artists.tsx", import.meta.url), "utf8");
  expect(page).toContain('canSetGenreByHand(artist, therapy) && <ArtistGenreByHand');
  expect(page).toContain('onGenre={genre => choose(artist.id, "manual", genre)}');
});

test("«Διόρθωση» on a confirmed card opens the same picker on the present genre", () => {
  const bare: ArtistProfile = { id: 8, normalized_name: "set", canonical_name: "Set", track_count: 3, needs_review: false };
  const confirmed: ArtistProfile = { ...bare, primary_subgenre: "Forest", confirmed: true, confirmed_genre: "Forest", review: { state: "confirmed", current: bare, confirmed_choice: "manual" } };
  expect(canCorrectGenre(confirmed, false)).toBe(true);
  expect(canCorrectGenre(confirmed, true)).toBe(false); // therapy has no genre work
  expect(canCorrectGenre({ ...confirmed, confirmed: undefined }, false)).toBe(true); // read from the review row
  expect(canCorrectGenre(bare, false)).toBe(false); // not confirmed: «Ορισμός είδους» instead
  expect(canCorrectGenre({ ...confirmed, placeholder: true }, false)).toBe(false);
  // Exactly one of the two hand controls, never both.
  for (const row of [bare, confirmed]) expect(canSetGenreByHand(row, false) !== canCorrectGenre(row, false)).toBe(true);

  expect(genrePickerStart("Forest")).toEqual({ genre: "Forest", custom: "" });
  expect(genrePickerStart("Psydub")).toEqual({ genre: "Psydub", custom: "" }); // a retired genre is offered while it is the present one
  expect(genrePickerStart(" Dub Techno ")).toEqual({ genre: "other", custom: "Dub Techno" });
  expect(genrePickerStart(null)).toEqual({ genre: "", custom: "" });

  const closed = renderToStaticMarkup(<ArtistGenreByHand current="Forest" onConfirm={() => {}} />);
  expect(closed).toContain("Διόρθωση");
  expect(closed).not.toContain("Ορισμός είδους");
  expect(closed).not.toContain("<form");

  // A research card the owner confirmed: «Διόρθωση» only when the page allows it.
  const row = artist();
  row.review!.state = "confirmed";
  row.review!.confirmed_choice = "candidate";
  row.research = research();
  row.primary_subgenre = "Forest";
  const result = getLunaGenreResult(row)!;
  const card = (canCorrect: boolean) => renderToStaticMarkup(<ArtistGenreResultCard artist={row} result={result} canCorrect={canCorrect} onLibrary={() => {}} onConfirm={() => {}} />);
  expect(card(true)).toContain("Διόρθωση");
  expect(card(true)).toContain("Επιβεβαιωμένο · δεν το αλλάζει νέα έρευνα");
  expect(card(true)).not.toContain("Επιβεβαίωση είδους");
  expect(card(false)).not.toContain("Διόρθωση");

  const page = readFileSync(new URL("../src/pages/Artists.tsx", import.meta.url), "utf8");
  expect(page).toContain("canCorrect={canCorrectGenre(artist, therapy)}");
  expect(page).toContain("canCorrectGenre(artist, therapy) && <ArtistGenreByHand current={artist.confirmed_genre}");
  expect(page).toContain('row?.review?.state === "confirmed" && choice !== "manual"');
});

test("«1 κομμάτι»: a one-track artist takes a genre by hand and a «Διόρθωση», and stays in its list", () => {
  const solo: ArtistProfile = { id: 21, normalized_name: "solo", canonical_name: "Solo", track_count: 1, needs_review: false };
  const set: ArtistProfile = { id: 22, normalized_name: "set", canonical_name: "Set", track_count: 1, needs_review: false,
    primary_subgenre: "Forest", confirmed: true, confirmed_genre: "Forest", review: { state: "confirmed", current: solo, confirmed_choice: "manual" } };
  const va: ArtistProfile = { id: 23, normalized_name: "various artists", canonical_name: "Various Artists", track_count: 1, needs_review: false, placeholder: true };
  const list = (therapy: boolean) => renderToStaticMarkup(
    <OneTrackArtists rows={[solo, set, va]} error={null} therapy={therapy} onLibrary={() => {}} menu={{ entries: () => [] }} onGenre={async () => {}} />);
  const html = list(false);
  // One hand control per real artist, named for screen readers; none on a placeholder credit.
  expect(html).toContain('aria-label="Ορισμός είδους: Solo"');
  expect(html).toContain('aria-label="Διόρθωση: Set"');
  expect(html).not.toContain("Various Artists</span>Ορισμός");
  expect(html.match(/data-genre-by-hand/g)?.length).toBe(2);
  // The confirmed genre is marked as such, in the row; no form is open until a press.
  expect(html).toContain('<span class="sr-only">Επιβεβαιωμένο είδος: </span>Forest');
  expect(html).not.toContain("<form");
  // Therapy has no genre work: no control and no genre.
  const quiet = list(true);
  expect(quiet).not.toContain("data-genre-by-hand");
  expect(quiet).not.toContain("Επιβεβαιωμένο είδος");
  // The row that opens the Library is a button of its own; the genre control is never inside it.
  expect(html).not.toMatch(/<button[^>]*data-artist-name[^>]*>(?:(?!<\/button>).)*<button/);

  const compact = renderToStaticMarkup(<ArtistGenreByHand compact name="Solo" onConfirm={() => {}} />);
  expect(compact).toContain("has-[form]:basis-full");
  expect(compact).not.toContain("mt-3");

  // The page hands the list its write, and reloads the list that holds the artist.
  const page = readFileSync(new URL("../src/pages/Artists.tsx", import.meta.url), "utf8");
  expect(page).toContain('onGenre={(artist, genre) => choose(artist.id, "manual", genre)}');
  expect(page).toContain("await (row ? load() : single.load());");
});

test("every placeholder card says it holds tracks without a known artist, read from the backend's flag only", () => {
  // The name decides nothing here: the backend's `placeholder` does («Various Artists», «VA», an act key, …).
  const bare: ArtistProfile = { id: 9, normalized_name: "various artists", canonical_name: "Various Artists", track_count: 40, needs_review: false };
  expect(isPlaceholderArtist(bare)).toBe(false);
  expect(isPlaceholderArtist({ ...bare, normalized_name: "unknown artist" })).toBe(false);
  expect(isPlaceholderArtist({ ...bare, placeholder: false })).toBe(false);
  for (const normalized_name of ["various artists", "act:va", "misc", "unknown artist"]) {
    const row: ArtistProfile = { ...bare, normalized_name, placeholder: true };
    expect(isPlaceholderArtist(row)).toBe(true);
    expect(canSetGenreByHand(row, false)).toBe(false);
    expect(canCorrectGenre({ ...row, confirmed: true, confirmed_genre: "Forest" }, false)).toBe(false);
  }
  // A finding that waits on a placeholder (the old compare run wrote some) offers no card and so no controls.
  const waiting = artist();
  waiting.placeholder = true;
  expect(getLunaGenreResult(waiting)).toBeNull();

  const page = readFileSync(new URL("../src/pages/Artists.tsx", import.meta.url), "utf8");
  expect(page).toContain('isPlaceholderArtist(artist) ? "Κομμάτια χωρίς αναγνωρισμένο καλλιτέχνη."');
  expect(page).toContain("result: getLunaGenreResult(artist),");
  // No second list of placeholder names in the frontend.
  const lib = readFileSync(new URL("../src/lib/artistGenreResults.ts", import.meta.url), "utf8");
  for (const source of [page, lib]) expect(source).not.toMatch(/normalized_name[^\n]*===/);
});
