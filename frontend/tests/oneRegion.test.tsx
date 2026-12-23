// One part of «Μία οθόνη»: its place, and what stands there when it breaks (src/one/OneRegion.tsx).
import { expect, test } from "bun:test";
import type { ReactElement, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ErrorBoundary } from "../src/components/ErrorBoundary";
import { BrokenPart, OneRegion } from "../src/one/OneRegion";

type Boundary = ReactElement<{ fallback: (report: string, retry: () => void) => ReactElement<{ onRetry(): void }>; children: ReactNode }>;

test("a part stands at its place in the window less where its parent stands, on whole pixels, with its name and zone", () => {
  const html = renderToStaticMarkup(<OneRegion name="Λίστα" zone="list" box={{ x: 0, y: 512, w: 1441, h: 389 }} origin={{ x: 0, y: 40 }}>ok</OneRegion>);
  expect(html).toBe('<section aria-label="Λίστα" data-zone="list" class="absolute" style="left:0;top:472px;width:1441px;height:389px">ok</section>');
  // A place taken from a measured box may hold a fraction; text on half a pixel is soft (.claude/rules/whole-pixels.md).
  expect(renderToStaticMarkup(<OneRegion name="Set" zone="set" box={{ x: 10.5, y: 40.25, w: 300.4, h: 99.6 }} origin={{ x: 0, y: 40 }}>ok</OneRegion>))
    .toContain('style="left:11px;top:0;width:300px;height:100px"');
});

test("a part that broke says so in its own place and can be tried again; the others know nothing of it", () => {
  const boundary = (OneRegion({ name: "Set", zone: "set", box: { x: 0, y: 0, w: 1, h: 1 }, origin: { x: 0, y: 0 }, children: "ok" }) as ReactElement<{ children: Boundary }>).props.children;
  expect(boundary.type).toBe(ErrorBoundary);
  let tried = 0;
  const broken = boundary.props.fallback("report", () => { tried += 1; });
  expect(broken.type).toBe(BrokenPart);
  broken.props.onRetry();
  expect(tried).toBe(1);
  const html = renderToStaticMarkup(broken);
  expect(html.replace(/<svg[^]*?<\/svg>/g, "").replace(/<[^>]+>/g, "|").split("|").filter(Boolean)).toEqual(["Αυτό το μέρος σταμάτησε από σφάλμα", "Ξανά"]);
  expect(html).toContain('role="alert"');
});
