import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Dialog } from "radix-ui";
import { CHANGELOG_TITLE, REPOSITORY } from "../src/lib/appInfo";
import { RELEASE_HISTORY } from "../src/lib/releaseHistory";
import { WHATS_NEW_TITLE } from "../src/lib/tour";
import { ReleaseHistoryBody } from "../src/pages/Changelog";

const render = (version?: string) => renderToStaticMarkup(
  <Dialog.Root open><ReleaseHistoryBody version={version} /></Dialog.Root>,
);
const articleFor = (html: string, version: string) =>
  html.split(`data-reading-section="${version}"`)[1].split("</article>")[0];

test("all releases appear newest first in one scroller, with a matching dated index", () => {
  const html = render();
  expect(html).toContain(CHANGELOG_TITLE);
  expect(html.match(/data-release-history-body/g)).toHaveLength(1);
  expect([...html.matchAll(/data-reading-section="([^"]+)"/g)].map(match => match[1]))
    .toEqual(RELEASE_HISTORY.map(release => release.version));
  const index = html.match(/<nav\b[^>]*aria-label="Εκδόσεις"[\s\S]*?<\/nav>/)![0];
  expect(index.match(/<button\b/g)).toHaveLength(RELEASE_HISTORY.length);
  expect(index.slice(0, index.indexOf("</button>"))).toContain('aria-current="location"');
  for (const { version, date, title } of RELEASE_HISTORY) {
    expect(index).toContain(`>${version}<`);
    expect(index).toContain(`dateTime="${date}"`);
    expect(articleFor(html, version)).toContain(title.replaceAll("&", "&amp;"));
  }
});

test("a release bookmark keeps the whole archive, and rc.3 has no highlights or tour button", () => {
  const html = render("1.0.0-rc.3");
  const article = articleFor(html, "1.0.0-rc.3");
  expect(html).toContain(RELEASE_HISTORY[0].title);
  expect(article).toContain(RELEASE_HISTORY.find(entry => entry.version === "1.0.0-rc.3")!.title);
  expect(article).not.toContain("<h3");
  expect(article).not.toContain(WHATS_NEW_TITLE);
});

test("an unrecognized version bookmark keeps the same archive", () => {
  expect(render("nonexistent")).toBe(render());
});

test("the archive labels candidates and stable releases and keeps the tour and GitHub links", () => {
  const html = render();
  const candidate = articleFor(html, "1.0.0-rc.4");
  expect(candidate).toContain('Υποψήφια έκδοση <span class="font-mono">1.0.0-rc.4</span>');
  expect(candidate).toContain("Τι νέο στην 1.0");
  expect(candidate).toContain(`href="${REPOSITORY}/releases" target="_blank"`);
  const stable = articleFor(html, "1.0.0");
  expect(stable).toContain('Έκδοση <span class="font-mono">1.0.0</span>');
  expect(stable).toContain("Τι νέο στην 1.0");
  expect(stable).not.toContain("Τι νέο στην 1.1");
  // Each release opens its own tour's list (2026-12-17).
  expect(articleFor(html, "1.1.0")).toContain("Τι νέο στην 1.1");
  expect(articleFor(html, "1.1.0")).not.toContain("Τι νέο στην 1.2");
  expect(articleFor(html, "1.2.0")).toContain("Τι νέο στην 1.2");
  // 1.3 and 1.4 share one guide (the owner, 2026-12-28), so both releases open it.
  expect(WHATS_NEW_TITLE).toBe("Τι νέο στις 1.3 και 1.4");
  expect(articleFor(html, "1.3.0")).toContain(WHATS_NEW_TITLE);
  expect(articleFor(html, "1.4.0")).toContain(WHATS_NEW_TITLE);
  expect(articleFor(html, "1.2.0")).not.toContain(WHATS_NEW_TITLE);
  expect(articleFor(html, "0.10.0")).toContain('Έκδοση <span class="font-mono">0.10.0</span>');
});
