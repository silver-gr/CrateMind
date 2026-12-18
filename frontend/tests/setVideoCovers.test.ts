import { describe, expect, test } from "bun:test";
import {
  BOX_H, BOX_MAX_W, BOX_MIN, BOX_PLACES, COVER_H, COVER_STYLES, COVER_W, MARK_PLACES, MOTION_CHOICES, SET_VIDEO_DEFAULTS, SIZE_MAX, SIZE_MIN, boxRect,
  cleanDjName, coverScene, coverSlots, djNameReason, effectiveChoices, layerPlan, markSlot, metaBaseline, normalizeSetVideoPrefs,
  normalizeSetVideoValues, planFor, stripBars, stripOf, videoSummary, type CoverImage, type CoverStyle, type Rect,
} from "../src/lib/setVideoCovers";
import type { SetVideoArtItem } from "../src/lib/types";

const STYLES = COVER_STYLES.map(style => style.id);

function item(id: string, kind: "image" | "loop", width = 1920, height = 1080): SetVideoArtItem {
  return { id, kind, label: `${kind}.${kind === "loop" ? "mp4" : "png"}`, width, height, alpha: false, seconds: kind === "loop" ? 9.6 : null,
    fps: kind === "loop" ? 60 : null, frames: kind === "loop" ? 576 : null, bytes: 1000, sha256: "0".repeat(64), added_at: "2026-12-17T10:00:00Z" };
}
const IMAGE = item("aaaaaaaaaaaaaaaa", "image");
const LOOP = item("bbbbbbbbbbbbbbbb", "loop");
const GIF = item("cccccccccccccccc", "loop", 418, 418);
const LOGO = item("dddddddddddddddd", "image", 1600, 600);
const ITEMS = [IMAGE, LOOP, GIF, LOGO];
const picture = (width: number, height: number) => ({ width, height }) as unknown as CoverImage;

const inside = (rect: Rect) => rect.x >= 0 && rect.y >= 0 && rect.x + rect.w <= COVER_W && rect.y + rect.h <= COVER_H;

describe("the styles and the remembered choices", () => {
  test("three styles with Greek labels, the 2026-12-09 cover «CrateMind» first and the default", () => {
    expect(COVER_STYLES).toEqual([
      { id: "cratemind", label: "CrateMind" }, { id: "waveform", label: "Κυματομορφή" }, { id: "own", label: "Δικά μου γραφικά" },
    ]);
    expect(SET_VIDEO_DEFAULTS.setVideoStyle).toBe(COVER_STYLES[0].id);
    expect(MOTION_CHOICES[0]).toEqual({ value: 300, label: "Πρώτο λεπτό, μετά κάθε 5 λεπτά" });
    expect(SET_VIDEO_DEFAULTS.setVideoMotionEvery).toBe(300);
    expect(BOX_PLACES.map(place => place.label)).toEqual(["Πάνω αριστερά", "Πάνω δεξιά", "Αριστερά", "Δεξιά", "Κάτω αριστερά", "Κάτω δεξιά"]);
  });

  test("a stored blob is read whole and valid; only 16-hex ids name his files", () => {
    expect(normalizeSetVideoPrefs(null)).toEqual(SET_VIDEO_DEFAULTS);
    expect(normalizeSetVideoPrefs({
      setVideoStyle: "neon", setVideoGround: "../x", setVideoLogo: "AAAAAAAAAAAAAAAA", setVideoBox: 7,
      setVideoBoxPlace: "centre", setVideoMotionEvery: 60, setVideoDjName: "Name\u0007 \u03a8",
    })).toEqual({ ...SET_VIDEO_DEFAULTS, setVideoDjName: "Name Ψ" });
    expect(normalizeSetVideoPrefs({
      setVideoStyle: "own", setVideoGround: LOOP.id, setVideoLogo: "none", setVideoBox: GIF.id, setVideoBoxPlace: "left", setVideoMotionEvery: 120,
    })).toEqual({ ...SET_VIDEO_DEFAULTS, setVideoStyle: "own", setVideoGround: LOOP.id, setVideoLogo: "none", setVideoBox: GIF.id,
      setVideoBoxPlace: "left", setVideoMotionEvery: 120 });
    // Main's snapshot: only the keys it carries.
    expect(normalizeSetVideoValues({ setVideoBox: "x" })).toEqual({ setVideoBox: "none" });
    expect(normalizeSetVideoValues({})).toEqual({});
    expect(cleanDjName("x".repeat(80))).toHaveLength(60);
    expect(cleanDjName("Δ".repeat(61))).toBe("Δ".repeat(60));
  });

  test("a choice whose file is gone falls back to the style's ground and to no logo or box; a logo is a still", () => {
    const prefs = { ...SET_VIDEO_DEFAULTS, setVideoStyle: "own" as const, setVideoGround: "eeeeeeeeeeeeeeee", setVideoLogo: LOOP.id, setVideoBox: "ffffffffffffffff" };
    expect(effectiveChoices(prefs, ITEMS)).toMatchObject({ ground: "style", logo: "none", box: "none" });
    expect(effectiveChoices({ ...prefs, setVideoGround: LOOP.id, setVideoLogo: LOGO.id, setVideoBox: GIF.id }, ITEMS))
      .toMatchObject({ ground: LOOP.id, logo: LOGO.id, box: GIF.id });
    expect(effectiveChoices({ ...prefs, setVideoLogo: "cratemind" }, [])).toMatchObject({ logo: "cratemind" });
  });

  test("the DJ name: not on «CrateMind» (title only), and not under his own logo (his logos are his name)", () => {
    expect(djNameReason("cratemind", "cratemind")).toBe("Το εξώφυλλο «CrateMind» δείχνει μόνο τον τίτλο.");
    expect(djNameReason("waveform", LOGO.id)).toBeNull();
    expect(djNameReason("own", LOGO.id)).toBe("Το λογότυπό σου γράφει ήδη το όνομά σου.");
    expect(djNameReason("own", "cratemind")).toBeNull();
    expect(djNameReason("own", "none")).toBeNull();
  });
});

describe("layout", () => {
  test("«CrateMind»: the title alone, centred on the strip's meta row in a 1,100 du zone, shrinking from 40 to 24", () => {
    const slots = coverSlots("cratemind", { djName: true, logoAspect: null });
    expect(slots.strip).toEqual({ x: 300, w: 1960, metaTop: 1176, metaSize: 24, barsTop: 1214, barsH: 118 });
    expect(slots.title).toEqual({ x: 1280, y: metaBaseline(slots.strip), w: 1100, size: 40, floor: 24, align: "center" });
    expect(slots.djName).toBeNull();
    expect(slots.logo).toBeNull();
  });

  test("«Κυματομορφή»: the DJ name above the title, left aligned in the upper half; the waveform full width below", () => {
    const slots = coverSlots("waveform", { djName: true, logoAspect: null });
    expect(slots.djName!.y).toBeLessThan(slots.title.y - slots.title.size * 0.7);
    expect([slots.djName!.align, slots.title.align, slots.title.x]).toEqual(["left", "left", 160]);
    expect(slots.title.y).toBeLessThan(COVER_H / 2);
    expect(slots.strip.w).toBe(2240);
    expect(slots.strip.barsH).toBeGreaterThan(stripOf("cratemind").barsH);
    expect(slots.strip.barsTop).toBeGreaterThan(slots.strip.metaTop);
    expect(coverSlots("waveform", { djName: false, logoAspect: null }).djName).toBeNull();
  });

  test("«Δικά μου γραφικά»: the logo fitted in 1500 × 760 du, the DJ name and title under it, all above the strip", () => {
    for (const aspect of [1, 1600 / 600, 0.5, null]) {
      for (const djName of [true, false]) {
        const slots = coverSlots("own", { djName, logoAspect: aspect });
        if (aspect === null) expect(slots.logo).toBeNull();
        else {
          expect(slots.logo!.w).toBeLessThanOrEqual(1500);
          expect(slots.logo!.h).toBeLessThanOrEqual(761);
          expect(inside(slots.logo!)).toBe(true);
          expect(slots.logo!.y + slots.logo!.h).toBeLessThan(slots.title.y - slots.title.size);
        }
        if (djName) expect(slots.djName!.y).toBeLessThan(slots.title.y);
        expect(slots.title.y).toBeLessThan(slots.strip.metaTop - 40);
      }
    }
  });

  test("the box: 432 du high (at most 768 wide), inside the frame and above the strip in every style and place", () => {
    for (const style of STYLES) {
      const metaTop = stripOf(style).metaTop;
      for (const place of BOX_PLACES.map(entry => entry.id)) {
        for (const aspect of [1, 16 / 9, 418 / 418, 0.25, 40, Number.NaN]) {
          const rect = boxRect(place, aspect, style);
          expect({ style, place, aspect, inside: inside(rect), above: rect.y + rect.h <= metaTop }).toEqual({ style, place, aspect, inside: true, above: true });
          expect(rect.h).toBeLessThanOrEqual(BOX_H);
          expect(rect.w).toBeLessThanOrEqual(BOX_MAX_W);
          expect(Math.min(rect.w, rect.h)).toBeGreaterThanOrEqual(BOX_MIN);
        }
      }
    }
    expect(boxRect("bottom-right", 1, "cratemind")).toEqual({ x: 2560 - 72 - 432, y: 1176 - 40 - 432, w: 432, h: 432 });
    expect(boxRect("top-left", 16 / 9, "cratemind")).toEqual({ x: 72, y: 72, w: 768, h: 432 });
    expect(boxRect("left", 1, "cratemind").y).toBe(Math.round((1176 - 432) / 2));
  });

  test("the box's size: a percent of the designed one, inside the frame at every place and size", () => {
    expect(boxRect("top-left", 1, "cratemind", 50)).toEqual({ x: 72, y: 72, w: 216, h: 216 });
    for (const style of STYLES) for (const place of [...BOX_PLACES.map(entry => entry.id), "at:0,0", "at:2560,1440"] as const) {
      for (const aspect of [1, 16 / 9, 0.25, 40]) for (const size of [SIZE_MIN, 100, SIZE_MAX]) {
        expect({ style, place, aspect, size, inside: inside(boxRect(place, aspect, style, size)) }).toEqual({ style, place, aspect, size, inside: true });
      }
    }
    expect(normalizeSetVideoValues({ setVideoBoxSize: 9999, setVideoMarkSize: 1 })).toEqual({ setVideoBoxSize: SIZE_MAX, setVideoMarkSize: SIZE_MIN });
    expect(normalizeSetVideoValues({ setVideoBoxSize: "150", setVideoMarkSize: Number.NaN })).toEqual({ setVideoBoxSize: 100, setVideoMarkSize: 100 });
  });

  test("«CrateMind» on «Κυματομορφή»: six places, clear of the texts and the waveform at every size", () => {
    expect(MARK_PLACES.map(place => place.label)).toEqual(
      ["Πάνω αριστερά", "Πάνω στο κέντρο", "Πάνω δεξιά", "Κάτω αριστερά", "Κάτω στο κέντρο", "Κάτω δεξιά"]);
    expect(markSlot("top-left", 100)).toEqual({ x: 160, y: 200, size: 64, align: "left" });
    const slots = coverSlots("waveform", { djName: true, logoAspect: null });
    for (const { id } of MARK_PLACES) for (const percent of [SIZE_MIN, 100, SIZE_MAX]) {
      const mark = markSlot(id, percent);
      const capTop = mark.y - 0.72 * mark.size;
      if (id.startsWith("top")) expect(mark.y).toBeLessThan(slots.djName!.y - slots.djName!.size);
      else expect(capTop).toBeGreaterThan(slots.strip.barsTop + slots.strip.barsH);
      expect(mark.y).toBeLessThan(COVER_H - 24);
    }
    expect(normalizeSetVideoValues({ setVideoMarkPlace: "middle" })).toEqual({ setVideoMarkPlace: "top-left" });
  });

  test("a box dragged in the preview keeps its centre, never leaves the frame, and is remembered", () => {
    expect(boxRect("at:1280,720", 1, "cratemind")).toEqual({ x: 1064, y: 504, w: 432, h: 432 });
    for (const place of ["at:0,0", "at:2560,1440", "at:9999,9999", "at:0,1440"] as const) {
      for (const aspect of [1, 16 / 9, 0.25, 40]) expect(inside(boxRect(place, aspect, "own"))).toBe(true);
    }
    expect(normalizeSetVideoValues({ setVideoBoxPlace: "at:300,1200" })).toEqual({ setVideoBoxPlace: "at:300,1200" });
    for (const bad of ["at:", "at:1.5,2", "at:-4,2", "at:12345,2", "at:1,2,3", ["at:1,2"]]) {
      expect(normalizeSetVideoValues({ setVideoBoxPlace: bad })).toEqual({ setVideoBoxPlace: "bottom-right" });
    }
  });
});

describe("layers", () => {
  test("stills stay one flattened picture; any loop makes the video animated", () => {
    const still = layerPlan({ id: IMAGE.id, kind: "image" }, { id: LOGO.id, kind: "image" });
    expect(still).toEqual({ animated: false, image: { ground: true, mood: true, box: true, front: true, grain: true } });
    expect(layerPlan(null, null).animated).toBe(false);
  });

  test("a background loop: the back is the mood (and a still box) over nothing, without grain; the front is transparent", () => {
    const plan = layerPlan({ id: LOOP.id, kind: "loop" }, { id: IMAGE.id, kind: "image" });
    expect(plan).toEqual({
      animated: true, groundLoop: LOOP.id, boxLoop: null,
      back: { ground: false, mood: true, box: true, front: false, grain: false },
      front: { ground: false, mood: false, box: false, front: true, grain: false },
    });
    const both = layerPlan({ id: LOOP.id, kind: "loop" }, { id: GIF.id, kind: "loop" });
    expect(both.animated && [both.back.box, both.groundLoop, both.boxLoop]).toEqual([false, LOOP.id, GIF.id]);
  });

  test("only a box loop: the back is the opaque ground and mood with its grain", () => {
    const plan = layerPlan({ id: IMAGE.id, kind: "image" }, { id: GIF.id, kind: "loop" });
    expect(plan.animated && plan.back).toEqual({ ground: true, mood: true, box: false, front: false, grain: true });
    expect(planFor({ ...effectiveChoices(SET_VIDEO_DEFAULTS, ITEMS), box: GIF.id }, ITEMS)).toEqual(plan.animated ? { ...plan, groundLoop: null } : plan);
  });

  test("the summary line names still or animated, 2560 × 1440 at 30 fps, and what moves when", () => {
    expect(videoSummary(layerPlan(null, null), 300)).toBe("Ακίνητη εικόνα · 2560 × 1440 · 30 fps");
    expect(videoSummary(layerPlan({ id: LOOP.id, kind: "loop" }, null), 300))
      .toBe("Κινούμενο · 2560 × 1440 · 30 fps · το φόντο κινείται στο πρώτο λεπτό και κάθε 5 λεπτά");
    expect(videoSummary(layerPlan({ id: LOOP.id, kind: "loop" }, null), 120)).toContain("κάθε 2 λεπτά");
    expect(videoSummary(layerPlan(null, { id: GIF.id, kind: "loop" }), 300)).toBe("Κινούμενο · 2560 × 1440 · 30 fps · το κουτί κινείται σε όλο το βίντεο");
  });

  test("the scene: loops show by their first frame only in the preview; the DJ name only where the style draws one", () => {
    const pictures = new Map([[GIF.id, picture(418, 418)], [IMAGE.id, picture(1920, 1080)], [LOGO.id, picture(1600, 600)]]);
    const base = { items: ITEMS, title: "Ψ set", date: "17.12.2026", length: "1:29:00", envelope: null, pictures, emblem: null };
    const cover = { ...effectiveChoices(SET_VIDEO_DEFAULTS, ITEMS), djName: "Name", box: GIF.id };
    expect(coverScene({ ...base, cover, preview: true }).box?.rect).toEqual(boxRect(cover.place, 1, "cratemind"));
    expect(coverScene({ ...base, cover, preview: false }).box).toBeNull();
    expect(coverScene({ ...base, cover: { ...cover, box: IMAGE.id }, preview: false }).box?.image).toBe(pictures.get(IMAGE.id)!);
    expect(coverScene({ ...base, cover, preview: true }).djName).toBe("");
    expect(coverScene({ ...base, cover: { ...cover, style: "waveform" }, preview: true }).djName).toBe("Name");
    const own = coverScene({ ...base, cover: { ...cover, style: "own", logo: LOGO.id, ground: IMAGE.id }, preview: true });
    expect([own.djName, own.logo, own.ground]).toEqual(["", pictures.get(LOGO.id)!, pictures.get(IMAGE.id)!]);
    expect(coverScene({ ...base, cover, preview: true }).logo).toBeNull();
  });
});

describe("the strip's bars", () => {
  test("loud then quiet: one bar every 3 du, the loudest at full height, the halo never under the core", () => {
    const rms = [...Array(700).fill(0.5), ...Array(700).fill(0.02)];
    const peak = rms.map(value => Math.min(1, value * 2));
    const bars = stripBars({ rms, peak }, 1960, 118);
    expect(bars).toHaveLength(Math.ceil(1960 / 3));
    expect(bars[0]).toEqual({ x: 0, core: 59 - 6, halo: 59 - 2 });
    expect(bars.every(bar => bar.halo >= bar.core && bar.halo <= 57)).toBe(true);
    expect(bars[bars.length - 1].core).toBe(0);
    // The shaping: max(0, (v − 0.04) / (max − 0.04))^1.35 of the half-height less 6.
    const mid = stripBars({ rms: [0.5, 0.27], peak: [] }, 6, 118);
    expect(mid[1].core).toBeCloseTo(Math.pow(0.5, 1.35) * 53, 6);
  });

  test("a silent recording, or one never louder than the floor, draws no bars", () => {
    expect(stripBars({ rms: Array(1400).fill(0), peak: Array(1400).fill(0) }, 1960, 118)).toEqual([]);
    expect(stripBars({ rms: Array(1400).fill(0.04), peak: Array(1400).fill(0.5) }, 1960, 118)).toEqual([]);
    expect(stripBars(null, 1960, 118)).toEqual([]);
  });
});

test("every style's text slots sit inside the frame", () => {
  for (const style of STYLES as CoverStyle[]) {
    const slots = coverSlots(style, { djName: style !== "cratemind", logoAspect: style === "own" ? 2 : null });
    for (const slot of [slots.title, slots.djName].filter(Boolean)) {
      const left = slot!.align === "center" ? slot!.x - slot!.w / 2 : slot!.x;
      expect(left >= 0 && left + slot!.w <= COVER_W && slot!.y > slot!.size * 0.5 && slot!.y < COVER_H).toBe(true);
    }
    expect(slots.strip.x + slots.strip.w).toBeLessThanOrEqual(COVER_W);
    expect(slots.strip.barsTop + slots.strip.barsH).toBeLessThanOrEqual(COVER_H);
  }
});
