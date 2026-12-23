// When something goes wrong (v1.0 audit, should 26 and 27): the page's error boundary, and errors without an HTTP
// status in front.
import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { ErrorBoundary, PageErrorView, RootErrorView, errorReport } from "../src/components/ErrorBoundary";
import { api } from "../src/lib/api";
import { resetPrefs, setPref } from "../src/lib/prefs";
import { apiError, errorStatus } from "../src/lib/labels";

const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

describe("error boundary", () => {
  test("the report names the build, the page and the error once, never the library", () => {
    const error = new TypeError("x is undefined");
    error.stack = "TypeError: x is undefined\n    at Library (Library.tsx:10)";
    const report = errorReport(error, "\n    in Library\n    in AppShell", "/library", new Date("2026-12-01T10:00:00Z"));
    expect(report).toContain("CrateMind ");
    expect(report).toContain("Σελίδα: /library");
    expect(report).toContain("Ώρα: 2026-12-01T10:00:00.000Z");
    expect(report.split("TypeError: x is undefined").length).toBe(2); // V8's first stack line is not printed twice
    expect(report).toContain("at Library (Library.tsx:10)");
    expect(report).toContain("Components:\n    in Library");
    // A thrown string is reported too.
    expect(errorReport("boom", null, "")).toContain("Error: boom");
  });

  test("the page view says the decks keep playing, offers a retry and the error text", () => {
    const html = renderToStaticMarkup(<PageErrorView report="TypeError: x" onRetry={() => {}} desktop />);
    for (const text of ["Αυτή η σελίδα σταμάτησε από σφάλμα", "Τα decks, ο mixer και οι άλλες σελίδες δουλεύουν κανονικά",
      "Δοκίμασε ξανά", "Αντιγραφή σφάλματος", "Κείμενο σφάλματος", "TypeError: x", "«Άνοιγμα φακέλου logs»"]) {
      expect(html).toContain(text);
    }
    // The web runner has no «Άνοιγμα φακέλου logs» in Settings, so the page does not point to it there.
    const web = renderToStaticMarkup(<PageErrorView report="TypeError: x" onRetry={() => {}} desktop={false} />);
    expect(web).toContain("αντίγραψε το κείμενό του και στείλ&#x27; το.");
    expect(web).not.toContain("φακέλου logs");
    const root = renderToStaticMarkup(<RootErrorView report="TypeError: y" />);
    for (const text of ['role="alert"', "Το CrateMind σταμάτησε από σφάλμα", "Επαναφόρτωση", "Αντιγραφή σφάλματος"]) {
      expect(root).toContain(text);
    }
  });

  test("without an error it renders its children as they are, so nothing under it remounts", () => {
    const child = <span>deck</span>;
    const boundary = new ErrorBoundary({ children: child, scope: "page", resetKey: "dj:/library" });
    expect(boundary.render()).toBe(child);
    expect(ErrorBoundary.getDerivedStateFromError(new Error("x")).error).toBeInstanceOf(Error);
  });

  test("a page error clears on another page or profile, and on «Δοκίμασε ξανά»", () => {
    const boundary = new ErrorBoundary({ children: null, scope: "page", resetKey: "dj:/library" });
    const states: unknown[] = [];
    boundary.setState = ((state: unknown) => { states.push(state); }) as typeof boundary.setState;
    boundary.state = { error: new Error("x"), report: "r" };
    boundary.componentDidUpdate({ children: null, scope: "page", resetKey: "dj:/library" });
    expect(states).toEqual([]);
    boundary.componentDidUpdate({ children: null, scope: "page", resetKey: "dj:/sets" });
    boundary.retry();
    expect(states).toEqual([{ error: null, report: "" }, { error: null, report: "" }]);
  });

  test("a caller's own view stands in the page's place, with the report and the retry", () => {
    const boundary = new ErrorBoundary({ children: null, scope: "page", fallback: (report, retry) => <button type="button" onClick={retry}>{report}</button> });
    boundary.state = { error: new Error("x"), report: "r" };
    const view = boundary.render() as React.ReactElement<{ onClick: () => void }>;
    expect(renderToStaticMarkup(view)).toBe('<button type="button">r</button>');
    expect(view.props.onClick).toBe(boundary.retry);
  });

  test("the last-resort view offers the way back to today's design only while «Μία οθόνη» is chosen", () => {
    const view = () => renderToStaticMarkup(<RootErrorView report="TypeError: y" />);
    resetPrefs();
    try {
      const today = view();
      expect(today).not.toContain("σχεδιασμό");
      expect(today.match(/<button/g)).toHaveLength(2);
      setPref("design", "one");
      expect(view()).toContain("Επαναφόρτωση με τον κλασικό σχεδιασμό");
      expect(view().match(/<button/g)).toHaveLength(3);
      setPref("design", "classic");
      expect(view()).toBe(today);
    } finally { resetPrefs(); }
    // Written before the reload, and a save that fails does not hold the reload back.
    expect(source("components/ErrorBoundary.tsx")).toMatch(/setPref\("design", "classic"\);\s*await preferenceStorage\.flush\(\)\.catch\([^\n]*\);\s*location\.reload\(\);/);
  });

  test("the routed page sits inside one boundary in the shell, and the whole tree inside a last-resort one", () => {
    const app = source("app/App.tsx");
    expect(app).toMatch(/<AppShell>\s*\{\/\*[^]*?\*\/\}\s*<ErrorBoundary scope="page" resetKey=\{`\$\{profile\}:\$\{location\.pathname\}`\}>/);
    expect(app).not.toMatch(/<AppShell key=/); // the dock and its decks are never remounted
    const main = source("main.tsx");
    expect(main).toMatch(/<React\.StrictMode>\s*\{\/\*[^]*?\*\/\}\s*<ErrorBoundary scope="root">\s*<BrowserRouter>/);
  });
});

describe("errors without an HTTP status in front", () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = originalFetch; });

  test("the message is the Greek text alone; the status and code ride on the error", async () => {
    globalThis.fetch = (async () => new Response(JSON.stringify({ detail: "Internal Server Error" }), { status: 500 })) as unknown as typeof fetch;
    const error = await api.health().then(() => null, (e: unknown) => e);
    expect((error as Error).message).toBe("Σφάλμα της υπηρεσίας");
    expect(errorStatus(error)).toBe(500);
    globalThis.fetch = (async () => new Response(JSON.stringify({ detail: "Η συλλογή ετοιμάζεται για μεταφορά.", code: "dataset_busy" }), { status: 409 })) as unknown as typeof fetch;
    const busy = await api.health().then(() => null, (e: unknown) => e);
    expect((busy as Error).message).toBe("Η συλλογή ετοιμάζεται για μεταφορά.");
    expect([errorStatus(busy), (busy as { code?: string }).code]).toEqual([409, "dataset_busy"]);
  });

  test("errorStatus reads only an error api threw", () => {
    expect(errorStatus(apiError(404, "Δεν βρέθηκε"))).toBe(404);
    for (const value of [new Error("404: Δεν βρέθηκε"), { status: 404 }, null, undefined, "404"]) expect(errorStatus(value)).toBeUndefined();
  });

  test("no code tells errors apart by a number in their text any more", () => {
    for (const file of ["lib/api.ts", "lib/deckHistory.ts", "lib/usePlayHistory.ts", "lib/recordingCore.ts",
      "pages/TaggingQueue.tsx", "components/VocabularySettings.tsx"]) {
      expect(source(file)).not.toMatch(/startsWith\("\d{3}:"\)|\^\(\\d\{3\}\):/);
    }
    expect(source("lib/api.ts")).not.toContain("${res.status}: ");
  });
});
