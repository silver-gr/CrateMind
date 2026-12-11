import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { CHANGELOG_PATH, CHANGELOG_TITLE, REPOSITORY } from "../src/lib/appInfo";
import { RELEASE_HISTORY } from "../src/lib/releaseHistory";
import { WHATS_NEW_TITLE } from "../src/lib/tour";
import Changelog from "../src/pages/Changelog";

const render = (search = "") => renderToStaticMarkup(
  <MemoryRouter initialEntries={[`${CHANGELOG_PATH}${search}`]}><Changelog /></MemoryRouter>,
);

test("the newest release opens by default and the index and picker contain every dated version", () => {
  const html = render();
  expect(html).toContain(CHANGELOG_TITLE);
  expect(html).toContain(RELEASE_HISTORY[0].title);
  expect(html).toContain(`href="${REPOSITORY}/releases" target="_blank"`);
  for (const { version, date } of RELEASE_HISTORY) {
    expect(html).toContain(`href="${CHANGELOG_PATH}?version=${version}"`);
    expect(html).toContain(`value="${version}"`);
    expect(html).toContain(`dateTime="${date}"`);
  }
});

test("a deep link selects one release in both controls and rc.3 has no list of highlights", () => {
  const version = "1.0.0-rc.3";
  const html = render(`?version=${version}`);
  expect(html).toContain(RELEASE_HISTORY.find((entry) => entry.version === version)!.title);
  expect(html).not.toContain(RELEASE_HISTORY[0].title);
  expect(html).toMatch(/<option\b[^>]*value="1\.0\.0-rc\.3"[^>]*selected=""/);
  expect(html).toMatch(/<a\b[^>]*aria-current="page"[^>]*href="\/changelog\?version=1\.0\.0-rc\.3"/);
  expect(html).not.toContain("<h3");
  expect(html).not.toContain(WHATS_NEW_TITLE);
});

test("unrecognized versions use the newest release", () => {
  expect(render("?version=nonexistent")).toBe(render());
});

test("the article labels release candidates and stable releases and offers the relevant tour", () => {
  const candidate = render("?version=1.0.0-rc.4");
  expect(candidate).toContain('Υποψήφια έκδοση <span class="font-mono">1.0.0-rc.4</span>');
  expect(candidate).toContain(WHATS_NEW_TITLE);
  expect(render("?version=0.10.0")).toContain('Έκδοση <span class="font-mono">0.10.0</span>');
});
