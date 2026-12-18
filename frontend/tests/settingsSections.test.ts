import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import {
  matchSettingsAnchor,
  matchSettingsSections,
  jobStatusHref,
  normalizeSearch,
  pickSettingsTarget,
  resolveSettingsTarget,
  settingsJobId,
  SETTINGS_ANCHORS,
  SETTINGS_SECTIONS,
} from '../src/lib/settingsSections';
import { NAMES_SETTINGS_HREF } from '../src/lib/names';
import { SCAN_SECTION_HREF } from '../src/lib/namesSettings';
import { OLD_FIELDS_SETTINGS_HREF } from '../src/lib/tasteConversions';

const ids = (query: string) => matchSettingsSections(SETTINGS_SECTIONS, query).map(section => section.id);
const sectionOf = (href: string) => resolveSettingsTarget(new URLSearchParams(href.split('?')[1]).get('section'));

test('a job link lands on the status card and keeps the selected job id', () => {
  expect(sectionOf(jobStatusHref(23))).toEqual(sectionOf('/settings?section=status'));
  expect(sectionOf(jobStatusHref(23)).anchor).toBe('status');
  expect(settingsJobId(new URLSearchParams(jobStatusHref(23).split('?')[1]).get('section'))).toBe(23);
  expect(settingsJobId('status')).toBeUndefined();
  expect(settingsJobId('status:23oops')).toBeUndefined();
});

describe('settings sections', () => {
  test('section ids are unique, every group names a section, and no group id shadows a section id', () => {
    const sections = new Set(SETTINGS_SECTIONS.map(section => section.id));
    expect(sections.size).toBe(SETTINGS_SECTIONS.length);
    expect(SETTINGS_ANCHORS.every(anchor => sections.has(anchor.section))).toBe(true);
    expect(SETTINGS_ANCHORS.some(anchor => (sections as Set<string>).has(anchor.id))).toBe(false);
    expect(new Set(SETTINGS_ANCHORS.map(anchor => anchor.id)).size).toBe(SETTINGS_ANCHORS.length);
  });

  test('every section id the page had before the window still opens the section that now holds it', () => {
    const before = ['general', 'appearance', 'folders', 'scan', 'names', 'vocabularies', 'analysis', 'djay', 'llm', 'playback', 'waveforms', 'backup', 'status'];
    for (const id of before) expect(resolveSettingsTarget(id).section, id).not.toBeNull();
    expect(resolveSettingsTarget('scan')).toEqual({ section: 'library', anchor: 'scan' });
    expect(resolveSettingsTarget('names')).toEqual({ section: 'metadata', anchor: 'names' });
    expect(resolveSettingsTarget('llm')).toEqual({ section: 'analysis', anchor: 'llm' });
    expect(resolveSettingsTarget('old-fields')).toEqual({ section: 'metadata', anchor: 'old-fields' });
    expect(resolveSettingsTarget('analysis')).toEqual({ section: 'analysis', anchor: null });
    expect(resolveSettingsTarget('appearance')).toEqual({ section: 'appearance', anchor: null });
    expect(resolveSettingsTarget('nothing')).toEqual({ section: null, anchor: null });
    expect(resolveSettingsTarget(null)).toEqual({ section: null, anchor: null });
  });

  test('the links other pages write land on the right group', () => {
    expect(sectionOf(NAMES_SETTINGS_HREF)).toEqual({ section: 'metadata', anchor: 'names' });
    expect(sectionOf(SCAN_SECTION_HREF)).toEqual({ section: 'library', anchor: 'scan' });
    expect(sectionOf(OLD_FIELDS_SETTINGS_HREF)).toEqual({ section: 'metadata', anchor: 'old-fields' });
  });

  test('normalizeSearch drops Greek accents, case and final sigma', () => {
    expect(normalizeSearch('  Εμφάνιση ')).toBe('εμφανιση');
    expect(normalizeSearch('ΚΥΜΑΤΟΜΟΡΦΈΣ')).toBe('κυματομορφεσ');
    expect(normalizeSearch('φάκελος')).toBe(normalizeSearch('ΦΑΚΕΛΟΣ'));
  });

  test('an empty query keeps every section', () => {
    expect(ids('   ')).toEqual(SETTINGS_SECTIONS.map(section => section.id));
  });

  test('matches labels, group headings and the settings a section holds, accent-insensitively', () => {
    expect(ids('εμφανιση')).toEqual(['appearance']);
    expect(ids('Maximizer')).toEqual(['audio']);
    expect(ids('vst3')).toEqual(['audio']);
    expect(ids('fpcalc')).toContain('library');
    expect(ids('ΚΥΜΑΤΟΜΟΡΦΕΣ')).toContain('appearance');
  });

  test('finds the release history under System', () => {
    expect(ids('ιστορικο εκδοσεων')).toEqual(['system']);
  });

  test('the guides are found in «Γενικά», the version and its history in System', () => {
    for (const query of ['πρώτα βήματα', 'λεξικό όρων', 'βοήθεια', 'συμβουλές', 'ξενάγηση', 'διαδραστικός οδηγός νέων χαρακτηριστικών']) {
      expect(ids(query), query).toContain('general');
      expect(ids(query), query).not.toContain('system');
    }
    // «Τι νέο» opens from the top bar's help menu and ⌘K, no longer from Settings (the owner, 2026-12-18).
    expect(ids('τι νέο')).toEqual([]);
    for (const query of ['σχετικά', 'ιστορικό εκδόσεων']) expect(ids(query), query).toContain('system');
  });

  test('every word must match', () => {
    expect(ids('beatgrid djay')).toEqual(['analysis']);
    expect(ids('beatgrid maximizer')).toEqual([]);
  });

  test('search scrolls to the group whose heading matches, within the chosen section', () => {
    expect(matchSettingsAnchor('library', 'σαρωση')?.id).toBe('scan');
    expect(matchSettingsAnchor('analysis', 'Μοντέλο')?.id).toBe('llm');
    expect(matchSettingsAnchor('library', 'μοντελο')).toBeNull();
    expect(matchSettingsAnchor('library', '  ')).toBeNull();
  });
});

describe('what the Settings search scrolls to', () => {
  const headings = ['Πλοήγηση', 'Controller', 'Εργαλεία δοκιμών'];
  const rows = ['Θέση μπάρας πλοήγησης Δεξιά Αριστερά Κάτω', 'Παύσεις και εκκινήσεις των decks', 'Jog nudge όταν παίζει το deck'];

  test('a card whose heading holds the words wins over a row', () => {
    expect(pickSettingsTarget(headings, rows, 'πλοηγηση')).toEqual({ kind: 'heading', index: 0 });
    expect(pickSettingsTarget(headings, rows, 'εργαλεία δοκιμών')).toEqual({ kind: 'heading', index: 2 });
  });

  test('else the first row whose text holds every word, without accents or case', () => {
    expect(pickSettingsTarget(headings, rows, 'μπάρα')).toEqual({ kind: 'row', index: 0 });
    expect(pickSettingsTarget(headings, rows, 'ΠΑΥΣΕΙΣ decks')).toEqual({ kind: 'row', index: 1 });
  });

  test('nothing for an empty query or words the section does not show', () => {
    expect(pickSettingsTarget(headings, rows, '  ')).toBeNull();
    expect(pickSettingsTarget(headings, rows, 'ακουστικά')).toBeNull();
  });

  // Seen in the Mac app on 2026-12-07: «παύσεις» opened «Decks» and scrolled nowhere, because a folded list's
  // name was neither a card heading nor a row.
  test('a folded list is a row by its name, and landing on it opens it', () => {
    const page = readFileSync(new URL('../src/pages/Settings.tsx', import.meta.url), 'utf8');
    const folded = page.match(/<summary\b[^>]*>/g) ?? [];
    expect(folded.length).toBe(4);
    for (const tag of folded) expect(tag).toContain('data-setting-row');
    expect(page).toMatch(/el\.tagName === "SUMMARY"[^\n]*\.open = true/);
  });
});

