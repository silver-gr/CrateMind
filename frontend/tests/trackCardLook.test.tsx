import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { BpmOctaveButtons } from "../src/components/BpmOctaveButtons";
import { MeasuredFactChipsView } from "../src/components/MeasuredFacts";
import { TooltipProvider } from "../src/components/ui/tooltip";
import { QUALITY_LABEL, type QualityVerdict } from "../src/lib/fileQuality";
import { breakLines, readinessLines } from "../src/lib/measuredFacts";
import type { Track } from "../src/lib/types";

// The track card's look since 2026-12-10 (the owner: the pencils and ×½ / ×2 show on the pills' hover, a file icon in the
// «Αρχείο» chip, a green «Έτοιμο για mix»). Spec: .omc/plans/2026-12-10-table-and-card-look.md, part C.
const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const track = (fields: Partial<Track> = {}): Track =>
  ({ id: 7, file_name: "7.mp3", absolute_path: "/7.mp3", extension: ".mp3", play_count: 0, missing: false, bpm: 145, ...fields } as Track);
const HAND = { bpm_consensus_sources: "manual:typed", bpm_consensus: 174 } as Partial<Track>;
const buttons = (fields: Partial<Track>, compact: boolean) =>
  renderToStaticMarkup(<TooltipProvider><BpmOctaveButtons track={track(fields)} compact={compact} /></TooltipProvider>);

/** The decks' compact row as it rendered at 8d58fba7, before this change: it must not move. */
const COMPACT_BEFORE = "<span class=\"inline-flex items-center gap-1\"><button type=\"button\" class=\"inline-flex cursor-pointer items-center justify-center rounded-md border border-cm-contrast/10 bg-cm-contrast/5 font-mono text-cm-muted transition hover:border-cm-cyan/40 hover:text-cm-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cm-cyan disabled:cursor-default disabled:opacity-40 aria-disabled:cursor-default aria-disabled:opacity-40 h-5 min-w-5 px-1 text-2xs\" aria-label=\"Μισό BPM\" data-state=\"closed\" data-slot=\"tooltip-trigger\">×½</button><button type=\"button\" class=\"inline-flex cursor-pointer items-center justify-center rounded-md border border-cm-contrast/10 bg-cm-contrast/5 font-mono text-cm-muted transition hover:border-cm-cyan/40 hover:text-cm-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cm-cyan disabled:cursor-default disabled:opacity-40 aria-disabled:cursor-default aria-disabled:opacity-40 h-5 min-w-5 px-1 text-2xs\" aria-label=\"Διπλό BPM\" data-state=\"closed\" data-slot=\"tooltip-trigger\">×2</button></span>";
const COMPACT_HAND_BEFORE = "<span class=\"inline-flex items-center gap-1\"><button type=\"button\" class=\"inline-flex cursor-pointer items-center justify-center rounded-md border border-cm-contrast/10 bg-cm-contrast/5 font-mono text-cm-muted transition hover:border-cm-cyan/40 hover:text-cm-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cm-cyan disabled:cursor-default disabled:opacity-40 aria-disabled:cursor-default aria-disabled:opacity-40 h-5 min-w-5 px-1 text-2xs\" aria-label=\"Μισό BPM\" data-state=\"closed\" data-slot=\"tooltip-trigger\">×½</button><button type=\"button\" class=\"inline-flex cursor-pointer items-center justify-center rounded-md border border-cm-contrast/10 bg-cm-contrast/5 font-mono text-cm-muted transition hover:border-cm-cyan/40 hover:text-cm-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cm-cyan disabled:cursor-default disabled:opacity-40 aria-disabled:cursor-default aria-disabled:opacity-40 h-5 min-w-5 px-1 text-2xs\" aria-label=\"Διπλό BPM\" data-state=\"closed\" data-slot=\"tooltip-trigger\">×2</button><button type=\"button\" class=\"inline-flex cursor-pointer items-center justify-center rounded-md border border-cm-contrast/10 bg-cm-contrast/5 font-mono text-cm-muted transition hover:border-cm-cyan/40 hover:text-cm-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cm-cyan disabled:cursor-default disabled:opacity-40 aria-disabled:cursor-default aria-disabled:opacity-40 h-5 min-w-5 px-1 text-2xs\" aria-label=\"Επαναφορά BPM\" data-state=\"closed\" data-slot=\"tooltip-trigger\"><svg xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" class=\"tabler-icon tabler-icon-rotate size-3\" aria-hidden=\"true\"><path d=\"M19.95 11a8 8 0 1 0 -.5 4m.5 5v-5h-5\"></path></svg></button></span>";

describe("the key and BPM row", () => {
  const editor = source("components/ProfileEditor.tsx");
  const constant = (name: string) => /const [A-Z_]+ = ["`]([^"`]+)["`];/.exec(editor.slice(editor.indexOf(`const ${name} =`)))?.[1] ?? "";
  // The two tools constants written out, the shared parts in place of their ${…}.
  const shared = { KB_BASE: constant("KB_BASE"), KB_SHOWN: constant("KB_SHOWN") };
  const written = (name: string) => constant(name).replace(/\$\{(KB_BASE|KB_SHOWN)\}/g, (_, part: keyof typeof shared) => shared[part]);
  const row = editor.slice(editor.indexOf("<div data-key-bpm"), editor.indexOf("{fileGenreChip && detail.track.genre && ("));
  test("a three-column grid: the tools on both sides, each pill in its own wrapper in the middle", () => {
    expect(row).toContain("grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]");
    expect(row).toContain("group/kb pointer-events-none");
    expect(row.match(/data-kb-tools/g)).toHaveLength(2);
    expect(row.match(/data-kb-pills/g)).toHaveLength(1);
    expect(row.match(/data-kb-key/g)).toHaveLength(1);
    expect(row.match(/data-kb-bpm/g)).toHaveLength(1);
    expect(row.indexOf("<KeyPicker")).toBeLessThan(row.indexOf("data-kb-pills"));
    expect(row.indexOf("data-kb-key")).toBeLessThan(row.indexOf("data-kb-bpm"));
    expect(row.indexOf("data-kb-pills")).toBeLessThan(row.indexOf("<BpmOctaveButtons"));
    expect(row).toContain("cn(KEY_TOOLS, ");
    expect(row).toContain("cn(BPM_TOOLS, ");
    expect(row).not.toContain("tabIndex");
    // The file's genre stands on a line of its own under the row.
    expect(editor.indexOf("{fileGenreChip && detail.track.genre && (")).toBeGreaterThan(editor.indexOf("<BpmOctaveButtons track={detail.track} />"));
  });
  test("the buttons fade by opacity only, take the pointer only while shown, and each pill shows its own", () => {
    for (const name of ["KEY_TOOLS", "BPM_TOOLS"]) {
      const tools = written(name).split(" ");
      for (const part of ["opacity-0", "pointer-events-none", "motion-safe:transition-opacity"]) expect([name, part, tools.includes(part)]).toEqual([name, part, true]);
      const own = name === "KEY_TOOLS" ? "group-has-[[data-kb-key]:hover]/kb:" : "group-has-[[data-kb-bpm]:hover]/kb:";
      for (const when of ["hover:", "group-has-[:focus-visible]/kb:", "group-has-[[aria-expanded=true]]/kb:", "[@media(hover:none)]:", own]) {
        for (const effect of ["opacity-100", "pointer-events-auto"]) expect([name, when + effect, tools.includes(when + effect)]).toEqual([name, when + effect, true]);
      }
      const other = name === "KEY_TOOLS" ? "data-kb-bpm" : "data-kb-key";
      expect([name, written(name).includes(other)]).toEqual([name, false]);
      for (const word of ["group-focus-within", "invisible", "hidden"]) expect([name, word, tools.some(part => part === word || part.startsWith("group-focus-within"))]).toEqual([name, word, false]);
    }
  });
});

describe("the BPM buttons", () => {
  test("on the card, a hand BPM gives four small buttons and the reset is an icon", () => {
    const out = buttons(HAND, false);
    const names = [...out.matchAll(/aria-label="([^"]+)"/g)].map(match => match[1]);
    expect(names).toEqual(["Μισό BPM", "Διπλό BPM", "BPM με το χέρι", "Επαναφορά BPM"]);
    expect(out).not.toContain(">Επαναφορά BPM<");
    expect(out).toContain("min-w-[22px]");
    expect(out).toContain("flex-wrap gap-px");
  });
  test("the decks' compact row renders exactly as before", () => {
    expect(buttons({}, true)).toBe(COMPACT_BEFORE);
    expect(buttons(HAND, true)).toBe(COMPACT_HAND_BEFORE);
  });
  test("the key's pencil has the same small size", () => {
    expect(source("components/KeyPicker.tsx")).toContain("inline-flex h-6 min-w-[22px] cursor-pointer");
  });
});

describe("the measured chips", () => {
  const chip = (verdict: QualityVerdict) => {
    const out = renderToStaticMarkup(<TooltipProvider><MeasuredFactChipsView readiness={{ state: "ready" }} longest={{ state: "none" }}
      file={track({ quality: verdict })} /></TooltipProvider>);
    return out.slice(out.indexOf('data-fact="quality"'));
  };
  test("each coloured verdict: the file icon, then «Αρχείο» in the chip's colour, then the verdict", () => {
    for (const verdict of ["transcode", "damaged", "clipped", "low"] as QualityVerdict[]) {
      const out = chip(verdict);
      const icon = out.indexOf("tabler-icon-file-music");
      const caption = out.indexOf('<span class="opacity-70">Αρχείο</span>');
      expect([verdict, icon > -1, caption > -1]).toEqual([verdict, true, true]);
      expect(icon).toBeLessThan(caption);
      expect(caption).toBeLessThan(out.indexOf(`>${QUALITY_LABEL[verdict]}<`));
      expect([verdict, out.includes("text-cm-faint")]).toEqual([verdict, false]);
      expect(out).toContain("items-center");
    }
  });
  test("the ready chip is green with a check; the others keep their look", () => {
    const out = renderToStaticMarkup(<TooltipProvider><MeasuredFactChipsView readiness={{ state: "ready" }} longest={{ state: "bars", bars: 16, start_s: 60 }} /></TooltipProvider>);
    const ready = out.slice(out.indexOf('data-fact="mix"'), out.indexOf('data-fact="break"'));
    expect(ready).toContain("text-cm-chartreuse");
    expect(ready).toContain("tabler-icon-check");
    const rest = out.slice(out.indexOf('data-fact="break"'));
    expect(rest).not.toContain("chartreuse");
    expect(rest).not.toContain("<svg");
  });
  test("«good» marks only the ready line", () => {
    expect(readinessLines({ state: "ready" })?.[0].good).toBe(true);
    expect(readinessLines({ state: "missing", gates: ["downbeat", "grid"] })?.some(line => line.good)).toBe(false);
    expect(readinessLines({ state: "unknown", reason: "unmeasured" })?.[0].good).toBeUndefined();
    for (const fact of [{ state: "bars", bars: 16, start_s: 60 }, { state: "none" }] as const) {
      expect(breakLines(fact)?.[0].good).toBeUndefined();
    }
  });
});
