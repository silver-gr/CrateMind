// Settings › «Αντίγραφα ασφαλείας»: the kept backup bundles and restoring one (backend api/backups.py,
// services/restore.py). Everything the user reads about a restore is written here.

/** What asked for a copy, as the bundle's manifest records it; null when it cannot be told (an older bundle). */
export type BackupOrigin =
  | "launch" | "upgrade" | "conversion" | "removal" | "pre_restore" | "activation" | "file_import" | "metadata_import" | "vocabulary"
  | "replace_file";

export type BackupBundle = {
  name: string;
  created_at: string;
  origin: BackupOrigin | null;
  /** Bytes of the databases inside. */
  size: number;
  tracks: number | null;
  /** The bundle holds the identity library (collections and source links) beside the catalog. */
  identity: boolean;
  /** The copy taken before the last restore: no prune deletes or counts it. */
  kept: boolean;
};

export type RestorePending = { bundle: string; bundle_created_at: string | null; requested_at: string | null; kept: string | null };

export type RestoreOutcome = {
  ok: boolean;
  at: string | null;
  bundle: string | null;
  bundle_created_at: string | null;
  kept: string | null;
  /** The backend's Greek sentence for a restore that was not made. */
  reason: string | null;
  /** Folders or files that could not be moved beside the restored library, and where they stayed. */
  left: string[] | null;
  old_folder: string | null;
  mix_notice?: string | null;
};

export type BackupsOverview = {
  backups: BackupBundle[];
  folder: string;
  /** The open library has an identity library. */
  identity: boolean;
  pending: RestorePending | null;
  outcome: RestoreOutcome | null;
  /** The pin file is damaged, so no prune deletes anything. */
  pin_unreadable: boolean;
};

export type RestoreRequested = { pending: RestorePending; restart: "automatic" | "manual" };

const ORIGIN_LABEL: Record<BackupOrigin, string> = {
  launch: "Στο άνοιγμα της εφαρμογής",
  upgrade: "Πριν από αναβάθμιση",
  conversion: "Πριν από μετατροπή παλιών πεδίων",
  removal: "Πριν από αφαίρεση tracks",
  pre_restore: "Πριν από επαναφορά",
  activation: "Πριν από την ενεργοποίηση των Πηγών",
  file_import: "Πριν από εισαγωγή αρχείου υπηρεσίας",
  metadata_import: "Πριν από εισαγωγή metadata από JSON",
  vocabulary: "Πριν από διαγραφή λεξιλογίου ή τιμής",
  replace_file: "Πριν από αντικατάσταση αρχείου",
};

/** The causes this file has words for; the backend's list is `ORIGINS` in services/restore.py. */
export const BACKUP_ORIGINS = Object.keys(ORIGIN_LABEL) as BackupOrigin[];

/** «30 Νοεμβρίου 2026, 09:12», in the device's own time zone; the raw text when it is no date. */
export function backupDate(iso: string | null | undefined, timeZone?: string): string {
  const date = iso ? new Date(iso) : null;
  if (!date || Number.isNaN(date.getTime())) return iso ?? "";
  const day = date.toLocaleDateString("el-GR", { day: "numeric", month: "long", year: "numeric", timeZone });
  const time = date.toLocaleTimeString("el-GR", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone });
  return `${day}, ${time}`;
}

/** «182 MB», «1,4 GB», «640 KB». */
export function backupSize(bytes: number): string {
  const number = (value: number, digits: number) => value.toLocaleString("el-GR", { maximumFractionDigits: digits });
  if (bytes >= 1024 ** 3) return `${number(bytes / 1024 ** 3, 1)} GB`;
  if (bytes >= 1024 ** 2) return `${number(bytes / 1024 ** 2, 0)} MB`;
  return `${number(Math.max(1, bytes / 1024), 0)} KB`;
}

/** The line under a bundle's date: what made it, how many tracks, how big. A fact that is not known is left out. */
export function backupFacts(bundle: BackupBundle): string {
  const parts: string[] = [];
  if (bundle.origin && ORIGIN_LABEL[bundle.origin]) parts.push(ORIGIN_LABEL[bundle.origin]);
  if (bundle.tracks !== null) parts.push(bundle.tracks === 1 ? "1 κομμάτι" : `${bundle.tracks.toLocaleString("el-GR")} κομμάτια`);
  parts.push(backupSize(bundle.size));
  return parts.join(" · ");
}

export const KEPT_NOTE = "Η συλλογή όπως ήταν πριν από την τελευταία επαναφορά. Κρατιέται πέρα από το όριο, μέχρι την επόμενη επαναφορά.";

export const LIST_HELP = "Κάθε αντίγραφο είναι ολόκληρη η συλλογή όπως ήταν εκείνη τη στιγμή. Η «Επαναφορά…» τη γυρίζει εκεί· πρώτα κρατιέται αντίγραφο της σημερινής.";
export const PIN_UNREADABLE = "Το αρχείο «pinned.json» στον φάκελο των αντιγράφων δεν διαβάζεται. Μέχρι να το σβήσεις, κανένα παλιό αντίγραφο δεν σβήνεται και ο φάκελος μεγαλώνει με κάθε άνοιγμα της εφαρμογής.";
export const LIST_EMPTY = "Δεν υπάρχει ακόμη αντίγραφο ασφαλείας. Το πρώτο γίνεται την επόμενη φορά που θα ανοίξει η εφαρμογή.";
export const RESTARTING = "Το CrateMind κλείνει και ανοίγει ξανά για να γίνει η επαναφορά…";
export const RESTART_BY_HAND = "Κλείσε και άνοιξε ξανά το CrateMind για να ολοκληρωθεί η επαναφορά.";

/** A restore that waits for the next start (the app did not restart by itself). */
export function pendingLine(pending: RestorePending): string {
  return `Περιμένει επαναφορά στο αντίγραφο με ημερομηνία ${backupDate(pending.bundle_created_at)}. ${RESTART_BY_HAND}`;
}

export type RestoreConfirm = { title: string; paragraphs: string[]; warning: string | null; button: string };

/** The dialog of «Επαναφορά…»: what happens, what comes back with this bundle, what does not change. */
export function restoreConfirm(bundle: BackupBundle, libraryHasIdentity: boolean): RestoreConfirm {
  const when = backupDate(bundle.created_at);
  const identity = bundle.identity
    ? " Μαζί γυρίζουν και οι λίστες με τους συνδέσμους πηγών (SoundCloud, Spotify), όπως ήταν τότε."
    : "";
  return {
    title: "Επαναφορά της συλλογής;",
    paragraphs: [
      `Η συλλογή γυρίζει όπως ήταν στις ${when}· ό,τι άλλαξες μετά χάνεται από τη συλλογή, αλλά πρώτα κρατιέται νέο αντίγραφο της σημερινής.`,
      "Γυρίζουν πίσω: τα κομμάτια και η ανάλυσή τους, οι αξιολογήσεις, τα tags και τα λεξιλόγια, τα cues, τα downbeats και τα "
        + `beatgrids, τα sets με τις μεταβάσεις τους, τα crates, το ιστορικό και οι αποφάσεις για ονόματα και καλλιτέχνες.${identity}`,
      "Δεν αλλάζουν: τα αρχεία μουσικής, οι φάκελοι μουσικής, οι εξαγωγές, οι εγγραφές σου και οι ρυθμίσεις (εκτός από τον "
        + "διακόπτη «Καθαρά ονόματα», που γυρίζει μαζί με τη συλλογή).",
      "Καταγραφές μίξης που λείπουν μπορεί να επανέλθουν από το αντίγραφο. Οι σημερινές παραμένουν.",
      "Πρώτα ελέγχεται το αντίγραφο και κρατιέται αντίγραφο της σημερινής συλλογής, που δεν σβήνεται όσα αντίγραφα κι αν "
        + "έχεις ορίσει να κρατιούνται, μέχρι την επόμενη επαναφορά: από εκεί γυρίζεις πίσω, αν το μετανιώσεις. Μετά το CrateMind κλείνει και ανοίγει ξανά, "
        + "και τα decks σταματούν.",
    ],
    warning: !bundle.identity && libraryHasIdentity
      ? "Αυτό το αντίγραφο έγινε πριν αποκτήσει η συλλογή λίστες και συνδέσμους πηγών. Μετά την επαναφορά δεν θα "
        + "υπάρχουν· μένουν στο αντίγραφο της σημερινής συλλογής."
      : null,
    button: "Επαναφορά και επανεκκίνηση",
  };
}

export type OutcomeText = { ok: boolean; title: string; description: string };

/** What the last start did with a requested restore, for the toast the app shows when it opens. */
export function outcomeText(outcome: RestoreOutcome, backups: readonly BackupBundle[]): OutcomeText {
  const when = backupDate(outcome.bundle_created_at);
  if (!outcome.ok) {
    return {
      ok: false,
      title: "Η επαναφορά δεν έγινε",
      description: `${outcome.reason ?? "Η επαναφορά σταμάτησε από σφάλμα."} Η συλλογή σου έμεινε όπως ήταν.`,
    };
  }
  const kept = backups.find(bundle => bundle.name === outcome.kept);
  const parts = [kept
    ? `Η συλλογή που είχες πριν είναι στο αντίγραφο με ημερομηνία ${backupDate(kept.created_at)}, στις Ρυθμίσεις › «Σύστημα».`
    : "Η συλλογή που είχες πριν κρατήθηκε σε αντίγραφο, στις Ρυθμίσεις › «Σύστημα»."];
  if (outcome.mix_notice) parts.push(outcome.mix_notice);
  if (outcome.left?.length && outcome.old_folder) {
    parts.push(`Δεν μεταφέρθηκαν και έμειναν στον φάκελο ${outcome.old_folder}: ${outcome.left.join(", ")}.`);
  } else if (outcome.old_folder) {
    parts.push(`Κάποια αρχεία δίπλα στη συλλογή (εξαγωγές, εγγραφές) μπορεί να έμειναν στον φάκελο ${outcome.old_folder}.`);
  }
  return { ok: true, title: `Η συλλογή γύρισε όπως ήταν στις ${when}`, description: parts.join(" ") };
}

export const JSON_EXPORT_LABEL = "Εξαγωγή metadata (JSON)";

/** The JSON export is not the backup: it says what it holds, what it lacks and where the real copies are. */
export function jsonExportHelp(desktop: boolean): string {
  const what = "Ένα αρχείο JSON με κομμάτια, αξιολογήσεις, tags, sets και ιστορικό, για άλλα εργαλεία και για την «Εισαγωγή "
    + "metadata». Δεν έχει cues, downbeats, beatgrids ή crates, άρα δεν είναι πλήρες αντίγραφο ασφαλείας.";
  return desktop
    ? `${what} Πλήρη αντίγραφα είναι όσα δείχνει η λίστα από πάνω, και από εκεί γίνεται η επαναφορά. Ένα ίδιο γράφεται και δίπλα στο JSON (φάκελος «.bundles»), για να το φυλάξεις όπου θέλεις.`
    : `${what} Το πλήρες αντίγραφο είναι ο φάκελος «.bundles» που γράφεται δίπλα του· η επαναφορά του γίνεται από την εφαρμογή desktop.`;
}
