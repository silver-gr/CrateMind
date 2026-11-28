import { cn } from "../lib/cn";

/** The Library search that lists an artist's tracks (the same query the track menu's «Καλλιτέχνης» uses). */
export const artistLibraryHref = (artist: string) => "/library?q=" + encodeURIComponent(`artist:"${artist}"`);

/**
 * An artist's name on a deck. With `onOpen` it is a link to the Library filtered to that artist; without it, plain text.
 * It sits inside the deck's right-click area, so a Control-click (a Mac right-click) only opens that menu.
 */
export function ArtistLink({ artist, onOpen, className }: { artist: string; onOpen?: (artist: string) => void; className?: string }) {
  if (!onOpen) return <span className={className}>{artist}</span>;
  return (
    <button type="button" title={`${artist} · εμφάνιση στη Βιβλιοθήκη`}
      onClick={event => { if (!event.ctrlKey) onOpen(artist); }}
      className={cn("cursor-pointer rounded-sm text-inherit outline-none transition-colors duration-150 hover:text-cm-cyan hover:underline focus-visible:ring-1 focus-visible:ring-cm-cyan/60", className)}>
      {artist}
    </button>
  );
}
