import { expect, test } from "bun:test";
import { sectionInView, sectionScrollTop } from "../src/lib/readingContents";

const sections = [{ id: "one", top: 20 }, { id: "two", top: 300 }, { id: "three", top: 1100 }];
const viewport = { clientHeight: 600, scrollHeight: 1200 };

test("the reading line is one third down the visible area and counts headings on the line", () => {
  expect(sectionInView(sections, { ...viewport, scrollTop: 0 })).toBe("one");
  expect(sectionInView(sections, { ...viewport, scrollTop: 99 })).toBe("one");
  expect(sectionInView(sections, { ...viewport, scrollTop: 100 })).toBe("two");
  expect(sectionInView([], { ...viewport, scrollTop: 0 })).toBeNull();
  expect(sectionInView([{ id: "first", top: 250 }], { ...viewport, scrollTop: 0 })).toBe("first");
});

test("the last heading is active at the bottom, even when it cannot reach the reading line", () => {
  expect(sectionInView(sections, { ...viewport, scrollTop: 597 })).toBe("two");
  expect(sectionInView(sections, { ...viewport, scrollTop: 598 })).toBe("three");
  expect(sectionInView(sections.slice(0, 2), { clientHeight: 900, scrollHeight: 900, scrollTop: 0 })).toBe("two");
  expect(sectionInView(sections.slice(0, 2), { clientHeight: 600, scrollHeight: 600, scrollTop: 0 })).toBe("one");
});

test("a jump leaves space above its heading within the actual scroll range", () => {
  expect(sectionScrollTop(300, 600, 1200)).toBe(284);
  expect(sectionScrollTop(1100, 600, 1200)).toBe(600);
  expect(sectionScrollTop(10, 600, 1200)).toBe(0);
  expect(sectionScrollTop(300, 600, 600)).toBe(0);
});
