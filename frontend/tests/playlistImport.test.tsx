import { describe, expect, mock, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { PlaylistPreviewList } from "../src/components/PlaylistImportDialog";
import { api } from "../src/lib/api";
import { errorStatus } from "../src/lib/labels";
import {
  MAX_PLAYLIST_BYTES, PLAYLIST_STATUS, playlistCounts, playlistMatched, playlistName, playlistSuccess, playlistTrackIds,
  readPlaylistFile, type PlaylistPreview,
} from "../src/lib/playlistImport";

type Entry = PlaylistPreview["entries"][number];
const entry = (patch: Partial<Entry> = {}): Entry => ({
  line: 2, path: "/fixture/music/track.flac", track_id: 7, status: "exact",
  matched_path: "/fixture/music/track.flac", ...patch,
});
const preview = (entries: Entry[]): PlaylistPreview => ({ token: "fixture-preview", entries });
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const render = (entries: Entry[]) => renderToStaticMarkup(<PlaylistPreviewList preview={preview(entries)} />);
const rows = (html: string) => html.match(/<li\b[^>]*>.*?<\/li>/g) ?? [];

function file(bytes: Uint8Array, patch: Partial<Pick<File, "name" | "size" | "arrayBuffer">> = {}) {
  return {
    name: "Δοκιμή.m3u8", size: bytes.byteLength,
    arrayBuffer: async () => Uint8Array.from(bytes).buffer,
    ...patch,
  };
}

describe("playlist file names", () => {
  test.each(["Night.m3u", "Night.M3U8", " Night .m3u8"])("derives the list name from %s", filename => {
    expect(playlistName(filename)).toBe("Night");
  });

  test("keeps extensions that are part of the list name", () => {
    expect(playlistName("Night.m3u.backup.m3u8")).toBe("Night.m3u.backup");
  });

  test("uses the Greek fallback when the filename has no name", () => {
    expect(playlistName(" .m3u8")).toBe("Νέα λίστα");
  });

  test("limits the derived name to the form's 255 characters", () => {
    expect(playlistName(`${"α".repeat(256)}.m3u8`)).toBe("α".repeat(255));
  });
});

describe("reading the original playlist bytes", () => {
  test.each(["night.m3u", "night.M3U8"])("reads valid UTF-8 from %s without changing paths or line endings", async name => {
    const text = "#EXTM3U\r\n/fixture/Μουσική/Νύχτα.flac\r\n";
    expect(await readPlaylistFile(file(new TextEncoder().encode(text), { name }))).toBe(text);
  });

  test("removes a UTF-8 BOM before sending the playlist for matching", async () => {
    const bytes = new TextEncoder().encode("\uFEFF#EXTM3U\n/fixture/a.flac");
    expect(await readPlaylistFile(file(bytes))).toBe("#EXTM3U\n/fixture/a.flac");
  });

  test.each([
    ["an invalid continuation byte", [0xc3, 0x28]],
    ["a truncated multibyte character", [0xe2, 0x82]],
    ["a UTF-16 file", [0xff, 0xfe, 0x23, 0x00]],
  ] as const)("rejects %s instead of silently replacing characters", async (_label, bytes) => {
    await expect(readPlaylistFile(file(Uint8Array.from(bytes)))).rejects.toThrow("Το αρχείο δεν είναι σε κωδικοποίηση UTF-8.");
  });

  test("rejects a different file type before reading any bytes", async () => {
    const arrayBuffer = mock(async () => new ArrayBuffer(1));
    await expect(readPlaylistFile(file(new Uint8Array(1), { name: "night.m3u8.txt", arrayBuffer })))
      .rejects.toThrow("Επίλεξε αρχείο M3U ή M3U8.");
    expect(arrayBuffer).not.toHaveBeenCalled();
  });

  test("rejects a reported size above eight MiB before reading any bytes", async () => {
    const arrayBuffer = mock(async () => new ArrayBuffer(1));
    await expect(readPlaylistFile(file(new Uint8Array(1), { size: 8 * 1024 * 1024 + 1, arrayBuffer })))
      .rejects.toThrow("Το αρχείο ξεπερνά το όριο των 8 MiB.");
    expect(arrayBuffer).not.toHaveBeenCalled();
  });

  test("rejects oversized actual bytes even when the reported file size is smaller", async () => {
    await expect(readPlaylistFile(file(new Uint8Array(8 * 1024 * 1024 + 1), { size: 1 })))
      .rejects.toThrow("Το αρχείο ξεπερνά το όριο των 8 MiB.");
  });

  test("accepts a file at exactly the eight MiB limit", async () => {
    expect(MAX_PLAYLIST_BYTES).toBe(8 * 1024 * 1024);
    expect((await readPlaylistFile(file(new Uint8Array(MAX_PLAYLIST_BYTES).fill(0x61)))).length).toBe(MAX_PLAYLIST_BYTES);
  });

  test("rejects an empty file", async () => {
    await expect(readPlaylistFile(file(new Uint8Array()))).rejects.toThrow("Το αρχείο είναι κενό.");
  });

  test("explains a failed file read without exposing its underlying exception", async () => {
    const arrayBuffer = async () => { throw new Error("fixture permission detail"); };
    await expect(readPlaylistFile(file(new Uint8Array(1), { arrayBuffer })))
      .rejects.toThrow("Δεν ήταν δυνατή η ανάγνωση του αρχείου. Επίλεξέ το ξανά.");
  });
});

describe("matched playlist entries", () => {
  test.each(["exact", "relative"] as const)("accepts a %s match with a track id", status => {
    expect(playlistMatched(entry({ status }))).toBe(true);
  });

  test.each(["exact", "relative"] as const)("rejects a %s entry without a track id", status => {
    expect(playlistMatched(entry({ status, track_id: null }))).toBe(false);
  });

  test.each(["missing", "ambiguous", "unsupported"] as const)("rejects a %s entry even if it carries an id", status => {
    expect(playlistMatched(entry({ status }))).toBe(false);
  });

  test("returns zero counts when the playlist has no entries", () => {
    expect(playlistCounts(preview([]))).toEqual({ total: 0, matched: 0, unique: 0, skipped: 0, duplicates: 0 });
  });

  test("counts repeated matches for sets while counting each track once for crates", () => {
    const data = preview([entry(), entry({ status: "relative", path: "music/track.flac" }), entry({ track_id: 8 })]);
    expect(playlistCounts(data)).toEqual({ total: 3, matched: 3, unique: 2, skipped: 0, duplicates: 1 });
  });

  test("counts every rejected entry as skipped without counting its id as a match", () => {
    const data = preview([
      entry(), entry({ status: "missing", track_id: null }), entry({ status: "ambiguous" }),
      entry({ status: "unsupported" }), entry({ track_id: null }),
    ]);
    expect(playlistCounts(data)).toEqual({ total: 5, matched: 1, unique: 1, skipped: 4, duplicates: 0 });
  });

  test("provides distinct matched track ids in first-occurrence order for optional analysis", () => {
    expect(playlistTrackIds(preview([
      entry({ track_id: 8 }), entry({ track_id: 3, status: "relative" }), entry({ track_id: 8 }), entry({ track_id: 1 }),
    ]))).toEqual([8, 3, 1]);
  });

  test("excludes skipped entries and null ids from the optional analysis scope", () => {
    expect(playlistTrackIds(preview([
      entry({ status: "missing", track_id: null }), entry({ status: "ambiguous", track_id: 8 }),
      entry({ status: "unsupported", track_id: 3 }), entry({ status: "relative", track_id: null }), entry({ track_id: 1 }),
    ]))).toEqual([1]);
  });

  test("provides no analysis scope when the playlist has no matches", () => {
    expect(playlistTrackIds(preview([entry({ status: "missing", track_id: null })]))).toEqual([]);
  });
});

describe("the rendered preview paths", () => {
  test.each([
    ["exact", "Ακριβής διαδρομή"],
    ["relative", "Μοναδική αντιστοίχιση σχετικής διαδρομής"],
    ["missing", "Δεν βρέθηκε στη συλλογή"],
    ["ambiguous", "Η διαδρομή αντιστοιχεί σε περισσότερα κομμάτια"],
    ["unsupported", "Μη υποστηριζόμενη διαδρομή"],
  ] as const)("explains a %s entry in Greek beside its original line number", (status, label) => {
    const html = render([entry({ status, line: 1234 })]);
    expect(PLAYLIST_STATUS[status]).toBe(label);
    expect(html).toContain(`Γραμμή 1.234 · ${label}`);
  });

  test("shows the resolved collection path for a relative match", () => {
    const html = render([entry({ status: "relative", path: "music/track.flac" })]);
    expect(html).toContain(">music/track.flac</p>");
    expect(html).toContain("Στη συλλογή:");
    expect(html).toContain(">/fixture/music/track.flac</span>");
  });

  test("does not present an exact match as a different resolved path", () => {
    expect(render([entry()])).not.toContain("Στη συλλογή:");
  });

  test("marks only later matched occurrences of the same track as repetitions", () => {
    const items = rows(render([
      entry(), entry({ status: "relative", path: "music/track.flac" }),
      entry({ status: "unsupported" }), entry({ track_id: 8 }),
    ]));
    expect(items.map(item => item.includes("Επανάληψη"))).toEqual([false, true, false, false]);
  });

  test("does not let a skipped entry mark the first matched occurrence as a repetition", () => {
    const items = rows(render([entry({ status: "ambiguous" }), entry()]));
    expect(items.every(item => !item.includes("Επανάληψη"))).toBe(true);
  });

  test("offers skipped-only filtering when the preview mixes matches and skipped entries", () => {
    const html = render([entry(), entry({ status: "missing", track_id: null })]);
    expect(html).toContain("Μόνο παραλείψεις");
    expect(html).toMatch(/<input\b[^>]*type="checkbox"/);
    expect(html).not.toMatch(/<input\b[^>]*checked/);
    expect(rows(html)).toHaveLength(2);
  });

  test("omits skipped-only filtering when every entry matched", () => {
    expect(render([entry(), entry({ status: "relative", track_id: 8 })])).not.toContain("Μόνο παραλείψεις");
  });

  test("omits redundant skipped-only filtering when every entry is skipped", () => {
    const html = render([entry({ status: "missing", track_id: null }), entry({ status: "ambiguous", track_id: null })]);
    expect(html).not.toContain("Μόνο παραλείψεις");
    expect(rows(html)).toHaveLength(2);
  });

  test("escapes a path that contains HTML instead of inserting markup", () => {
    const html = render([entry({ path: '<script>alert("fixture")</script>.flac' })]);
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>");
  });

  test("renders only the first hundred paths and offers the next page", () => {
    const entries = Array.from({ length: 205 }, (_, i) => entry({ line: i + 2, path: `/fixture/${i + 1}.flac`, track_id: i + 1 }));
    const html = render(entries);
    expect(rows(html)).toHaveLength(100);
    expect(html).toContain(">/fixture/100.flac</p>");
    expect(html).not.toContain(">/fixture/101.flac</p>");
    expect(html).toContain("Περισσότερες διαδρομές (100 από 205)");
  });

  test("makes the path region named and keyboard focusable", () => {
    const html = render([entry()]);
    expect(html).toContain('role="region"');
    expect(html).toContain('aria-label="Διαδρομές της λίστας"');
    expect(html).toContain('tabindex="0"');
  });

  test("does not offer another page when all one hundred paths are visible", () => {
    const html = render(Array.from({ length: 100 }, (_, i) => entry({ line: i + 2, track_id: i + 1 })));
    expect(rows(html)).toHaveLength(100);
    expect(html).not.toContain("Περισσότερες διαδρομές");
  });
});

describe("playlist requests", () => {
  test("posts the original decoded text to the preview endpoint", async () => {
    const result = preview([entry()]);
    const fetch = spyOn(globalThis, "fetch").mockResolvedValue(Response.json(result));
    const text = "#EXTM3U\r\n/fixture/Νύχτα.flac\r\n";
    try {
      expect(await api.previewPlaylist(text)).toEqual(result);
      expect(fetch).toHaveBeenCalledWith("/api/playlist-import/preview", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }),
      });
    } finally { fetch.mockRestore(); }
  });

  test.each(["set", "crate"] as const)("posts the selected %s target and preview token when creating", async target => {
    const body = { text: "/fixture/a.flac", name: "Νύχτα", target, token: "fixture-current-token" };
    const result = { target, id: 21, name: body.name, count: 1, query: target === "crate" ? "playlist:21" : null };
    const fetch = spyOn(globalThis, "fetch").mockResolvedValue(Response.json(result));
    try {
      expect(await api.createPlaylist(body)).toEqual(result);
      expect(fetch).toHaveBeenCalledWith("/api/playlist-import/create", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
    } finally { fetch.mockRestore(); }
  });

  test("preserves a stale-preview response's status so the dialog can request fresh confirmation", async () => {
    const fetch = spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ detail: "Η συλλογή άλλαξε." }, { status: 409 }));
    try {
      const error = await api.createPlaylist({ text: "/fixture/a.flac", target: "set", name: "Night", token: "old" })
        .then(() => null, cause => cause);
      expect(error).toBeInstanceOf(Error);
      expect(errorStatus(error)).toBe(409);
    } finally { fetch.mockRestore(); }
  });
});

describe("the created list's announcement", () => {
  test("announces one track in a new set", () => {
    expect(playlistSuccess({ target: "set", id: 1, name: "Νύχτα", count: 1, query: null }))
      .toBe("Δημιουργήθηκε το set «Νύχτα» με 1 κομμάτι");
  });

  test("announces a crate's returned count with Greek number formatting", () => {
    expect(playlistSuccess({ target: "crate", id: 1, name: "Night", count: 1234, query: "playlist:1" }))
      .toBe("Δημιουργήθηκε το crate «Night» με 1.234 κομμάτια");
  });
});

describe("playlist entry points", () => {
  test("opens the importer with the target belonging to each screen", () => {
    expect(read("../src/pages/SetBuilder.tsx")).toContain('<PlaylistImportDialog defaultTarget="set"');
    expect(read("../src/components/library/LibraryCrates.tsx")).toContain('<PlaylistImportDialog defaultTarget="crate"');
  });

  test("uses the returned crate query instead of constructing a name-based search", () => {
    expect(read("../src/pages/SetBuilder.tsx")).toContain("encodeURIComponent(result.query)");
    expect(read("../src/components/library/LibraryCrates.tsx")).toContain("onOpen(result.query)");
  });
});
