/** Settings › «Βιβλιοθήκη» › «Αφαίρεση από τη βιβλιοθήκη»: the tracks whose files are missing, all at once
 *  (backend api/library_removal.py). Records only: no audio file is deleted, moved or changed. The press counts
 *  first, the dialog names what goes with the tracks, and only its button writes (lib/useLibraryRemoval.tsx).
 *  A switched-off folder's tracks are removed from that folder's own row (DesktopLibrarySettings.tsx). */
import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";
import { apiMessage } from "../lib/facets";
import { TRACKS_REMOVED } from "../lib/libraryRemoval";
import type { LibraryRemovalResult } from "../lib/types";
import { useLibraryRemoval } from "../lib/useLibraryRemoval";
import { LibraryRemovalSettingsView } from "./LibraryRemovalSettingsView";

export function LibraryRemovalSettings() {
  const [missing, setMissing] = useState<number | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [last, setLast] = useState<LibraryRemovalResult | null>(null);
  const removal = useLibraryRemoval(setLast);

  const refresh = useCallback(async () => {
    try {
      setMissing((await api.libraryRemoval()).missing);
      setLoadError(null);
    } catch (reason) {
      setLoadError(apiMessage(reason));
    }
  }, []);

  useEffect(() => {
    void refresh();
    // A removal from another place (a folder's row, just above) changes the count too.
    const onRemoved = () => { void refresh(); };
    window.addEventListener(TRACKS_REMOVED, onRemoved);
    return () => window.removeEventListener(TRACKS_REMOVED, onRemoved);
  }, [refresh]);

  return (
    <>
      <LibraryRemovalSettingsView
        missing={missing}
        loadError={loadError}
        busy={removal.busy}
        last={last}
        onRemove={() => void removal.request({ scope: "missing" })}
      />
      {removal.dialog}
    </>
  );
}
