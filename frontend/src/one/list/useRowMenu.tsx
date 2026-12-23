/** Today's track menu on the rows of the list, and on the whole selection when the pressed row is in it. */
import type { ReactNode } from "react";
import { applyBulkProfile } from "../../lib/bulkUndo";
import { djBulkFields } from "../../lib/bulkFields";
import { SUBSTYLE_ICON } from "../../lib/icons";
import { artistPickQuery } from "../../lib/libraryArtists";
import type { MenuSource } from "../../lib/menus/entries";
import { trackLine } from "../../lib/menus/trackMenu";
import { useTrackMenu, type TrackMenuSubject } from "../../lib/menus/useTrackMenu";
import { handOffTracks, PREP_MAX } from "../../lib/prepQueue";
import { openPrep } from "../../lib/prepWindow";
import { facetTokenActive } from "../../lib/queryGrammar";
import { useLibraryRemoval } from "../../lib/useLibraryRemoval";
import { writeListAddress, type ListAddress } from "../address";
import { activePane } from "../keys";
import { menuLoads } from "../loadDeck";
import { addToSet, useActiveSet } from "../set/OneSet";
import { changeStep } from "../steps";

const FIELDS = djBulkFields(Object.keys(SUBSTYLE_ICON));

/** `menu` for a right click, and for the head's «12 επιλεγμένα ▾» with `onOpenChange`, which reads his sets. */
export function useRowMenu(a: ListAddress, clear: () => void): { menu: MenuSource<TrackMenuSubject>; dialogs: ReactNode } {
  const set = useActiveSet();
  const removal = useLibraryRemoval();
  const { menu, dialogs } = useTrackMenu({
    ...menuLoads,
    ownTable: a.src === "all" && !a.q,
    ownSet: { id: set?.id ?? null, title: set?.title ?? null, add: tracks => { void addToSet(tracks); } },
    openArtist: artist => changeStep(writeListAddress({ ...a, q: artistPickQuery(a.q, artist, false) })),
    artistFiltered: artist => facetTokenActive(a.q, "artist", artist),
    bulkFields: FIELDS,
    bulkSet: (tracks, patch, what) => { void applyBulkProfile(tracks.map(track => track.id), patch, what, () => {}); },
    clearSelection: clear,
    prep: tracks => {
      handOffTracks(tracks);
      openPrep({ kind: "tracks", ids: tracks.slice(0, PREP_MAX).map(track => track.id), cut: tracks.length > PREP_MAX ? true : undefined }, activePane());
    },
    remove: tracks => { void removal.request({ scope: "tracks", track_ids: tracks.map(track => track.id), name: tracks.length === 1 ? trackLine(tracks[0]) : undefined }); },
  });
  return { menu, dialogs: <>{dialogs}{removal.dialog}</> };
}
