import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { api } from "./api";
import type { ArtistProfile } from "./types";

// `limit <= 0` asks the server for every artist: the page's counts and lists are of all of them, never the first N.
// Measured on a made-up library of 60,000 tracks (7,164 artists with two tracks or more, 1,838 with one).
const ALL_ARTISTS = 0;

/**
 * The artist list (two tracks or more; with `oneTrack`, the artists with exactly one track, «1 κομμάτι») behind the
 * «Καλλιτέχνες» page and the Library tab. The first `enabled: true` starts the load; after that the list stays until
 * unmount and reloads whenever `q` changes, whatever `enabled` does. The caller owns `q` (the hook never reads the URL).
 */
export function useArtists({ enabled, q, toastOnError = false, oneTrack = false }: { enabled: boolean; q?: string; toastOnError?: boolean; oneTrack?: boolean }) {
  const [started, setStarted] = useState(enabled);
  if (enabled && !started) setStarted(true);
  const [rows, setRows] = useState<ArtistProfile[]>([]);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);
  const requestId = useRef(0);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; requestId.current += 1; };
  }, []);

  const load = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true);
    setError(null);
    try {
      const data = await api.listArtists(oneTrack
        ? { q: q || undefined, min_track_count: 1, max_track_count: 1, limit: ALL_ARTISTS }
        : { q: q || undefined, min_track_count: 2, limit: ALL_ARTISTS });
      if (id === requestId.current && mounted.current) setRows(data);
    } catch (e) {
      if (id === requestId.current && mounted.current) {
        setError((e as Error).message);
        if (toastOnError) toast.error((e as Error).message);
      }
    } finally {
      if (id === requestId.current && mounted.current) {
        setLoading(false);
        setLoaded(true);
      }
    }
  }, [q, toastOnError, oneTrack]);

  useEffect(() => {
    if (started) void load();
  }, [started, load]);

  return { rows, loading, loaded, error, load };
}
