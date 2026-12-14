import { afterEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { renderToString } from 'react-dom/server';
import { DeckHeader, DeckInfo, DeckOverview } from '../src/components/DeckHeader';
import { FxRackPanel, fxPresetFilter } from '../src/components/FxRackPicker';
import { Knob, knobArc } from '../src/components/ui/Knob';
import { engage, release, resetFxRack, selectPreset, setAvailable, setNodeState, setSlider } from '../src/lib/fxRack';
import { presetById } from '../src/lib/fxRack/presets';
import type { Track, TrackCue } from '../src/lib/types';

const track: Track = { id: 503, absolute_path: '/synthetic/track.wav', file_name: 'track.wav', extension: 'wav', title: 'Συνθετικό', missing: false, play_count: 0 };
const cue: TrackCue = { id: 1, track_id: track.id, position_ms: 30_000, kind: 'cue', label: null, created_at: '', updated_at: '' };
// One deck's rows (the stack over the pads) and its cover column, as MiniPlayer renders them: the rows inside the stack, the cover beside it.
const render = (duration = 120, time = 30, mirrored = false) => renderToString(<><DeckInfo deck="A" mirrored={mirrored} track={track} time={time} duration={duration} />
  <DeckHeader deck="A" mirrored={mirrored} playing track={track} coverSize={150} /></>);
const player = readFileSync(new URL('../src/components/MiniPlayer.tsx', import.meta.url), 'utf8');
// The overview left the dock for the facts row under the waveforms (deck layout stage 2); MiniPlayer renders it there.
const overview = (canSeek = true, duration = 120, time = 30) => renderToString(<DeckOverview deck="A" track={track} className="h-[26px] w-full shrink-0"
  time={time} duration={duration} progress={.25} drawRef={{ current: null }} playheadRef={{ current: null }} canSeek={canSeek} onSeek={() => {}} cues={[cue]} cueSlots={[1, null, null, null, null, null, null, null]} />);

describe('deck overview controls', () => {
  test('renders an accessible seek surface above the noninteractive waveform', () => {
    const html = overview();
    const slider = html.match(/<input[^>]+type="range"[^>]*>/)?.[0] ?? '';
    expect(slider).toContain('data-playback-shortcuts');
    expect(slider).toContain('aria-label="Μετακίνηση στο track, Deck A"');
    expect(slider).toContain('max="120"'); expect(slider).toContain('value="30"');
    expect(slider).toContain('z-20'); expect(slider).toContain('touch-none');
    expect(slider).toContain('cm-overview-seek');
    expect(slider).not.toContain('disabled=""');
    expect(html).toContain('focus-within:ring-1');
  });
  test('disables seeking without metadata or finite positive duration', () => {
    for (const html of [overview(false), overview(true, 0), overview(true, NaN), overview(true, Infinity)]) {
      expect(html.match(/<input[^>]+type="range"[^>]*>/)?.[0]).toContain('disabled=""');
    }
    expect(overview(true, 120, 150)).toContain('value="120"');
  });
  test('compact cue flags retain cue numbering, labels and foreground hit targets', () => {
    const html = overview();
    expect(html).toContain('data-cue-id="1"'); expect(html).toContain('data-cue-number="1"');
    expect(html).toContain('aria-label="Μετάβαση: 1'); expect(html).toContain('z-30');
    expect(html).toContain('clip-path:polygon');
  });
  test('it is the wide, short strip of the facts row: the played part dimmed, the shared playhead colour, flags cut to its top edge', () => {
    const html = overview();
    expect(html).toMatch(/data-player-waveform="true" class="relative rounded-\[4px\][^"]*h-\[26px\] w-full shrink-0"/);
    expect(html).toContain('right-full');
    expect(html).toContain('bg-[var(--cm-playhead)]');
    expect(html).toContain('[&amp;_[data-player-cues]]:h-3'); // most of the 26 px still seeks under the flags
  });
});

describe('deck info block', () => {
  test('marks its deck and holds no overview: that lives in the facts row', () => {
    const html = render();
    expect(html).toContain('data-deck-info="A"');
    expect(html).not.toContain('data-player-waveform');
    expect(html).not.toContain('type="range"');
    expect(html).toContain('h-full'); // the cover column takes the dock's height and centres in it
  });
  test('the cover column holds a large artwork with a sliding title, and gives way on a narrow deck', () => {
    const html = render();
    const cover = html.slice(html.indexOf('data-deck-cover="A"'));
    // What the 380 px stack, the 48 px fader and two 12 px gaps leave of the deck's content box: 150 px from a 602 px box
    // (a 647 px deck), 64 px at 516 px, and under that it goes, all before the stack gives up a pixel.
    expect(cover).toContain('width:clamp(64px, 100cqw - 452px, 150px)');
    expect(cover).toContain('@max-[516px]/player:hidden');
    expect(380 + 12 + 150 + 12 + 48).toBe(602);
    expect(516 - 452).toBe(64);
    expect(cover).toMatch(/class="@container overflow-hidden[^"]*" title="Συνθετικό"><span class="cm-marquee">Συνθετικό<\/span>/);
    // Without the cover the time row names the track, in its spare width: no line of its own, so the pads keep their height.
    expect(html).toContain('<span class="min-w-0 flex-1 text-xs font-semibold text-cm-text"><span class="hidden truncate @max-[516px]/player:block" title="Συνθετικό">Συνθετικό</span></span>');
  });
  test('the remaining time turns rose in the last 30 seconds', () => {
    expect(render(120, 100)).toContain('text-cm-rose');
    expect(render(120, 30)).not.toContain('text-cm-rose');
  });
  const row = (mirrored: boolean) => renderToString(<><DeckInfo deck="B" mirrored={mirrored} track={track} time={0} duration={120}
    transport={<button type="button">SYNC</button>} status={<b>φόρτωση</b>} /><DeckHeader deck="B" mirrored={mirrored} track={track} coverSize={150} /></>);
  test('the time row of a narrow deck: the time left leads, large, with the elapsed time and the status under it, beside the transport; there is no tempo row', () => {
    const html = row(false);
    const left = html.indexOf('aria-label="Υπόλοιπο χρόνου"'), time = html.indexOf('aria-label="Χρόνος αναπαραγωγής"'),
      status = html.indexOf('<b>φόρτωση'), sync = html.indexOf('<button type="button">SYNC');
    expect(left).toBeGreaterThan(-1);
    expect(left).toBeLessThan(time); expect(time).toBeLessThan(status); expect(status).toBeLessThan(sync);
    expect(html).toMatch(/aria-label="Υπόλοιπο χρόνου" class="font-mono font-bold[^"]* text-2xl /);
    expect(html).toMatch(/aria-label="Χρόνος αναπαραγωγής" class="font-mono font-semibold[^"]*text-cm-muted text-sm"/);
    // 24 px time left + 2 px + a 14 px elapsed line fill the 40 px row; BPM and key live in the facts row.
    // The row starts 16 px in from the deck's outer edge: on deck B the dock's fold button stands in that corner.
    // It keeps that indent at every width (deck B's fold button would cover its last digit); under a 200 px stack the time left
    // and the gaps shrink instead.
    // The row is laid out only under a 580 px deck (`STANDS`): from there up the times and the transport ride on the cover.
    expect(html).toContain('data-deck-time-row="true" class="flex @min-[580px]/player:hidden h-10 min-w-0 shrink-0 items-center gap-2 @max-[215px]/deckinfo:gap-1.5 @max-[190px]/deckinfo:gap-1 pl-4"');
    expect(html).toMatch(/aria-label="Υπόλοιπο χρόνου" class="[^"]*text-2xl[^"]*@max-\[200px\]\/deckinfo:text-xl @max-\[180px\]\/deckinfo:text-lg/);
    expect(html).not.toContain('deckinfo:pl-0');
    expect(html).toContain('class="flex h-3.5 items-center gap-1.5"');
    expect(html).not.toContain('h-8 min-w-0 shrink-0 items-center justify-between');
    expect(render()).toContain('aria-label="Χρόνος αναπαραγωγής"'); // the elapsed time stays without a status
  });
  test('the rows stand over the pads in one stack, 380 px at most, which is the size container the rows read', () => {
    // The rows take their height and no more; the stack (MiniPlayer) sets the width.
    expect(render()).toContain('data-deck-info="A" class="flex min-w-0 shrink-0 flex-col gap-2 @min-[580px]/player:gap-3"');
    expect(render()).not.toContain('flex-[0_1_248px]');
    expect(player).toContain('twoDeck ? "@container/deckinfo flex h-full min-h-0 min-w-[150px] max-w-[380px] flex-[1_1_0%] flex-col justify-center gap-2" : "contents"');
    // Rows first, then the pads, inside that stack; the cover and the fader are its siblings.
    const stack = player.indexOf('"@container/deckinfo flex h-full'), rows = player.indexOf('{twoDeck && <DeckInfo '), pads = player.indexOf('<CuePads key={current.id}');
    expect(stack).toBeGreaterThan(-1); expect(rows).toBeGreaterThan(stack); expect(pads).toBeGreaterThan(rows);
    const cover = player.indexOf('{twoDeck && !deckDisplay && <DeckHeader ');
    expect(cover).toBeGreaterThan(-1); expect(cover).toBeLessThan(stack);
    // The rows carry the deck menu and the fast rating; the pads keep their own menu (CuePads).
    expect(player).toMatch(/<DeckInfo [\s\S]{0,300}rating=\{<DeckRatingStrip deck=\{deck\} mirrored=\{mirrored\} \/>\} menu=\{deckMenu\.menu\} \/>/);
  });
  test('the elapsed time counts up while the countdown counts down', () => {
    const html = render(125, 65.6);
    expect(html).toMatch(/aria-label="Χρόνος αναπαραγωγής"[^>]*>1:05</);
    expect(html).toMatch(/aria-label="Υπόλοιπο χρόνου"[^>]*>-0:59</);
  });
  test('deck B mirrors: the columns swap and each row is reversed', () => {
    const plain = row(false), flipped = row(true);
    // The stack is on the deck's outer edge (MiniPlayer's order-1 / order-4), the cover next to the fader.
    expect(plain).toMatch(/data-deck-cover="B" style="[^"]*" class="[^"]* order-3"/);
    expect(flipped).toMatch(/data-deck-cover="B" style="[^"]*" class="[^"]* order-2"/);
    expect(player).toContain('{ pads: mirrored ? "order-4" : "order-1", wave: "", time: "", info: "" }');
    expect(flipped).toContain('items-center gap-2 @max-[215px]/deckinfo:gap-1.5 @max-[190px]/deckinfo:gap-1 flex-row-reverse pr-4"');
    expect(flipped).not.toContain('deckinfo:pr-0');
    expect(flipped).toContain('class="flex shrink-0 flex-col gap-0.5 items-end"');
    expect(plain).not.toContain('flex-row-reverse');
  });
});

describe('deck transport: on the cover of a wide deck, in the stack of a narrow one', () => {
  const play = '<button type="button" data-playback-toggle="true">PLAY</button>', sync = '<button type="button">SYNC</button>';
  const both = (mirrored = false, deck: 'A' | 'B' = 'A') => {
    const transport = <><button type="button" data-playback-toggle>PLAY</button><button type="button">SYNC</button></>;
    return renderToString(<><DeckInfo deck={deck} mirrored={mirrored} track={track} time={30} duration={120} transport={transport} status={<b>φόρτωση</b>} />
      <DeckHeader deck={deck} mirrored={mirrored} playing track={track} coverSize={150} time={30} duration={120} transport={transport} status={<b>φόρτωση</b>} /></>);
  };
  /** The class tokens of the element whose opening tag holds `marker`. */
  const tokens = (html: string, marker: string) => (html.match(new RegExp(`<[a-z]+[^>]*${marker}[^>]*class="([^"]*)"`))?.[1] ?? '').split(' ');
  /** How an element is laid out on each side of the threshold: its bare display class, and the one it takes from 580 px. */
  const display = (classes: string[]) => ({
    under: classes.filter(c => c === 'flex' || c === 'hidden'),
    from: classes.filter(c => /^@min-\[\d+px\]\/player:(flex|hidden)$/.test(c)),
  });

  test('one threshold, a 580 px deck: the row in the stack is laid out only under it, the cover\'s times and buttons only from it up', () => {
    const html = both();
    // Play and Sync are in the page twice, once per place.
    expect(html.split(play + sync).length).toBe(3);
    const row = html.slice(html.indexOf('data-deck-time-row'), html.indexOf('aria-label="Εφέ Deck A"'));
    const cover = html.slice(html.indexOf('data-deck-cover="A"'));
    expect(row).toContain(play + sync);
    expect(cover.slice(cover.indexOf('data-deck-transport="A"'))).toContain(play + sync);
    // Never both, never neither: each box has one bare display class and the opposite one from the same width.
    expect(display(tokens(html, 'data-deck-time-row="true"'))).toEqual({ under: ['flex'], from: ['@min-[580px]/player:hidden'] });
    expect(display(tokens(html, 'data-deck-transport="A"'))).toEqual({ under: ['hidden'], from: ['@min-[580px]/player:flex'] });
    expect(display(tokens(html, 'data-deck-times="A"'))).toEqual({ under: ['hidden'], from: ['@min-[580px]/player:flex'] });
    // Nothing else in either file shows or hides by another width between the cover's 516 and the dock's whole 602.
    const source = readFileSync(new URL('../src/components/DeckHeader.tsx', import.meta.url), 'utf8');
    expect([...new Set(source.match(/@m(?:in|ax)-\[\d+px\]\/player:(?:flex|hidden|block)/g))].sort()).toEqual(['@max-[516px]/player:block', '@max-[516px]/player:hidden', '@min-[580px]/player:flex', '@min-[580px]/player:hidden']);
    // 580 px of deck is a 128 px cover: play (40), a 6 px gap and «SYNC ×2» (69.6, measured) with 6 px to each side.
    expect(580 - 452).toBe(128);
    expect(40 + 6 + 69.6 + 2 * 6).toBeLessThanOrEqual(128);
    // The stack has its full 380 px on both sides of the threshold, so the pad box is whole: 380 + 12 + 128 + 12 + 48.
    expect(380 + 12 + 128 + 12 + 48).toBe(580);
  });

  test('the times stand on one line above the artwork: the time left large, the status and the elapsed time small beside it', () => {
    const html = both();
    const cover = html.slice(html.indexOf('data-deck-cover="A"'));
    const order = ['data-deck-times="A"', 'aria-label="Υπόλοιπο χρόνου"', '<b>φόρτωση', 'aria-label="Χρόνος αναπαραγωγής"', 'data-deck-transport="A"', 'class="cm-marquee"'].map(part => cover.indexOf(part));
    expect(order.every((at, i) => at > -1 && (i === 0 || at > order[i - 1]))).toBe(true);
    expect(cover).toContain('data-deck-times="A" class="hidden @min-[580px]/player:flex -mb-px h-6 min-w-0 shrink-0 items-baseline justify-between gap-1.5"');
    // 24 px from a 140 px cover (a 592 px deck), 20 px under it: «-12:34» and «12:34» fit the line at both.
    expect(cover).toMatch(/aria-label="Υπόλοιπο χρόνου" class="font-mono font-bold[^"]* shrink-0 text-2xl @max-\[592px\]\/player:text-xl text-cm-text">-1:30</);
    expect(cover).toMatch(/aria-label="Χρόνος αναπαραγωγής" class="font-mono font-semibold[^"]*text-cm-muted shrink-0 text-sm">0:30</);
    // The error sign is its icon alone here: its word would not fit beside the times.
    expect(cover).toContain('class="flex min-w-0 items-baseline gap-1.5 [&amp;_[role=alert]&gt;span[aria-hidden]]:hidden"');
    expect(both(false).split('text-cm-rose').length).toBe(1);
    const last = renderToString(<DeckHeader deck="A" track={track} coverSize={150} time={100} duration={120} transport={<i />} />);
    expect(last).toMatch(/aria-label="Υπόλοιπο χρόνου" class="[^"]*text-cm-rose">-0:20</);
  });

  test('play and Sync lie over the artwork\'s bottom edge on a scrim that is dark in both themes, inside the cover\'s deck-menu area', () => {
    const html = both();
    const cover = html.slice(html.indexOf('data-deck-cover="A"'));
    // The artwork's box holds the artwork and the buttons; the ring and glow stay on the artwork, which is not clipped.
    expect(cover).toMatch(/<div class="relative aspect-square w-full shrink-0"><div aria-hidden="true" class="[^"]*size-full rounded-xl[^"]*shadow-\[0_0_0_2px_color-mix\(in_oklch,var\(--deck\)_70%,transparent\)/);
    // A `dark` scope with the deck's own lit colour: the buttons are the time row's, drawn with the dark theme's inks.
    expect(cover).toContain('data-deck-transport="A" style="--deck:var(--cm-deck-a)" class="dark absolute inset-x-0 bottom-0 h-16 items-center justify-center gap-1.5 rounded-b-xl bg-linear-to-t from-black/90 via-black/70 via-60% to-transparent pt-3 hidden @min-[580px]/player:flex"');
    expect(both(true, 'B')).toContain('data-deck-transport="B" style="--deck:var(--cm-deck-b)"');
    // Always shown: nothing about it waits for a hover or a focus.
    expect(tokens(html, 'data-deck-transport="A"').some(c => /hover|focus|opacity/.test(c))).toBe(false);
    // Without a transport (a test, a caller that draws none) the cover has no scrim.
    expect(render()).not.toContain('data-deck-transport');
    // A Control-click is the Mac's right-click: over the cover it opens the deck menu and presses neither button.
    expect(player).toContain('<button data-playback-toggle type="button" onClick={e => { if (!e.ctrlKey) toggle(); }} disabled={!!error}');
    expect(player).toContain('onClick={e => { if (!e.ctrlKey) syncDeck(); }} aria-label={`Sync Deck ${deck}${syncNote ? ` ${syncNote.label}` : ""}`} aria-pressed={locked}');
    // One pair of buttons, passed to the cover, time row and display.
    expect(player).toContain('const transport = <>{playButton}{syncButton}</>;');
    expect(player.match(/transport=\{transport\} status=\{deckStatus\}/g)).toHaveLength(3);
  });

  test('deck B mirrors: the times and the buttons run the other way', () => {
    const flipped = both(true, 'B');
    expect(flipped).toContain('items-baseline justify-between gap-1.5 flex-row-reverse"');
    expect(flipped).toContain('class="flex min-w-0 items-baseline gap-1.5 [&amp;_[role=alert]&gt;span[aria-hidden]]:hidden flex-row-reverse"');
    expect(flipped).toMatch(/data-deck-transport="B"[^>]*@min-\[580px\]\/player:flex flex-row-reverse"/);
    expect(both()).not.toMatch(/data-deck-transport="A"[^>]*flex-row-reverse/);
  });

  test('the time row\'s 48 px become margin round the FX line and the pads, which keep their full size', () => {
    // The pad box: 380 x 141 px at most, on both sides of the threshold.
    expect(player).toContain('className={cn(twoDeck && "aspect-[4/3] h-auto max-h-[141px] w-full min-w-0 max-w-none flex-[0_1_auto] self-auto")}');
    // On the cover: 20 px between the rows and the pads, 12 px between the FX line and the rating strip; the stack centres.
    expect(player).toContain('twoDeck && stackRoomy && "@min-[580px]/player:gap-5"');
    expect(render()).toContain('flex-col gap-2 @min-[580px]/player:gap-3"');
    const inner = 262 - 16 - 1;
    expect((inner - 48 - 20 - 141) / 2).toBe(18);                     // above the FX line and under the pads
    expect((inner + 36 - 48 - 12 - 28 - 20 - 141) / 2).toBe(16);      // with the rating strip
    // In the stack, as before: the 40 px row, the FX line and the pads fill the dock.
    expect(40 + 8 + 48 + 8 + 141).toBe(inner);
    // A dock under 252 px keeps 8 px between the rows and the pads, so the margin over the FX line is never under 11 px
    // and deck B's effect picker (8 px into its line) stays clear of the dock's fold button, which ends 22 px down.
    expect(player).toContain('const stackRoomy = dockHeight - (deckRating ? DECK_RATING_HEIGHT : 0) >= 252;');
    for (const [dock, rating] of [[240, 0], [251, 0], [252, 0], [262, 0], [240, 36], [252, 36], [340, 36]]) {
      const gap = dock >= 252 ? 20 : 8, rows = rating ? 48 + 12 + 28 : 48;
      const above = (dock + rating - 17 - rows - gap - 141) / 2;
      expect(above).toBeGreaterThanOrEqual(11);
      expect(9 + above + 8 - 22).toBeGreaterThanOrEqual(6);
    }
    // The cover column: the times line, the cover, the title and the artist are 225 px, whole pixels in the dock's 245;
    // a dock under 244 px takes the difference off the cover.
    expect(24 - 1 + 8 + 150 + 8 + 18 + 2 + 16).toBe(225);
    expect(player).toContain('const coverSize = Math.min(150, Math.max(64, dockHeight - 94));');
    expect(render()).toContain('class="@container overflow-hidden text-sm font-semibold leading-[18px] tracking-[-0.01em] text-cm-text"');
  });
});

describe('deck FX row', () => {
  afterEach(resetFxRack);
  const fx = (mirrored = false, bpm: number | null = 145) => renderToString(<DeckInfo deck="B" mirrored={mirrored} track={{ ...track, bpm }} time={0} duration={120} />);
  const button = (html: string) => html.match(/<button[^>]+aria-label="Εφέ, Deck B"[^>]*>/)?.[0] ?? '';

  test('sits under the time row (first in the stack on a wide deck): one line from a 300 px stack (picker, FX, BEATS, WET), two lines under it; reversed only when mirrored', () => {
    const plain = fx(false), flipped = fx(true);
    expect(plain.indexOf('aria-label="Εφέ Deck B"')).toBeGreaterThan(plain.indexOf('aria-label="Χρόνος αναπαραγωγής"'));
    // The group: two lines by default (the picker, then the controls) under a hairline; from a 300 px stack one 48 px line.
    // The hairline over it sets the effects apart from the time row, so it goes where that row does (a 580 px deck).
    const group = 'relative flex min-w-0 shrink-0 flex-col gap-2 before:pointer-events-none before:absolute before:inset-x-3 before:-top-1 before:h-px before:bg-linear-to-r before:from-transparent before:via-cm-contrast/16 before:to-transparent @min-[580px]/player:before:hidden @min-[300px]/deckinfo:h-12 @min-[300px]/deckinfo:flex-row @min-[300px]/deckinfo:items-center @min-[300px]/deckinfo:gap-1.5';
    expect(plain).toContain(`role="group" aria-label="Εφέ Deck B" class="${group}"><div class="flex h-8 min-w-0 items-center @min-[300px]/deckinfo:min-w-[96px] @min-[300px]/deckinfo:flex-1"><button`);
    expect(flipped).toContain(`role="group" aria-label="Εφέ Deck B" class="${group.replace(' @min-[300px]/deckinfo:flex-row ', ' ')} @min-[300px]/deckinfo:flex-row-reverse">`);
    // On one line the second row's box is gone (`contents`), so the picker takes the free width and FX, BEATS and WET stand
    // together at the cover's side. On two lines the row's spare width comes first, at the deck's outer side.
    expect(plain).toContain('class="flex h-12 min-w-0 items-center gap-1.5 @min-[300px]/deckinfo:contents"><span aria-hidden="true" class="min-w-0 flex-1 @min-[300px]/deckinfo:hidden"></span>');
    expect(flipped).toContain('class="flex h-12 min-w-0 items-center gap-1.5 flex-row-reverse @min-[300px]/deckinfo:contents"');
    // A hairline in the gap toward the cover, drawn over the cover's glow and taking no room: on the stack now.
    expect(player).toContain('twoDeck && deckRule(mirrored ? "left" : "right"), order.pads)');
    // From the outer edge: picker, FX button, BEATS, then the WET knob beside the cover.
    const order = ['Επιλογή εφέ, Deck B', 'Εφέ, Deck B', 'Λιγότερα beats', 'Ποσότητα εφέ, Deck B'].map(label => plain.indexOf(`aria-label="${label}`));
    expect(order.every((at, i) => at > -1 && (i === 0 || at > order[i - 1]))).toBe(true);
  });

  test('labels every control in Greek, with the first-run preset and amount', () => {
    const html = fx();
    expect(html).toContain('aria-label="Επιλογή εφέ, Deck B: Polyrhythmic Delay"');
    expect(button(html)).toContain('aria-pressed="false"');
    expect(button(html)).toContain('data-tip="Κλικ: μένει ανοιχτό · Κράτημα: μόνο όσο το κρατάς"');
    expect(button(html)).toContain('data-hold-key');
    expect(html).toContain('aria-label="Beats εφέ: 3/4·1 (3:4)"');
    expect(html).toContain('aria-label="Περισσότερα beats"');
    expect(html).toContain('aria-label="Ποσότητα εφέ, Deck B"');
    expect(html).toContain('aria-valuetext="70%"');
    expect(html).toContain('>WET</span>');
    expect(html).not.toContain('polyrhythmic-delay'); // no ids are shown
  });

  test('on, held, releasing and tail are static colour changes on the same button', () => {
    engage('B', 'latch');
    const on = button(fx());
    expect(on).toContain('aria-pressed="true"');
    expect(on).toContain('bg-[color-mix(in_oklch,var(--deck)_24%,transparent)]');
    expect(on).not.toContain('ring-1');
    release('B', true);
    engage('B', 'hold');
    expect(button(fx())).toContain('ring-1 ring-[var(--deck)]');
    release('B');
    selectPreset('B', 'echo-out');
    engage('B', 'latch');
    release('B');
    const releasing = button(fx());
    expect(releasing).toContain('border-dashed');
    expect(releasing).toContain('data-tip="Σβήνει στην επόμενη φράση"');
    expect(fx()).not.toContain('Ακούγεται ακόμα η ουρά του εφέ');
    setNodeState('B', { engaged: true, tail: true });
    expect(fx()).toContain('aria-label="Ακούγεται ακόμα η ουρά του εφέ"');
  });

  test('disables the FX button without a BPM for tempo presets, and when the effects are unavailable', () => {
    expect(button(fx(false, null))).toContain('disabled=""');
    expect(button(fx(false, null))).toContain('title="Χρειάζεται BPM"');
    selectPreset('B', 'reverse');
    expect(button(fx(false, null))).not.toContain('disabled=""');
    setAvailable(false);
    expect(button(fx())).toContain('disabled=""');
    expect(button(fx())).toContain('title="Τα εφέ δεν είναι διαθέσιμα."');
  });

  const at = (html: string, label: string) => html.indexOf(`aria-label="${label}`);
  const sliderTag = (html: string, name: string) => html.match(new RegExp(`<div role="slider"[^>]+aria-label="${name}, Deck B"[^>]*>`))?.[0] ?? '';

  test('an effect without a length shows its slider in BEATS\' place, at its mark until it is moved', () => {
    selectPreset('B', 'lowpass');
    const html = fx();
    const tag = sliderTag(html, 'Αιχμή');
    expect(tag).toContain('aria-valuetext="+12 dB"');
    expect(tag).toContain('aria-valuemin="0" aria-valuemax="100" aria-valuenow="84"');
    expect(tag).toContain('data-orientation="horizontal"');
    expect(tag).toContain('class="cm-fader relative h-9 w-full ');
    // Its parts take no pointer events: the fill is removed under the pointer at the mark, which would lose the leave.
    expect(tag).toContain('span]:pointer-events-none"');
    expect(html).toContain('>ΑΙΧΜΗ</span>');
    expect(html).toContain(`data-tip="${presetById('lowpass')!.slider!.line} Διπλό κλικ: πίσω στο σημάδι."`);
    expect(html).toContain('<div class="min-w-0 flex-[0_1_132px]"><div class="flex w-full min-w-0 flex-col items-center"');
    expect(html).not.toContain('Λιγότερα beats');
    expect(html).not.toContain('Αυτό το εφέ δεν έχει beats');
    // At the mark there is no fill: only the slot, the mark and the cap.
    expect(html).not.toContain('data-slot="slider-range" class="absolute top-1/2 h-1');
    expect(html.split('data-slider-mark').length).toBe(2);
    const order = ['Επιλογή εφέ, Deck B', 'Εφέ, Deck B', 'Αιχμή, Deck B', 'Ποσότητα εφέ, Deck B'].map(label => at(html, label));
    expect(order.every((x, i) => x > -1 && (i === 0 || x > order[i - 1]))).toBe(true);
    // The row keeps its own classes and WET's value.
    expect(html).toContain('class="flex h-12 min-w-0 items-center gap-1.5 @min-[300px]/deckinfo:contents"');
    expect(html).toContain('aria-valuetext="70%"');

    setSlider('B', 1);
    const moved = fx();
    expect(sliderTag(moved, 'Αιχμή')).toContain('aria-valuetext="+15 dB"');
    expect(sliderTag(moved, 'Αιχμή')).toContain('aria-valuenow="100"');
    expect(moved).toContain('data-slot="slider-range" class="absolute top-1/2 h-1');
  });

  test('every effect without a length but Reverse has the slider, with its own name', () => {
    const names: Record<string, string> = { lowpass: 'ΑΙΧΜΗ', highpass: 'ΑΙΧΜΗ', bandpass: 'ΕΥΡΟΣ', 'noise-sweep': 'ΕΥΡΟΣ', 'bit-crusher': 'ΚΑΤΕΒΑΣΜΑ', lofi: 'ΘΑΜΠΩΜΑ', 'noise-layer': 'ΟΥΡΑ', grinder: 'ΑΝΟΙΓΜΑ' };
    for (const [id, name] of Object.entries(names)) {
      selectPreset('B', id);
      const html = fx();
      expect(html).toContain(`>${name}</span>`);
      expect(html).toContain('flex-[0_1_132px]');
      expect(html.split('role="slider"').length).toBe(3); // the slider and WET
    }
  });

  test('an effect with a length keeps BEATS and shows its slider between BEATS and WET: one line only from a 372 px stack, two lines under it with the slider from 184 px', () => {
    selectPreset('B', 'echo');
    const html = fx();
    expect(sliderTag(html, 'Χρώμα')).toContain('aria-valuetext="9 kHz"');
    expect(html).toContain('>ΧΡΩΜΑ</span>');
    expect(html).toContain('<div class="min-w-0 flex-[0_1_78px] @max-[184px]/deckinfo:hidden">');
    // Such an effect never hides its slider for one line (it has no controller knob): the line waits for 372 px.
    expect(html).toContain('@min-[372px]/deckinfo:h-12 @min-[372px]/deckinfo:flex-row @min-[372px]/deckinfo:items-center @min-[372px]/deckinfo:gap-1.5');
    expect(html).toContain('class="flex h-8 min-w-0 items-center @min-[372px]/deckinfo:min-w-[96px] @min-[372px]/deckinfo:flex-1"');
    expect(html).toContain('class="flex h-12 min-w-0 items-center gap-1.5 @min-[372px]/deckinfo:contents"><span aria-hidden="true" class="min-w-0 flex-1 @min-[372px]/deckinfo:hidden"></span>');
    expect(html).not.toContain('@min-[300px]/deckinfo');
    // One line at 372 px: FX 36.5, BEATS 74, the slider 78, WET 36 and four 6 px gaps leave the picker 123.5 px (measured 131.5 at 380).
    expect(372 - 36.5 - 74 - 78 - 36 - 4 * 6).toBeGreaterThanOrEqual(96);
    const order = ['Εφέ, Deck B', 'Λιγότερα beats', 'Χρώμα, Deck B', 'Ποσότητα εφέ, Deck B'].map(label => at(html, label));
    expect(order.every((x, i) => x > -1 && (i === 0 || x > order[i - 1]))).toBe(true);
    for (const [id, label] of [['reverb', 'Χρώμα'], ['gate', 'Άνοιγμα'], ['auto-filter', 'Αιχμή']] as const) {
      selectPreset('B', id);
      const other = fx();
      expect(sliderTag(other, label)).not.toBe('');
      expect(other).toContain('aria-label="Λιγότερα beats"');
      expect(other).toContain('flex-[0_1_78px] @max-[184px]/deckinfo:hidden"');
      expect(other).toContain('@min-[372px]/deckinfo:contents');
    }
  });

  test('Reverse and an effect with a fixed length render the row as before: no slider but WET', () => {
    for (const id of ['reverse', 'polyrhythmic-delay', 'flanger', 'roll']) {
      selectPreset('B', id);
      const html = fx();
      expect(html.split('role="slider"').length).toBe(2);
      expect(html).not.toContain('cm-fader');
      expect(html).toContain('aria-label="Λιγότερα beats"');
    }
    selectPreset('B', 'reverse');
    expect(fx()).toContain('aria-label="Αυτό το εφέ δεν έχει beats"');
  });

  test('the slider is inert and dimmed while the effects are unavailable', () => {
    selectPreset('B', 'lowpass');
    setAvailable(false);
    expect(fx()).toContain('<div inert="" class="min-w-0 flex-[0_1_132px] opacity-40">');
  });
});

describe('FX picker', () => {
  afterEach(resetFxRack);
  const panel = (noBpm = false) => renderToString(<FxRackPanel deck="A" presetId="echo" noBpm={noBpm} onPick={() => {}} />);

  // Each chunk holds one item's cmdk attributes and its content.
  const items = (html: string) => html.split('cmdk-item=""').slice(1);

  test('favourites come first, then the families; the current preset shows in both', () => {
    const html = panel();
    const fav = html.indexOf('>Αγαπημένα<'), basic = html.indexOf('>Βασικά<');
    expect(fav).toBeGreaterThan(-1);
    expect(fav).toBeLessThan(basic);
    expect(basic).toBeLessThan(html.indexOf('>Psytrance<'));
    const favourites = html.slice(fav, basic);
    expect(items(favourites)).toHaveLength(10);
    expect(favourites.indexOf('>Polyrhythmic Delay<')).toBeLessThan(favourites.indexOf('>Chromatic Juggle<'));
    expect(items(html)).toHaveLength(78);
    expect(html.split('>Echo<span class="sr-only"> (επιλεγμένο)</span>')).toHaveLength(3);
    expect(html).toContain('placeholder="Αναζήτηση εφέ…"');
    // No tooltip on a row or on its star: one stood on screen wherever the pointer rested in the list.
    expect(html).not.toContain('title="Ctrl+D');
    expect(html).not.toContain('αγαπημένα" title=');
    expect(html).toContain('aria-label="Αφαίρεση από τα αγαπημένα"');
    expect(html).toContain('aria-label="Στα αγαπημένα"');
    // Screen readers hear the favourite state from the option's own text; the pointer-only star is hidden from them.
    expect(html).toContain('>Echo<span class="sr-only"> (επιλεγμένο)</span><span class="sr-only"> (αγαπημένο)</span>');
    expect(html).toContain('aria-hidden="true" aria-pressed="false" aria-label="Στα αγαπημένα"');
    expect(html).toContain('Σταμάτημα στη φράση');
    expect(html).toContain('Όταν το κλείνεις, σβήνει στην επόμενη γραμμή φράσης.');
    expect(html).not.toContain('Χρειάζεται BPM');
    // Without the six buttons' effects (the web runner, or the switch off) the list carries no button marks.
    expect(html).not.toContain('κουμπί FX');
    expect(html).not.toContain('κουμπιά FX');
  });

  test('with the six buttons\' effects, each effect names the button or buttons that hold it', () => {
    const html = renderToString(<FxRackPanel deck="A" presetId="echo" noBpm={false} buttons={['highpass', 'echo', 'flanger', 'echo', 'reverb', 'phaser']} onPick={() => {}} />);
    const all = items(html);
    expect(all).toHaveLength(78);
    // Every row carries its effect's id (written before the cmdk attributes): the right-click menu reads it.
    expect(html.split('data-fx-id="')).toHaveLength(79);
    expect(html).toContain('data-fx-id="echo"');
    const item = (name: string) => all.find(chunk => chunk.includes(`>${name}<`)) ?? '';
    expect(item('Echo')).toContain('>LPF·ECHO<');
    expect(item('Echo')).toContain('<span class="sr-only"> (κουμπιά FX LPF, ECHO)</span>');
    expect(item('Echo')).toContain('title="Κουμπιά FX LPF, ECHO του controller"');
    expect(item('Highpass')).toContain('>HPF<');
    expect(item('Highpass')).toContain('<span class="sr-only"> (κουμπί FX HPF)</span>');
    expect(item('Lowpass')).not.toContain('κουμπ');
    expect(item('Lowpass')).not.toContain('Κουμπ');
  });

  test('a BPM-less track disables the tempo presets and says why', () => {
    const all = items(panel(true));
    const item = (name: string) => all.find(chunk => chunk.includes(`>${name}<`)) ?? '';
    expect(item('Echo')).toContain('data-disabled="true"');
    expect(item('Echo')).toContain('Χρειάζεται BPM');
    expect(item('Reverse')).toContain('data-disabled="false"');
    expect(item('Reverse')).not.toContain('Χρειάζεται BPM');
  });

  test('a blocked effect that a button holds shortens its reason to «BPM» beside the button chip', () => {
    const html = renderToString(<FxRackPanel deck="A" presetId="echo" noBpm buttons={['highpass', 'lowpass', 'flanger', 'echo', 'reverb', 'phaser']} onPick={() => {}} />);
    const item = (name: string) => items(html).find(chunk => chunk.includes(`>${name}<`)) ?? '';
    expect(item('Echo')).toContain('title="Χρειάζεται BPM"');
    expect(item('Echo')).toContain('>BPM</span>');
    expect(item('Echo')).toContain('>ECHO<');
    expect(item('Dub Echo')).toContain('>Χρειάζεται BPM</span>');   // no button holds it: the full reason
    expect(item('Highpass')).not.toContain('BPM');
  });

  test('a peeked list keeps the button chips and has no button menu to open', () => {
    const src = readFileSync(new URL('../src/components/FxRackPicker.tsx', import.meta.url), 'utf8');
    expect(src).toContain('assignable={!peek}');
    expect(src).toContain('assignable={assignable && buttons !== null}');
  });

  test("an effect's description wraps onto as many lines as it needs; only its name is cut", () => {
    const src = readFileSync(new URL('../src/components/FxRackPicker.tsx', import.meta.url), 'utf8');
    expect(src).toContain('<span data-fx-line className="block text-pretty text-xs leading-4 text-cm-muted">{p.line}</span>');
    expect(src).not.toMatch(/data-fx-line className="[^"]*truncate/);
  });

  test('search folds accents, case and final sigma, and needs every word', () => {
    const echo = ['Echo', 'Βασικά', 'Ηχώ συγχρονισμένη στο beat'];
    expect(fxPresetFilter('echo', 'ηχω', echo)).toBe(1);
    expect(fxPresetFilter('echo', 'ΗΧΏ', echo)).toBe(1);
    expect(fxPresetFilter('echo', 'echo beat', echo)).toBe(1);
    expect(fxPresetFilter('echo', 'echo reverb', echo)).toBe(0);
    expect(fxPresetFilter('lowpass', 'ψηλας', ['Lowpass', 'Φίλτρα', 'Κόβει τα ψηλάς'])).toBe(1);
  });
});

describe('unipolar knob', () => {
  const knob = (value: number, unipolar: boolean) => renderToString(<Knob label="WET" ariaLabel="Ποσότητα" unipolar={unipolar} value={value} onChange={() => {}} />);
  test('the arc runs from the left end and rests at -1', () => {
    expect(knob(-1, true).match(/<path/g)).toHaveLength(1);
    expect(knob(0.4, true)).toContain(`d="${knobArc(-135, 54)}"`);
    expect(knob(0, false).match(/<path/g)).toHaveLength(1); // bipolar still rests at the centre
    expect(knob(0, true)).toContain('aria-label="Ποσότητα"');
  });
});
