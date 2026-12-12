import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  barLabelEvery, LANE_LABEL_ROW_PX, laneLabelGeometry, laneLabelSpan, laneLabelStyle,
  selectLaneLabels, ZOOM_MIN_BARS, ZOOM_MAX_BARS,
} from "../src/lib/deckScroll";

describe("lane label geometry", () => {
  for (const dpr of [1, 2]) {
    test(`a 48 px lane keeps the line, gaps, fixed label row and tint at DPR ${dpr}`, () => {
      expect(LANE_LABEL_ROW_PX).toBe(19);
      const height = 48 * dpr;
      const top = laneLabelGeometry("top", height, dpr);
      const bottom = laneLabelGeometry("bottom", height, dpr);
      expect(top).toEqual({
        bassLine: { top: 0, height: 2 * dpr }, softLine: { top: 0, height: dpr },
        labelCenter: 15.5 * dpr, tintTop: 29 * dpr, tintHeight: 19 * dpr,
        fallbackTop: null, fallbackHeight: 12 * dpr,
      });
      expect(bottom).toEqual({
        bassLine: { top: 46 * dpr, height: 2 * dpr }, softLine: { top: 47 * dpr, height: dpr },
        labelCenter: 32.5 * dpr, tintTop: 0, tintHeight: 19 * dpr,
        fallbackTop: null, fallbackHeight: 12 * dpr,
      });
      expect(laneLabelGeometry("top", 52 * dpr, dpr).fallbackTop).toBe(25 * dpr);
      expect(laneLabelGeometry("bottom", 52 * dpr, dpr).fallbackTop).toBe(15 * dpr);
    });

    test(`soft and strong text share a centre and fit the row at DPR ${dpr}`, () => {
      const soft = laneLabelStyle(false, false, dpr);
      const strong = laneLabelStyle(true, true, dpr);
      expect(soft.font).toBe(`600 ${12 * dpr}px "JetBrains Mono Variable", ui-monospace, monospace`);
      expect(strong.font).toBe(`600 ${13 * dpr}px "JetBrains Mono Variable", ui-monospace, monospace`);
      expect(soft.ink).toBe("#f5f5f5");
      expect(strong.ink).toBe("#202127");
      for (const [style, size] of [[soft, 12], [strong, 13]] as const) {
        expect(style.haloWidth).toBe(dpr);
        expect(style.haloAlpha).toBe(0.6);
        expect(style.tagBorder).toBe(dpr);
        expect(style.tagRadius).toBe(3 * dpr);
        expect(style.tagTextInset - style.tagBorder).toBe(4 * dpr);
        expect(style.tagHeight - (size + 2) * dpr).toBe(4 * dpr);
        expect(style.tagHeight).toBeLessThanOrEqual(LANE_LABEL_ROW_PX * dpr);
      }
    });

    test(`measured spans include the halo, the gap and the bordered tag at DPR ${dpr}`, () => {
      const line = 100 * dpr;
      expect(laneLabelSpan(line, 16 * dpr, 31 * dpr, dpr)).toEqual({
        numberX: 103 * dpr, tag: { x: 123 * dpr, width: 41 * dpr }, left: 102.5 * dpr, right: 164 * dpr,
      });
      expect(laneLabelSpan(line, 0, 31 * dpr, dpr)).toEqual({
        numberX: 103 * dpr, tag: { x: 103 * dpr, width: 41 * dpr }, left: 103 * dpr, right: 144 * dpr,
      });
      expect(laneLabelSpan(line, 16 * dpr, null, dpr)).toEqual({
        numberX: 103 * dpr, tag: null, left: 102.5 * dpr, right: 119.5 * dpr,
      });
    });
  }
});

describe("lane label selection", () => {
  const label = (id: string, left: number, right: number, part = false) => ({ id, left, right, part });

  test("a part beats an earlier number and keeps 4 CSS px on either side", () => {
    for (const dpr of [1, 2]) {
      const labels = [
        label("after", 186, 200), label("part", 104, 182, true), label("before", 85, 100),
        label("too close before", 97, 101), label("measured phrase", 177, 185), label("later part", 183, 220, true),
      ].map(l => ({ ...l, left: l.left * dpr, right: l.right * dpr }));
      expect(selectLaneLabels(labels, dpr, null).map(l => l.id)).toEqual(["part", "before", "after"]);
    }
  });

  test("the measured status blocks whole labels, and clears when the span is gone", () => {
    const labels = [label("number", 40, 54), label("part under status", 128, 198, true), label("clear part", 144, 212, true)];
    expect(selectLaneLabels(labels, 1, 140).map(l => l.id)).toEqual(["clear part"]);
    expect(selectLaneLabels(labels, 1, null).map(l => l.id)).toEqual(["part under status", "number"]);
  });

  test("labels stay separated from 2 to 32 bars, with a part clipped at the right edge", () => {
    const width = 384;
    for (let zoom = ZOOM_MIN_BARS; zoom <= ZOOM_MAX_BARS; zoom++) {
      const pxPerBar = width / zoom;
      const every = barLabelEvery(width, zoom);
      const labels = Array.from({ length: zoom }, (_, bar) => bar)
        .filter(bar => bar % every === 0 || bar === 1)
        .map(bar => ({ ...laneLabelSpan(bar * pxPerBar, 30, null, 1), part: false }));
      const part = { ...laneLabelSpan(width - 8, 8, 82, 1), part: true };
      const kept = selectLaneLabels([...labels, part], 1, null).sort((a, b) => a.left - b.left);
      expect(kept.at(-1)).toBe(part);
      expect(part.right).toBeGreaterThan(width);
      for (let i = 1; i < kept.length; i++) expect(kept[i].left - kept[i - 1].right).toBeGreaterThanOrEqual(4);
    }
  });
});

describe("painting the row", () => {
  const src = readFileSync(new URL("../src/components/DeckScrollWaveform.tsx", import.meta.url), "utf8");
  const beats = src.slice(src.indexOf("function drawBeats("), src.indexOf("  useEffect(() => {\n    const el = wrap.current;\n    const c = canvas.current;"));

  test("the complete grid precedes the halo and both texts use the same middle baseline", () => {
    const labels = beats.indexOf("of selectLaneLabels(");
    expect(labels).toBeGreaterThan(beats.lastIndexOf("ctx.fillRect("));
    expect(beats.slice(labels)).not.toContain("ctx.fillRect(");
    expect(beats).toContain('ctx.textBaseline = "middle";');
    expect(beats).toContain('ctx.lineJoin = "round";');
    expect(beats).toContain("ctx.strokeText(label.text, numberX, labelCenter);");
    expect(beats).toContain("ctx.fillText(label.text, numberX, labelCenter);");
    expect(beats).toContain("ctx.fillText(label.tag.text, tag.x + tagTextInset, labelCenter);");
  });

  test("the real status span is measured alongside the visible downbeat overlay", () => {
    expect(src).toContain('<span ref={status} role="status"');
    expect(src).toContain("statusBox.current = s ? { right: s.getBoundingClientRect().right - r.left } : null;");
    expect(src).toContain("if (s) ro.observe(s);");
    // The DOWNBEAT overlay keeps its room while it is faded out (it shows on hover with no resize to measure it again).
    expect(src).toContain("overlayBox.current = b.width > 0 ? { left: b.left - r.left } : null;");
    expect(beats).toContain("of selectLaneLabels(labels, dpr, statusRight)");
  });
});
