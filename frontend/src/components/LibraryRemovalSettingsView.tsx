/** The card of Settings › «Βιβλιοθήκη» › «Αφαίρεση από τη βιβλιοθήκη» for one count, and its words. Separate from
 *  the fetching (LibraryRemovalSettings.tsx, which needs the player), so it renders in tests. */
import { Link } from "react-router-dom";
import { Loader2 } from "../lib/icons";
import { backupLine, removedTitle, tracksText } from "../lib/libraryRemoval";
import { anchorDomId } from "../lib/settingsSections";
import type { LibraryRemovalResult } from "../lib/types";
import { SettingRow, SettingsCard } from "./settings/SettingRow";
import { Button } from "./ui/button";

export const REMOVAL_TITLE = "Αφαίρεση από τη βιβλιοθήκη";
export const REMOVAL_DESCRIPTION =
  "Αφαιρεί κομμάτια από το CrateMind, μαζί με τις βαθμολογίες, τα cues και τις θέσεις τους σε sets. Τα αρχεία ήχου δεν σβήνονται, δεν μετακινούνται και δεν αλλάζουν ποτέ, και πριν από κάθε αφαίρεση γίνεται αντίγραφο ασφαλείας. Για ένα κομμάτι ή μια επιλογή, κάνε δεξί κλικ στη Βιβλιοθήκη. Για έναν φάκελο που πρόσθεσες κατά λάθος, απενεργοποίησέ τον πιο πάνω και αφαίρεσε τα κομμάτια του από τη γραμμή του.";
export const MISSING_LABEL = "Κομμάτια που λείπουν";
export const MISSING_HELP =
  "Κομμάτια που η τελευταία σάρωση δεν βρήκε το αρχείο τους: μένουν στη λίστα θαμπά και δεν παίζουν. Αν απλώς μετέφερες τα αρχεία, δες πρώτα τα «Μετακινημένα κομμάτια» στον έλεγχο διπλοτύπων: εκεί οι βαθμολογίες περνούν στο νέο αρχείο.";
export const NO_MISSING = "Κανένα κομμάτι";
export const REMOVE_BUTTON = "Αφαίρεση…";
export const SHOW_MISSING = "Προβολή στη Βιβλιοθήκη";

export function LibraryRemovalSettingsView({ missing, loadError = null, busy = false, last = null, onRemove }: {
  /** null while the count loads. */
  missing: number | null;
  loadError?: string | null;
  busy?: boolean;
  /** The last removal made from this card, shown under the row until the section is left. */
  last?: Pick<LibraryRemovalResult, "removed" | "backup"> | null;
  onRemove: () => void;
}) {
  return (
    <SettingsCard id={anchorDomId("removal")} title={REMOVAL_TITLE} description={REMOVAL_DESCRIPTION}>
      <SettingRow
        label={MISSING_LABEL}
        help={
          <>
            {MISSING_HELP}
            {loadError && <span role="alert" className="mt-1 block text-cm-rose">{loadError}</span>}
            {last && last.removed > 0 && (
              <span role="status" className="mt-1.5 block break-all text-cm-text">
                {removedTitle(last.removed)}{last.backup ? `. ${backupLine(last.backup)}` : ""}
              </span>
            )}
          </>
        }
      >
        {missing === null
          ? !loadError && <Loader2 aria-label="Μέτρηση…" className="size-3.5 text-cm-muted motion-safe:animate-spin" />
          : missing > 0
            ? (
              <>
                <span className="font-mono text-xs tabular-nums text-cm-text">{tracksText(missing)}</span>
                <Button asChild variant="ghost" size="sm"><Link to="/library?q=missing">{SHOW_MISSING}</Link></Button>
                <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onRemove}>
                  {busy && <Loader2 aria-hidden className="motion-safe:animate-spin" />}
                  {REMOVE_BUTTON}
                </Button>
              </>
            )
            : <span className="text-xs text-cm-faint">{NO_MISSING}</span>}
      </SettingRow>
    </SettingsCard>
  );
}
