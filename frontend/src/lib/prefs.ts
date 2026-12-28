import { preferenceStorage } from "./preferenceStorage";
/**
 * Local-first UI preferences. CrateMind's backend settings are read-only
 * (env-driven); the shared adapter uses browser storage on web and hydrated
 * per-device storage on desktop. Typed, subscribable, with a React hook.
 */
import { useEffect, useState } from "react";
import type { BackgroundId } from "../components/backgrounds/backgrounds";
import { normalizeTrackNameMode, type VisualsScene, type VisualsTrackNameMode } from "./visuals";
import type { MilkdropOrder } from "./projectm";
import type { GroupKey } from "./libraryGrouping";
import { normalizeToolbarTab, type LibraryToolbarTab } from "./libraryToolbar";
import type { DjRangeKey } from "./tempoRanges";
import type { TableFontSize, TableRowSize } from "./tableLook";
import { normalizeRecordingFormat, type RecordingFormatPref } from "./recordingCore";
import type { LibrarySplitPart } from "./librarySplit";
import { SEE_THROUGH_DEFAULTS, normalizeSeeThrough, type SeeThroughLevels } from "./seeThroughLevels";
import type { IntroLeadEntry } from "./transitions/introLead";
import type { MixExit } from "./mixPoint";
import { deckViewLayoutOf, type DeckViewLayout } from "./deckView";
import { AUTO_GAIN_TARGET_DEFAULT, normalizeAutoGainTarget } from "./playbackLoudness";
import {
  SET_VIDEO_DEFAULTS, normalizeSetVideoPrefs, normalizeSetVideoValues, type ArtView, type BoxPlace, type CoverStyle, type MarkPlace, type MotionEvery,
} from "./setVideoCovers";

export type LibraryProfile = "dj" | "therapy";
/** One deck's saved effect: preset id, amount 0..1, and BEATS indexes by preset id (non-default entries only). */
export type FxRackDeckPrefs = {
  preset: string; amount: number; beats: Record<string, number>;
  /** Slider offsets per preset id (−1..1 from the mark), only those off the mark; absent in racks saved before sliders. */
  sliders?: Record<string, number>;
};
/** Saved deck FX rack (fxRack.ts sanitises it on read). */
export type FxRackPrefs = { A: FxRackDeckPrefs; B: FxRackDeckPrefs; favourites: string[]; phraseRelease: { A: boolean; B: boolean } };
/** The Library side panel's tabs: «Φίλτρα», «Λίστες», «Καλλιτέχνες», «Ιστορικό». */
export type LibraryPanelTab = "filters" | "lists" | "artists" | "history";
/** «Crossfader» in Settings › Decks: "smooth" = today's law, "cut" = a scratch cut, "off" = both decks always at full gain (lib/mixer.ts crossfaderGain). */
export type CrossfaderCurve = "smooth" | "cut" | "off";
/** «Εύρος pitch fader» in Settings › Decks: a deck's pitch fader span at the start of a session, in percent (lib/mixer.ts PITCH_RANGES). */
export type StartPitchRange = "8" | "16" | "50";
/** «Σημείο εκκίνησης στη φόρτωση» in Settings › Decks: the file's start (today), the earliest saved cue, or the first beat (lib/loadSettings.ts). */
export type LoadStartPoint = "file" | "cue" | "beat";
/** «Τι νέο»: which tour this install has been offered, the ambient switch, the entry card, the tips seen (lib/tour.ts sanitises it). */
export type WhatsNewPrefs = { tour: string; hints: boolean; card: "pending" | "done"; seen: string[] };
export const LIBRARY_PANEL_TABS: readonly LibraryPanelTab[] = ["filters", "lists", "artists", "history"];
export function isLibraryPanelTab(value: unknown): value is LibraryPanelTab {
  return LIBRARY_PANEL_TABS.includes(value as LibraryPanelTab);
}

export interface Prefs {
  density: "comfortable" | "compact";
  reduceMotion: boolean; // user override on top of OS setting
  defaultQueue: "untagged" | "testing" | "";
  keyFormat: "camelot" | "musical" | "both";
  autoGain: boolean;
  autoGainTargetLufs: number; // per-track loudness target, in whole LUFS
  audioLimiter: boolean;
  maximizer: boolean; // built-in Maximizer on the master bus (master_me)
  maximizerTargetDb: number; // its loudness target, LUFS, -18..-6
  maximizerCeilingDb: number; // its sample-peak ceiling, dB, -3..0
  recordingFormat: RecordingFormatPref; // set recordings: WAV, or AAC written live
  background: BackgroundId;
  backgroundOnlyPlaying: boolean; // «Μόνο όταν παίζει μουσική»: the ProjectM background shows only while a deck plays, else Quiet Void (lib/backgroundMusic.ts)
  waveformZoomBars: number; // deck scroll-waveform zoom, 2..32 bars
  waveformPalette: "theme" | "frequency"; // "theme" = «CrateMind» (lib/wavePalette.ts), "frequency" = «djay»; lanes, overviews, transition editor
  waveformStrongGrid: boolean; // deck scroll-waveform «Έντονο beatgrid»: bolder beat/bar lines than the subtle default
  waveformFollowEq: boolean; // «Η κυματομορφή ακολουθεί το EQ»: the deck lanes fade and dim a band's colour with LOW / MID / HIGH (lib/waveEq.ts); off = the stored colours
  waveformTranslucent: boolean; // deck waveform panels partly see-through («Διαφανές πάνελ κυματομορφών»)
  seeThrough: SeeThroughLevels; // Settings › «Εμφάνιση» › «Διαφάνεια»: how much each surface lets through, in percent (lib/seeThroughLevels.ts)
  deckViewPosition: "top" | "bottom"; // two-deck waveform panel: under the title bar, or above the dock
  deckViewLayout: DeckViewLayout;
  decksOnTop: boolean; // «Decks στην κορυφή»: with two decks the panel, the mix strip and the dock stand under the title bar across the window, the page and its side panels below them (components/layout/AppShell.tsx)
  design: "classic" | "one"; // «Σχεδιασμός»: what he chose, today's screens or the trial of «Μία οθόνη»; lib/design.ts says which is in force
  one: object | null; // what «Μία οθόνη» remembers for itself, as stored: lib/onePrefs.ts reads and writes it
  navBarPosition: "right" | "left" | "bottom"; // where the folded sidebar's bar of icons with captions stands (lib/navBar.ts)
  navBarAutoHide: boolean; // that bar hides by itself and comes when the pointer rests at its edge
  dockCollapsed: boolean; // bottom deck dock folded to a thin strip (decks stay mounted and keep playing)
  deckViewCollapsed: boolean; // two-deck waveform panel folded to a thin strip (waveforms unmount; playback unaffected)
  setsAnalysisFolded: boolean; // Set Builder: the «Επιλεγμένο set» panel hidden, likewise
  libraryInspectorHidden: boolean; // Library: the inspector («Κομμάτι / Crates / Sets») hidden
  librarySplit: boolean;
  librarySplitPart: LibrarySplitPart; // The part last opened beside the Library's table.
  tagPanelHidden: boolean; // «Χαρακτηρισμός tracks»: the right panel (keys and track facts) hidden
  setsLastId: number | null; // Set Builder: the set that was open last; a visit without ?id= opens it again
  // «Χαρακτηρισμός tracks»: the queue, folder and order chosen last, for the profile they were chosen in (null: never chosen)
  tagQueue: { profile: LibraryProfile; queue: string; folder: string; shuffle: boolean } | null;
  libraryProfile: LibraryProfile; // DJ or «Μουσικοθεραπεία»: labels, keys and visible routes
  profileChosen: boolean; // false only on a fresh install, until the first-launch chooser is answered
  djTempoRange: DjRangeKey; // DJ profile's default BPM analysis window
  tempoRangeByRoot: Record<string, DjRangeKey>; // per music folder (listed root string) BPM window, DJ profile only
  libraryFacetPanel: { open: boolean; collapsed: string[]; tab: LibraryPanelTab }; // Library side panel: shown, the folded «Φίλτρα» sections, and its tab
  libraryGroupBy: GroupKey; // Library «Ομαδοποίηση»: the track list split into collapsible sections
  // Desktop updater switches, read by the native shell from the saved preferences.
  updateCheck: boolean;
  updateDownload: boolean;
  ratingHints: boolean; // «Προτάσεις από τον ήχο»: an empty DJ rating meter shows the band its nearest rated tracks suggest (dashed); it writes nothing
  fileGenreChip: boolean; // the inspector's track card also shows the genre written in the file's tags (off: only CrateMind's sub-genre matters)
  testTools: boolean; // Settings › «Σύστημα» › «Εργαλεία δοκιμών»: shows the hardware checks (the headphone output check, CueProbeSection)
  scanFingerprint: boolean; // Settings › «Σάρωση» › «Fingerprint στα νέα tracks»: a scan fingerprints the tracks it adds (sent as fingerprint_new)
  hasSoundCloud: boolean; // a list once held a track with SoundCloud numbers: only then are the SC columns and the inspector line offered
  libraryToolbarTab: LibraryToolbarTab | null; // Library: «Έτοιμα φίλτρα» open as a floating bar ("presets"), null = closed
  mainCrateId: number | null; // the «Κύριο crate» marked in the Library (a saved search id)
  recentDeckLoads: { id: number; deck: "A" | "B"; at: number }[]; // dashboard «Φορτώθηκαν πρόσφατα», newest first (deckHistory.ts)
  fxRack: FxRackPrefs | null; // deck FX rack (fxRack.ts); null until first saved, which means the first-run defaults
  masterHostPlugin: string | null; // the VST3 plugin path of the master slot at the last start that succeeded (desktop, macOS)
  hostPluginDeckA: string | null; // the same for the Deck A slot; null = «Κανένα»
  hostPluginDeckB: string | null; // the same for the Deck B slot; null = «Κανένα»
  transitionStructureTiming: boolean; // «Χρονισμός από τη δομή»: unsaved transition windows are timed from the tracks' structure
  transitionEditorWidth: number | null; // «Επεξεργασία μετάβασης» dragged to a size on this device; null = the default for the window (lib/transitions/editorLayout.ts)
  transitionEditorHeight: number | null;
  transitionIntroLeads: IntroLeadEntry[]; // Per incoming track, 16/32 bars before its bass; per device, newest first (introLead.ts)
  cueSuggestions: boolean; // «Προτεινόμενα cues από τη δομή»: empty pads 5–8 show cues suggested from the track's structure
  quantize: boolean; // two-deck «Q»: loops and hot cues land on the beats of a trusted grid (lib/quantize.ts)
  jogNudge: boolean; // «Jog nudge»: while a deck plays, an unshifted controller jog turn bends its tempo for a moment (lib/midi.ts)
  fxButtonsPickEffect: boolean; // «Τα κουμπιά FX διαλέγουν εφέ»: the six FX buttons set an effect on both decks instead of a transition note (lib/fxButtons.ts)
  fxButtonPresets: string[] | null; // the six FX buttons' effects (preset ids, wire order); null = the printed names' defaults
  deckNextUp: boolean; // «Προτάσεις επόμενου track στα decks»: a strip under the decks' facts row with the next three suggestions for the deck that is not playing (components/NextUpStrip.tsx)
  deckRating: boolean; // «Γρήγορη βαθμολογία»: the decks show status, energy and darkness controls (components/DeckRatingStrip.tsx)
  crossfaderCurve: CrossfaderCurve; // «Crossfader»: the hand-moved crossfader's gain law (lib/mixer.ts crossfaderGain); transitions never use it
  pitchRange: StartPitchRange; // «Εύρος pitch fader»: the span of a deck nobody has touched since the start (lib/mixer.ts setStartPitchRange)
  loadStartPoint: LoadStartPoint; // «Σημείο εκκίνησης στη φόρτωση»: where a loaded track starts (lib/loadSettings.ts loadStartSeconds)
  mixPointHelper: boolean; // «Βοηθός σημείου μίξης»: the paused deck's half of the facts row counts down to the press that lands its drop on a phrase line of the playing deck (lib/mixPoint.ts)
  mixExits: MixExit; // «Έξοδος του deck που παίζει»: the exit «Βοηθός σημείου μίξης» tries first (lib/mixPoint.ts mixExitOf; anything else stored reads as "break")
  resetOnLoad: boolean; // «Μηδενισμός EQ, FILTER και FX στη φόρτωση»: a load sets the deck's HIGH, MID, LOW and FILTER to neutral and its FX off (lib/loadSettings.ts)
  nowPlaying: boolean; // Settings › «Σύστημα» › «Now playing για streams»: the heard track goes to now-playing.txt/.json in the export folder (lib/useNowPlaying.ts)
  setClocks: SetClockPlan[]; // Set Builder «Ρολόι βραδιάς»: per set, its start time, slot end and mix overlap, newest first (lib/setClock.ts sanitises it)
  visualsScene: VisualsScene; // «Οπτικά»: the scene the full-window visuals show (lib/visuals.ts)
  visualsTrackNames: boolean; // Legacy «Οπτικά» switch; read only to migrate the track name mode.
  visualsTrackNameMode: VisualsTrackNameMode; // «Όνομα track»: on change, always while playing, or off
  visualsMilkdropAuto: boolean; // «Οπτικά»: the MilkDrop scene changes preset by itself every `visualsMilkdropSeconds` («Αυτόματη αλλαγή»)
  visualsMilkdropPreset: string; // «Οπτικά»: the MilkDrop preset (a file name in the presets folder) last picked by hand, shown first next time ("" none)
  visualsMilkdropSeconds: number; // «Χρόνος ανά preset»: drawn seconds between two automatic changes, 10–300 (lib/projectm.ts secondsOf)
  visualsMilkdropFps: 30 | 60; // «Ρυθμός καρέ»: the MilkDrop scene's frame rate (lib/projectm.ts fpsOf; 60 by default)
  visualsMilkdropResolution: "quarter" | "half" | "full"; // «Ανάλυση»: each side of the capped full size, quartered or halved (lib/projectm.ts renderSize)
  visualsMilkdropFavouritesOnly: boolean; // «Μόνο αγαπημένα»: the MilkDrop scene plays only the presets starred in its panel
  visualsMilkdropOrder: MilkdropOrder; // «Τυχαία σειρά» or «Σειρά φακέλου» in the visuals layer
  visualsMilkdropName: boolean; // Show the preset's name on the picture while the controls are hidden.
  purePlay: boolean; // «Καθαρή αναπαραγωγή στο 0%»: at rate exactly 1 the two-deck engine plays the decoded samples, not the stretcher (lib/audio/purePlay.ts)
  waveformSections: boolean; // «Επισήμανση μερών»: on the deck lanes a tint, an outer-edge line and a tag («1 Drop») per measured part; on the seek overviews a thin strip while their colour is «Συχνότητες» and «Γραμμή φράσεων» is off (lib/sectionSpans.ts)
  waveformPlayhead: "center" | "third" | "quarter"; // «Θέση playhead»: where the playhead stands on the deck lanes (lib/deckScroll.ts playheadShare)
  overviewColor: "frequency" | "sections"; // «Χρώμα στις μικρές κυματομορφές»: the decks' seek overviews in the waveform palette or each part in its colour (lib/phraseBlocks.ts partSpans; anything else stored reads as "sections")
  overviewBlocks: boolean; // «Γραμμή φράσεων»: a row of phrase blocks under each deck's seek overview, 22 px (lib/phraseBlocks.ts)
  laneColor: "frequency" | "sections"; // «Χρώμα στις μεγάλες κυματομορφές»: the deck lanes in the waveform palette or each part in its flat colour (anything else stored reads as "frequency")
  laneBarNumbers: "phrase" | "continuous"; // «Αρίθμηση bars»: the deck lanes number bars from 1 in each phrase block, or from the track's start (anything else stored reads as "phrase")
  libraryTagPick: "add" | "only"; // Library «Φίλτρα» › «Ετικέτες»: a tag is added to the search ("add") or becomes the whole search ("only", the old «Ετικέτες» drawer's way; the owner, 2026-12-12); anything else stored reads as "add"
  tableRatings: "bands" | "bar"; // Settings › «Εμφάνιση» › «Πίνακας των Αρχείων»: energy, darkness and melody in the Library table as their bands or as the 1-10 bar (DJ profile; anything else stored reads as bands)
  libraryFontSize: TableFontSize; // Settings › «Εμφάνιση» › «Πίνακας των Αρχείων» and the size button of the Library tools: the table's text size (lib/tableLook.ts; anything unknown reads as "normal")
  libraryRowSize: TableRowSize; // the same places: the table's row height, raised where larger text needs it (lib/tableLook.ts tableRowHeight)
  factsPartView: "phrase" | "countdown"; // «Ένδειξη μέρους»: each deck's facts row shows «14/16 · Drop» (the bar in the phrase block and the part) or «16 bars → Break» (anything else stored reads as "phrase")
  phraseMeter: boolean; // «Μετρητής φράσεων»: a strip under the decks' facts row with each deck's part, its bar in it, and «Sync φράσης» (components/PhraseMeterStrip.tsx)
  preTrigger: boolean; // «Ενέργειες στο τέλος του μέρους»: a jump, a pause, a section loop or a start can be queued for the end of the playing part (lib/preTriggerStore.ts)
  preTriggerShiftPad: boolean; // «Shift + cue pad: άλμα στο τέλος του μέρους»: on the controller, Shift + a cue pad queues the jump instead of deleting the cue (lib/midi.ts)
  dropGapBars: "4" | "8"; // «Drop μετά από παύση μπάσου»: bars without bass before a return is named «Drop» (lib/trackStructure.ts setDropGapBeats; anything else reads as 8)
  learnedDrops: boolean; // «Drops που μαθαίνουν από εσένα»
  cuePreDrop: "0" | "4" | "8" | "16"; // «Cue πριν το drop»: bars before the bass returns for the suggested cue of pad 7 (lib/trackStructure.ts cueRulesFrom)
  cuePadsFollow: "deck" | "longest"; // «Προτάσεις στα pads 6-7»: pads 6-7 follow the deck's position, or the track's longest break as before (lib/partCues.ts cuePadsFollowOf; anything else stored reads as "deck")
  cuePointsOff: ("first-bass" | "break" | "pre-drop" | "last-bass")[]; // «Σημεία που προτείνονται»: the suggested cue points switched off; empty = all four
  cuePartCount: "2" | "4" | "8"; // Maximum structure suggestions on empty pads; saved cues always keep their slots.
  cueSuggestMode: "mix" | "parts"; // «Τι προτείνουν τα pads»: the empty pads suggest the mix points of pads 5–8, or each part's start on every empty pad (anything else stored reads as "mix")
  filterFxA: "none" | "echo" | "reverb"; // «FILTER με εφέ», Deck A: the FILTER knob also brings in this effect (lib/filterFx.ts)
  filterFxB: "none" | "echo" | "reverb"; // the same for Deck B
  mixDebrief: boolean;
  oscOut: boolean; // Settings › «Σύστημα» › «Έξοδος OSC»: the decks' state goes out as OSC over UDP to this computer only (lib/useOscOut.ts)
  oscPort: number; // its UDP port, 1024..65535
  analyzeOnLoad: boolean; // «Ανάλυση στη φόρτωση»: a track never analysed is analysed when it is loaded on a deck (lib/useAnalyzeOnLoad.ts)
  whatsNew: WhatsNewPrefs | null; // «Τι νέο»: the tour in progress and its state (lib/tour.ts TOUR_ORDER); null = never initialised (read it through lib/tour.ts readTourState)
  // «Πακέτο για YouTube» (components/SetVideoDialog.tsx, lib/setVideoCovers.ts normalises them on read): the last choices
  setVideoStyle: CoverStyle; // «Στυλ εξωφύλλου»
  setVideoDjName: string; // «Όνομα DJ», as typed, at most 60 characters
  setVideoGround: string; // «Φόντο»: "style" or the id (16 hex) of one of «Τα αρχεία μου»
  setVideoLogo: string; // «Λογότυπο» of «Δικά μου γραφικά»: "cratemind", "none" or an image's id
  setVideoBox: string; // «Κινούμενο κουτί»: "none" or an id
  setVideoBoxPlace: BoxPlace; // «Θέση κουτιού», or where it was dragged in the preview
  setVideoBoxSize: number; // «Μέγεθος κουτιού», percent
  setVideoMarkPlace: MarkPlace; // «Θέση CrateMind» of «Κυματομορφή»
  setVideoMarkSize: number; // «Μέγεθος CrateMind», percent
  setVideoMotionEvery: MotionEvery; // «Κίνηση φόντου»: after the first minute a background loop runs every 300 s or 120 s
  setVideoArtView: ArtView; // «Τα αρχεία μου»: rows or thumbnails
}

/** One set's «Ρολόι βραδιάς» plan: "HH:MM" start, optional "HH:MM" slot end, the overlap of each mix in seconds. */
export type SetClockPlan = { setId: number; start: string; end: string | null; overlap: number };

export const DEFAULT_PREFS: Prefs = {
  density: "comfortable",
  reduceMotion: false,
  defaultQueue: "untagged",
  keyFormat: "camelot",
  autoGain: true,
  autoGainTargetLufs: AUTO_GAIN_TARGET_DEFAULT,
  audioLimiter: false,
  maximizer: false,
  maximizerTargetDb: -9,
  maximizerCeilingDb: -1,
  recordingFormat: "wav",
  background: "quiet",
  backgroundOnlyPlaying: true,
  waveformZoomBars: 8,
  waveformPalette: "theme",
  waveformStrongGrid: false,
  waveformFollowEq: true,
  waveformTranslucent: false,
  seeThrough: SEE_THROUGH_DEFAULTS,
  deckViewPosition: "top",
  deckViewLayout: "lanes",
  decksOnTop: false,
  design: "classic",
  one: null,
  navBarPosition: "left",
  navBarAutoHide: false,
  dockCollapsed: false,
  deckViewCollapsed: false,
  setsAnalysisFolded: false,
  libraryInspectorHidden: false,
  librarySplit: false,
  librarySplitPart: "set",
  tagPanelHidden: false,
  setsLastId: null,
  tagQueue: null,
  libraryProfile: "dj",
  profileChosen: false,
  djTempoRange: "psy",
  tempoRangeByRoot: {},
  libraryFacetPanel: { open: false, collapsed: [], tab: "filters" },
  libraryGroupBy: "none",
  updateCheck: true,
  updateDownload: true,
  ratingHints: true, // on by default: it only draws a dashed outline and writes nothing (a press is the DJ's own rating)
  fileGenreChip: false,
  testTools: false,
  scanFingerprint: true,
  hasSoundCloud: false,
  libraryToolbarTab: null,
  mainCrateId: null,
  recentDeckLoads: [],
  fxRack: null,
  masterHostPlugin: null,
  hostPluginDeckA: null,
  hostPluginDeckB: null,
  transitionStructureTiming: false,
  transitionEditorWidth: null,
  transitionEditorHeight: null,
  transitionIntroLeads: [],
  cueSuggestions: true,
  quantize: false,
  jogNudge: true,
  fxButtonsPickEffect: true,
  fxButtonPresets: null,
  deckNextUp: false,
  deckRating: false,
  crossfaderCurve: "smooth",
  pitchRange: "8",
  loadStartPoint: "file",
  resetOnLoad: false,
  nowPlaying: false,
  setClocks: [],
  visualsScene: "line-spiral",
  visualsTrackNames: true,
  visualsTrackNameMode: "change",
  visualsMilkdropAuto: true,
  visualsMilkdropPreset: "",
  visualsMilkdropSeconds: 30,
  visualsMilkdropFps: 60,
  visualsMilkdropResolution: "full",
  visualsMilkdropFavouritesOnly: false,
  visualsMilkdropOrder: "random",
  visualsMilkdropName: false,
  purePlay: false,
  mixPointHelper: false,
  mixExits: "break",
  waveformSections: true,
  waveformPlayhead: "center",
  overviewColor: "sections",
  overviewBlocks: true,
  laneColor: "frequency",
  laneBarNumbers: "phrase",
  libraryTagPick: "add",
  tableRatings: "bands",
  libraryFontSize: "normal",
  libraryRowSize: "normal",
  factsPartView: "phrase",
  phraseMeter: false,
  preTrigger: false,
  preTriggerShiftPad: false,
  dropGapBars: "8",
  learnedDrops: false,
  cuePreDrop: "8",
  cuePadsFollow: "deck",
  cuePointsOff: [],
  cuePartCount: "8",
  cueSuggestMode: "mix",
  filterFxA: "none",
  filterFxB: "none",
  mixDebrief: false,
  oscOut: false,
  oscPort: 9000,
  analyzeOnLoad: false,
  whatsNew: null,
  ...SET_VIDEO_DEFAULTS,
};

/**
 * Keys only a used install has (Library columns and sort), even when no `Prefs`
 * field was ever changed. Written by tablePreferences.ts and Library.tsx, whose
 * page cannot open before the chooser is answered. Not the theme: the top bar's
 * toggle writes it while the chooser is still showing.
 */
const OLDER_INSTALL_KEYS = ["cratemind:table:full:v2", "cratemind:colw:v1", "cratemind:library-sort"];

export function hasOlderInstallKeys(getItem: (key: string) => string | null): boolean {
  return OLDER_INSTALL_KEYS.some(key => getItem(key) !== null);
}

/**
 * The profile prefs for a stored snapshot. A snapshot that exists but has no
 * `libraryProfile` comes from an install older than the switch: that user is a
 * DJ and never sees the chooser. So does an install with other CrateMind
 * preferences (`olderInstall`). Nothing stored means a fresh install.
 */
export function resolveProfilePrefs(
  stored: Partial<Prefs> | null, olderInstall = false,
): Pick<Prefs, "libraryProfile" | "profileChosen"> {
  if (stored?.libraryProfile === "dj" || stored?.libraryProfile === "therapy") {
    return { libraryProfile: stored.libraryProfile, profileChosen: stored.profileChosen ?? true };
  }
  const existing = (stored !== null && Object.keys(stored).length > 0) || olderInstall;
  return { libraryProfile: "dj", profileChosen: existing };
}

/** A stored panel pref read whole: values saved before the tabs (or with an unknown tab) open on «Φίλτρα». */
export function normalizeFacetPanel(stored: Partial<Prefs["libraryFacetPanel"]> | undefined): Prefs["libraryFacetPanel"] {
  return {
    open: stored?.open === true,
    collapsed: Array.isArray(stored?.collapsed) ? stored.collapsed : [],
    tab: isLibraryPanelTab(stored?.tab) ? stored.tab : "filters",
  };
}

const KEY = "cratemind:prefs:v1";
const listeners = new Set<(p: Prefs) => void>();
let cache: Prefs | null = null;
type PrefWriter = <K extends keyof Prefs>(key: K, value: Prefs[K]) => void;
let writer: PrefWriter | null = null;

export function setPrefWriter(next: PrefWriter | null): void { writer = next; }
export function hasPrefWriter(): boolean { return writer !== null; }

export function subscribePrefs(fn: (prefs: Prefs) => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Apply main's snapshot without writing it back. */
export function applyRemotePrefs(values: Partial<Prefs>): void {
  const current = read();
  if ("librarySplitPart" in values && values.librarySplitPart !== "tag") values = { ...values, librarySplitPart: "set" };
  if ("autoGainTargetLufs" in values) values = { ...values, autoGainTargetLufs: normalizeAutoGainTarget(values.autoGainTargetLufs) };
  values = { ...values, ...normalizeSetVideoValues(values) };
  if (Object.entries(values).every(([key, value]) => Object.is(current[key as keyof Prefs], value))) return;
  const next = { ...current, ...values };
  cache = next;
  listeners.forEach(fn => fn(next));
}

function read(): Prefs {
  if (cache) return cache;
  // A reader that comes before main.tsx has loaded the desktop file (the Mixtrack's control dump reaches the MIDI
  // bridge then) gets the defaults, never cached: cached, they hid the saved settings and asked the profile question.
  if (!preferenceStorage.isLoaded()) return { ...DEFAULT_PREFS };
  try {
    const raw = preferenceStorage.getItem(KEY);
    const stored = raw ? (JSON.parse(raw) as Partial<Prefs>) : null;
    const olderInstall = !stored?.libraryProfile && hasOlderInstallKeys(key => preferenceStorage.getItem(key));
    cache = {
      ...DEFAULT_PREFS, ...stored, ...resolveProfilePrefs(stored, olderInstall),
      autoGainTargetLufs: normalizeAutoGainTarget(stored?.autoGainTargetLufs),
      libraryFacetPanel: normalizeFacetPanel(stored?.libraryFacetPanel),
      libraryToolbarTab: normalizeToolbarTab(stored?.libraryToolbarTab),
      // «AAC 128 kbps» is gone (2026-12-10): a stored 128 kbps choice reads as «AAC 256 kbps»; the next save writes it.
      recordingFormat: normalizeRecordingFormat(stored?.recordingFormat ?? DEFAULT_PREFS.recordingFormat),
      visualsTrackNameMode: normalizeTrackNameMode(stored?.visualsTrackNameMode, stored?.visualsTrackNames),
      visualsMilkdropOrder: stored?.visualsMilkdropOrder === "folder" ? "folder" : "random",
      visualsMilkdropName: stored?.visualsMilkdropName === true,
      librarySplit: stored?.librarySplit === true,
      deckViewLayout: deckViewLayoutOf(stored?.deckViewLayout),
      decksOnTop: stored?.decksOnTop === true,
      design: stored?.design === "one" ? "one" : "classic",
      learnedDrops: stored?.learnedDrops === true,
      seeThrough: normalizeSeeThrough(stored?.seeThrough),
      librarySplitPart: stored?.librarySplitPart === "tag" ? "tag" : "set",
      ...normalizeSetVideoPrefs(stored),
    };
  } catch {
    cache = { ...DEFAULT_PREFS };
  }
  return cache;
}

/** Each earlier default background, with the key that records its one move: Soft Aurora until 2026-11-27, Balatro until
 *  2026-12-03, Grainient · Neon Aurora for part of 2026-12-03 (the still Quiet Void took over with the Quiet Void look). */
const OLD_DEFAULT_BACKGROUNDS = [
  { moved: "cratemind:background-balatro", background: "soft-aurora" },
  { moved: "cratemind:background-grainient-neon", background: "balatro" },
  { moved: "cratemind:background-quiet", background: "grainient-neon" },
] as const;

/**
 * Once per change of the default: a stored earlier default becomes today's. Any change of any preference saves the whole
 * blob, so the old default sits in nearly every install without having been chosen (like the dock's old 240 px). Any other
 * stored background is kept, and an earlier default picked again afterwards stays. main.tsx runs it before the preferences
 * are first read.
 */
export function moveOldDefaultBackground(storage: { getItem(key: string): string | null; setItem(key: string, value: string): void }): void {
  for (const old of OLD_DEFAULT_BACKGROUNDS) {
    if (storage.getItem(old.moved) !== null) continue;
    storage.setItem(old.moved, "1");
    try {
      const raw = storage.getItem(KEY);
      const stored = raw ? (JSON.parse(raw) as Partial<Prefs> | null) : null;
      if (stored?.background !== old.background) continue;
      storage.setItem(KEY, JSON.stringify({ ...stored, background: DEFAULT_PREFS.background }));
      cache = null;
    } catch { /* an unreadable blob reads as the defaults anyway */ }
  }
}

// Another web tab wrote the blob: drop this tab's cache so its next setPref merges onto the fresh copy.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (writer || (event.key !== null && event.key !== KEY)) return;
    cache = null;
    const next = read();
    listeners.forEach((fn) => fn(next));
  });
}

export function getPrefs(): Prefs {
  return read();
}

export function getPref<K extends keyof Prefs>(key: K): Prefs[K] {
  return read()[key];
}

export function setPref<K extends keyof Prefs>(key: K, value: Prefs[K]): void {
  if (!preferenceStorage.isLoaded()) return; // built on the defaults, it would save them over the stored settings
  if (key === "autoGainTargetLufs") value = normalizeAutoGainTarget(value) as Prefs[K];
  const next = { ...read(), [key]: value };
  cache = next;
  if (writer) writer(key, value);
  else try {
    preferenceStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* ignore quota / private-mode */
  }
  listeners.forEach((fn) => fn(next));
}

export function resetPrefs(): void {
  if (writer) return;
  cache = { ...DEFAULT_PREFS };
  try {
    preferenceStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
  listeners.forEach((fn) => fn(cache as Prefs));
}

/** Subscribe to a single pref; returns [value, setter]. */
export function usePref<K extends keyof Prefs>(key: K): [Prefs[K], (v: Prefs[K]) => void] {
  const [value, setValue] = useState<Prefs[K]>(() => read()[key]);
  useEffect(() => {
    const fn = (p: Prefs) => setValue(p[key]);
    const off = subscribePrefs(fn);
    fn(read());
    return off;
  }, [key]);
  return [value, (v: Prefs[K]) => setPref(key, v)];
}
