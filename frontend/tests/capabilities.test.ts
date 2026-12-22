import { afterEach, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { canAccessRoute, hasProviderWorkflows, parseCapabilities, loadCapabilities, resetCapabilities, viewAliasHref } from '../src/lib/capabilities';
import { libraryView, libraryViews, type LibraryViewId } from '../src/lib/libraryViews';

const desktop = { identity: false, analysis: false, artist_enrichment: false, backup_import: true, complete_backup: false };
const python = { ...desktop, identity: true, analysis: true, artist_enrichment: true, backup_import: false, complete_backup: true };
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; resetCapabilities(); });

test('identity route gates preserve ordinary library and DJ tool routes', () => {
  for (const route of ['/where', '/canonical', '/unified', '/recovery', '/provenance']) {
    expect(canAccessRoute(desktop, route)).toBe(false);
    expect(canAccessRoute(python, route)).toBe(true);
  }
  // «Πηγές» opens without an identity library, to offer «Ενεργοποίηση».
  for (const route of ['/collections', '/dashboard', '/library', '/settings', '/key-harmony', '/collections-other']) {
    expect(canAccessRoute(desktop, route)).toBe(true);
  }
});

test('«Ζωντανές λίστες» asks for its own flag, whatever the identity library says', () => {
  for (const capabilities of [desktop, python]) {
    expect(canAccessRoute(capabilities, '/live')).toBe(false);
    expect(canAccessRoute({ ...capabilities, live_connections: false }, '/live')).toBe(false);
    expect(canAccessRoute({ ...capabilities, live_connections: true }, '/live?list=3')).toBe(true);
  }
  expect(() => parseCapabilities({ ...desktop, live_connections: 'true' })).toThrow();
});

// The six screens moved into «Αρχεία» keep their old addresses, which redirect to the view (the palette and the Mac menu
// still point at them).
const ALIASES: [string, LibraryViewId][] = [
  ['/energy-maps', 'energy'], ['/key-harmony', 'key'], ['/tag-cloud', 'tags'],
  ['/phrase-finder', 'phrases'], ['/names', 'names'], ['/duplicates', 'duplicates'],
];

test('each old address redirects to its view of «Αρχεία», carrying its parameters', () => {
  const app = readFileSync(new URL('../src/app/App.tsx', import.meta.url), 'utf8');
  for (const [route, id] of ALIASES) {
    expect(app).toContain(`<Route path="${route}" element={<ViewAlias id="${id}" />} />`);
    expect(viewAliasHref(id, '')).toBe(`/library?view=${id}`);
    // The view's alias route in the view table is the same old address.
    for (const profile of ['dj', 'therapy'] as const) {
      const view = libraryViews(profile).find(item => item.id === id);
      if (view) expect(view.route).toBe(route);
    }
  }
  expect(app).toContain('<Navigate to={viewAliasHref(id, useLocation().search)} replace />');
  // The names view's own `section` goes along, a search stays the Library's `q`, and a stray `view` never wins.
  expect(viewAliasHref('names', '?section=answers')).toBe('/library?view=names&section=answers');
  expect(viewAliasHref('energy', '?q=energy%3A7-9&view=key')).toBe('/library?view=energy&q=energy%3A7-9');
  // The pages themselves are no longer routed: the Library draws them.
  for (const page of ['EnergyMaps', 'KeyHarmony', 'TagCloud', 'PhraseFinder', 'Names', 'Duplicates']) {
    expect(app).not.toContain(`import("../pages/${page}")`);
  }
});

test('an old address stays behind the profile gate, and a view the profile lacks opens the table', () => {
  expect(canAccessRoute(python, '/key-harmony', 'therapy')).toBe(false);
  expect(canAccessRoute(python, '/phrase-finder', 'therapy')).toBe(false);
  expect(canAccessRoute(python, '/tag-cloud', 'dj')).toBe(false);
  expect(libraryView('key', 'therapy')).toBe('table');
  expect(libraryView('tags', 'dj')).toBe('table');
  for (const [route] of ALIASES) expect(canAccessRoute(desktop, route, 'dj') || route === '/tag-cloud').toBe(true);
});

test('malformed or missing capability flags throw rather than silently disabling features', () => {
  expect(parseCapabilities(desktop)).toEqual(desktop);
  expect(() => parseCapabilities({})).toThrow();
  expect(() => parseCapabilities({ ...desktop, analysis: 'false' })).toThrow();
});

test('new desktop flags preserve older payload compatibility and explicit provider gates', () => {
  expect(hasProviderWorkflows(parseCapabilities(python))).toBe(true);
  expect(hasProviderWorkflows(parseCapabilities(desktop))).toBe(false);
  expect(hasProviderWorkflows(parseCapabilities({ ...python, provider_workflows: false }))).toBe(false);
  expect(parseCapabilities({ ...python, library_exchange: true, native_dialogs: true }).native_dialogs).toBe(true);
  expect(() => parseCapabilities({ ...python, native_dialogs: 'true' })).toThrow();
});

test('consumers share one request and failed discovery can be retried', async () => {
  let calls = 0;
  globalThis.fetch = (async () => {
    calls++;
    return calls === 1 ? Response.json({ detail: 'offline' }, { status: 503 }) : Response.json(desktop);
  }) as typeof fetch;
  const first = loadCapabilities();
  expect(loadCapabilities()).toBe(first);
  await expect(first).rejects.toThrow();
  expect(await loadCapabilities()).toEqual(desktop);
  expect(calls).toBe(2);
});
