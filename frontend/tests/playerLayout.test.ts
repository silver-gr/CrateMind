import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { DECK_DEFAULT_HEIGHT, DECK_HEIGHT_KEY, DECK_MAX_HEIGHT, DECK_MIN_HEIGHT, DECK_RATING_HEIGHT, DOCK_COLUMN_MIN_WIDTH, RAIL_TOP_MIN_COLUMN, deckDockHeight, dockSides, moveOldDeckHeight, playerDockHeight } from '../src/lib/playerLayout';
import { PageLeftRail, PageLeftRailContext, PageRail } from '../src/lib/pageRail';

describe('compact player height contract', () => {
  test('caps older persisted sizes and oversized reference decks at170', () => {
    for (const size of [171,200,280,1024]) expect(playerDockHeight(size)).toBe(170);
  });
  test('preserves valid user adjustments and enforces a usable lower bound', () => {
    for (const size of [136,144,156,168,170]) expect(playerDockHeight(size)).toBe(size);
    for (const size of [-1,0,90,110]) expect(playerDockHeight(size)).toBe(136);
  });
  test('invalid caller values cannot create an invalid CSS height', () => {
    for (const size of [NaN,Infinity,-Infinity]) expect(playerDockHeight(size)).toBe(170);
  });
  test('two-deck mode is tall and thin: 240 to 340 px, 262 by default, the height at which the pads are full size under the rows', () => {
    expect([DECK_MIN_HEIGHT, DECK_DEFAULT_HEIGHT, DECK_MAX_HEIGHT]).toEqual([240, 262, 340]);
    // The deck's top border and 16 px of padding, the time row, the FX line and the 141 px pad box, 8 px apart.
    expect(1 + 16 + 40 + 8 + 48 + 8 + 141).toBe(DECK_DEFAULT_HEIGHT);
    expect(playerDockHeight(170, true)).toBe(240);
    expect(playerDockHeight(262, true)).toBe(262);
    expect(playerDockHeight(NaN, true)).toBe(262);
  });
  test('the display has its own dock height, with room for rating at the same upper bound', () => {
    expect(playerDockHeight(150, true, true)).toBe(192);
    expect(playerDockHeight(NaN, true, true)).toBe(214);
    expect(playerDockHeight(900, true, true)).toBe(376);
  });
  test('the fast rating row adds its own 36 px to the dock while its switch is on, so the pads keep their size', () => {
    expect(DECK_RATING_HEIGHT).toBe(28 + 8);
    expect(deckDockHeight(262, false)).toBe(262);
    expect(deckDockHeight(262, true)).toBe(298);
    // The tallest chosen dock with the row still passes the deck's own clamp.
    expect(playerDockHeight(deckDockHeight(DECK_MAX_HEIGHT, true), true)).toBe(376);
    expect(playerDockHeight(900, true)).toBe(376);
    const shell = readFileSync(new URL('../src/components/layout/AppShell.tsx', import.meta.url), 'utf8');
    expect(shell).toContain('const playerHeight = twoDeck ? deckDockHeight(chosenHeight, deckRating) : chosenHeight;');
    // The stored height stays the chosen one: the handle resizes it, and the switch never writes it.
    expect(shell).toContain('const { size: chosenHeight, isDragging: isPlayerDragging, handleProps: playerHandleProps } = twoDeck ? (tracksDock ? displayMode : deckMode) : single;');
  });
});

describe('the old two-deck default height', () => {
  const storage = (initial: Record<string, string> = {}) => {
    const values = new Map(Object.entries(initial));
    return { values, getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
  };
  test('a height stored for the wide dock (under the stacked dock\'s default) becomes the new default once, so the pads start full size', () => {
    // 240 was the default while the overview lived in the dock, 208 the wide dock's; any other was a choice made for that dock.
    for (const height of ['200', '208', '224', '240', '261']) {
      const store = storage({ [DECK_HEIGHT_KEY]: height });
      moveOldDeckHeight(store);
      expect(store.getItem(DECK_HEIGHT_KEY)).toBe('262');
    }
  });
  test('a taller stored height is kept, and so is no stored height', () => {
    for (const height of ['262', '270', '280']) {
      const store = storage({ [DECK_HEIGHT_KEY]: height });
      moveOldDeckHeight(store);
      expect(store.getItem(DECK_HEIGHT_KEY)).toBe(height);
    }
    const empty = storage();
    moveOldDeckHeight(empty);
    expect(empty.getItem(DECK_HEIGHT_KEY)).toBeNull();
  });
  test('an install that already made the 240 to 208 move is moved on to 262 as well', () => {
    const store = storage({ [DECK_HEIGHT_KEY]: '208', 'cm:deck-height-208': '1' });
    moveOldDeckHeight(store);
    expect(store.getItem(DECK_HEIGHT_KEY)).toBe('262');
  });
  test('it runs once: a height set to 240 afterwards is a choice and stays', () => {
    const store = storage({ [DECK_HEIGHT_KEY]: '240' });
    moveOldDeckHeight(store);
    store.setItem(DECK_HEIGHT_KEY, '240');
    moveOldDeckHeight(store);
    expect(store.getItem(DECK_HEIGHT_KEY)).toBe('240');
    // The single-deck height has its own key and is never touched.
    expect([...store.values.keys()].sort()).toEqual([DECK_HEIGHT_KEY, 'cm:deck-height-208', 'cm:deck-height-262']);
  });
  test('the shell moves it before the dock height is first read', () => {
    const shell = readFileSync(new URL('../src/components/layout/AppShell.tsx', import.meta.url), 'utf8');
    expect(shell.indexOf('moveOldDeckHeight(preferenceStorage)')).toBeGreaterThan(-1);
    expect(shell.indexOf('moveOldDeckHeight(preferenceStorage)')).toBeLessThan(shell.indexOf('storageKey: DECK_HEIGHT_KEY'));
  });
});

describe('dock placement', () => {
  const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
  const shell = read('../src/components/layout/AppShell.tsx');
  test('the dock keeps both decks whole from 1,544 px: both side columns reach the bottom when the column between them is that wide', () => {
    // Each deck: 45 px of frame, the 380 px stack, the 150 px cover and the 48 px fader, 12 px apart; twice, plus the 250 px mixer.
    expect(DOCK_COLUMN_MIN_WIDTH).toBe(2 * (45 + 380 + 12 + 150 + 12 + 48) + 250);
    expect(DOCK_COLUMN_MIN_WIDTH).toBe(1544);
    // Library at 2,300 px, nav bar on the right (80 px): 270 px left panel, 330 px inspector, 1,620 px between them.
    expect(dockSides(1620, 270, 330, true, true)).toBe('both');
    expect(dockSides(1544, 80, 384, true)).toBe('both');
    // Library at 2,200 px: 1,520 px between; the right panel goes on down and the dock spans under the left one (1,790 px).
    expect(dockSides(1520, 270, 330, true, true)).toBe('right');
    // Under a narrow left column the dock cannot span far enough, so that side goes down and the dock spans under the panel.
    expect(dockSides(1200, 80, 384, true)).toBe('left'); // 1,584 px dock
    // Library at 1,728 px: 1,048 px between, 1,318 / 1,378 px beside either column: the dock spans the window.
    expect(dockSides(1048, 270, 330, true, true)).toBe('none');
    // No right panel: the left column reaches the bottom from a 1,544 px column.
    expect(dockSides(1544, 232, 0, true)).toBe('both');
    expect(dockSides(1543, 232, 0, true)).toBe('none');
    // An empty side column never takes the bottom on its own.
    expect(dockSides(1300, 0, 0, true)).toBe('none');
    expect(dockSides(1300, 0, 384, true)).toBe('none');
    // Before the first measurement: the dock spans the window.
    expect(dockSides(0, 232, 384, true)).toBe('none');
    expect(dockSides(0, 400, 384, true, true)).toBe('none');
  });
  test('the full display needs more dock width, so the left panel gives way first', () => {
    expect(dockSides(1620, 350, 330, true, true, 1756)).toBe('right');
    expect(dockSides(1620, 350, 330, true, true)).toBe('both');
  });
  test('a side column gives way before the pads do: it runs beside the dock only while the dock keeps its width without it', () => {
    // Whatever the widths, a column runs down only if the dock that is left is at least DOCK_COLUMN_MIN_WIDTH wide.
    for (const column of [900, 1100, 1300, 1543, 1544, 1700]) for (const left of [0, 80, 270, 350]) for (const right of [0, 330, 384]) for (const panel of [false, true]) {
      const sides = dockSides(column, left, right, true, panel);
      const dock = column + (sides === 'both' || sides === 'left' ? 0 : left) + (sides === 'both' || sides === 'right' ? 0 : right);
      if (sides !== 'none') expect(dock).toBeGreaterThanOrEqual(DOCK_COLUMN_MIN_WIDTH);
      // And it gives way no sooner: a column that could stay beside a wide enough dock does stay (the right one first).
      if (column + left >= DOCK_COLUMN_MIN_WIDTH && right > 0) expect(sides === 'both' || sides === 'right').toBe(true);
    }
  });
  test('a page\'s left panel no longer forces its column down: with two decks it follows the same rule as any side column', () => {
    // Until 2026-12-05 these three were 'left' whatever the dock's width.
    expect(dockSides(1112, 400, 384, true, true)).toBe('none');
    expect(dockSides(824, 400, 384, true, true)).toBe('none');
    expect(dockSides(1300, 400, 384, true, true)).toBe('right'); // 1,700 px dock under the left panel
    expect(dockSides(1544, 400, 384, true, true)).toBe('both');
    // The flag changes nothing with two decks.
    for (const column of [824, 1112, 1300, 1544, 2000]) expect(dockSides(column, 400, 384, true, true)).toBe(dockSides(column, 400, 384, true, false));
    // One deck is not laid out by this rule: its dock spans the window beside a page's left panel, as before.
    expect(dockSides(2000, 400, 384, false, true)).toBe('left');
    expect(dockSides(0, 400, 384, false, true)).toBe('left');
    expect(dockSides(2000, 232, 384, false)).toBe('none');
  });
  test('the shell is a grid: left column | top deck panel over the page | right rail, over bottom panel, mix strip and dock, by CSS only', () => {
    expect(shell).toContain('<div className={decksTop ? "relative z-10 grid min-h-0 flex-1 grid-cols-[auto_minmax(0,1fr)_auto] grid-rows-[auto_auto_auto_minmax(0,1fr)]" : "relative z-10 grid min-h-0 flex-1 grid-cols-[auto_minmax(0,1fr)_auto] grid-rows-[auto_minmax(0,1fr)_auto_auto_auto]"}');
    // Both side columns run from under the top bar, beside the top deck panel, and on to the bottom when the dock leaves room.
    expect(shell).toContain('const leftRows = decksTop ? "[grid-row:4]" : (sides === "both" || sides === "left" ? "[grid-row:1/6]" : "[grid-row:1/3]");');
    // The rail takes the top row only beside a page column wide enough for the facts row; narrower, the lanes span over it.
    expect(RAIL_TOP_MIN_COLUMN).toBe(720);
    expect(shell).toContain('const railTop = widths.column >= RAIL_TOP_MIN_COLUMN;');
    expect(shell).toContain('const railRows = decksTop ? "[grid-row:4]" : (railTop ? (railDown ? "[grid-row:1/6]" : "[grid-row:1/3]") : (railDown ? "[grid-row:2/6]" : "[grid-row:2]"));');
    expect(shell).toContain('const under = { both: "[grid-column:2]", left: "[grid-column:2/4]", right: "[grid-column:1/3]", none: "[grid-column:1/4]" }[sides];');
    expect(shell).toContain('<div ref={leftRef} className={cn("relative z-30 flex min-h-0 [grid-column:1]", leftRows)}>');
    expect(shell).toContain('<Sidebar key={profile} onPlacement={setNav} />');
    expect(shell).toContain('<div ref={leftRailHost} data-page-left-rail className={cn("min-h-0 rounded-t-2xl border border-b-0 border-cm-border-hi bg-cm-bg/30 light:bg-transparent [&>*>*>*]:rounded-t-2xl [&>*>*>*]:border-r-0!", leftOccupied ? "flex" : "hidden")} />');
    // The top panel takes the width between the side columns, so the playhead centres there.
    expect(shell).toContain('{twoDeck && (deckViewPosition === "top" || decksTop) && <div className={cn("min-w-0 [grid-row:1]", decksTop ? "relative z-40 [grid-column:1/4]" : railTop ? "[grid-column:2]" : "[grid-column:2/4]")}><DeckViewSlot dockHeight={stackHeight} onHeight={IGNORE_PANEL_HEIGHT} position="top" /></div>}');
    expect(shell).toContain('className={decksTop ? "min-h-0 min-w-0 overflow-hidden bg-cm-bg/30 [grid-area:4/2] light:bg-transparent" : "min-h-0 min-w-0 overflow-hidden bg-cm-bg/30 [grid-area:2/2] light:bg-transparent"}');
    expect(shell).toContain('<div ref={railHost} data-page-rail className={cn("flex min-h-0 [grid-column:3] [&>*>*]:rounded-t-2xl", railRows)} />');
    expect(shell).toContain('<PageRailContext.Provider value={rail}><PageLeftRailContext.Provider value={leftRail}>{children}</PageLeftRailContext.Provider></PageRailContext.Provider>');
    expect(shell).toContain('{twoDeck && deckViewPosition === "bottom" && !decksTop && <div className={cn("min-w-0 [grid-row:3]", under)}><DeckViewSlot dockHeight={stackHeight} onHeight={setPanelHeight} position="bottom" /></div>}');
    // The dock is rendered once, unconditionally, so moving it never remounts the decks (and their audio).
    expect(shell.match(/<DeckDock\b/g)).toHaveLength(1);
    expect(shell).toContain('className={cn(decksTop ? "relative z-30 min-w-0 [grid-row:3] shadow-[0_10px_24px_-12px_oklch(0_0_0/0.45)]" : "relative z-20 min-w-0 [grid-row:5]", under,');
    expect(shell).toContain('const sides = decksTop ? "none" : dockSides(widths.column, widths.left, widths.right, twoDeck, leftOccupied, tracksDock ? DOCK_DISPLAY_COLUMN_MIN_WIDTH : DOCK_COLUMN_MIN_WIDTH);');
    // Both hosts are made once, so a page's panel never remounts when the shell re-renders.
    expect(shell.match(/const \[(rail|leftHost)\] = useState\(\(\) => \{/g)).toHaveLength(2);
  });
  test('folding, unfolding or resizing the sidebar changes no shell element: the shell hears only whether it floats', () => {
    // The measured widths move the dock by CSS, and the floating flag only lets a page's left panel take the left column.
    expect(shell).not.toContain('sidebar-collapsed');
    expect(shell).not.toContain('sidebar-width');
    expect(shell.match(/<Sidebar\b/g)).toHaveLength(1);
    expect(shell.match(/<DeckViewSlot\b/g)).toHaveLength(2);
  });
  test('a right panel renders in place outside the shell; Set Builder and the tagging queue hand theirs to the rail', () => {
    expect(renderToString(createElement(PageRail, null, createElement('aside', null, 'panel')))).toBe('<aside>panel</aside>');
    for (const page of ['../src/pages/SetBuilder.tsx', '../src/pages/TaggingQueue.tsx']) {
      const src = read(page);
      expect(src.match(/<PageRail>/g)).toHaveLength(1);
      expect(src.match(/<\/PageRail>/g)).toHaveLength(1);
    }
  });
});
