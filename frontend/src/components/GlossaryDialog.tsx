import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigationType } from "react-router-dom";
import { Dialog, DialogContent } from "./ui/dialog";
import { GlossaryBody, type GlossaryRequest } from "../pages/Glossary";
import { onGlossaryRequest } from "../lib/glossary";
import { noteWindowOpen } from "../lib/openWindows";

export default function GlossaryDialog() {
  const [open, setOpen] = useState(false);
  const [request, setRequest] = useState<GlossaryRequest>({});
  const [query, setQuery] = useState("");
  useEffect(() => { noteWindowOpen("glossary", open); return () => noteWindowOpen("glossary", false); }, [open]);
  useEffect(() => onGlossaryRequest(termId => {
    setQuery("");
    setRequest({ termId });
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
      <DialogContent aria-describedby={undefined}
        onInteractOutside={event => {
          if (event.target instanceof Element && event.target.closest("[data-sonner-toaster]")) event.preventDefault();
        }}
        className="flex h-[min(85dvh,820px)] flex-col gap-0 overflow-clip p-0 sm:max-w-4xl">
        <GlossaryBody request={request} query={query} onQuery={setQuery} onHiddenTerm={termId => {
          setQuery("");
          setRequest({ termId, smooth: true });
        }} />
      </DialogContent>
    </Dialog>
  );
}
