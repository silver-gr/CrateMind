import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigationType } from "react-router-dom";
import { Dialog, DialogContent } from "./ui/dialog";
import { ReleaseHistoryBody } from "../pages/Changelog";
import { onReleaseHistoryRequest } from "../lib/appInfo";
import { noteWindowOpen } from "../lib/openWindows";

export default function ReleaseHistoryDialog() {
  const [open, setOpen] = useState(false);
  const [version, setVersion] = useState<string>();
  const content = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  useEffect(() => { noteWindowOpen("release-history", open); return () => noteWindowOpen("release-history", false); }, [open]);
  useEffect(() => onReleaseHistoryRequest(requested => {
    const active = document.activeElement;
    opener.current = active instanceof HTMLElement ? active : null;
    setVersion(requested);
    setOpen(true);
  }), []);

  const { key } = useLocation();
  const navigationType = useNavigationType();
  const seenKey = useRef(key);
  useEffect(() => {
    if (seenKey.current === key) return;
    seenKey.current = key;
    if (navigationType !== "REPLACE") setOpen(false);
  }, [key, navigationType]);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent ref={content} aria-describedby={undefined}
        onOpenAutoFocus={event => {
          event.preventDefault();
          content.current?.querySelector<HTMLElement>("[data-release-history-body]")?.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={event => { event.preventDefault(); opener.current?.focus({ preventScroll: true }); }}
        onInteractOutside={event => {
          if (event.target instanceof Element && event.target.closest("[data-sonner-toaster]")) event.preventDefault();
        }}
        overlayClassName="cm-about-backdrop"
        className="cm-release-history flex flex-col gap-0 overflow-clip rounded-3xl p-0 sm:max-w-[min(60rem,calc(100%-2rem))]">
        <ReleaseHistoryBody version={version} />
      </DialogContent>
    </Dialog>
  );
}
