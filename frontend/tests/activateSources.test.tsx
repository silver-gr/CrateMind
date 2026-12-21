// «Πηγές» without an identity library: «Ενεργοποίηση», and the capabilities asked again so the page changes without a
// reload (plan 2026-12-20-streaming-sync, slice 1).
import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { act, Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { readFileSync } from "node:fs";
import { createRoot } from "react-dom/client";
import { ActivateSources } from "../src/components/collections/ActivateSources";
import { api } from "../src/lib/api";
import {
  CapabilitiesProvider, canAccessRoute, resetCapabilities, useCapabilities, type BackendCapabilities,
} from "../src/lib/capabilities";

const without: BackendCapabilities = { identity: false, analysis: true, artist_enrichment: true, backup_import: true, complete_backup: true };
const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

afterEach(() => { mock.restore(); resetCapabilities(); });

/** As little of a page as react-dom touches for the provider's one loading line: boxes in a tree. */
class Box extends EventTarget {
  nodeType = 1; namespaceURI = "http://www.w3.org/1999/xhtml"; style: Record<string, string> = {}; kids: Box[] = [];
  textContent = ""; parentNode: Box | null = null;
  constructor(public tagName: string, public ownerDocument: unknown) { super(); }
  get nodeName() { return this.tagName; }
  setAttribute() {} removeAttribute() {}
  appendChild(kid: Box) { this.kids.push(kid); kid.parentNode = this; return kid; }
  insertBefore(kid: Box) { return this.appendChild(kid); }
  removeChild(kid: Box) { this.kids = this.kids.filter(k => k !== kid); return kid; }
}

async function withRoot(run: (root: ReturnType<typeof createRoot>) => Promise<void>) {
  const document = Object.assign(new EventTarget(), { nodeType: 9, activeElement: null }) as EventTarget & Record<string, unknown>;
  document.createElement = (tag: string) => new Box(tag.toUpperCase(), document);
  const window = Object.assign(new EventTarget(), { document, HTMLIFrameElement: class {} });
  const globals = { document, window, IS_REACT_ACT_ENVIRONMENT: true };
  const saved = Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  const root = createRoot(new Box("DIV", document) as unknown as Element);
  try {
    await run(root);
  } finally {
    try { await act(async () => root.unmount()); }
    finally {
      for (const [key, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      }
    }
  }
}

type Props = { children?: ReactNode; onClick?(): void; role?: string; [name: string]: unknown };
const elements = (node: ReactNode): ReactElement<Props>[] => Children.toArray(node).flatMap(child =>
  isValidElement<Props>(child) ? [child, ...elements(child.props.children), ...elements(child.props.action as ReactNode)] : []);
const text = (node: ReactNode): string => Children.toArray(node).map(child =>
  typeof child === "string" ? child : isValidElement<Props>(child) ? text(child.props.children) : "").join("");

function mountProbe(seen: { capabilities?: BackendCapabilities; tree?: ReactNode }) {
  function Probe() {
    seen.capabilities = useCapabilities();
    // The empty state's own hooks and handlers, without mounting the button and icon primitives.
    seen.tree = ActivateSources();
    return null;
  }
  return <CapabilitiesProvider><Probe /></CapabilitiesProvider>;
}

test("«Ενεργοποίηση» asks the capabilities again, so «Πηγές» and its pages open without a reload", async () => {
  const capabilities = spyOn(api, "capabilities")
    .mockResolvedValueOnce(without)
    .mockResolvedValueOnce({ ...without, identity: true });
  const activate = spyOn(api, "activateSources").mockResolvedValue({ activated: true });
  const seen: { capabilities?: BackendCapabilities; tree?: ReactNode } = {};
  await withRoot(async root => {
    await act(async () => root.render(mountProbe(seen)));
    expect(seen.capabilities?.identity).toBe(false);
    expect(canAccessRoute(seen.capabilities!, "/collections")).toBe(true);
    expect(canAccessRoute(seen.capabilities!, "/unified")).toBe(false);
    expect(canAccessRoute(seen.capabilities!, "/where")).toBe(false);

    const button = elements(seen.tree).find(node => "data-activate-sources" in node.props);
    expect(text(button?.props.children)).toBe("Ενεργοποίηση");
    await act(async () => button?.props.onClick?.());
    expect(activate).toHaveBeenCalledTimes(1);
    expect(capabilities).toHaveBeenCalledTimes(2);
    expect(seen.capabilities?.identity).toBe(true);
    expect(canAccessRoute(seen.capabilities!, "/unified")).toBe(true);
    expect(canAccessRoute(seen.capabilities!, "/where")).toBe(true);
  });
});

test("a refused activation says why in Greek and leaves the capabilities as they were", async () => {
  const capabilities = spyOn(api, "capabilities").mockResolvedValue(without);
  spyOn(api, "activateSources").mockRejectedValue(new Error("Τρέχει σάρωση, ανάλυση ή άλλη εργασία."));
  const seen: { capabilities?: BackendCapabilities; tree?: ReactNode } = {};
  await withRoot(async root => {
    await act(async () => root.render(mountProbe(seen)));
    const button = elements(seen.tree).find(node => "data-activate-sources" in node.props);
    await act(async () => button?.props.onClick?.());
    expect(capabilities).toHaveBeenCalledTimes(1);
    expect(seen.capabilities?.identity).toBe(false);
    const alert = elements(seen.tree).find(node => node.props.role === "alert");
    expect(text(alert?.props.children)).toBe("Τρέχει σάρωση, ανάλυση ή άλλη εργασία.");
    expect(elements(seen.tree).find(node => "data-activate-sources" in node.props)?.props.disabled).toBe(false);
  });
});

test("«Πηγές» reads the identity routes only with an identity library, and says what it is without one", () => {
  const page = read("pages/Collections.tsx");
  expect(page).toContain("useVerifiedRead(readList, { key: listPath, delay: 180, revision, enabled: identity })");
  expect(page).toContain("enabled: identity && Boolean(selected)");
  // The early return stands before the page that holds the consolidation review.
  expect(page.indexOf("if (!identity) return")).toBeGreaterThan(0);
  expect(page.indexOf("if (!identity) return")).toBeLessThan(page.indexOf("<ConsolidationReview"));
  const empty = read("components/collections/ActivateSources.tsx");
  expect(empty).toContain('title="Η συλλογή σου, μαζί με τις υπηρεσίες"');
  expect(empty).toContain("Τα αρχεία σου δεν αλλάζουν ποτέ");
  expect(empty).toContain("τίποτα δεν στέλνεται πουθενά αν δεν το ξεκινήσεις εσύ");
  // Whole pixels at any window size (measured in WebKit): from the left edge, 20 px lines, a fixed-width button.
  for (const fixed of ['className="max-w-xl items-stretch text-left"', '<p className="leading-5">', '<Button className="w-36"'])
    expect(empty).toContain(fixed);
});
