import { describe, expect, test } from "bun:test";
import { QUALITY_RANK, qualityVerdict } from "../src/lib/fileQuality";
import { effectiveBpm } from "../src/lib/tempo";
import { isBpmGroupEnd, isKeyGroupEnd, keyOrder, sortTracks, STATUS_RANK, type SortKey } from "../src/lib/trackSort";
import type { SoundCloudListTrack, Track } from "../src/lib/types";

function track(id: number, bpm?: number | null, bpm_analyzed?: number | null): Track {
  return { id, file_name: `${id}.mp3`, absolute_path: `/${id}.mp3`, extension: "mp3", play_count: 0, missing: false, bpm, bpm_analyzed };
}

describe("Library sort parity", () => {
  const legacyValues: Record<SortKey, (t: SoundCloudListTrack) => number | string | null> = {
    title: t => (t.title || t.file_name || "").toLowerCase(),
    status: t => t.personal_status ? STATUS_RANK[t.personal_status] ?? null : null,
    energy: t => t.energy ?? null,
    darkness: t => t.darkness ?? null,
    valence: t => t.valence ?? null,
    melody: t => t.melody ?? null,
    weirdness: t => t.weirdness ?? null,
    role: t => t.set_role || null,
    bpm: effectiveBpm,
    key: keyOrder,
    loudness: t => t.loudness_lufs ?? null,
    quality: t => {
      const verdict = qualityVerdict(t);
      return verdict ? QUALITY_RANK[verdict] * 100_000 - (t.quality_cutoff_hz ?? 30_000) / 1000 : null;
    },
    duration: t => t.duration != null && t.duration > 0 ? t.duration : null,
    genre: t => t.genre || null,
    substyle: t => t.psy_substyle || t.artist_substyle || null,
    soundcloud_plays: t => t.soundcloud_playback_count ?? null,
    soundcloud_likes: t => t.soundcloud_likes_count ?? null,
    last: t => t.last_played_at || null,
    plays: t => t.play_count || null,
    added: t => t.imported_at || null,
    modified: t => t.modified_time ?? null,
    created: t => t.created_time ?? null,
  };

  let seed = 42;
  function pick<T>(...values: T[]): T {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return values[Math.floor(seed / 2 ** 32 * values.length)];
  }
  const tracks: SoundCloudListTrack[] = Array.from({ length: 256 }, (_, i) => ({
    ...track(i, pick(null, 0, 144, 156), pick(null, 144, 150)),
    file_name: pick("", "Álpha.mp3", "βήτα.mp3"),
    title: pick(null, "", "Alpha", "άλφα", "ΩΜΕΓΑ", "ωμέγα", "Zeta", "Α\u0301λφα"),
    personal_status: pick(null, "testing", "approved", "avoid", "unknown", "invalid"),
    energy: pick(null, 0, 1, 10), darkness: pick(null, 0, 2), valence: pick(null, -2, 0, 2),
    melody: pick(null, 0, 2), weirdness: pick(null, 0, 2), set_role: pick(null, "", "peak", "reset"),
    bpm_consensus: pick(null, 148, 160), bpm_consensus_sources: pick(null, "manual:test"),
    key_text: pick(null, "", "8A", "Am", "12B", "unknown"), key_analyzed: pick(null, "8a", "1m"),
    key_manual: pick(null, "1A", "8A"),
    loudness_lufs: pick(null, -40, -7, 0), quality: pick(null, "low", "ok", "clipped", "unknown"),
    quality_cutoff_hz: pick(null, 14000, 18500), duration: pick(null, 0, 120, 420),
    genre: pick(null, "", "Psy", "Ψυχεδέλεια"), psy_substyle: pick(null, "Forest", "Hi-Tech"),
    artist_substyle: pick(null, "Dark", "Forest"),
    soundcloud_playback_count: pick(null, 0, 5000), soundcloud_likes_count: pick(null, 0, 10),
    last_played_at: pick(null, "2026-07-07T06:00:00Z", "2026-07-07T08:00:00Z"), play_count: pick(0, 1, 3),
    imported_at: pick(null, "2026-06-07T06:00:00Z", "2026-07-07T08:00:00Z"),
    modified_time: pick(null, 0, 1, 2), created_time: pick(null, 0, 1, 2),
  }));
  const keys = Object.keys(legacyValues) as SortKey[];

  test.each(keys)("%s matches the old comparator in both directions", key => {
    for (const dir of ["asc", "desc"] as const) {
      const expected = [...tracks].sort((a, b) => {
        const va = legacyValues[key](a);
        const vb = legacyValues[key](b);
        if (key === "key" && va === vb) {
          const bpmA = effectiveBpm(a);
          const bpmB = effectiveBpm(b);
          if (bpmA === null && bpmB === null) return 0;
          if (bpmA === null) return 1;
          if (bpmB === null) return -1;
          return bpmA - bpmB;
        }
        const na = va === null || va === "";
        const nb = vb === null || vb === "";
        if (na && nb) return 0;
        if (na) return 1;
        if (nb) return -1;
        const c = typeof va === "number" && typeof vb === "number"
          ? va - vb
          : String(va).localeCompare(String(vb), "el");
        return dir === "asc" ? c : -c;
      });
      expect(sortTracks(tracks, { key, dir }).map(t => t.id)).toEqual(expected.map(t => t.id));
    }
  });

  test("reads each sort value once and returns the original array without a sort", () => {
    let reads = 0;
    const observed = tracks.map(t => ({
      ...t,
      get title() {
        reads++;
        return t.title;
      },
    }));
    expect(sortTracks(observed, null)).toBe(observed);
    expect(reads).toBe(0);
    sortTracks(observed, { key: "title", dir: "asc" });
    expect(reads).toBe(observed.length);
  });
});

describe("Library BPM sorting", () => {
  const tracks = [track(1, 150), track(2, null, 190), track(3, 0, 160), track(4), track(5, -1), track(6, 70)];

  test("sorts tag and analyzed tempos together, including zero-tag fallbacks", () => {
    expect(sortTracks(tracks, { key: "bpm", dir: "desc" }).map(t => t.id)).toEqual([2, 3, 1, 6, 4, 5]);
  });

  test("keeps unavailable tempos last in ascending order too", () => {
    expect(sortTracks(tracks, { key: "bpm", dir: "asc" }).map(t => t.id)).toEqual([6, 1, 3, 2, 4, 5]);
  });

  test("does not mutate fetched tracks or the original array", () => {
    const before = structuredClone(tracks);
    sortTracks(tracks, { key: "bpm", dir: "desc" });
    expect(tracks).toEqual(before);
  });
});

describe("Track key sorting", () => {
  function keyedTrack(id: number, key_text?: string | null, key_analyzed?: string | null): Track {
    return { ...track(id), key_text, key_analyzed };
  }

  test("sorts all Camelot numbers numerically with A before B", () => {
    const tracks = Array.from({ length: 24 }, (_, i) =>
      keyedTrack(i + 1, `${Math.floor(i / 2) + 1}${i % 2 ? "B" : "A"}`),
    ).reverse();

    expect(sortTracks(tracks, { key: "key", dir: "asc" }).map(t => t.id))
      .toEqual(Array.from({ length: 24 }, (_, i) => i + 1));
    expect(sortTracks(tracks, { key: "key", dir: "desc" }).map(t => t.id))
      .toEqual(Array.from({ length: 24 }, (_, i) => 24 - i));
  });

  test("normalizes musical, Open Key, and analyzed keys using display precedence", () => {
    const tracks = [
      keyedTrack(1, null, "~Bm"), // 10A
      keyedTrack(2, " ", "F♯ minor"), // 11A
      keyedTrack(3, "12B", "1A"), // tag wins
      keyedTrack(4, "  ~A♭ minor "), // 1A
      keyedTrack(5, "7m"), // 2A
    ];

    expect(sortTracks(tracks, { key: "key", dir: "asc" }).map(t => t.id))
      .toEqual([4, 5, 1, 2, 3]);
  });

  test("keeps missing and unrecognized keys last in either direction", () => {
    const tracks = [
      keyedTrack(1), keyedTrack(2, "unknown", "1A"), keyedTrack(3, "8B"),
      keyedTrack(4, "", " "), keyedTrack(5, "13A"), keyedTrack(6, "2A"),
    ];

    expect(sortTracks(tracks, { key: "key", dir: "asc" }).map(t => t.id))
      .toEqual([6, 3, 1, 2, 4, 5]);
    expect(sortTracks(tracks, { key: "key", dir: "desc" }).map(t => t.id))
      .toEqual([3, 6, 1, 2, 4, 5]);
  });

  test("preserves equivalent key order without changing fetched tracks", () => {
    const tracks = [keyedTrack(1, "Am"), keyedTrack(2, "8a"), keyedTrack(3, null, "~1m"), keyedTrack(4, "2A")];
    const before = structuredClone(tracks);

    expect(sortTracks(tracks, { key: "key", dir: "asc" }).map(t => t.id)).toEqual([4, 1, 2, 3]);
    expect(sortTracks(tracks, { key: "key", dir: "desc" }).map(t => t.id)).toEqual([1, 2, 3, 4]);
    expect(tracks).toEqual(before);
  });

  test("orders effective BPM low to high inside canonical key groups in both key directions", () => {
    const tracks = [
      { ...keyedTrack(1, "8A"), bpm: 150 },
      { ...keyedTrack(2, "10B"), bpm: 170 },
      { ...keyedTrack(3, "Am"), bpm: 0, bpm_analyzed: 140 },
      { ...keyedTrack(4, "D"), bpm_consensus: 160 },
      keyedTrack(5, "1m"), // missing BPM stays last within 8A
      { ...keyedTrack(6, "8a"), bpm: 130, bpm_consensus: 145, bpm_consensus_sources: "manual:test" },
      { ...keyedTrack(7, null, "~Am"), bpm: 145 }, // tied tempo stays stable
      { ...keyedTrack(8, "10B"), bpm: -1 },
    ];
    const before = structuredClone(tracks);

    expect(sortTracks(tracks, { key: "key", dir: "asc" }).map(t => t.id))
      .toEqual([3, 6, 7, 1, 5, 4, 2, 8]);
    expect(sortTracks(tracks, { key: "key", dir: "desc" }).map(t => t.id))
      .toEqual([4, 2, 8, 3, 6, 7, 1, 5]);
    expect(tracks).toEqual(before);
  });

  test("keeps unavailable keys in one final BPM-ordered group", () => {
    const tracks = [
      { ...keyedTrack(1, "unknown"), bpm: 160 },
      keyedTrack(2),
      { ...keyedTrack(3, "8A"), bpm: 180 },
      { ...keyedTrack(4, "13A"), bpm_analyzed: 140 },
    ];
    for (const dir of ["asc", "desc"] as const) {
      const sorted = sortTracks(tracks, { key: "key", dir });
      expect(sorted.map(t => t.id)).toEqual([3, 4, 1, 2]);
      expect(sorted.map((t, i) => isKeyGroupEnd(t, sorted[i + 1], "key")))
        .toEqual([true, false, false, false]);
    }
  });

  test("marks only canonical key changes using full-array neighbors in either direction", () => {
    const tracks = [keyedTrack(1, "Am"), keyedTrack(2, "8a"), keyedTrack(3, null, "~1m"), keyedTrack(4, "2A")];
    const ascending = sortTracks(tracks, { key: "key", dir: "asc" });
    const descending = sortTracks(tracks, { key: "key", dir: "desc" });

    expect(ascending.map((t, i) => isKeyGroupEnd(t, ascending[i + 1], "key")))
      .toEqual([true, false, false, false]);
    expect(descending.map((t, i) => isKeyGroupEnd(t, descending[i + 1], "key")))
      .toEqual([false, false, true, false]);
    // A final visible row can be a group end when the next group is offscreen.
    expect(isKeyGroupEnd(descending[2], descending[3], "key")).toBe(true);
    expect(isKeyGroupEnd(descending[3], undefined, "key")).toBe(false);
  });

  test("sorted by BPM, a line closes each 5 BPM band, on the tempo the cell shows", () => {
    const at = (id: number, bpm: number | null) => ({ ...keyedTrack(id, "2A"), bpm });
    const sorted = sortTracks([at(1, 174.4), at(2, 174.6), at(3, 170), at(4, 179), at(5, 180), at(6, null)], { key: "bpm", dir: "asc" });
    expect(sorted.map(t => t.id)).toEqual([3, 1, 2, 4, 5, 6]);
    // 170 and 174.4 (shown 174) share 170–174; 174.6 is shown as 175; a track without a tempo is its own run.
    expect(sorted.map((t, i) => isBpmGroupEnd(t, sorted[i + 1], "bpm"))).toEqual([false, true, false, true, true, false]);
    for (const sortKey of ["key", "title", undefined] as const) {
      expect(sorted.some((t, i) => isBpmGroupEnd(t, sorted[i + 1], sortKey))).toBe(false);
    }
  });

  test("BPM sorting stays purely numeric and never creates key dividers", () => {
    const tracks = [
      { ...keyedTrack(1, "2A"), bpm: 150 },
      { ...keyedTrack(2, "8A"), bpm: 140 },
      { ...keyedTrack(3, "2A"), bpm: 140 },
    ];
    const ascending = sortTracks(tracks, { key: "bpm", dir: "asc" });
    const descending = sortTracks(tracks, { key: "bpm", dir: "desc" });

    expect(ascending.map(t => t.id)).toEqual([2, 3, 1]);
    expect(descending.map(t => t.id)).toEqual([1, 2, 3]);
    for (const sortKey of ["bpm", "title", undefined] as const) {
      expect(ascending.some((t, i) => isKeyGroupEnd(t, ascending[i + 1], sortKey))).toBe(false);
    }
  });
});

describe("Library melody and weirdness sorting", () => {
  test.each(["melody", "weirdness"] as const)("sorts %s numerically with missing values last", key => {
    const tracks = [
      { ...track(1), [key]: 8 }, { ...track(2), [key]: null },
      { ...track(3), [key]: 0 }, { ...track(4), [key]: 5 }, { ...track(5) },
    ];
    const before = structuredClone(tracks);
    expect(sortTracks(tracks, { key, dir: "asc" }).map(t => t.id)).toEqual([3, 4, 1, 2, 5]);
    expect(sortTracks(tracks, { key, dir: "desc" }).map(t => t.id)).toEqual([1, 4, 3, 2, 5]);
    expect(tracks).toEqual(before);
  });
});
