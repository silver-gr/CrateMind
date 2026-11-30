import { describe, expect, test } from 'bun:test';
import {
  matchSettingsAnchor,
  matchSettingsSections,
  normalizeSearch,
  resolveSettingsTarget,
  SETTINGS_ANCHORS,
  SETTINGS_SECTIONS,
} from '../src/lib/settingsSections';
import { NAMES_SETTINGS_HREF } from '../src/lib/names';
import { SCAN_SECTION_HREF } from '../src/lib/namesSettings';
import { OLD_FIELDS_SETTINGS_HREF } from '../src/lib/tasteConversions';

const ids = (query: string) => matchSettingsSections(SETTINGS_SECTIONS, query).map(section => section.id);
const sectionOf = (href: string) => resolveSettingsTarget(new URLSearchParams(href.split('?')[1]).get('section'));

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
