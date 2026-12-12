import { useEffect, useRef, useState } from "react";
import { matchPath, useLocation, useNavigationType } from "react-router-dom";
import { toast } from "sonner";
import Prep from "../pages/Prep";
import { noteWindowOpen } from "../lib/openWindows";
import { PREP_PATH, type PrepSource } from "../lib/prepQueue";
import { onPrepRequest, restorePrepFocus } from "../lib/prepWindow";
import { usePref } from "../lib/prefs";
import { keepFocus } from "./prep/PrepViews";
import { Button } from "./ui/button";
import { Dialog, DialogContent } from "./ui/dialog";

const UNDO_MS = 8000;
type UndoAction = { id: string; message: string; description: string; run(): void };

export default function PrepDialog() {
  const [source, setSource] = useState<PrepSource | null>(null);
  const [profile] = usePref("libraryProfile");
  const open = source !== null && profile === "dj";
  const content = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const focusDialog = () => content.current?.focus({ preventScroll: true });
  const close = () => setSource(null);
  const pendingUndo = useRef(new Map<string, UndoAction>());
  const [undoActions, setUndoActions] = useState<UndoAction[]>([]);

  function offerUndo(id: string, message: string, description: string, undo: () => void) {
    const pending = pendingUndo.current;
    const publish = () => setUndoActions(Array.from(pending.values()));
    function clear() {
      if (pending.get(id) !== action) return false;
      pending.delete(id);
      publish();
      return true;
    }
    function run() {
      if (!clear()) return;
      toast.dismiss(id);
      undo();
    }
    const action = { id, message, description, run };
    pending.set(id, action);
    publish();
    toast.success(message, {
      id, description, duration: UNDO_MS, onAutoClose: clear, onDismiss: clear,
      action: { label: "Αναίρεση", onClick: action.run },
    });
  }

  useEffect(() => { noteWindowOpen("prep", open); return () => noteWindowOpen("prep", false); }, [open]);
  useEffect(() => {
    if (profile !== "dj") {
      setSource(null);
      return;
    }
    return onPrepRequest(({ source: next, returnFocus }) => {
      if (!content.current) opener.current = returnFocus;
      setSource(next);
    });
  }, [profile]);

  const location = useLocation();
  const navigationType = useNavigationType();
  const previous = useRef(location);
  useEffect(() => {
    const from = previous.current;
    previous.current = location;
    if (from.key === location.key) return;
    const aliasRedirect = navigationType === "REPLACE" && matchPath(PREP_PATH, from.pathname)
      && location.pathname === "/library" && !location.search && !location.hash;
    if (!aliasRedirect) setSource(null);
  }, [location, navigationType]);

  return (
    <Dialog open={open} onOpenChange={next => { if (!next) setSource(null); }}>
      {open && source && (
        <DialogContent ref={content} data-prep-dialog
          className="flex h-[min(88dvh,calc(100dvh-32px))] w-[calc(100%-32px)] flex-col gap-0 overflow-clip p-0 sm:max-w-[1100px]"
          onOpenAutoFocus={event => { event.preventDefault(); focusDialog(); }}
          onCloseAutoFocus={event => {
            event.preventDefault();
            const target = opener.current;
            opener.current = null;
            restorePrepFocus(target);
          }}
          onEscapeKeyDown={event => { if (event.repeat) event.preventDefault(); }}
          onInteractOutside={event => {
            if (event.target instanceof Element && event.target.closest("[data-sonner-toaster]")) event.preventDefault();
          }}>
          <Prep source={source} focusDialog={focusDialog} onClose={close} offerUndo={offerUndo}
            undoNotice={(
              <ul aria-label="Πρόσφατες αλλαγές" aria-live="polite"
                className={undoActions.length ? "max-h-[20dvh] shrink-0 divide-y divide-cm-border overflow-y-auto border-b border-cm-border px-4 sm:px-6" : "sr-only"}>
                {undoActions.map(({ id, message, description, run }) => (
                  <li key={id} className="flex items-center justify-between gap-3 py-1.5">
                    <div className="min-w-0">
                      <p className="text-xs text-cm-text">{message}</p>
                      <p className="truncate text-xs text-cm-muted">{description}</p>
                    </div>
                    <Button type="button" onMouseDown={keepFocus} size="sm" variant="outline"
                      aria-label={`Αναίρεση · ${message} · ${description}`}
                      onClick={() => { focusDialog(); run(); }}>Αναίρεση</Button>
                  </li>
                ))}
              </ul>
            )} />
        </DialogContent>
      )}
    </Dialog>
  );
}
