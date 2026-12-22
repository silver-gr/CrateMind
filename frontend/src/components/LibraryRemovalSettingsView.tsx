/** The card of Settings › «Συλλογή» › «Αφαίρεση από τη συλλογή» for one count, and its words. Separate from
 *  the fetching (LibraryRemovalSettings.tsx, which needs the player), so it renders in tests. */
import { Link } from "react-router-dom";
import { Loader2, Trash2 } from "../lib/icons";
import { backupLine, removedTitle, tracksText } from "../lib/libraryRemoval";
import type { LibraryRemovalResult } from "../lib/types";
import { SettingsTile } from "./settings/SettingsTile";
import { Button } from "./ui/button";

export const REMOVAL_TITLE = "Αφαίρεση από τη συλλογή";
export const REMOVAL_DESCRIPTION =
  "Αφαιρεί από το CrateMind όσα κομμάτια έχουν χάσει το αρχείο τους, μαζί με τις βαθμολογίες, τα cues και τις θέσεις τους σε sets. Τα αρχεία ήχου δεν σβήνονται, δεν μετακινούνται και δεν αλλάζουν ποτέ, και πριν από κάθε αφαίρεση γίνεται αντίγραφο ασφαλείας.";
export const REMOVAL_ELSEWHERE =
  "Για ένα κομμάτι ή μια επιλογή, κάνε δεξί κλικ στα Αρχεία. Για έναν φάκελο που πρόσθεσες κατά λάθος, απενεργοποίησέ τον πιο πάνω και αφαίρεσε τα κομμάτια του από τη γραμμή του.";
export const MISSING_LABEL = "Tracks που λείπουν";
export const MISSING_HELP =
  "Αν απλώς μετέφερες τα αρχεία, δες πρώτα τα «Μετακινημένα κομμάτια» στον έλεγχο διπλοτύπων: εκεί οι βαθμολογίες περνούν στο νέο αρχείο.";
export const NO_MISSING = "Κανένα κομμάτι";
export const REMOVE_BUTTON = "Αφαίρεση…";
export const SHOW_MISSING = "Προβολή στα Αρχεία";

export function LibraryRemovalSettingsView({ missing, loadError = null, busy = false, last = null, onRemove }: {
  /** null while the count loads. */
  missing: number | null;
  loadError?: string | null;
  busy?: boolean;
  /** The last removal made from this card, shown in it until the section is left. */
  last?: Pick<LibraryRemovalResult, "removed" | "backup"> | null;
  onRemove: () => void;
}) {
  return (
    <SettingsTile id="removal" icon={Trash2} title={REMOVAL_TITLE}
      text={<>
        <p>{REMOVAL_DESCRIPTION}</p>
        <p className="mt-1.5">{REMOVAL_ELSEWHERE}</p>
        {missing !== null && missing > 0 && <p className="mt-1.5">{MISSING_HELP}</p>}
        {loadError && <p role="alert" className="mt-1.5 text-cm-rose">{loadError}</p>}
        {last && last.removed > 0 && (
          <p role="status" className="mt-1.5 break-all text-cm-text">{removedTitle(last.removed)}{last.backup ? `. ${backupLine(last.backup)}` : ""}</p>
        )}
      </>}
      foot={<>
        <span>{MISSING_LABEL}:</span>
        {missing === null
          ? !loadError && <Loader2 aria-label="Μέτρηση…" className="size-3.5 text-cm-muted motion-safe:animate-spin" />
          : missing > 0
            ? (
              <>
                <span className="tabular-nums text-cm-text">{tracksText(missing)}</span>
                <span className="ml-auto flex flex-wrap items-center gap-2">
                  <Button asChild variant="ghost" size="sm" className="w-[152px]"><Link to="/library?q=missing">{SHOW_MISSING}</Link></Button>
                  <Button type="button" variant="outline" size="sm" className="w-[104px]" disabled={busy} onClick={onRemove}>
                    {busy && <Loader2 aria-hidden className="motion-safe:animate-spin" />}
                    {REMOVE_BUTTON}
                  </Button>
                </span>
              </>
            )
            : <span className="text-cm-faint">{NO_MISSING}</span>}
      </>} />
  );
}
