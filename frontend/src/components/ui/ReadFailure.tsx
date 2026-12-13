import { Button } from "./button";

export function ReadFailure({ message, stale = false, onRetry }: { message: string; stale?: boolean; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-cm-rose">
      <p>{message}{stale && " Εμφανίζονται τα προηγούμενα αποτελέσματα."}</p>
      <Button type="button" variant="outline" size="sm" onClick={onRetry}>Δοκίμασε ξανά</Button>
    </div>
  );
}
