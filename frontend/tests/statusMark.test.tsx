import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { INDETERMINATE_ARC, StatusMark, knownProgress, markGeometry, type StatusMarkStatus } from "../src/components/ui/StatusMark";

const SOURCE = readFileSync(new URL("../src/components/ui/StatusMark.tsx", import.meta.url), "utf8");
const STATES: StatusMarkStatus[] = ["pending", "running", "done", "failed", "cancelled"];
const mark = (props: Partial<Parameters<typeof StatusMark>[0]> = {}) => renderToString(<StatusMark status="running" srText="Σάρωση: Τρέχει" {...props} />);
const on = (html: string) => [...html.matchAll(/<path[^>]*data-glyph="(\w+)"[^>]*>/g)].filter(m => m[0].includes('data-on=""')).map(m => m[1]);

describe("what the mark draws", () => {
  test("a waiting job is the dashes: no ring, no glyph, nothing turning", () => {
    expect(markGeometry("pending")).toEqual({ offset: 1, spinning: false, glyph: "none" });
    expect(markGeometry("pending", 0.5)).toEqual({ offset: 1, spinning: false, glyph: "none" });
  });
  test("a running job with known progress draws that share of the ring and does not turn", () => {
    expect(markGeometry("running", 0)).toEqual({ offset: 1, spinning: false, glyph: "none" });
    expect(markGeometry("running", 0.41).offset).toBeCloseTo(0.59, 10);
    expect(markGeometry("running", 1)).toEqual({ offset: 0, spinning: false, glyph: "none" });
  });
  test("progress outside 0..1 is clamped", () => {
    expect(markGeometry("running", -0.2).offset).toBe(1);
    expect(markGeometry("running", 1.7).offset).toBe(0);
  });
  test("unknown progress (missing, null, NaN, infinite) is the travelling arc", () => {
    for (const p of [undefined, null, NaN, Infinity]) {
      expect(markGeometry("running", p)).toEqual({ offset: 1 - INDETERMINATE_ARC, spinning: true, glyph: "none" });
      expect(knownProgress(p)).toBe(false);
    }
    expect(knownProgress(0)).toBe(true);
  });
  test("each end has its own glyph: a check, a cross, and a bar (not a cross) for a stopped job", () => {
    expect(markGeometry("done", 0.3)).toEqual({ offset: 0, spinning: false, glyph: "check" });
    expect(markGeometry("failed")).toEqual({ offset: 0, spinning: false, glyph: "cross" });
    expect(markGeometry("cancelled", 0.3)).toEqual({ offset: 1, spinning: false, glyph: "bar" });
  });
  test("only a running job without progress ever keeps moving", () => {
    for (const status of STATES) for (const p of [undefined, null, 0, 0.5, 1]) {
      expect(markGeometry(status, p).spinning).toBe(status === "running" && p == null);
    }
  });
});

describe("markup", () => {
  test("without a label the drawing is an image named by the caller's Greek text", () => {
    const html = mark({ progress: 0.41 });
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="Σάρωση: Τρέχει"');
    expect(html).not.toContain("sr-only");
    expect(html).not.toContain("aria-hidden");
  });
  test("with no text of its own the drawing is decoration: hidden, never an unnamed image", () => {
    const html = mark({ srText: "" });
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"/);
    expect(html).not.toContain('role="img"');
    expect(html).not.toContain("aria-label");
    expect(mark({ srText: "", label: "Τρέχει" })).not.toContain("sr-only");
  });
  test("with a label the drawing is hidden and the text is read before the label", () => {
    const html = mark({ status: "done", label: "Ολοκληρώθηκε", srText: "Σάρωση:" });
    expect(html).toContain('aria-hidden="true"');
    expect(html).not.toContain('role="img"');
    expect(html.indexOf("sr-only")).toBeGreaterThan(-1);
    expect(html.indexOf("Σάρωση:")).toBeLessThan(html.lastIndexOf("Ολοκληρώθηκε"));
  });
  test("it is not a live region: the row it joins announces the change", () => {
    for (const status of STATES) {
      const html = mark({ status });
      expect(html).not.toContain('role="status"');
      expect(html).not.toContain("aria-live");
    }
  });
  test("the ring's offset and the lit glyph follow the state", () => {
    const around = 2 * Math.PI * 9; // r = 10 minus half the 2 px stroke; dashes are in user units, no pathLength
    expect(mark({ progress: 0.25 })).toContain(`stroke-dashoffset="${(0.75 * around).toFixed(3)}"`);
    expect(mark({ progress: 0.25 })).toContain(`stroke-dasharray="${around.toFixed(3)} ${around.toFixed(3)}"`);
    expect(mark({ status: "done" })).toContain('stroke-dashoffset="0"');
    expect(mark().match(/<circle[^>]*>/g)!.join("")).not.toMatch(/pathLength/i);
    expect(on(mark({ progress: 0.25 }))).toEqual([]);
    expect(on(mark({ status: "done" }))).toEqual(["check"]);
    expect(on(mark({ status: "failed" }))).toEqual(["cross"]);
    expect(on(mark({ status: "cancelled" }))).toEqual(["bar"]);
    expect(on(mark({ status: "pending" }))).toEqual([]);
  });
  test("each state takes its token colour", () => {
    const tone = { pending: "text-cm-muted", running: "text-cm-cyan", done: "text-cm-chartreuse", failed: "text-cm-rose", cancelled: "text-cm-amber" };
    for (const status of STATES) expect(mark({ status })).toContain(tone[status]);
  });
  test("sizes 12, 14 (default) and 16", () => {
    expect(mark()).toContain('width="14"');
    expect(mark({ size: 12 })).toContain('width="12"');
    expect(mark({ size: 16 })).toContain('height="16"');
  });
});

describe("motion", () => {
  test("the turning class is there only for unknown progress, and only where motion is allowed", () => {
    const turning = mark();
    expect(turning).toContain('data-spinning=""');
    expect(turning).toContain("motion-safe:animate-[spin_1.1s_linear_infinite]");
    expect(turning).not.toMatch(/(?<!motion-safe:)animate-\[spin/);
    for (const html of [mark({ progress: 0.5 }), mark({ status: "done" }), mark({ status: "pending" }), mark({ status: "failed" }), mark({ status: "cancelled" })]) {
      expect(html).not.toContain("animate-");
      expect(html).not.toContain("data-spinning");
    }
  });
  test("under reduced motion glyphs fade instead of drawing, and the ring does not sweep", () => {
    const html = mark({ status: "done" });
    expect(html).toContain("motion-reduce:[stroke-dashoffset:0]");
    expect(html).toContain("motion-reduce:[transition:opacity_150ms_ease]");
    expect(html).toContain("motion-reduce:[transition:opacity_200ms_ease]");
  });
  test("CSS only: no motion library, no frame loop, no timer, no injected style tag", () => {
    expect(SOURCE).not.toMatch(/from ["']motion/);
    expect(SOURCE).not.toMatch(/requestAnimationFrame|setInterval|setTimeout|<style/);
    expect(SOURCE).not.toMatch(/infinite(?!\]")/); // the one endless animation is the motion-safe turn
  });
});

describe("the port", () => {
  test("the header names the licence where the licence script looks", () => {
    expect(SOURCE.slice(0, 800)).toContain("Commons Clause");
    expect(SOURCE.slice(0, 800)).toContain("8252a56864a29d98e990b88e7c45bb0ddb81a124");
    expect(SOURCE.slice(0, 800)).toContain("retrieved 2026-11-30");
  });
  test("no English state words and no literal colours come along from upstream", () => {
    const html = STATES.map(status => mark({ status })).join("");
    expect(html).not.toMatch(/Pending|In progress|Completed|Failed|Cancelled/);
    expect(SOURCE.replace(/^\/\*\*[\s\S]*?\*\//, "")).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
});
