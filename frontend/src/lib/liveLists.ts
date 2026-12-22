import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { api } from "./api";
import { formatClock } from "./trackStructure";
import { verifiedCount, verifiedList } from "./readWithTimeout";
import { useVerifiedRead } from "./useVerifiedRead";

/** «Ζωντανές λίστες» (`/live`): what `/api/streaming/live` answers (backend api/streaming_live.py), the words for its
 *  codes, and the page's reads. Plan `.omc/plans/2026-12-22-connections-pull-and-compare.md` §2 and §7. The words of a
 *  code are those of the backend's live_shapes.py; tests/liveLists.test.tsx reads that file and compares. Nothing a
 *  service said is ever stored here: no list cache, browser storage or preference. */

export type LiveService = "youtube" | "spotify";
export const LIVE_SERVICES: Record<LiveService, string> = { youtube: "YouTube", spotify: "Spotify" };

export type ServiceState = "disconnecting" | "running" | "not_connected" | "needs_attention" | "paused" | "ready";
export type ServiceStatus = {
  service: LiveService; state: ServiceState; reason: string; until: number | null; client_id: string | null; has_secret: boolean;
  account_name: string | null; sign_in_ends_at: number | null; want: { likes: boolean; lists: boolean }; last_pull_at: number | null;
  lists_done: number | null; lists_total: number | null;
};
export type LiveRun = { id: string; service: LiveService | null; phase: "lists" | "compare"; done: number | null; total: number | null };
export type LiveCompare = "ready" | "running" | "other_library" | "no_library";
export type LiveStatus = { services: ServiceStatus[]; run: LiveRun | null; compare: LiveCompare; next_wake: number | null };

export type ConnectStarted = { attempt: string; authorize_url: string; redirect_uri: string; expires_in: number };
export type AttemptState = "waiting" | "checking" | "other_account" | "done" | "cancelled" | "expired" | "failed";
export type LiveAttempt = { state: AttemptState; code?: string; expires_in: number };

export const FILTERS = ["total", "have", "maybe", "not_found"] as const;
export type LiveFilter = (typeof FILTERS)[number];
export const FILTER_LABELS: Record<LiveFilter, string> = { total: "Όλα", have: "Έχω αρχείο", maybe: "Ίσως", not_found: "Δεν βρέθηκε" };
/** The three of the comparison are null without one for this library: shown as «—», never as 0. */
export type LiveCounts = {
  total: number; have: number | null; maybe: number | null; not_found: number | null; unavailable: number; not_tracks: number; not_music: number;
};
export type LiveListHead = { id: number; kind: "likes" | "playlist"; name: string | null; url: string | null; state: "new" | "ok" | "unreadable"; read_at: number | null };
export type LiveList = LiveListHead & LiveCounts;
export type LiveServiceLists = { service: LiveService; all: LiveCounts; lists: LiveList[] };
export type LiveListsAnswer = { compare: LiveCompare; services: LiveServiceLists[] };
export type LiveFile = { entity_id: string; title: string | null; artist: string | null; duration_ms: number | null; missing: boolean };
export type LiveItem = {
  entry: number | null; item: number; title: string | null; by: string | null; duration_ms: number | null; url: string | null;
  group: "have" | "maybe" | "not_found" | "not_music" | null; why: string | null; file: LiveFile | null; answered: boolean;
};
export type LiveDecision = "same" | "different" | "clear";
/** One service's line on a track's card (backend streaming_sync/live_card.py): where the track is there, until when. */
export type LiveCardLine = { service: LiveService; url: string | null; liked: boolean; lists: (string | null)[]; expires_at: number };
export type LiveItems = {
  compare: LiveCompare; list: (LiveListHead & { service: LiveService }) | null; counts: LiveCounts; total: number; offset: number;
  limit: number; items: LiveItem[];
};

/* --- The words (live_shapes.py) ----------------------------------------------------------------------------------- */

/** The first state that applies, its reasons and its button. */
export const STATES: Record<ServiceState, { lead: string; reasons: Record<string, string>; button: string }> = {
  disconnecting: { lead: "", reasons: {
    working: "Αποσυνδέεται…",
    not_removed: "Τα στοιχεία σβήστηκαν, αλλά ο κωδικός της σύνδεσης δεν αφαιρέθηκε.",
  }, button: "Δοκίμασε ξανά" },
  running: { lead: "", reasons: {
    lists: "Ενημέρωση λιστών… {done} από {total}",
    compare: "Σύγκριση με τη συλλογή σου…",
  }, button: "Διακοπή" },
  not_connected: { lead: "Δεν έχει συνδεθεί.", reasons: {}, button: "Σύνδεση…" },
  needs_attention: { lead: "Χρειάζεται κάτι από εσένα:", reasons: {
    signed_out: "η σύνδεση έληξε",
    bad_client: "το Client ID ή το secret δεν γίνεται δεκτό",
    api_off: "το YouTube Data API δεν είναι ενεργό",
    no_scope: "λείπει η άδεια ανάγνωσης",
    no_channel: "ο λογαριασμός δεν έχει κανάλι YouTube",
    store_unavailable: "ο χώρος κωδικών του υπολογιστή δεν είναι διαθέσιμος",
  }, button: "Δες τι χρειάζεται…" },
  paused: { lead: "Αποθηκεύτηκαν {done} από {total} λίστες.", reasons: {
    quota: "Το σημερινό όριο του {service} τελείωσε· συνέχισε μετά τις {time}.",
    slow_down: "Το {service} ζήτησε παύση έως τις {time}.",
    stopped: "Η ενημέρωση σταμάτησε.",
    offline: "Δεν υπάρχει σύνδεση στο internet.",
    down: "Το {service} δεν απαντά τώρα.",
    unknown: "Ήρθε μια απάντηση που δεν αναγνωρίζεται.",
  }, button: "Συνέχεια" },
  ready: { lead: "Συνδεδεμένο ως ‹{name}›", reasons: {
    never: "δεν έχει γίνει ενημέρωση ακόμη",
    done: "ενημερώθηκε {when}",
    expired: "οι λίστες έληξαν μετά από 30 ημέρες και σβήστηκαν",
  }, button: "Ενημέρωση…" },
};
/** Where a phrase above does not fit a service, its own: looked for here first. */
export const FOR_SERVICE: Partial<Record<LiveService, Record<string, string>>> = {
  spotify: {
    bad_client: "το Client ID δεν γίνεται δεκτό",
    no_scope: "λείπει η άδεια ανάγνωσης ή ο λογαριασμός δεν έχει προστεθεί στην εφαρμογή σου (User Management)",
    quota: "Το όριο του {service} τελείωσε· συνέχισε μετά τις {when}.",
    slow_down: "Το {service} ζήτησε παύση έως τις {when}.",
  },
};
/** After the reason of `ready`, from this many days before a sign-in ends by itself (Spotify's, after 180 days). */
export const SIGN_IN_WARNING = 14;
export const SIGN_IN_ENDS = {
  days: "η σύνδεση λήγει σε {n} ημέρες",
  last_day: "η σύνδεση λήγει σε λιγότερο από μία ημέρα",
};
export const ATTEMPT_STATES: Record<AttemptState, string> = {
  waiting: "Συνέχισε στον browser σου…",
  checking: "Η σύνδεση συνεχίζεται…",
  other_account: "Αυτός είναι άλλος λογαριασμός. Τα στοιχεία του προηγούμενου και οι απαντήσεις σου θα σβηστούν από εδώ.",
  done: "",
  cancelled: "Η σύνδεση ακυρώθηκε. Δεν αποθηκεύτηκε τίποτα.",
  expired: "Πέρασε ο χρόνος χωρίς απάντηση.",
  failed: "",
};
export const SIGN_IN_FAILURES: Record<string, string> = {
  save_refused: "Ο χώρος κωδικών του υπολογιστή δεν επέτρεψε την αποθήκευση, οπότε η σύνδεση δεν έγινε.",
  no_refresh_token: "Δεν δόθηκε μόνιμη σύνδεση. Αφαίρεσε το CrateMind από τις συνδεδεμένες εφαρμογές και δοκίμασε ξανά.",
  port_taken: "Ένα άλλο πρόγραμμα εμποδίζει τη σύνδεση. Κλείσε το ή κάνε επανεκκίνηση του υπολογιστή και δοκίμασε ξανά.",
};
export const LIST_STATES: Record<LiveListHead["state"], string> = { new: "Χωρίς ενημέρωση ακόμη", ok: "", unreadable: "Δεν είναι διαθέσιμη" };
export const WHY_SURE: Record<string, string> = {
  same_track: "Ίδιος καλλιτέχνης, τίτλος και διάρκεια.",
  confirmed: "Το επιβεβαίωσες εσύ.",
  imported: "Από κομμάτι που έχεις εισαγάγει.",
};
export const WHY_MAYBE: Record<string, string> = {
  other_length: "άλλη διάρκεια",
  length_unknown: "άγνωστη διάρκεια",
  other_version: "ίσως άλλη εκδοχή",
  title_matches: "ταιριάζει μόνο ο τίτλος",
  channel_name: "ταιριάζει το όνομα του καναλιού",
  similar_title: "παρόμοιος τίτλος",
  two_files: "ταιριάζουν δύο αρχεία",
};
/** His answers on a «Ίσως» row, and what takes back a «Ναι». */
export const DECISIONS: Record<LiveDecision, string> = { same: "Ναι, το ίδιο", different: "Όχι", clear: "Αναίρεση" };
export const COMPARING = "Σύγκριση με τη συλλογή σου…";
export const NO_LIBRARY = "Για τη σύγκριση χρειάζονται οι «Πηγές»· πάτησε «Ενεργοποίηση» εκεί.";
export const LIST_GONE = "Αυτή η λίστα δεν υπάρχει πια εδώ.";
export const ESTIMATES = "Τα ✓ και ? είναι εκτιμήσεις του CrateMind· «Δεν βρέθηκε» δεν σημαίνει ότι σίγουρα δεν το έχεις.";

/** What to do about each reason of «Χρειάζεται κάτι από εσένα», in the dialog; also the words of a sign-in that failed
 *  for it. Spotify has no secret and no API to turn on. */
export function attentionHelp(reason: string, service: LiveService): string {
  return ({
    signed_out: "Η σύνδεση έληξε. Πάτησε «Σύνδεση» για να συνδεθείς ξανά· οι λίστες και οι απαντήσεις σου μένουν.",
    bad_client: service === "spotify"
      ? "Το Client ID δεν γίνεται δεκτό. Αντίγραψέ το ξανά από το Developer Dashboard."
      : "Το Client ID ή το secret δεν γίνεται δεκτό. Αντίγραψέ τα ξανά από το Google Cloud. Αν έχασες το secret, φτιάξε στο ίδιο project νέο client τύπου «Desktop app».",
    api_off: "Το YouTube Data API δεν είναι ενεργό. Κάνε το βήμα 4 και πάτησε ξανά «Σύνδεση». Αν το ενεργοποίησες μόλις τώρα, περίμενε λίγα λεπτά.",
    no_scope: service === "spotify"
      ? "Λείπει η άδεια ανάγνωσης ή ο λογαριασμός δεν έχει προστεθεί στην εφαρμογή σου. Δες το βήμα 5, πάτησε «Σύνδεση» και δώσε στον browser την άδεια που ζητά το CrateMind."
      : "Λείπει η άδεια ανάγνωσης. Πάτησε «Σύνδεση» και δώσε στον browser την άδεια που ζητά το CrateMind.",
    no_channel: "Ο λογαριασμός δεν έχει κανάλι YouTube. Συνδέσου με τον λογαριασμό που έχει τις λίστες σου.",
    store_unavailable: "Ο χώρος κωδικών του υπολογιστή δεν είναι διαθέσιμος. Ξεκλείδωσέ τον, επίτρεψέ τον στο CrateMind αν ερωτηθείς, και δοκίμασε ξανά.",
  } as Record<string, string>)[reason] ?? "";
}

/** The end of a sign-in in words: how it ended, or why it failed. */
export function attemptEnd(attempt: Pick<LiveAttempt, "state" | "code">, service: LiveService): string {
  const code = attempt.code ?? "";
  return ATTEMPT_STATES[attempt.state] || SIGN_IN_FAILURES[code] || attentionHelp(code, service)
    || (STATES.paused.reasons[code] ?? STATES.paused.reasons.unknown).replace("{service}", LIVE_SERVICES[service]);
}

const pad = (n: number) => String(n).padStart(2, "0");
/** His local time of an instant in UTC seconds: «14:20», «2 Δεκ» and «22 Δεκ, 14:05». */
export const clockText = (at: number) => { const date = new Date(at * 1000); return `${pad(date.getHours())}:${pad(date.getMinutes())}`; };
export const dayText = (at: number) => new Date(at * 1000).toLocaleDateString("el-GR", { day: "numeric", month: "short" });
export const whenText = (at: number) => `${dayText(at)}, ${clockText(at)}`;
export const lengthText = (ms: number | null) => (ms ? formatClock(ms / 1000) : "");

/** «η σύνδεση λήγει σε 9 ημέρες», in its last days only; the days left, rounded up. */
function signInEnds(at: number | null, now: number): string {
  const days = at === null ? Infinity : Math.ceil((at - now) / 86400);
  if (days < 1 || days > SIGN_IN_WARNING) return "";
  return days === 1 ? SIGN_IN_ENDS.last_day : SIGN_IN_ENDS.days.replace("{n}", String(days));
}

/** The one sentence of a service's row. */
export function stateSentence(row: ServiceStatus, run: LiveRun | null, fmt: (n: number) => string, now = Date.now() / 1000): string {
  const { lead, reasons } = STATES[row.state];
  const at = row.until ?? row.last_pull_at;
  const reason = (FOR_SERVICE[row.service]?.[row.reason] ?? reasons[row.reason] ?? "")
    .replace("{service}", LIVE_SERVICES[row.service])
    .replace("{time}", row.until ? clockText(row.until) : "")
    .replace("{when}", at ? whenText(at) : "").trimEnd();
  const counted = (text: string, done: number | null, total: number | null) =>
    done === null || total === null ? null : text.replace("{done}", fmt(done)).replace("{total}", fmt(total));
  if (row.state === "running") {
    const own = run?.service === row.service ? run : null;
    // Until the lists are counted there is nothing to count from.
    return counted(reason, own?.done ?? null, own?.total ?? null) ?? reason.replace(" {done} από {total}", "");
  }
  if (row.state === "paused") {
    const saved = counted(row.lists_done === 1 ? lead.replace("Αποθηκεύτηκαν", "Αποθηκεύτηκε") : lead, row.lists_done, row.lists_total);
    return [saved, reason].filter(Boolean).join(" ");
  }
  if (row.state === "ready") {
    return [row.account_name ? lead.replace("{name}", row.account_name) : "Συνδεδεμένο", reason, signInEnds(row.sign_in_ends_at, now)].filter(Boolean).join(" · ");
  }
  return [lead, reason].filter(Boolean).join(" ");
}

/** The row's button, or "" while there is nothing to press. */
export const stateButton = (row: Pick<ServiceStatus, "state" | "reason">) =>
  row.state === "disconnecting" && row.reason !== "not_removed" ? "" : STATES[row.state].button;

/** «N δεν είναι διαθέσιμα · M επεισόδια ή τοπικά αρχεία του Spotify · K Likes δεν είναι μουσική», a zero part left out. */
export function leftOutLine(counts: Pick<LiveCounts, "unavailable" | "not_tracks" | "not_music">, fmt: (n: number) => string): string {
  const part = (n: number, one: string, many: string) => (n ? `${fmt(n)} ${n === 1 ? one : many}` : "");
  return [
    part(counts.unavailable, "δεν είναι διαθέσιμο", "δεν είναι διαθέσιμα"),
    part(counts.not_tracks, "επεισόδιο ή τοπικό αρχείο του Spotify", "επεισόδια ή τοπικά αρχεία του Spotify"),
    part(counts.not_music, "Like δεν είναι μουσική", "Likes δεν είναι μουσική"),
  ].filter(Boolean).join(" · ");
}

/** «Μοιάζει με: ‹Καλλιτέχνης – Τίτλος› · 7:11 (στο YouTube 7:13)», a length that is unknown left out. */
export function likelyFile(item: Pick<LiveItem, "file" | "duration_ms">, service: LiveService): string {
  const name = [item.file?.artist, item.file?.title].filter(Boolean).join(" – ");
  const mine = lengthText(item.file?.duration_ms ?? null), theirs = lengthText(item.duration_ms);
  return `Μοιάζει με: ‹${name}›${mine ? ` · ${mine}` : ""}${theirs ? ` (στο ${LIVE_SERVICES[service]} ${theirs})` : ""}`;
}

/** Why a ✓ is one; a file whose stored flag says it is away says so first. */
export const whySure = (item: Pick<LiveItem, "file" | "why">) =>
  item.file?.missing ? "Αρχείο σημειωμένο ως απόν στον κατάλογο." : WHY_SURE[item.why ?? ""] ?? "";

/** Why a ? asks, as a line of its own. */
export function whyMaybe(why: string | null): string {
  const text = WHY_MAYBE[why ?? ""] ?? "";
  return text && text[0].toUpperCase() + text.slice(1);
}

export const listName = (list: Pick<LiveListHead, "name">) => list.name || "Λίστα χωρίς όνομα";
export const allOf = (service: LiveService) => `Όλα από το ${LIVE_SERVICES[service]}`;

/** «YouTube · στα Likes · στη λίστα «Χ» και σε 2 ακόμη». */
export function cardLine({ service, liked, lists }: LiveCardLine): string {
  const more = lists.length > 1 ? ` και σε ${lists.length - 1} ακόμη` : "";
  return [LIVE_SERVICES[service], liked && "στα Likes", lists.length > 0 && `στη λίστα «${listName({ name: lists[0] })}»${more}`].filter(Boolean).join(" · ");
}

/** What a disconnect takes: the lists and every entry of theirs; without numbers while the lists are not known. */
export function whatGoes(lists: LiveList[] | null, service: LiveService, fmt: (n: number) => string): string {
  const forgotten = "ξεχνιούνται τα «Ναι» και «Όχι» σου";
  if (!lists) return `Σβήνονται από εδώ οι λίστες του ${LIVE_SERVICES[service]} και ${forgotten}.`;
  const entries = lists.reduce((sum, list) => sum + list.total + list.unavailable + list.not_tracks + list.not_music, 0);
  if (!lists.length) return `Δεν υπάρχουν λίστες του ${LIVE_SERVICES[service]} εδώ· ${forgotten}.`;
  const one = lists.length === 1;
  return `${one ? "Σβήνεται" : "Σβήνονται"} από εδώ ${fmt(lists.length)} ${one ? "λίστα" : "λίστες"} με ${fmt(entries)} ${entries === 1 ? "κομμάτι" : "κομμάτια"} και ${forgotten}.`;
}

/* --- The address -------------------------------------------------------------------------------------------------- */

/** A list by our own number, or everything of a service; neither is the table of lists. */
export type LiveView = { list: number | null; service: LiveService | null; filter: LiveFilter; offset: number };

export function readLive(params: URLSearchParams): LiveView {
  const whole = (name: string) => { const n = Number(params.get(name)); return Number.isSafeInteger(n) && n > 0 ? n : null; };
  const list = whole("list"), service = params.get("service") as LiveService, filter = params.get("filter") as LiveFilter;
  return {
    list, service: list === null && Object.keys(LIVE_SERVICES).includes(service) ? service : null,
    filter: FILTERS.includes(filter) ? filter : "total", offset: whole("offset") ?? 0,
  };
}

/** The address of a view, defaults left out. The search words are not in it. */
export function liveParams(view: Partial<LiveView>): URLSearchParams {
  const params = new URLSearchParams();
  if (view.list) params.set("list", String(view.list));
  else if (view.service) params.set("service", view.service);
  if (view.filter && view.filter !== "total") params.set("filter", view.filter);
  if (view.offset) params.set("offset", String(view.offset));
  return params;
}
export const liveHref = (view: Partial<LiveView>) => `/live?${liveParams(view)}`;

/** The request of a view: its address, the search words and «Εμφάνιση». */
export function itemsQuery(view: LiveView, q: string, other: boolean): string {
  const params = liveParams(view);
  if (q) params.set("q", q);
  if (other) params.set("other", "1");
  return params.toString();
}

/* --- Answers that can be trusted; anything else is a failed read, never zeros ---------------------------------------- */

function verifiedCounts(counts: LiveCounts): void {
  for (const count of [counts?.total, counts?.unavailable, counts?.not_tracks, counts?.not_music]) verifiedCount({ count });
  const compared = [counts.have, counts.maybe, counts.not_found];
  if (compared.every(count => count === null)) return;
  for (const count of compared) verifiedCount({ count: count as number });
  if (counts.have! + counts.maybe! + counts.not_found! !== counts.total) throw new Error("Οι αριθμοί δεν συμφωνούν.");
}

export function verifiedStatus(value: LiveStatus): LiveStatus {
  for (const row of verifiedList(value?.services)) if (!STATES[row.state]) throw new Error("Άγνωστη κατάσταση σύνδεσης.");
  return value;
}

export function verifiedLists(value: LiveListsAnswer): LiveListsAnswer {
  for (const { all, lists } of verifiedList(value?.services)) [all, ...verifiedList(lists)].forEach(verifiedCounts);
  return value;
}

export function verifiedItems(value: LiveItems): LiveItems {
  verifiedList(value?.items);
  verifiedCounts(value.counts);
  verifiedCount({ count: value.total });
  verifiedCount({ count: value.offset });
  return value;
}

/* --- When to read again --------------------------------------------------------------------------------------------- */

export const POLL_MS = 2000;
/** `setTimeout` fires at once for anything above 24.8 days, and a sleeping Mac's timers stand still: a timer waits at
 *  most this long and then looks at the clock. */
export const LONGEST_WAIT_MS = 3_600_000;

type Clock = { now(): number; set(run: () => void, ms: number): unknown; clear(timer: unknown): void };
const CLOCK: Clock = { now: Date.now, set: (run, ms) => setTimeout(run, ms), clear: timer => clearTimeout(timer as number) };

/** Calls `wake` once when the clock has passed `at` (UTC seconds); returns the way to give up. */
export function wakeAt(at: number, wake: () => void, clock: Clock = CLOCK): () => void {
  let timer: unknown;
  const wait = () => {
    const left = (at + 1) * 1000 - clock.now();   // a second later, since the backend's clock has whole ones
    timer = clock.set(() => { if ((at + 1) * 1000 > clock.now()) wait(); else wake(); }, Math.min(Math.max(left, 0), LONGEST_WAIT_MS));
  };
  wait();
  return () => clock.clear(timer);
}

/** The lines of a track's card that have not reached their deadline: each goes at its own, also with the card left open,
 *  and the window's return looks again. */
export function useCardLines(lines: LiveCardLine[] | undefined): LiveCardLine[] {
  const [now, setNow] = useState(() => Date.now());
  const left = (lines ?? []).filter(line => line.expires_at * 1000 > now);
  const next = Math.min(...left.map(line => line.expires_at));
  useEffect(() => {
    if (next === Infinity) return;
    const look = () => setNow(Date.now());
    const giveUp = wakeAt(next, look);
    window.addEventListener("focus", look);
    return () => { giveUp(); window.removeEventListener("focus", look); };
  }, [next]);
  return left;
}

const comparing = (compare: LiveCompare | undefined) => compare === "running" || compare === "other_library";

/** Something moves without him: a run, a comparison that is about to start, a disconnect. */
export const statusMoves = (status: LiveStatus) =>
  status.run !== null || comparing(status.compare) || status.services.some(row => row.state === "disconnecting" && row.reason !== "not_removed");

/** What a list or the table depends on: another value means that they are read again. A run counts at its start, when
 *  its lists are known, when it compares and at its end, never at each list. */
const contentStamp = ({ run, compare, services }: LiveStatus) =>
  JSON.stringify([run && [run.id, run.phase, run.total !== null], compare, services.map(row => [row.service, row.state, row.reason])]);

/** The words of the last read that failed («Απαιτείται ενημέρωση του CrateMind» comes this way), until one succeeds. */
function useReadError<T>(read: (signal: AbortSignal) => Promise<T>) {
  const [error, setError] = useState("");
  const wrapped = useCallback(async (signal: AbortSignal) => {
    try {
      const value = await read(signal);
      setError("");
      return value;
    } catch (cause) {
      if (!signal.aborted) setError((cause as Error).message);
      throw cause;
    }
  }, [read]);
  return { error, read: wrapped };
}

/**
 * The state of the connections: asked for every two seconds while something moves, and again when the next thing
 * expires or a pause ends (`next_wake`) and when the window comes back. `stamp` is what the page's other reads follow.
 */
export function useLiveStatus() {
  const { error, read } = useReadError(useCallback(async (signal: AbortSignal) => verifiedStatus(await api.liveStatus(signal)), []));
  const { data: status, state, reload } = useVerifiedRead(read);
  const [visit, setVisit] = useState(0);
  const refresh = useCallback(() => { setVisit(count => count + 1); return reload(); }, [reload]);

  const moves = status !== null && statusMoves(status);
  useEffect(() => {
    if (!moves || state === "loading") return;
    const timer = setTimeout(() => void reload(), POLL_MS);
    return () => clearTimeout(timer);
  }, [moves, state, status, reload]);

  const wake = status?.next_wake ?? null;
  useEffect(() => (wake === null ? undefined : wakeAt(wake, () => void refresh())), [wake, refresh]);

  useEffect(() => {
    const back = () => { if (document.visibilityState !== "hidden") void refresh(); };
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, [refresh]);

  return { status, state, error, reload, refresh, stamp: status && `${visit} ${contentStamp(status)}` };
}
export type LiveStatusRead = ReturnType<typeof useLiveStatus>;

/** An answer without its comparison (one was just started, or an activation had the library) is asked for again, when
 *  nothing else is about to do it: while something moves, `stamp` says when it is over. */
function useUntilCompared(compare: LiveCompare | undefined, state: string, live: LiveStatusRead) {
  const { status, refresh } = live;
  const waits = comparing(compare) && state !== "loading" && live.state !== "loading" && status !== null && !statusMoves(status);
  useEffect(() => {
    if (!waits) return;
    const timer = setTimeout(() => void refresh(), POLL_MS);
    return () => clearTimeout(timer);
  }, [waits, refresh]);
}

/** The table of lists. The last good answer stays while a newer one is on its way. */
export function useLiveTable(live: LiveStatusRead) {
  const { stamp } = live;
  const { error, read } = useReadError(useCallback(
    // `stamp` is not read here: another one asks for another read.
    async (signal: AbortSignal) => verifiedLists(await api.liveLists(signal)), [stamp]));
  const table = useVerifiedRead(read, { enabled: stamp !== null });
  useUntilCompared(table.data?.compare, table.state, live);
  return { ...table, error };
}

type Answer = { query: string; words: string; gone: boolean; items: LiveItems | null };

/**
 * One list: the filter and the page come from the address, the search words live here. `head` is the last answer of
 * this list, whatever its filter, so its name and its numbers stay while another page is read; `items` is there only
 * when it answers what is asked now. A late answer to an older question is dropped by `useVerifiedRead`.
 */
export function useLiveItems(view: LiveView, live: LiveStatusRead) {
  const { stamp } = live;
  const [q, setQ] = useState("");
  const [other, setOther] = useState(false);
  const words = q.trim();
  const query = itemsQuery(view, words, other);
  const { error, read } = useReadError(useCallback(async (signal: AbortSignal): Promise<Answer> => {
    try {
      return { query, words, gone: false, items: verifiedItems(await api.liveItems(query, signal)) };
    } catch (cause) {
      if ((cause as { code?: string }).code !== "list_gone") throw cause;
      return { query, words, gone: true, items: null };
    }
    // `stamp` is not read here: another one asks for another read.
  }, [query, words, stamp]));
  const { data, state, reload } = useVerifiedRead(read, { enabled: stamp !== null, delay: 180 });
  useUntilCompared(data?.items?.compare, state, live);
  return {
    q, setQ, other, showOther: () => setOther(true), state, error, reload, gone: data?.gone ?? false, head: data?.items ?? null,
    counts: data?.words === words ? data.items?.counts ?? null : null, items: data?.query === query ? data.items : null,
  };
}

/**
 * A row and his answers to it. Until the list has been read again (`refresh`) the row is the one that the answer
 * brought, so the next likely file is there at once; `working` while the request is out. A refusal, for a track or a
 * file that is gone, reads the list again too.
 */
export function useAnswer(read: LiveItem, refresh: () => unknown) {
  const [answer, setAnswer] = useState<{ to: LiveItem; row: LiveItem } | null>(null);
  const [working, setWorking] = useState(false);
  const item = answer?.to === read ? answer.row : read;
  async function say(decision: LiveDecision) {
    setWorking(true);
    try {
      setAnswer({ to: read, row: await api.liveAnswer(item.item, item.file!.entity_id, decision) });
    } catch (cause) {
      toast.error((cause as Error).message);
    } finally {
      setWorking(false);
      void refresh();
    }
  }
  return { item, working, say };
}

/** Scroll positions by the router's location key, given back once on Back, Forward or the list's own back link. */
export const scrolls = new Map<string, number>();
