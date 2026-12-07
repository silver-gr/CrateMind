import { canCorrectGenre, canSetGenreByHand } from "../lib/artistGenreResults";
import type { MenuSource } from "../lib/menus/entries";
import type { ArtistProfile } from "../lib/types";
import { Tags } from "../lib/icons";
import { ActionContextMenu } from "./ui/context-menu";
import { EmptyState } from "./ui/EmptyState";
import { GlassPanel } from "./ui/GlassPanel";
import { ArtistGenreByHand } from "./ArtistGenreByHand";

/** «1 κομμάτι»: the artists with one track, a plain list (name, the one track, a genre once confirmed), never researched.
 *  Each row opens the artist in the Library; beside it «Ορισμός είδους» (or «Διόρθωση» once confirmed) sets the genre by
 *  hand, as on a card, so the artist stays in this list and the two-or-more views keep their counts. Rows off screen
 *  skip layout (`content-visibility`), as in the panel. */
export function OneTrackArtists({ rows, error, therapy, onLibrary, menu, disabled = false, onGenre }: {
  rows: ArtistProfile[]; error: string | null; therapy: boolean; onLibrary: (name: string) => void;
  menu: MenuSource<string>; disabled?: boolean; onGenre: (row: ArtistProfile, genre: string) => Promise<void>;
}) {
  if (error) return <EmptyState icon={Tags} title="Δεν φορτώθηκαν οι καλλιτέχνες με ένα κομμάτι">{error}</EmptyState>;
  if (rows.length === 0) return <EmptyState icon={Tags} title="Δεν υπάρχουν καλλιτέχνες με ένα κομμάτι">Δοκίμασε το φίλτρο Όλα ή άλλαξε την αναζήτηση.</EmptyState>;
  return (
    <ActionContextMenu menu={menu} rowSelector="[data-artist-name]" pick={row => row.dataset.artistName}>
      <GlassPanel strong className="p-2">
        <ul aria-label="Καλλιτέχνες με ένα κομμάτι" className="space-y-px">
          {rows.map(row => {
            const genre = therapy ? null : row.confirmed_genre;
            const correct = canCorrectGenre(row, therapy);
            return (
              <li key={row.id} className="flex flex-wrap items-center gap-x-2 pr-1.5 [contain-intrinsic-size:auto_40px] [content-visibility:auto]">
                <button type="button" data-artist-name={row.canonical_name} title={`${row.canonical_name} στα Αρχεία`}
                  onClick={() => onLibrary(row.canonical_name)}
                  className="flex min-h-9 min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-md px-2.5 py-1.5 text-left transition-[background-color] duration-150 hover:bg-cm-contrast/5 active:bg-cm-contrast/8 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cm-cyan/60">
                  <span className="min-w-0 flex-1 truncate text-ui leading-5 font-medium text-cm-text">{row.canonical_name}</span>
                  {genre && <span data-confirmed-genre className="max-w-[40%] shrink-0 truncate text-xs text-cm-cyan"><span className="sr-only">Επιβεβαιωμένο είδος: </span>{genre}</span>}
                  <span className="shrink-0 font-mono text-2xs tabular-nums text-cm-faint">1 κομμάτι</span>
                </button>
                {(correct || canSetGenreByHand(row, therapy)) && (
                  <ArtistGenreByHand compact name={row.canonical_name} current={correct ? row.confirmed_genre : undefined}
                    disabled={disabled} onConfirm={value => onGenre(row, value)} />
                )}
              </li>
            );
          })}
        </ul>
      </GlassPanel>
    </ActionContextMenu>
  );
}
