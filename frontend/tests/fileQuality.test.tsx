import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { MeasuredFactChipsView } from "../src/components/MeasuredFacts";
import { TooltipProvider } from "../src/components/ui/tooltip";
import { ATTENTION_QUERIES } from "../src/lib/libraryAttention";
import {
  QUALITY_LABEL, QUALITY_SUSPECT_QUERY, QUALITY_VERDICTS, claimText, qualityTitle, qualityVerdict, type QualityVerdict,
} from "../src/lib/fileQuality";
import { translateJobMessage } from "../src/lib/labels";
import { parseQueryChips } from "../src/lib/queryChips";
import { LIBRARY_COLUMNS } from "../src/lib/tablePreferences";
import { sortTracks } from "../src/lib/trackSort";
import type { Track } from "../src/lib/types";

const backend = readFileSync(new URL("../../backend/app/services/audio_quality.py", import.meta.url), "utf8");
const search = readFileSync(new URL("../../backend/app/services/search.py", import.meta.url), "utf8");

function track(id: number, fields: Partial<Track> = {}): Track {
  return { id, file_name: `${id}.mp3`, absolute_path: `/${id}.mp3`, extension: ".mp3", play_count: 0, missing: false, ...fields };
}

describe("«Ποιότητα»: the backend's verdicts in Greek", () => {
  test("the verdicts are the backend's, in its order, each with a Greek label", () => {
    const listed = /^VERDICTS = \(([^)]*)\)$/m.exec(backend)![1].split(",").map(word => word.trim().replace(/"/g, "")).filter(Boolean);
    expect([...QUALITY_VERDICTS]).toEqual(listed);
    expect(QUALITY_LABEL.transcode).toBe("Ύποπτο transcode");
    expect(QUALITY_LABEL.clipped).toBe("Clipping");
    expect(QUALITY_LABEL.low).toBe("Χαμηλή ποιότητα");
  });
  test("the status drawer's line opens the backend's `suspect` set", () => {
    expect(ATTENTION_QUERIES.find(q => q.key === "quality")?.query).toBe(QUALITY_SUSPECT_QUERY);
    const suspect = /^_QUALITY_SUSPECT = \(([^)]*)\)$/m.exec(search)![1].split(",").map(w => w.trim().replace(/"/g, "")).filter(Boolean);
    expect(suspect.sort()).toEqual(QUALITY_VERDICTS.filter(v => v !== "ok" && v !== "unknown").sort());
  });
  test("an unknown or missing code is no verdict", () => {
    expect(qualityVerdict(track(1))).toBeNull();
    expect(qualityVerdict(track(1, { quality: "nonsense" }))).toBeNull();
    expect(qualityVerdict(track(1, { quality: "transcode" }))).toBe("transcode");
  });
});

describe("what the file claims and the numbers behind the verdict", () => {
  test("claims name the codec, the box and the bit rate or depth", () => {
    expect(claimText({ codec: "mp3", extension: ".mp3", quality_kbps: 320, bitrate: 333_000 })).toBe("MP3 320 kbps");
    expect(claimText({ codec: "mp3", extension: ".mp3", quality_kbps: null, bitrate: 128_400 })).toBe("MP3 128 kbps");
    expect(claimText({ codec: "pcm_s24be", extension: ".aiff" })).toBe("AIFF 24-bit");
    expect(claimText({ codec: "pcm_s16le", extension: ".wav" })).toBe("WAV 16-bit");
    expect(claimText({ codec: "pcm_f32le", extension: ".wav" })).toBe("WAV 32-bit float");
    expect(claimText({ codec: "flac", extension: ".flac" })).toBe("FLAC");
    expect(claimText({ codec: "aac", extension: ".m4a", quality_kbps: 128 })).toBe("AAC 128 kbps");
    expect(claimText({ codec: null, extension: ".mp3" })).toBeNull();
  });
  test("the tooltip gives the wall, the claim, the clipping and what the verdict means", () => {
    const title = qualityTitle(track(1, { quality: "transcode", quality_cutoff_hz: 16_538, codec: "mp3", quality_kbps: 320, quality_clips: 3.25 }));
    expect(title).toStartWith("Αποκοπή ~16,5 kHz · δηλώνει MP3 320 kbps · clipping 3,3/λεπτό. ");
    expect(title).toContain("χαμηλότερης ποιότητας");
    expect(qualityTitle(track(1, { quality: "damaged", quality_errors: 12, codec: "mp3", quality_kbps: 320 }))).toContain("σφάλματα αποκωδικοποίησης: 12");
    expect(qualityTitle(track(1))).toStartWith("Δεν έχει ελεγχθεί ακόμη");
  });
});

describe("the Library column", () => {
  test("«Ποιότητα» is offered and hidden until switched on", () => {
    const column = LIBRARY_COLUMNS.find(c => c.id === "quality")!;
    expect(column.label).toBe("Ποιότητα");
    expect("hidden" in column && column.hidden).toBe(true);
  });
  test("it sorts the worst first, a lower wall first within a verdict, unmeasured last", () => {
    const rows = [
      track(1, { quality: "ok" }), track(2, { quality: "transcode", quality_cutoff_hz: 17_000 }),
      track(3), track(4, { quality: "transcode", quality_cutoff_hz: 16_000 }), track(5, { quality: "clipped" }),
      track(6, { quality: "damaged" }),
    ];
    expect(sortTracks(rows, { key: "quality", dir: "desc" }).map(t => t.id)).toEqual([6, 4, 2, 5, 1, 3]);
    expect(sortTracks(rows, { key: "quality", dir: "asc" }).at(-1)!.id).toBe(3);
  });
  test("no wall is the full band: within a verdict it sorts after a wall, in both directions", () => {
    const rows = [track(1, { quality: "low" }), track(2, { quality: "low", quality_cutoff_hz: 15_000 })];
    expect(sortTracks(rows, { key: "quality", dir: "desc" }).map(t => t.id)).toEqual([2, 1]);
    expect(sortTracks(rows, { key: "quality", dir: "asc" }).map(t => t.id)).toEqual([1, 2]);
  });
});

describe("the job message", () => {
  test("the worker's \", quality N\" reads in Greek, after the loudness count and before the phase failures", () => {
    const worker = readFileSync(new URL("../../backend/app/jobs/worker.py", import.meta.url), "utf8");
    const parts = [...worker.matchAll(/f", (beatgrids|structures|keys|loudness|quality|phase failures) \{/g)].map(m => m[1]);
    expect(parts).toEqual(["beatgrids", "structures", "keys", "loudness", "quality", "phase failures"]);
    expect(translateJobMessage("analyzed 2, failed 0, loudness 3, quality 4, phase failures 1"))
      .toBe("Αναλύθηκαν: 2, Απέτυχαν: 0, Μέτρηση LUFS: 3, Έλεγχος ποιότητας: 4, Αποτυχίες σε beatgrid/key/LUFS/ποιότητα/ήχο/κυματομορφή: 1");
    expect(translateJobMessage("analyzed 0, failed 0, quality 12")).toBe("Αναλύθηκαν: 0, Απέτυχαν: 0, Έλεγχος ποιότητας: 12");
  });
});

describe("the search chips", () => {
  test("`quality:` and `cutoff:` read in Greek", () => {
    expect(parseQueryChips("quality:transcode").map(c => c.label)).toEqual(["ποιότητα ύποπτο transcode"]);
    expect(parseQueryChips("quality:suspect").map(c => c.label)).toEqual(["ποιότητα ύποπτη"]);
    expect(parseQueryChips("quality:transcode,clipped").map(c => c.label)).toEqual(["ποιότητα ύποπτο transcode ή clipping"]);
    expect(parseQueryChips("quality:unmeasured").map(c => c.label)).toEqual(["ποιότητα χωρίς έλεγχο"]);
    expect(parseQueryChips("quality:ignored").map(c => c.label)).toEqual(["ποιότητα αγνοημένη"]);
    expect(parseQueryChips("cutoff:16-")[0].label).toContain("kHz");
  });
});

describe("the inspector's chip", () => {
  const html = (fields: Partial<Track>) => renderToString(
    <TooltipProvider><MeasuredFactChipsView readiness={{ state: "ready" }} longest={{ state: "none" }} file={track(1, { codec: "mp3", ...fields })} /></TooltipProvider>);
  test("shows only when the verdict is not «OK», named and with its numbers", () => {
    expect(html({ quality: "ok", quality_cutoff_hz: 20_069 })).not.toContain('data-fact="quality"');
    expect(html({})).not.toContain('data-fact="quality"');
    const out = html({ quality: "transcode", quality_cutoff_hz: 16_538, quality_kbps: 320 });
    expect(out).toContain('data-fact="quality"');
    // A coloured chip (2026-12-10): the file icon, then «Αρχείο» in the chip's own colour, then the verdict; nothing grey.
    expect(out).toContain(">Αρχείο<");
    const chip = out.slice(out.indexOf('data-fact="quality"'));
    expect(chip).toContain("<svg");
    expect(chip).not.toContain("text-cm-faint");
    expect(out).toContain("tabler-icon-file-music");
    expect(out).toContain(">Ύποπτο transcode<");
    expect(out).toContain("text-cm-rose");
    expect(out).toContain("Αποκοπή ~16,5 kHz · δηλώνει MP3 320 kbps");
    for (const verdict of ["clipped", "low"] as QualityVerdict[]) expect(html({ quality: verdict })).toContain("text-cm-amber");
    // Unknown keeps its caption, as «Mix άγνωστο» does, after the same icon.
    const unknown = html({ quality: "unknown" });
    expect(unknown).toContain('<span class="text-cm-faint">Αρχείο</span><span>άγνωστο</span>');
    expect(unknown).toContain("tabler-icon-file-music");
  });
});
