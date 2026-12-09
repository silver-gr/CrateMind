// The track open in the Library's inspector, with its profile fields, mirrored for code outside that page (the command
// palette's «ενέργεια 4» when no deck plays). The Library writes it while it is mounted and clears it when it leaves.
import type { Track } from "./types";

let open: Track | null = null;
export const getOpenTrack = (): Track | null => open;
export const setOpenTrack = (next: Track | null) => { open = next; };
