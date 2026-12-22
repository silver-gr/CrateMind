// «Ζωντανές λίστες» (/live, plan 2026-12-22 §2): each state and reason with its words and its button, numbers that are
// never a made-up zero, what is asked for again and when, and an address without the search words. All names are made up.
import { afterEach, beforeEach, describe, expect, jest, mock, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, useLocation, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { ConnectForm, PullStep, SETUP, SPOTIFY_REDIRECT, WaitingStep, canConnect } from "../src/components/collections/ConnectDialog";
import { LiveServiceRow } from "../src/components/collections/LiveServiceRow";
import { api } from "../src/lib/api";
import { canAccessRoute, parseCapabilities } from "../src/lib/capabilities";
import {
  ATTEMPT_STATES, COMPARING, DECISIONS, FILTER_LABELS, FOR_SERVICE, LIST_GONE, LIST_STATES, LIVE_SERVICES, LONGEST_WAIT_MS, NO_LIBRARY, POLL_MS,
  SIGN_IN_ENDS, SIGN_IN_FAILURES, SIGN_IN_WARNING, STATES, WHY_MAYBE, WHY_SURE, attemptEnd, attentionHelp, cardLine, clockText, itemsQuery,
  leftOutLine, likelyFile, liveHref, liveParams, readLive, stateButton, stateSentence, useAnswer, useCardLines, useLiveItems, useLiveStatus,
  useLiveTable, verifiedItems, verifiedLists,
  verifiedStatus, wakeAt, whatGoes, whenText, whyMaybe, whySure,
  type LiveCardLine, type LiveCounts, type LiveItem, type LiveItems, type LiveListsAnswer, type LiveRun, type LiveStatus, type ServiceStatus,
} from "../src/lib/liveLists";
import { ItemRow, ListRow } from "../src/pages/LiveLists";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const fmt = (n: number) => n.toLocaleString("el-GR");
const NOW = 1_790_000_000;

function service(over: Partial<ServiceStatus> = {}): ServiceStatus {
  return { service: "youtube", state: "ready", reason: "done", until: null, client_id: "client", has_secret: true, account_name: "Δοκιμή", sign_in_ends_at: null,
    want: { likes: true, lists: false }, last_pull_at: NOW, lists_done: 120, lists_total: 300, ...over };
}
const run = (over: Partial<LiveRun> = {}): LiveRun => ({ id: "run-1", service: "youtube", phase: "lists", done: 120, total: 300, ...over });
const status = (over: Partial<LiveStatus> = {}): LiveStatus => ({ services: [service()], run: null, compare: "ready", next_wake: null, ...over });
const counts = (over: Partial<LiveCounts> = {}): LiveCounts => ({ total: 10, have: 6, maybe: 1, not_found: 3, unavailable: 0, not_tracks: 0, not_music: 0, ...over });
const without = { have: null, maybe: null, not_found: null };
const item = (over: Partial<LiveItem> = {}): LiveItem => ({ entry: 1, item: 1, title: "Aster - Signal", by: "Nightlabel", duration_ms: 433_000, url: "https://www.youtube.com/watch?v=made-up",
  group: "not_found", why: null, file: null, answered: false, ...over });
const file = { entity_id: "local:7", title: "Signal", artist: "Aster", duration_ms: 431_000, missing: false };
const items = (over: Partial<LiveItems> = {}): LiveItems => ({ compare: "ready",
  list: { id: 3, service: "youtube", kind: "playlist", name: "Πρωινό set", url: null, state: "ok", read_at: NOW }, counts: counts(), total: 10, offset: 0, limit: 100, items: [item()], ...over });
const lists = (over: Partial<LiveListsAnswer> = {}): LiveListsAnswer => ({ compare: "ready", services: [{ service: "youtube", all: counts(), lists: [
  { id: 3, kind: "playlist", name: "Πρωινό set", url: null, state: "ok", read_at: NOW, ...counts() }] }], ...over });

/* --- The words -------------------------------------------------------------------------------------------------------- */

describe("the words are those of the backend's live_shapes.py", () => {
  const shapes = read("../../backend/app/services/streaming_sync/live_shapes.py");
  // Block by block: a code may stand in two of them (FOR_SERVICE).
  const block = (name: string) => {
    const from = shapes.indexOf(`\n${name} = {`);
    expect(from, name).toBeGreaterThan(0);
    return shapes.slice(from, shapes.indexOf("\n}\n", from));
  };
  const phrases = (text: string) => Object.fromEntries([...text.matchAll(/^\s+"(\w+)": "([^"]*)"/gm)].map(m => [m[1], m[2]]));

  test("states in their order, with every reason and button", () => {
    const states = [...block("STATES").matchAll(/^ {4}"(\w+)": State\("([^"]*)", \{(.*?)\}, "([^"]*)"\)/gms)]
      .map((m): [string, unknown] => [m[1], { lead: m[2], reasons: phrases(m[3]), button: m[4] }]);
    expect(states.map(([name]) => name)).toEqual(Object.keys(STATES));
    expect(Object.fromEntries(states)).toEqual(STATES);
    const own = [...block("FOR_SERVICE").matchAll(/^ {4}"(\w+)": \{(.*?)^ {4}\}/gms)].map((m): [string, unknown] => [m[1], phrases(m[2])]);
    expect(Object.fromEntries(own)).toEqual(FOR_SERVICE);
  });

  test("every other code and its phrase", () => {
    expect(phrases(block("ATTEMPT_STATES"))).toEqual(ATTEMPT_STATES);
    expect(phrases(block("SIGN_IN_FAILURES"))).toEqual(SIGN_IN_FAILURES);
    expect(phrases(block("SIGN_IN_ENDS"))).toEqual(SIGN_IN_ENDS);
    expect(shapes).toContain(`\nSIGN_IN_WARNING = ${SIGN_IN_WARNING}\n`);
    expect(phrases(block("LIST_STATES"))).toEqual(LIST_STATES);
    expect(phrases(block("WHY_SURE"))).toEqual(WHY_SURE);
    expect(phrases(block("WHY_MAYBE"))).toEqual(WHY_MAYBE);
    expect(phrases(block("DECISIONS"))).toEqual(DECISIONS);
    expect(phrases(block("COUNTS"))).toMatchObject(FILTER_LABELS);
    expect(phrases(block("COMPARE"))).toEqual({ ready: "", running: COMPARING, other_library: COMPARING, no_library: NO_LIBRARY });
    expect(shapes).toContain(`"list_gone": (404, "${LIST_GONE}")`);
    expect(shapes).toContain('SERVICES = {"youtube": "YouTube", "spotify": "Spotify"}');
    expect(LIVE_SERVICES).toEqual({ youtube: "YouTube", spotify: "Spotify" });
  });

  test("the address he registers at Spotify is the one the backend listens at", () => {
    const port = /playlist-read-collaborative", \{\}, (\d+), False/.exec(read("../../backend/app/services/streaming_sync/oauth.py"))?.[1];
    const path = /^PATH = "([^"]+)"/m.exec(read("../../backend/app/services/streaming_sync/loopback.py"))?.[1];
    expect(SPOTIFY_REDIRECT).toBe(`http://127.0.0.1:${port}${path}`);
  });
});

test("every state and reason is one sentence without a hole, and its button", () => {
  const until = NOW + 3600;
  const expected: [Partial<ServiceStatus>, LiveRun | null, string, string][] = [
    [{ state: "disconnecting", reason: "working" }, null, "Αποσυνδέεται…", ""],
    [{ state: "disconnecting", reason: "not_removed" }, null, "Τα στοιχεία σβήστηκαν, αλλά ο κωδικός της σύνδεσης δεν αφαιρέθηκε.", "Δοκίμασε ξανά"],
    [{ state: "running", reason: "lists" }, run(), "Ενημέρωση λιστών… 120 από 300", "Διακοπή"],
    [{ state: "running", reason: "lists" }, run({ done: null, total: null }), "Ενημέρωση λιστών…", "Διακοπή"],   // not counted yet
    [{ state: "running", reason: "compare" }, run({ phase: "compare" }), "Σύγκριση με τη συλλογή σου…", "Διακοπή"],
    [{ state: "not_connected", reason: "" }, null, "Δεν έχει συνδεθεί.", "Σύνδεση…"],
    ...Object.entries(STATES.needs_attention.reasons).map(([reason, words]): [Partial<ServiceStatus>, null, string, string] =>
      [{ state: "needs_attention", reason }, null, `Χρειάζεται κάτι από εσένα: ${words}`, "Δες τι χρειάζεται…"]),
    [{ service: "spotify", state: "needs_attention", reason: "bad_client" }, null, "Χρειάζεται κάτι από εσένα: το Client ID δεν γίνεται δεκτό", "Δες τι χρειάζεται…"],
    [{ state: "paused", reason: "quota", until }, null, `Αποθηκεύτηκαν 120 από 300 λίστες. Το σημερινό όριο του YouTube τελείωσε· συνέχισε μετά τις ${clockText(until)}.`, "Συνέχεια"],
    [{ state: "paused", reason: "slow_down", until }, null, `Αποθηκεύτηκαν 120 από 300 λίστες. Το YouTube ζήτησε παύση έως τις ${clockText(until)}.`, "Συνέχεια"],
    // Spotify's pause may end another day, so it names the day too: the pause's, not the last pull's.
    [{ service: "spotify", state: "paused", reason: "quota", until }, null, `Αποθηκεύτηκαν 120 από 300 λίστες. Το όριο του Spotify τελείωσε· συνέχισε μετά τις ${whenText(until)}.`, "Συνέχεια"],
    [{ service: "spotify", state: "paused", reason: "slow_down", until }, null, `Αποθηκεύτηκαν 120 από 300 λίστες. Το Spotify ζήτησε παύση έως τις ${whenText(until)}.`, "Συνέχεια"],
    [{ state: "paused", reason: "stopped", lists_done: 1 }, null, "Αποθηκεύτηκε 1 από 300 λίστες. Η ενημέρωση σταμάτησε.", "Συνέχεια"],
    [{ state: "paused", reason: "offline", lists_done: null, lists_total: null }, null, "Δεν υπάρχει σύνδεση στο internet.", "Συνέχεια"],
    [{ state: "paused", reason: "down" }, null, "Αποθηκεύτηκαν 120 από 300 λίστες. Το YouTube δεν απαντά τώρα.", "Συνέχεια"],
    [{ state: "paused", reason: "unknown" }, null, "Αποθηκεύτηκαν 120 από 300 λίστες. Ήρθε μια απάντηση που δεν αναγνωρίζεται.", "Συνέχεια"],
    [{ reason: "never", last_pull_at: null }, null, "Συνδεδεμένο ως ‹Δοκιμή› · δεν έχει γίνει ενημέρωση ακόμη", "Ενημέρωση…"],
    [{}, null, `Συνδεδεμένο ως ‹Δοκιμή› · ενημερώθηκε ${whenText(NOW)}`, "Ενημέρωση…"],
    [{ reason: "expired", account_name: null }, null, "Συνδεδεμένο · οι λίστες έληξαν μετά από 30 ημέρες και σβήστηκαν", "Ενημέρωση…"],
  ];
  for (const [over, own, words, button] of expected) {
    expect(stateSentence(service(over), own, fmt, NOW)).toBe(words);
    expect(words).not.toMatch(/[{}]|null|NaN/);
    expect(stateButton(service(over))).toBe(button);
  }
  // Every reason of the table was in the list above.
  const seen = new Set(expected.map(([over]) => `${over.state ?? "ready"} ${over.reason ?? "done"}`));
  for (const [state, { reasons }] of Object.entries(STATES)) for (const reason of Object.keys(reasons)) expect(seen.has(`${state} ${reason}`), `${state} ${reason}`).toBe(true);
});

test("a sign-in that ends by itself is named in its last 14 days, the days rounded up", () => {
  const ends = (days: number) => stateSentence(service({ service: "spotify", sign_in_ends_at: NOW + days * 86400 }), null, fmt, NOW).split(" · ").slice(2).join();
  expect(ends(8.2)).toBe("η σύνδεση λήγει σε 9 ημέρες");
  expect(ends(14)).toBe("η σύνδεση λήγει σε 14 ημέρες");
  expect(ends(0.5)).toBe("η σύνδεση λήγει σε λιγότερο από μία ημέρα");
  for (const days of [14.1, 180, -1]) expect(ends(days)).toBe("");
});

test("a time is «22 Δεκ, 14:05», in 24 hours", () => {
  expect(whenText(new Date(2026, 11, 22, 14, 5).getTime() / 1000)).toBe("22 Δεκ, 14:05");
  expect(clockText(new Date(2026, 11, 22, 0, 7).getTime() / 1000)).toBe("00:07");
});

test("each reason that needs him, and each end of a sign-in, says what to do in Greek for both services", () => {
  for (const name of ["youtube", "spotify"] as const) {
    for (const reason of Object.keys(STATES.needs_attention.reasons)) expect(attentionHelp(reason, name)).toMatch(/[Α-Ωα-ω].*\.$/);
    for (const code of [...Object.keys(SIGN_IN_FAILURES), ...Object.keys(STATES.needs_attention.reasons), "offline", "down", "unknown", "never-heard-of", undefined]) {
      const words = attemptEnd({ state: "failed", code }, name);
      expect(words).toMatch(/[Α-Ωα-ω]/);
      expect(words).not.toMatch(/[{}]|never-heard/);
    }
  }
  expect(attentionHelp("bad_client", "spotify")).not.toContain("secret");
  expect(attemptEnd({ state: "cancelled" }, "youtube")).toBe("Η σύνδεση ακυρώθηκε. Δεν αποθηκεύτηκε τίποτα.");
  expect(attemptEnd({ state: "expired" }, "youtube")).toBe("Πέρασε ο χρόνος χωρίς απάντηση.");
});

test("the quiet lines leave a zero part out and speak in the singular for one", () => {
  expect(leftOutLine({ unavailable: 0, not_tracks: 0, not_music: 0 }, fmt)).toBe("");
  expect(leftOutLine({ unavailable: 3, not_tracks: 1204, not_music: 12 }, fmt)).toBe("3 δεν είναι διαθέσιμα · 1.204 επεισόδια ή τοπικά αρχεία του Spotify · 12 Likes δεν είναι μουσική");
  expect(leftOutLine({ unavailable: 1, not_tracks: 1, not_music: 1 }, fmt)).toBe("1 δεν είναι διαθέσιμο · 1 επεισόδιο ή τοπικό αρχείο του Spotify · 1 Like δεν είναι μουσική");
  const going = [{ ...lists().services[0].lists[0], ...counts({ unavailable: 2, not_music: 1 }) }];
  expect(whatGoes(going, "youtube", fmt)).toBe("Σβήνεται από εδώ 1 λίστα με 13 κομμάτια και ξεχνιούνται τα «Ναι» και «Όχι» σου.");
  expect(whatGoes([], "youtube", fmt)).toBe("Δεν υπάρχουν λίστες του YouTube εδώ· ξεχνιούνται τα «Ναι» και «Όχι» σου.");
  expect(whatGoes(null, "spotify", fmt)).toBe("Σβήνονται από εδώ οι λίστες του Spotify και ξεχνιούνται τα «Ναι» και «Όχι» σου.");
});

/* --- The address and the answers --------------------------------------------------------------------------------------- */

test("the address holds the list, the filter and the page, and never the search words", () => {
  expect(readLive(new URLSearchParams(""))).toEqual({ list: null, service: null, filter: "total", offset: 0 });
  expect(readLive(new URLSearchParams("list=3&filter=maybe&offset=200"))).toEqual({ list: 3, service: null, filter: "maybe", offset: 200 });
  expect(readLive(new URLSearchParams("service=youtube")).service).toBe("youtube");
  for (const bad of ["list=-1&service=toString&filter=nope&offset=x", "list=abc", "list=1.5"]) {
    expect(readLive(new URLSearchParams(bad))).toEqual({ list: null, service: null, filter: "total", offset: 0 });
  }
  const view = { list: 3, service: null, filter: "have" as const, offset: 100 };
  expect(liveHref(view)).toBe("/live?list=3&filter=have&offset=100");
  expect(itemsQuery(view, "aster signal", true)).toBe("list=3&filter=have&offset=100&q=aster+signal&other=1");
  expect(liveParams(view).has("q")).toBe(false);
});

test("the groups add up, and an answer where they do not is a failed read, never zeros", () => {
  expect(verifiedItems(items()).total).toBe(10);
  expect(verifiedItems(items({ counts: counts(without) })).counts.have).toBeNull();
  expect(verifiedLists(lists()).services).toHaveLength(1);
  for (const bad of [counts({ have: 7 }), counts({ maybe: null }), counts({ total: -1 }), { ...counts(), unavailable: undefined }, undefined]) {
    expect(() => verifiedItems({ ...items(), counts: bad as LiveCounts })).toThrow();
    expect(() => verifiedLists({ compare: "ready", services: [{ service: "youtube", all: bad as LiveCounts, lists: [] }] })).toThrow();
  }
  expect(() => verifiedItems({ ...items(), items: undefined as unknown as LiveItem[] })).toThrow();
  expect(() => verifiedStatus({ detail: "x" } as unknown as LiveStatus)).toThrow();
  expect(() => verifiedStatus(status({ services: [service({ state: "odd" as never })] }))).toThrow();
});

/* --- What is drawn ---------------------------------------------------------------------------------------------------- */

const markup = (node: ReactNode) => renderToStaticMarkup(<MemoryRouter>{node}</MemoryRouter>);
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

test("a list that was not read says so instead of zeros, and one without a comparison shows «—»", () => {
  const unread = markup(<ul><ListRow to={null} name="Αδιάβαστη" counts={counts({ total: 0, have: 0, maybe: 0, not_found: 0 })} words={LIST_STATES.new} /></ul>);
  expect(text(unread)).toBe("Αδιάβαστη Χωρίς ενημέρωση ακόμη Χωρίς ενημέρωση ακόμη");   // under the name, or in the columns
  expect(unread).not.toContain("<a ");
  const plain = markup(<ul><ListRow to="/live?list=3" name="Πρωινό" counts={counts({ total: 1204, ...without })} /></ul>);
  expect(text(plain)).toBe("Πρωινό Κομμάτια 1.204 · Έχω αρχείο — · Ίσως — · Δεν βρέθηκε — 1.204 — — —");
  expect(plain).toContain('href="/live?list=3"');
});

const itemRow = (service: "youtube" | "spotify", over: Partial<LiveItem>) => markup(<ul><ItemRow service={service} item={item(over)} refresh={() => {}} /></ul>);

test("a ✓ opens the track and says why, a ? shows the likely file, the reason and the two answers", () => {
  const have = itemRow("youtube", { group: "have", why: "imported", file });
  expect(have).not.toContain("<button");   // a ✓ of the comparison is not his to take back
  expect(have).toContain('href="/unified?id=local%3A7"');
  expect(have).toContain('data-tip="Από κομμάτι που έχεις εισαγάγει."');
  expect(have).toMatch(/<a href="https:\/\/www\.youtube\.com\/watch\?v=made-up" target="_blank" rel="noreferrer"/);
  expect(whySure({ why: "same_track", file: { ...file, missing: true } })).toBe("Αρχείο σημειωμένο ως απόν στον κατάλογο.");
  const maybe = itemRow("youtube", { group: "maybe", why: "other_version", file });
  expect(text(maybe)).toBe("Aster - Signal Nightlabel 7:13 Μοιάζει με: ‹Aster – Signal› · 7:11 (στο YouTube 7:13) Ίσως άλλη εκδοχή Ναι, το ίδιο Όχι");
  const confirmed = itemRow("youtube", { group: "have", why: "confirmed", file, answered: true });
  expect(text(confirmed)).toBe("Aster - Signal Nightlabel 7:13 Αναίρεση");
  expect(confirmed).toContain('data-tip="Το επιβεβαίωσες εσύ."');
  expect(likelyFile(item({ file: { ...file, artist: null, duration_ms: null }, duration_ms: null }), "youtube")).toBe("Μοιάζει με: ‹Signal›");
  for (const why of Object.keys(WHY_MAYBE)) expect(whyMaybe(why)).toMatch(/^[Α-ΩΆΈΉΊΌΎΏ]/);
  // Spotify names the performer first, and an address that is not the service's own opens nothing.
  const spotify = itemRow("spotify", { title: "Signal", by: "Aster", url: "javascript:alert(1)" });
  expect(text(spotify)).toBe("Aster Signal 7:13");
  expect(spotify).not.toContain("<a ");
});

test("a service's row: the button of its state, off while a pause lasts, and «⋯» only for a connection", () => {
  const draw = (over: Partial<ServiceStatus>) => markup(<ul><LiveServiceRow row={service(over)} run={null} lists={null} reload={async () => null} /></ul>);
  const button = (html: string) => /<button[^>]*data-live-button[^>]*>/.exec(html)?.[0] ?? "";
  expect(button(draw({ state: "paused", reason: "quota", until: NOW }))).toContain('disabled=""');
  expect(button(draw({ state: "paused", reason: "stopped" }))).not.toContain('disabled=""');
  expect(draw({ state: "disconnecting", reason: "working" })).not.toContain("<button");
  expect(draw({ state: "not_connected", reason: "" })).not.toContain('aria-haspopup="menu"');
  expect(draw({ state: "needs_attention", reason: "signed_out" })).toContain('aria-haspopup="menu"');
});

test("the connect form asks for what its service needs, and the tick is required", () => {
  const form = (over: Partial<ServiceStatus>, clientId = "") => markup(<ConnectForm row={service(over)} help="" clientId={clientId}
    secret="" agreed={false} busy={false} error="" onClientId={() => {}} onSecret={() => {}} onAgreed={() => {}} />);
  const youtube = form({}), spotify = form({ service: "spotify", has_secret: false });
  expect(youtube).toContain('type="password"');
  expect(spotify).not.toContain('type="password"');
  for (const words of [SPOTIFY_REDIRECT, "Αντιγραφή", "180 ημέρες"]) expect(spotify).toContain(words);
  for (const html of [youtube, spotify]) {
    expect(html).toContain("Διάβασα την πολιτική απορρήτου και συμφωνώ να συγκρίνει το CrateMind τις λίστες μου με τα αρχεία μου.");
    expect(html).toContain("Από τη συλλογή σου δεν στέλνεται τίποτα.");
    expect(html).toContain("/docs/PRIVACY.md");
  }
  expect(youtube).toContain(SETUP.youtube.permissions.url);
  expect(spotify).toContain(SETUP.spotify.permissions.url);
  // «Αποθηκευμένο» stands only while the id is the one the secret was saved with.
  expect(form({}, "client")).toContain('placeholder="Αποθηκευμένο"');
  expect(form({}, "another")).not.toContain("Αποθηκευμένο");
  const row = service(), other = service({ service: "spotify", has_secret: false });
  expect(canConnect(row, "client", "", true)).toBe(true);
  expect(canConnect(row, "client", "", false)).toBe(false);
  expect(canConnect(row, "another", "", true)).toBe(false);
  expect(canConnect(row, "another", "secret", true)).toBe(true);
  expect(canConnect(other, "another", "", true)).toBe(true);
  expect(canConnect(other, "  ", "", true)).toBe(false);
});

test("the wait names the time left, Spotify's address, and asks about another account", () => {
  const wait = (name: "youtube" | "spotify", state: "waiting" | "checking" | "other_account") =>
    text(markup(<WaitingStep service={name} state={state} ends={Date.now() + 287_000} redirect={SPOTIFY_REDIRECT} error="" />));
  expect(wait("youtube", "waiting")).toBe("Συνέχισε στον browser σου… Απομένουν 4:47");
  expect(wait("spotify", "waiting")).toContain(`έχεις δηλώσει αυτή τη διεύθυνση: ${SPOTIFY_REDIRECT}`);
  expect(wait("youtube", "checking")).toBe("Η σύνδεση συνεχίζεται…");
  expect(wait("youtube", "other_account")).toContain("Τα στοιχεία του προηγούμενου και οι απαντήσεις σου θα σβηστούν από εδώ.");
  const pull = markup(<PullStep want={{ likes: true, lists: false }} busy={false} help="" error="" onWant={() => {}} />);
  expect([...pull.matchAll(/aria-checked="(\w+)"/g)].map(m => m[1])).toEqual(["true", "false"]);
});

test("nothing of a service is kept outside the page's own state", () => {
  for (const path of ["lib/liveLists.ts", "pages/LiveLists.tsx", "components/collections/ConnectDialog.tsx", "components/collections/LiveServiceRow.tsx",
    "components/CanonicalTrackCard.tsx"]) {
    expect(read(`../src/${path}`)).not.toMatch(/localStorage|sessionStorage|preferenceStorage|libraryListCache|setPref|usePref/);
  }
});

/* --- When it asks again ------------------------------------------------------------------------------------------------ */

test("a deadline thirty days ahead neither fires at once nor late: each timer waits an hour at most, then looks at the clock", () => {
  let now = NOW * 1000, woken = 0, next: { run: () => void; ms: number } | null = null;
  const waits: number[] = [];
  const clock = { now: () => now, set: (wake: () => void, ms: number) => { waits.push(ms); next = { run: wake, ms }; return 1; }, clear: () => { next = null; } };
  const tick = (late = 0) => { const { run: wake, ms } = next!; next = null; now += ms + late; wake(); };
  const at = NOW + 30 * 86400;
  wakeAt(at, () => { woken += 1; }, clock);
  while (!woken) {
    expect(now).toBeLessThan(at * 1000 + 1000);
    tick();
  }
  expect(now).toBe(at * 1000 + 1000);   // a second after it, by the clock
  expect(next).toBeNull();
  expect(Math.max(...waits)).toBe(LONGEST_WAIT_MS);
  expect(waits).toHaveLength(30 * 24 + 1);
  // A Mac that slept: the hour's timer comes a day late and finds the deadline behind it.
  wakeAt(now / 1000 + 7200, () => { woken += 1; }, clock);
  tick(86400_000);
  expect(woken).toBe(2);
  // Given up, nothing waits.
  wakeAt(at * 2, () => { woken += 1; }, clock)();
  expect(next).toBeNull();
});

let win: EventTarget & Record<string, unknown>, doc: EventTarget & Record<string, unknown>;
let saved: (readonly [string, PropertyDescriptor | undefined])[] = [];

/** The hooks below run on fakes of the window, the clock and the API. */
beforeEach(() => {
  win = new EventTarget() as typeof win;
  doc = Object.assign(new EventTarget(), { nodeType: 9, activeElement: null, defaultView: win, visibilityState: "visible" });
  win.document = doc;
  win.HTMLIFrameElement = class {};
  const globals = { document: doc, window: win, IS_REACT_ACT_ENVIRONMENT: true };
  saved = Object.keys(globals).map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
  for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  jest.useFakeTimers({ now: NOW * 1000 });
});
afterEach(() => {
  jest.useRealTimers();
  mock.restore();
  for (const [name, descriptor] of saved) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name);
  }
});

const settle = () => act(async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); });
const pass = async (ms: number) => { await act(async () => { jest.advanceTimersByTime(ms); }); await settle(); };
const fire = async (target: EventTarget, name: string) => { await act(async () => { target.dispatchEvent(new Event(name)); }); await settle(); };

async function mounted<T>(hook: () => T, body: (now: () => T, again: () => Promise<void>) => Promise<void>, start = "/live") {
  let current!: T;
  function Probe() { current = hook(); return null; }
  const container = Object.assign(new EventTarget(), { nodeType: 1, tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: doc });
  const root = createRoot(container as unknown as Element);
  try {
    const draw = () => act(async () => root.render(<MemoryRouter initialEntries={[start]}><Probe /></MemoryRouter>));
    await draw();
    await settle();
    await body(() => current, draw);
  } finally {
    await act(async () => root.unmount());
  }
}
const tablePage = () => { const live = useLiveStatus(); return { live, table: useLiveTable(live) }; };

test("nothing is polled while nothing runs; a run is followed every two seconds and its end reads the lists again", async () => {
  const asked = spyOn(api, "liveStatus").mockResolvedValue(status());
  const table = spyOn(api, "liveLists").mockResolvedValue(lists());
  const calls = () => [asked.mock.calls.length, table.mock.calls.length];
  await mounted(tablePage, async now => {
    await pass(60_000);
    expect(calls()).toEqual([1, 1]);
    const running = (over: Partial<LiveRun>) => status({ services: [service({ state: "running", reason: "lists" })], run: run(over), compare: "running" });
    asked.mockResolvedValue(running({ done: null, total: null }));
    await act(async () => { void now().live.reload(); });
    await settle();
    expect(calls()).toEqual([2, 2]);        // the start of a run
    asked.mockResolvedValue(running({ done: 5 }));
    await pass(POLL_MS);
    expect(calls()).toEqual([3, 3]);        // the lists are known now
    asked.mockResolvedValue(running({ done: 50 }));
    await pass(POLL_MS);
    await pass(POLL_MS);
    expect(calls()).toEqual([5, 3]);        // not at every list
    asked.mockResolvedValue(status());
    await pass(POLL_MS);
    expect(calls()).toEqual([6, 4]);        // its end
    await pass(60_000);
    expect(calls()).toEqual([6, 4]);
  });
});

test("the end of a pause, the window's focus and its return to sight each read again", async () => {
  const until = NOW + 600;
  const asked = spyOn(api, "liveStatus").mockResolvedValue(status({ services: [service({ state: "paused", reason: "slow_down", until })], next_wake: until }));
  const table = spyOn(api, "liveLists").mockResolvedValue(lists());
  await mounted(tablePage, async now => {
    await pass(599_000);
    expect(asked).toHaveBeenCalledTimes(1);
    asked.mockResolvedValue(status({ services: [service({ state: "paused", reason: "stopped" })] }));
    await pass(2_000);
    expect(asked).toHaveBeenCalledTimes(2);
    expect(now().live.status?.services[0]).toMatchObject({ reason: "stopped", until: null });
    const before = table.mock.calls.length;
    await fire(win, "focus");
    expect(asked).toHaveBeenCalledTimes(3);
    expect(table.mock.calls.length).toBe(before + 1);
    doc.visibilityState = "hidden";
    await fire(doc, "visibilitychange");
    expect(asked).toHaveBeenCalledTimes(3);
    doc.visibilityState = "visible";
    await fire(doc, "visibilitychange");
    expect(asked).toHaveBeenCalledTimes(4);
  });
});

test("an answer that gives a deadline already past is not asked for again and again", async () => {
  const asked = spyOn(api, "liveStatus").mockResolvedValue(status({ next_wake: NOW - 100 }));
  spyOn(api, "liveLists").mockResolvedValue(lists());
  await mounted(tablePage, async () => {
    for (let i = 0; i < 20; i += 1) await pass(1_000);
    expect(asked).toHaveBeenCalledTimes(2);
  });
});

test("a failed read is never zeros, and says why when the backend does", async () => {
  spyOn(api, "liveStatus").mockResolvedValueOnce(status()).mockRejectedValue(Object.assign(new Error("Απαιτείται ενημέρωση του CrateMind"), { code: "newer_file" }));
  spyOn(api, "liveLists").mockResolvedValueOnce({ compare: "ready", services: [{ service: "youtube", all: counts({ have: 99 }), lists: [] }] });
  await mounted(tablePage, async now => {
    expect(now().table).toMatchObject({ data: null, state: "failed" });
    await act(async () => { void now().live.reload(); });
    await settle();
    expect(now().live).toMatchObject({ state: "failed", error: "Απαιτείται ενημέρωση του CrateMind" });
  });
});

test("an answer without its comparison is asked for again until it has one", async () => {
  spyOn(api, "liveStatus").mockResolvedValue(status());
  const table = spyOn(api, "liveLists").mockResolvedValueOnce(lists({ compare: "running", services: [{ service: "youtube", all: counts(without), lists: [] }] })).mockResolvedValue(lists());
  await mounted(tablePage, async now => {
    expect(now().table.data?.services[0].all.have).toBeNull();
    await pass(POLL_MS);
    expect(now().table.data?.services[0].all.have).toBe(6);
    await pass(60_000);
    expect(table).toHaveBeenCalledTimes(2);
  });
});

function listPage() {
  const live = useLiveStatus(), [params, setParams] = useSearchParams(), { search } = useLocation();
  const view = readLive(params);
  return { live, list: useLiveItems(view, live), search, filter: (filter: "maybe" | "have") => setParams(liveParams({ ...view, filter }), { replace: true }) };
}

test("one list: a late answer is dropped, the search words stay out of the address, the name and its numbers stay", async () => {
  spyOn(api, "liveStatus").mockResolvedValue(status());
  let late!: (value: LiveItems) => void;
  const asked = spyOn(api, "liveItems").mockResolvedValueOnce(items());
  await mounted(listPage, async now => {
    await pass(200);
    expect(asked.mock.calls[0][0]).toBe("list=3");
    expect(now().list.items?.total).toBe(10);

    asked.mockImplementationOnce(() => new Promise<LiveItems>(resolve => { late = resolve; }));
    await act(async () => now().filter("have"));
    await pass(200);
    expect(now().search).toBe("?list=3&filter=have");
    // Another page is on its way: no rows of the old question, but the list's name and its numbers.
    expect(now().list.items).toBeNull();
    expect(now().list.head?.list?.name).toBe("Πρωινό set");
    expect(now().list.counts?.maybe).toBe(1);
    asked.mockResolvedValueOnce(items({ total: 1 }));
    await act(async () => now().filter("maybe"));
    await pass(200);
    await act(async () => late(items({ total: 6 })));
    await settle();
    expect(now().list.items?.total).toBe(1);

    asked.mockResolvedValueOnce(items({ total: 2, counts: counts({ total: 2, have: 0, maybe: 2, not_found: 0 }) }));
    await act(async () => now().list.setQ("aster "));
    expect(now().list.counts).toBeNull();            // numbers of other words are not these words' numbers
    await pass(200);
    expect(asked.mock.calls.at(-1)?.[0]).toBe("list=3&filter=maybe&q=aster");
    expect(now().search).toBe("?list=3&filter=maybe");
    expect(now().list.counts?.maybe).toBe(2);
  }, "/live?list=3");
});

test("a list that is gone says so, and another refusal does not", async () => {
  const words = "Η ενέργεια σταμάτησε από σφάλμα. Δοκίμασε ξανά.";
  spyOn(api, "liveStatus").mockResolvedValue(status());
  spyOn(api, "liveItems").mockRejectedValueOnce(Object.assign(new Error(words), { status: 500, code: "failed" }))
    .mockRejectedValueOnce(Object.assign(new Error(LIST_GONE), { status: 404, code: "list_gone" }));
  await mounted(listPage, async now => {
    await pass(200);
    expect(now().list).toMatchObject({ state: "failed", gone: false, items: null, counts: null, error: words });
    await act(async () => { void now().list.reload(); });
    await settle();
    expect(now().list).toMatchObject({ gone: true, items: null });
  }, "/live?list=9");
});

/* --- His answers, and the track card ------------------------------------------------------------------------------------ */

test("an answer: off while it is out, its row at once, then the list's own; a refusal says why and reads again", async () => {
  const maybe = item({ group: "maybe", why: "other_length", file }), next = { ...file, entity_id: "local:8", title: "Signal II" };
  let reply!: (row: LiveItem) => void, list = maybe;
  const asked = spyOn(api, "liveAnswer").mockImplementationOnce(() => new Promise<LiveItem>(resolve => { reply = resolve; }));
  const refresh = mock(() => {}), told = spyOn(toast, "error").mockReturnValue("");
  await mounted(() => useAnswer(list, refresh), async (now, again) => {
    await act(async () => { void now().say("different"); });
    expect(now()).toMatchObject({ working: true, item: maybe });
    expect(asked.mock.calls[0]).toEqual([1, "local:7", "different"]);
    await act(async () => reply({ ...maybe, file: next }));
    expect(now()).toMatchObject({ working: false, item: { file: next } });   // the next likely file, before the list is read
    expect(refresh).toHaveBeenCalledTimes(1);
    asked.mockResolvedValueOnce({ ...maybe, group: "have", why: "confirmed", file: next, answered: true });
    await act(async () => now().say("same"));
    expect(asked.mock.calls[1]).toEqual([1, "local:8", "same"]);
    expect(now().item.answered).toBe(true);
    list = item({ group: "not_found" });   // the list has been read again: it is what stands
    await again();
    expect(now().item).toBe(list);
    list = { ...maybe };
    await again();
    asked.mockRejectedValueOnce(new Error("Αυτό το κομμάτι δεν υπάρχει πια στη λίστα."));
    await act(async () => now().say("same"));
    expect(now()).toMatchObject({ working: false, item: maybe });   // as the list had it
    expect(told).toHaveBeenCalledWith("Αυτό το κομμάτι δεν υπάρχει πια στη λίστα.");
    expect(refresh).toHaveBeenCalledTimes(3);
  });
});

const line = (over: Partial<LiveCardLine> = {}): LiveCardLine => ({ service: "youtube", url: "https://www.youtube.com/watch?v=made-up", liked: true,
  lists: ["Πρωινό set", "Forest", "Goa"], expires_at: NOW + 30 * 86400, ...over });

test("a line of the track card names the Likes, the first list and how many more", () => {
  expect(cardLine(line())).toBe("YouTube · στα Likes · στη λίστα «Πρωινό set» και σε 2 ακόμη");
  expect(cardLine(line({ service: "spotify", liked: false, lists: ["Forest"] }))).toBe("Spotify · στη λίστα «Forest»");
  expect(cardLine(line({ lists: [] }))).toBe("YouTube · στα Likes");
  expect(cardLine(line({ liked: false, lists: [null] }))).toBe("YouTube · στη λίστα «Λίστα χωρίς όνομα»");
});

test("a line of the card goes at its own deadline, thirty days ahead or found behind on the window's return", async () => {
  const lines = [line(), line({ service: "spotify", expires_at: NOW + 7200 })];
  await mounted(() => useCardLines(lines), async now => {
    const left = () => now().map(row => row.service);
    expect(left()).toEqual(["youtube", "spotify"]);
    for (let hour = 0; hour < 2; hour += 1) await pass(LONGEST_WAIT_MS);
    expect(left()).toEqual(["youtube", "spotify"]);
    await pass(1000);
    expect(left()).toEqual(["youtube"]);
    for (let hour = 2; hour < 30 * 24 - 1; hour += 1) await pass(LONGEST_WAIT_MS);
    await pass(LONGEST_WAIT_MS - 2000);
    expect(left()).toEqual(["youtube"]);   // to the second before
    await pass(2000);
    expect(left()).toEqual([]);
  });
  // A Mac that slept: its timers stood still, and the window comes back after the deadline.
  await mounted(() => useCardLines(lines), async now => {
    expect(now()).toEqual([]);
  });
  jest.setSystemTime(NOW * 1000);
  await mounted(() => useCardLines(lines), async now => {
    expect(now()).toHaveLength(2);
    jest.setSystemTime((NOW + 31 * 86400) * 1000);
    await fire(win, "focus");
    expect(now()).toEqual([]);
  });
});

/* --- Where it shows ---------------------------------------------------------------------------------------------------- */

test("/live opens where the backend has the connections, with or without an identity library, in both profiles", () => {
  const base = { identity: false, analysis: true, artist_enrichment: false, backup_import: true, complete_backup: true };
  for (const profile of ["dj", "therapy"] as const) {
    for (const identity of [true, false]) {
      expect(canAccessRoute(parseCapabilities({ ...base, identity, live_connections: true }), "/live?list=3", profile)).toBe(true);
      expect(canAccessRoute(parseCapabilities({ ...base, identity, live_connections: false }), "/live", profile)).toBe(false);
      expect(canAccessRoute(parseCapabilities({ ...base, identity }), "/live", profile)).toBe(false);
    }
  }
  expect(() => parseCapabilities({ ...base, live_connections: "true" })).toThrow();
});
