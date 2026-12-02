// The toast after an export, and the two ways into the export folder (v1.0 audit, should 12): exports and set recordings
// land in a folder inside the app's data, which a user never finds by hand.
import { toast } from "sonner";
import { isDesktopRuntime, nativeAction } from "./desktopRuntime";

/** The file's own name out of the path the backend answered with, on a Mac or a Windows path. */
export const exportFileName = (path: string): string => path.split(/[\\/]/).pop() ?? "";

const failed = (error: unknown) => { toast.error((error as Error).message); };

/** Shows one exported file in Finder or Explorer. The page sends only the file's name: the backend looks for it in its
 *  own export folder (backend/app/desktop_runtime/native_actions.py) and never takes a path from here. */
export function revealExport(path: string): void {
  void nativeAction("reveal_path", { export: exportFileName(path) }).catch(failed);
}

/** «Άνοιγμα φακέλου»: the export folder itself. */
export function openExportFolder(): void {
  void nativeAction("reveal_path", { export: true }).catch(failed);
}

/** The export's end toast: the words and the path as before, and on desktop «Εμφάνιση στον φάκελο». */
export function announceExport(path: string, title = "Εξαγωγή ολοκληρώθηκε"): void {
  toast.success(`${title} → ${path}`, {
    action: isDesktopRuntime() ? { label: "Εμφάνιση στον φάκελο", onClick: () => revealExport(path) } : undefined,
  });
}
