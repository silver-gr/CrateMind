import { QUALITY_SUSPECT_QUERY } from "./fileQuality";

/** «Θέλουν προσοχή» count rows that open the Library with their query. */
export const ATTENTION_QUERIES: readonly { key: string; label: string; query: string }[] = [
  { key: "no_bpm", label: "Χωρίς BPM", query: "-bpm:0+" },
  { key: "double_bpm", label: "Πάνω από 200 BPM (πιθανό διπλό)", query: "bpm:200+" },
  { key: "long_tracks", label: "Πάνω από 10 λεπτά (πιθανό mix)", query: "duration:10m+" },
  // The other end (the owner, 2026-12-10): a file cut short in a download or a copy.
  { key: "short_tracks", label: "Κάτω από 3 λεπτά (πιθανά κομμένο)", query: "duration:3m-" },
  { key: "new_untagged", label: "Νέα χωρίς χαρακτηρισμό (30 ημέρες)", query: "untagged added:30" },
  // The file-quality check (lib/fileQuality.ts): transcodes, clipping, damaged and low-quality files, to replace before a gig.
  { key: "quality", label: "Αρχεία ύποπτης ποιότητας", query: QUALITY_SUSPECT_QUERY },
];
