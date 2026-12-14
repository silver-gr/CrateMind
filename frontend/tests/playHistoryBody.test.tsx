import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { act, Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, NavigationType, Router, UNSAFE_LocationContext } from "react-router-dom";
import { toast } from "sonner";
import { PageHeader } from "../src/components/ui/PageHeader";
import { api } from "../src/lib/api";
import * as capabilities from "../src/lib/capabilities";
import { PLAY_LOGGED, PLAYS_DELETED } from "../src/lib/playHistory";
import { PlayerProvider } from "../src/lib/player";
import type { PlayHistoryEntry } from "../src/lib/types";
import { usePlayHistoryList } from "../src/lib/usePlayHistoryList";
import { PlayHistoryBody } from "../src/pages/PlayHistory";

const play = (id: number): PlayHistoryEntry => ({
  id, track_id: id, set_id: null, deck: "A", context: null, played_seconds: 45,
  played_at: new Date(Date.UTC(2026, 11, 1, 12, id)).toISOString(),
  ended_at: new Date(Date.UTC(2026, 11, 1, 12, id, 45)).toISOString(),
  track: { id, title: `Track ${id}`, file_name: `Track ${id}.wav` } as PlayHistoryEntry["track"],
});

afterEach(() => mock.restore());

/** Mount real hooks and effects in a root whose probes render no DOM. */
async function withRoot(run: (root: ReturnType<typeof createRoot>, events: EventTarget) => Promise<void>) {
  const document = Object.assign(new EventTarget(), { nodeType: 9, activeElement: null });
  const window = Object.assign(new EventTarget(), { document, HTMLIFrameElement: class {} });
  const globals = { document, window, IS_REACT_ACT_ENVIRONMENT: true };
  const saved = Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  const container = Object.assign(new EventTarget(), {
    nodeType: 1, tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document,
  });
  const root = createRoot(container as unknown as Element);
  try {
    await run(root, window);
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

type ProbeProps = { children?: ReactNode; onClick?(): void; [name: string]: unknown };

function elements(node: ReactNode): ReactElement<ProbeProps>[] {
  return Children.toArray(node).flatMap(child => isValidElement<ProbeProps>(child)
    ? [child, ...elements(child.props.children)] : []);
}

test("embedded history leaves the URL alone and tells its host when the session is saved", async () => {
  spyOn(capabilities, "useCapabilities").mockReturnValue({
    identity: false, analysis: false, artist_enrichment: false, backup_import: false, complete_backup: false,
  });
  spyOn(api, "historyList").mockResolvedValue({ plays: [play(8)], has_more: false });
  spyOn(api, "recordingReviews").mockResolvedValue({ recordings: [{
    file: "session.wav", seconds: 60, started_at: play(8).played_at, start_known: "exact", audio: "wav", measured: false,
  }] });
  const save = spyOn(api, "historySaveSet").mockResolvedValue({ set_id: 17, track_count: 1 });
  const success = spyOn(toast, "success").mockReturnValue(1);
  const onSetSaved = mock();
  const navigator = { go: mock(), push: mock(), replace: mock(), createHref: () => "/library" };
  const location = {
    pathname: "/library", hash: "", state: null, key: "test",
    get search(): string { throw new Error("Embedded history read the host's URL params"); },
  };
  let tree: ReactNode;
  function BodyProbe() {
    // Capture the body's elements and handlers without mounting the button and dialog primitives.
    tree = PlayHistoryBody({ embedded: true, onSetSaved });
    return null;
  }

  await withRoot(async root => {
    await act(async () => root.render(
      <Router location="/library" navigator={navigator}>
        <UNSAFE_LocationContext.Provider value={{ location, navigationType: NavigationType.Pop }}>
          <PlayerProvider><BodyProbe /></PlayerProvider>
        </UNSAFE_LocationContext.Provider>
      </Router>,
    ));
    const body = elements(tree);
    expect(body[0].props.className).toContain("@container/history");
    expect(body.find(node => node.type === "nav")?.props.className).toContain("max-h-[40%]");
    expect(body.some(node => node.type === PageHeader || "data-tour" in node.props)).toBe(false);
    const jobRow = body.find(node => Children.toArray(node.props.children).some(child =>
      isValidElement<ProbeProps>(child) && Children.toArray(child.props.children).includes(" Πακέτο για YouTube…")));
    expect(jobRow && elements(jobRow.props.children).some(node => "data-recording-review" in node.props)).toBe(true);

    const saveButton = body.find(node => node.props.onClick && Children.toArray(node.props.children).includes("Αποθήκευση ως set"));
    expect(saveButton?.props.disabled).toBe(false);
    await act(async () => saveButton?.props.onClick?.());
    expect(save).toHaveBeenCalledWith([8], expect.any(String));
    expect(onSetSaved).toHaveBeenCalledTimes(1);
    expect(success).toHaveBeenCalledWith(expect.stringContaining("Αποθηκεύτηκε το set"), undefined);
    expect(navigator.push).not.toHaveBeenCalled();
    expect(navigator.replace).not.toHaveBeenCalled();
    expect(navigator.go).not.toHaveBeenCalled();
  });
});

test("history deletion reaches both mounted lists and filters older pages and refreshes in flight", async () => {
  const list = spyOn(api, "historyList")
    .mockResolvedValueOnce({ plays: [play(9), play(8), play(7)], has_more: true })
    .mockResolvedValueOnce({ plays: [play(9), play(8)], has_more: true });
  const remove = spyOn(api, "historyDeletePlays").mockResolvedValue({ deleted: 2 });
  spyOn(toast, "success").mockReturnValue(1);
  type Reader = ReturnType<typeof usePlayHistoryList>;
  type Page = Awaited<ReturnType<typeof api.historyList>>;
  const readers: Reader[] = [];
  function ReaderProbe({ index }: { index: number }) {
    readers[index] = usePlayHistoryList({ enabled: true });
    return null;
  }

  await withRoot(async (root, events) => {
    const ids = (index: number) => readers[index].plays?.map(row => row.id);
    const seen = mock();
    events.addEventListener(PLAYS_DELETED, event => seen((event as CustomEvent).detail));
    await act(async () => root.render(
      <MemoryRouter initialEntries={["/history"]}><ReaderProbe index={0} /><ReaderProbe index={1} /></MemoryRouter>,
    ));
    expect(ids(0)).toEqual([9, 8, 7]);
    expect(ids(1)).toEqual([9, 8]);

    const older = Promise.withResolvers<Page>();
    const refresh = Promise.withResolvers<Page>();
    list.mockImplementation(beforeId => beforeId === undefined ? refresh.promise : older.promise);
    await act(async () => {
      void readers[1].loadOlder();
      events.dispatchEvent(new Event(PLAY_LOGGED));
    });
    expect(list).toHaveBeenCalledWith(8);
    expect(list).toHaveBeenCalledTimes(5);
    expect(readers[1].loadingMore).toBe(true);

    await act(async () => { expect(await readers[0].remove([9, 7], "Το session διαγράφηκε")).toBe(true); });
    expect(remove).toHaveBeenCalledWith([9, 7]);
    expect(seen).toHaveBeenCalledWith([9, 7]);
    expect(ids(0)).toEqual([8]);
    expect(ids(1)).toEqual([8]);

    await act(async () => older.resolve({ plays: [play(7), play(6)], has_more: false }));
    expect(ids(1)).toEqual([8, 6]);
    expect(readers[1].loadingMore).toBe(false);
    expect(readers[1].hasMore).toBe(false);

    await act(async () => refresh.resolve({ plays: [play(10), play(9), play(8), play(7)], has_more: true }));
    expect(ids(0)).toEqual([8, 10]);
    expect(ids(1)).toEqual([8, 6, 10]);
    expect(readers[1].hasMore).toBe(false);
  });
});
