import type { Track, TrackCue } from "../src/lib/types";
import type { DetailWaveform } from "../src/lib/detailWaveform";

function track(id: number, artist: string, title: string, psy_substyle: string, bpm: number | null,
  key_text: string | null, duration: number, personal_status: string, energy: number | null,
  darkness: number | null, melody: number | null, set_role?: string) {
  return {
    id, artist, title, psy_substyle, bpm, key_text, duration, personal_status, energy, darkness, melody, set_role,
    absolute_path: "", file_name: title + ".flac", extension: "flac", missing: false, play_count: id % 7,
  } satisfies Track;
}

export const tracks = [
  track(1, "Tidal Index", "Amber Coast", "prog-psy", 138, "7A", 432, "approved", 5, 3, 8, "opener"),
  track(2, "Soma Fold", "Soft Collision (Isobar Remix)", "zenonesque", 140, "10A", 386, "testing", 6, 6, 4, "bridge"),
  track(3, "Vela Circuit", "Phase Garden", "psytrance", 145, "8A", 448, "weapon", 9, 6, 7),
  track(4, "Mira Vale", "After the Solstice", "twilight", 146, "9A", 402, "approved", 8, 8, 6, "bridge"),
  track(5, "Lumen Array", "Spiral Atlas", "goa", 145, "11B", 517, "testing", 7, 3, 9),
  track(6, "Static Bloom", "Half Awake", "full-on", 147, "8B", 391, "approved", 8, 4, 8),
  track(7, "Ortho Fern", "Understory", "forest", 150, "3A", 460, "weapon", 9, 9, 3),
  track(8, "Mira Vale & Tidal Index", "The Long Way Back (Dawn Rework)", "prog-psy", 139, "6A", 541, "unknown", null, null, null),
  track(9, "Echo Cartel", "Night Walk", "darkpsy", 154, "2A", 379, "testing", 8, 10, 2),
  track(10, "Vela Circuit", "Signal Return", "psytrance", 144, "7A", 498, "approved", 6, 4, 5, "reset"),
  track(11, "Isobar", "Parallel Suns (Isobar Remix)", "full-on", 146, "12B", 427, "weapon", 10, 5, 9),
  track(12, "Soma Fold", "Glass Lizard", "forest", 151, "4A", 454, "approved", 7, 8, 3),
  track(13, "Λήδα", "Βαθύ νερό", "goa", 143, "5B", 495, "testing", 5, 5, 8, "closer"),
  track(14, "Caldera Flux", "Third Horizon", "hi-tech", 176, "1A", 362, "retired", 10, 9, 5),
  track(15, "Lumen Array", "Echoes in Transit", "twilight", 148, "9B", 411, "approved", 7, 6, 6),
  track(16, "Tidal Index", "Blue Interval", "prog-psy", null, null, 391, "unknown", null, null, null),
  track(17, "Isobar", "Silent Orbit", "psytrance", 144, "8A", 446, "avoid", 6, 3, 5),
  track(18, "Ortho Fern", "Plasma Drift", "darkpsy", 158, "12A", 422, "weapon", 9, 10, 3),
  track(19, "Static Bloom", "Satellite Beach", "goa", 142, "4B", 521, "approved", 6, 2, 10, "opener"),
  track(20, "Echo Cartel", "Last Light", "forest", 149, "6B", 488, "testing", 7, 7, 4, "closer"),
];

// Fixture age in days, measured from the end of the example listening week.
const lastPlayDays = [0,0,0,0,1,1,null,2,3,4,5,6,9,null,16,19,21,28,102,122];
export function daysAgo(track: Track) {
  return lastPlayDays[track.id - 1] ?? Infinity;
}

export function cuesFor(t: Track): TrackCue[] {
  return ["Είσοδος", "Break", "Drop", "Έξοδος"].map((label, index) => ({
    id: index + 1, track_id: t.id, position_ms: Math.round(t.duration! * [0.09, 0.43, 0.56, 0.9][index] * 1000),
    kind: "cue", label, created_at: "", updated_at: "",
  }));
}

// One repeatable synthetic envelope drives both the table strip and the deck.
export function spectrum(t: Track): DetailWaveform {
  const frames = 2048;
  const bytes = () => new Uint8Array(frames);
  const rms = bytes(), peak = bytes(), red = bytes(), green = bytes(), blue = bytes();
  let seed = t.id;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (let i = 0; i < frames; i++) {
    const x = i / frames;
    const breakAt = .64 + .025 * (t.id % 7);
    const level = x < .09 ? .2 + 5 * x : x > .9 ? (1 - x) * 7 :
      x > .43 && x < .56 ? .12 + 3 * (x - .43) : Math.abs(x - breakAt) < .024 ? .25 : .86;
    const pulse = .81 + .14 * Math.sin(i / (17 + t.id)) + .05 * Math.sin(i / 3);
    peak[i] = 250 * level * pulse * (.72 + .28 * random());
    rms[i] = peak[i] * (.46 + random() * .39);
    red[i] = 120 + 105 * Math.sin(i / 125 + t.id);
    green[i] = 95 + 76 * Math.cos(i / 72);
    blue[i] = 230;
  }
  return { version: 2, frames, rms, peak, red, green, blue, duration: t.duration!, sampleRate: 44100,
    hop: Math.round(44100 * t.duration! / frames), win: 2048, digestHex: "" };
}
