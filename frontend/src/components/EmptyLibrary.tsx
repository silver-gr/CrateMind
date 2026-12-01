import type { ComponentType, ReactNode } from "react";
import { openFirstRun } from "../lib/firstRun";
import { Folder, Music2 } from "../lib/icons";
import { libraryKind, useLibraryState, type LibraryState } from "../lib/libraryState";
import { SettingsLink } from "./SettingsLink";
import { Button, buttonVariants } from "./ui/button";
import { EmptyState } from "./ui/EmptyState";
import { LoadingLine } from "./ui/LoadingLine";

export interface EmptyLibraryCopy {
  icon: ComponentType<{ className?: string }>;
  title: string;
  text: string;
  /** What the button does: open the first-run step, start a scan through it, or open Settings on the folders. */
  action: "add" | "scan" | "progress" | "folders";
  label: string;
}

/** What a page says when it is empty because the library is, by the library's state. Null for a library with tracks. */
export function emptyLibraryCopy(library: LibraryState): EmptyLibraryCopy | null {
  switch (libraryKind(library)) {
    case "ready": return null;
    case "empty":
      return {
        icon: Music2, action: "add", label: "Πρόσθεσε τη μουσική σου",
        title: "Η βιβλιοθήκη σου είναι άδεια",
        text: "Δείξε στο CrateMind τον φάκελο με τη μουσική σου και η σάρωση ξεκινά μόνη της. Τα αρχεία σου μένουν στη θέση τους και δεν αλλάζουν.",
      };
    case "unplugged":
      return {
        icon: Folder, action: "folders", label: "Φάκελοι μουσικής",
        title: "Ο φάκελος μουσικής δεν είναι συνδεδεμένος",
        text: "Το CrateMind ξέρει τον φάκελό σου, αλλά δεν τον βρίσκει αυτή τη στιγμή. Αν είναι σε εξωτερικό δίσκο, σύνδεσέ τον.",
      };
    case "unscanned":
      return library.job
        ? {
          icon: Music2, action: "progress", label: "Δες την πρόοδο",
          title: "Η σάρωση τρέχει",
          text: "Τα κομμάτια σου θα εμφανιστούν εδώ σε λίγο.",
        }
        : {
          icon: Music2, action: "scan", label: "Σάρωση τώρα",
          title: "Δεν υπάρχουν κομμάτια ακόμη",
          text: "Ο φάκελος μουσικής έχει οριστεί, αλλά δεν έχει σαρωθεί ακόμη ή δεν περιέχει αρχεία ήχου που διαβάζει το CrateMind.",
        };
  }
}

/** The notice itself: one EmptyState with the one thing to do next. */
export function EmptyLibraryNotice({ library, className }: { library: LibraryState; className?: string }) {
  const copy = emptyLibraryCopy(library);
  if (!copy) return null;
  return (
    <EmptyState
      icon={copy.icon}
      title={copy.title}
      className={className}
      action={copy.action === "folders"
        ? <SettingsLink to="/settings?section=folders" className={buttonVariants({ variant: "soft", size: "sm" })}>{copy.label}</SettingsLink>
        : <Button variant="soft" size="sm" onClick={() => openFirstRun(copy.action === "scan")}>{copy.label}</Button>}
    >
      {copy.text}
    </EmptyState>
  );
}

/**
 * What a page with nothing to show renders. While the library itself has no tracks it is the notice above, with its
 * way to add music; otherwise it is `children`, the page's own words for «nothing here» (a filter that matched
 * nothing, a queue that is done). Mount it only when the page is empty: it reads the library's state on mount.
 * A state that could not be read shows `children` too, never a claim that the library is empty.
 */
export function EmptyLibraryGate({ children, className }: { children: ReactNode; className?: string }) {
  const library = useLibraryState();
  if (library === undefined) return <LoadingLine className={className} />;
  if (library === null || libraryKind(library) === "ready") return <>{children}</>;
  return <EmptyLibraryNotice library={library} className={className} />;
}
