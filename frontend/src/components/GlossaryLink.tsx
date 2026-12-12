import type { MouseEvent } from "react";
import { Link } from "react-router-dom";
import { glossaryHref, openGlossary } from "../lib/glossary";
import { BookOpen } from "../lib/icons";
import { Button } from "./ui/button";

/** A regular activation opens the window. Modified clicks retain the shareable address. */
export function openGlossaryFromLink(event: MouseEvent<HTMLAnchorElement>, id?: string, beforeOpen?: () => void) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  beforeOpen?.();
  openGlossary(id);
}

/** A small «Τι σημαίνει;» link to one entry of the «Λεξικό όρων», for the headline of a panel. */
export function GlossaryLink({ id, onClick }: { id: string; onClick?: () => void }) {
  return (
    <Button asChild variant="ghost" size="xs" className="text-cm-muted">
      <Link to={glossaryHref(id)} onClick={event => openGlossaryFromLink(event, id, onClick)} title="Άνοιγμα στο «Λεξικό όρων»">
        <BookOpen aria-hidden />Τι σημαίνει;
      </Link>
    </Button>
  );
}
