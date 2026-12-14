import { expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { announceArtistsChanged, ARTISTS_CHANGED, subscribeArtistsChanged } from "../src/lib/useArtists";

const page = readFileSync(new URL("../src/pages/Artists.tsx", import.meta.url), "utf8");

test("the embedded Artists body keeps its search and view local and opens artists through its callback", () => {
  const standalone = page.slice(page.indexOf("export default function Artists()"), page.indexOf("type ArtistsBodyProps"));
  const body = page.slice(page.indexOf("export function ArtistsBody"));
  expect(standalone).toContain("useSearchParams()");
  expect(standalone).toContain('params.get("q")');
  expect(standalone).toContain('params.get("view")');
  expect(standalone).toContain('navigate("/library?q="');
  expect(body).toContain("props.embedded ? <EmbeddedArtists onOpenArtist={props.onOpenArtist} /> : <Artists />");
  expect(body).not.toMatch(/useSearchParams|useNavigate|\bnavigate\(|\bsetParams\(|\buseMediaQuery\(/);
  expect(body).toContain('const [query, setQuery] = useState("");');
  expect(body).toContain('const [view, setView] = useState("");');
  expect(body).toMatch(/setQuery\(nextQ\);\s*setView\(nextView\);/);
  expect(body).toContain("openLibrary={onOpenArtist}");
  expect(body).toContain("openTracks: () => openLibrary(name)");
  expect(body).toContain("onLibrary={openLibrary}");
  expect(body.match(/onLibrary=\{\(\) => openLibrary\(artist\.canonical_name\)\}/g)).toHaveLength(2);
});

test("the embedded grid measures the body and keeps the actions above the scrolling results", () => {
  expect(page).toContain("const observer = new ResizeObserver");
  expect(page).toContain("const { width } = entry.contentRect;");
  expect(page).toContain("setColumnCount(width < 700 ? 1 : width < 1100 ? 2 : width < 1500 ? 3 : 4);");
  expect(page).toContain("observer.observe(body);");
  expect(page).toContain("return () => observer.disconnect();");
  expect(page).toMatch(/ref=\{bodyRef\}[^>]*>\s*\{embedded \? <div[^>]*>\{actions\}<\/div> : \(\s*<PageHeader/);
  expect(page.slice(page.indexOf("const actions = ("), page.indexOf("<PageHeader"))
    .match(/variant="outline" size="sm"/g)).toHaveLength(4);
});

test("artist writes announce reloads after the rebuild, the review, and the terminal research status", () => {
  expect(page).toMatch(/await api\.rebuildArtists\(\);[\s\S]*?await announceArtistsChanged\(\);/);
  expect(page).toMatch(/await api\.chooseArtistFinding\(id, choice, genre\);[\s\S]*?await announceArtistsChanged\(!row\);/);
  expect(page).toMatch(/const terminal = await pollJob\([\s\S]*?if \(controller\.signal\.aborted \|\| !mounted\.current\) return;[\s\S]*?await announceArtistsChanged\(false\);/);
});

test("ARTISTS_CHANGED reloads both mounted readers and keeps one-track reviews in their own lists", async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  const events = new EventTarget();
  Object.defineProperty(globalThis, "window", { configurable: true, value: events });
  const reloadPage = mock(async () => {});
  const reloadPanel = mock(async () => {});
  const reloadOneTrack = mock(async () => {});
  const closePage = subscribeArtistsChanged(false, reloadPage);
  const closePanel = subscribeArtistsChanged(false, reloadPanel);
  const closeOneTrack = subscribeArtistsChanged(true, reloadOneTrack);
  try {
    await announceArtistsChanged();
    expect(reloadPage).toHaveBeenCalledTimes(1);
    expect(reloadPanel).toHaveBeenCalledTimes(1);
    expect(reloadOneTrack).toHaveBeenCalledTimes(1);

    await announceArtistsChanged(false);
    expect(reloadPage).toHaveBeenCalledTimes(2);
    expect(reloadPanel).toHaveBeenCalledTimes(2);
    expect(reloadOneTrack).toHaveBeenCalledTimes(1);

    await announceArtistsChanged(true);
    expect(reloadPage).toHaveBeenCalledTimes(2);
    expect(reloadPanel).toHaveBeenCalledTimes(2);
    expect(reloadOneTrack).toHaveBeenCalledTimes(2);

    closePage();
    events.dispatchEvent(new Event(ARTISTS_CHANGED));
    expect(reloadPage).toHaveBeenCalledTimes(2);
    expect(reloadPanel).toHaveBeenCalledTimes(3);
    expect(reloadOneTrack).toHaveBeenCalledTimes(3);
  } finally {
    closePage();
    closePanel();
    closeOneTrack();
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else Reflect.deleteProperty(globalThis, "window");
  }
});
