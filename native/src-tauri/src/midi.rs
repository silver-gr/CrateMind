use crate::{applog, security::AllowedOrigin};
use midir::{Ignore, MidiInput, MidiInputConnection, MidiOutput, MidiOutputConnection};
use serde::Deserialize;
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc, Arc,
    },
    time::{Duration, Instant},
};

const BATCH_MAX: usize = 256;
// One controller at a time; the Mixtrack wins when both are plugged in.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Device { PlatinumFx, Flx4 }
type Msg = (Device, [u8; 3]);
struct Port { name: String, device: Device }
type Active = (MidiInputConnection<mpsc::Sender<Msg>>, Option<MidiOutputConnection>, Port);
// SysEx values from Mixxx's Numark Mixtrack Platinum FX script.
const SYSEX_EXIT_DEMO: [u8; 6] = [0xF0, 0x7E, 0x00, 0x06, 0x01, 0xF7]; // exit demo lightshow
const SYSEX_STATUS: [u8; 7] = [0xF0, 0x00, 0x20, 0x7F, 0x03, 0x01, 0xF7];
const SYSEX_SHUTDOWN: [u8; 6] = [0xF0, 0x00, 0x20, 0x7F, 0x02, 0xF7];
const TICK: Duration = Duration::from_millis(50);
const STATUS_EVERY: u32 = 40; // ticks: port scan and status eval run every 2 s
const STALE: Duration = Duration::from_millis(500);
const RAW_MAX: usize = 8 * 1024; // raw eval result, rejected before queuing
const JSON_MAX: usize = 4 * 1024;
const LED_ON: u8 = 0x7F;
const LED_DIM: u8 = 0x01;
// The Fader Cuts mode button, lit. Mixxx's script: "for \"fader cuts\" 0x09 works better than 0x7F for some reason (0x7F turns the other lamps to a bit brighter)".
const LED_CUTS: u8 = 0x09;
const RANGE_PCT_DEFAULT: u8 = 8; // the pitch-range LED (90+ch 0E) shows the span in percent
// Returns a primitive string and never throws; wry JSON-encodes it, so the callback receives a JSON string literal.
const SNAPSHOT_JS: &str = r#"(()=>{try{const f=window.__cratemindDecks;const s=typeof f==="function"?JSON.stringify(f()):"";return typeof s==="string"?s:""}catch(e){return ""}})()"#;
// DDJ-FLX4 keep-alive / position query, reverse engineered by Mixxx (Pioneer-DDJ-FLX4-script.js lines 174-176, commit 3eb7d1e3; commit c64ba3178f: "prevents the controller from entering BT pairing mode while connected"). Not in the official list.
const FLX4_KEEPALIVE: [u8; 12] = [0xF0, 0x00, 0x40, 0x05, 0x00, 0x00, 0x04, 0x05, 0x00, 0x50, 0x02, 0xF7];
const KEEPALIVE_EVERY: u32 = 4; // ticks: 200 ms, Mixxx's period (script line 315)

fn forwardable(msg: &[u8]) -> Option<[u8; 3]> {
    match *msg {
        [status @ 0x80..=0xBF, d1, d2] => Some([status, d1, d2]),
        _ => None,
    }
}

fn script(batch: &[[u8; 3]]) -> String {
    format!("window.dispatchEvent(new CustomEvent(\"cratemind:midi\",{{detail:{}}}))", serde_json::to_string(batch).unwrap())
}

fn status_script(connected: bool) -> String {
    format!("window.dispatchEvent(new CustomEvent(\"cratemind:midi-status\",{{detail:{{connected:{connected}}}}}))")
}

// The page picks its decoder by the event that carries the bytes: FLX4 bytes must never reach the Mixtrack decoder.
fn script_for(device: Device, batch: &[[u8; 3]]) -> String {
    match device {
        Device::PlatinumFx => script(batch),
        Device::Flx4 => format!("window.dispatchEvent(new CustomEvent(\"cratemind:midi-flx4\",{{detail:{}}}))", serde_json::to_string(batch).unwrap()),
    }
}

// No device and the Mixtrack keep today's events byte for byte; only the FLX4 is named. Fixed text, never the port name.
fn status_script_for(device: Option<Device>) -> String {
    match device {
        None => status_script(false),
        Some(Device::PlatinumFx) => status_script(true),
        Some(Device::Flx4) => "window.dispatchEvent(new CustomEvent(\"cratemind:midi-status\",{detail:{connected:true,device:\"ddj-flx4\"}}))".into(),
    }
}

// One batch holds one device's messages; a message of the other device ends it and is handed back to start the next.
fn batch_of(first: Msg, mut next: impl FnMut() -> Option<Msg>) -> (Device, Vec<[u8; 3]>, Option<Msg>) {
    let (device, mut batch) = (first.0, vec![first.1]);
    while batch.len() < BATCH_MAX {
        match next() { Some((d, m)) if d == device => batch.push(m), Some(other) => return (device, batch, Some(other)), None => break }
    }
    (device, batch, None)
}

// Port names for the log, once per change; an empty list is stored but not logged.
fn ports_seen(last: &mut Vec<String>, names: Vec<String>) -> Option<String> {
    if *last == names { return None; }
    let line = (!names.is_empty()).then(|| names.join(", "));
    *last = names;
    line
}

fn input() -> Result<MidiInput, midir::InitError> {
    let mut input = MidiInput::new("CrateMind")?;
    input.ignore(Ignore::All);
    Ok(input)
}

// Only the Mixtrack Platinum FX: a Mixtrack Pro FX or Pro 3 must never receive its SysEx. Used for input and output.
fn is_platinum_fx(name: &str) -> bool {
    let name = name.to_lowercase();
    name.contains("mixtrack") && name.contains("platinum")
}

// The DDJ-FLX4 only (never an FLX2, FLX6, FLX10 or DDJ-400). Separators are ignored: the OS port string is unknown on
// every OS (Windows may say "MIDIIN2 (DDJ-FLX4)"). Used for input and output, as `is_platinum_fx`.
fn is_flx4(name: &str) -> bool {
    name.to_lowercase().chars().filter(|c| !matches!(c, '-' | '_' | ' ')).collect::<String>().contains("flx4")
}

fn device_of(name: &str) -> Option<Device> {
    if is_platinum_fx(name) { Some(Device::PlatinumFx) } else if is_flx4(name) { Some(Device::Flx4) } else { None }
}

// What goes out once the output opens, when the page has loaded, and last at shutdown. No Mixtrack SysEx ever reaches the FLX4.
fn hello(device: Device) -> Vec<Vec<u8>> {
    match device { Device::PlatinumFx => vec![SYSEX_EXIT_DEMO.to_vec(), SYSEX_STATUS.to_vec()], Device::Flx4 => vec![FLX4_KEEPALIVE.to_vec()] }
}
// The Mixtrack dumps its control positions on the status request; the connect-time dump lands before the page loads.
fn on_page_load(device: Device) -> Vec<Vec<u8>> {
    match device { Device::PlatinumFx => vec![SYSEX_STATUS.to_vec()], Device::Flx4 => vec![] }
}
fn goodbye(device: Device) -> Vec<Vec<u8>> {
    match device { Device::PlatinumFx => vec![SYSEX_SHUTDOWN.to_vec()], Device::Flx4 => vec![] }
}
// Sent every KEEPALIVE_EVERY ticks while an FLX4 output is open, outside the diff; a failed send is retried on the next one.
fn keepalive(device: Device, tick: u32) -> Option<&'static [u8]> {
    (device == Device::Flx4 && tick.is_multiple_of(KEEPALIVE_EVERY)).then_some(&FLX4_KEEPALIVE[..])
}

fn output_names(out: &MidiOutput) -> Vec<String> { out.ports().iter().filter_map(|p| out.port_name(p).ok()).collect() }

fn connect_output(device: Device, seen: &mut Vec<String>) -> Result<Option<MidiOutputConnection>, String> {
    let out = MidiOutput::new("CrateMind").map_err(|e| e.to_string())?;
    if let Some(line) = ports_seen(seen, output_names(&out)) {
        applog::note(&format!("CrateMind midi: output ports seen: {line}"));
    }
    let Some(port) = out.ports().into_iter().find(|p| out.port_name(p).is_ok_and(|n| device_of(&n) == Some(device))) else { return Ok(None) };
    let mut conn = out.connect(&port, "cratemind-out").map_err(|e| e.to_string())?;
    for m in hello(device) { conn.send(&m).map_err(|e| e.to_string())?; }
    Ok(Some(conn))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct RawDeck { playing: bool, bpm: f64, position_ms: f64, duration_ms: f64, pads: [bool; 8], level: f64, bar_phase: f64, rate: f64, keylock: bool, cue_set: bool, range_pct: f64, sync_flash: bool, #[serde(rename = "loop")] loop_on: bool, bank: f64, note_flash: f64 }
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct RawSnapshot { tag_route: bool, #[serde(rename = "A")] a: Option<RawDeck>, #[serde(rename = "B")] b: Option<RawDeck> }

#[derive(Clone, Default, Debug, PartialEq)]
struct Deck { playing: bool, bpm_x100: u32, pos_ms: u32, dur_ms: u32, pads: [bool; 8], level: f64, bar_phase: f64, pitch_x10000: i32, keylock: bool, cue_set: bool, range_pct: u8, sync_flash: bool, loop_on: bool, bank: u8, note_flash: u8 }
// Default = both decks unloaded.
#[derive(Default, Debug, PartialEq)]
struct Snapshot { tag_route: bool, decks: [Option<Deck>; 2] }

fn clamp_u32(v: f64, max: f64) -> u32 { v.clamp(0.0, max).round() as u32 }

// Mixxx sends rateRange·−rate; the live check confirms that a faster deck shows + on the screen.
const PITCH_SCREEN_SIGN: i32 = 1;

fn deck(raw: RawDeck) -> Deck {
    let rate = if raw.rate.is_finite() { raw.rate.clamp(0.5, 1.5) } else { 1.0 };
    Deck { playing: raw.playing, bpm_x100: clamp_u32(raw.bpm * rate * 100.0, 99_900.0), pitch_x10000: ((rate - 1.0) * 10_000.0).round() as i32 * PITCH_SCREEN_SIGN, keylock: raw.keylock, pos_ms: clamp_u32(raw.position_ms, 86_400_000.0), dur_ms: clamp_u32(raw.duration_ms, 86_400_000.0), pads: raw.pads, level: raw.level.clamp(0.0, 1.0), bar_phase: raw.bar_phase.clamp(-1.0, 1.0), cue_set: raw.cue_set, range_pct: if raw.range_pct.is_finite() { raw.range_pct.clamp(1.0, 100.0).round() as u8 } else { RANGE_PCT_DEFAULT }, sync_flash: raw.sync_flash, loop_on: raw.loop_on, bank: if raw.bank.is_finite() { raw.bank.clamp(0.0, 3.0).round() as u8 } else { 0 }, note_flash: if raw.note_flash.is_finite() { raw.note_flash.clamp(0.0, 3.0).round() as u8 } else { 0 } }
}

// `raw` is what the eval callback received: a JSON string literal containing the snapshot JSON.
// None = malformed (skip); empty / null = unloaded.
fn parse_snapshot(raw: &str) -> Option<Snapshot> {
    if raw.len() > RAW_MAX { return None; }
    let inner = match serde_json::from_str::<String>(raw) { Ok(inner) => inner, Err(_) if raw.trim() == "null" => return Some(Snapshot::default()), Err(_) => return None };
    if inner.len() > JSON_MAX { return None; }
    if inner.trim().is_empty() || inner.trim() == "null" { return Some(Snapshot::default()); }
    let snap = serde_json::from_str::<RawSnapshot>(&inner).ok()?;
    Some(Snapshot { tag_route: snap.tag_route, decks: [snap.a.map(deck), snap.b.map(deck)] })
}

// Mixxx encodeNumToArray: eight nibbles, `drop` leading ones removed, then the sign nibble (08 for n >= 0).
fn raw_nibbles(n: u32) -> Vec<u8> { (0..8).rev().map(|i| ((n >> (i * 4)) & 0x0F) as u8).collect() }
fn nibbles(n: u32, drop: usize) -> Vec<u8> { let mut v = raw_nibbles(n).split_off(drop); v[0] = 0x08; v }
// Mixxx encodeNumToArray for negatives: two's-complement nibbles, sign nibble 07 for n < 0, 08 otherwise.
fn signed_nibbles(n: i32, drop: usize) -> Vec<u8> { let mut v = raw_nibbles(n as u32).split_off(drop); v[0] = if n < 0 { 0x07 } else { 0x08 }; v }
// BPM (Mixxx sendScreenBpmMidi): sign set first, then two nibbles shifted off, so the sign is gone.
fn bpm_nibbles(n: u32) -> Vec<u8> { raw_nibbles(n).split_off(2) }

fn sysex(no: u8, cmd: u8, data: Vec<u8>) -> Vec<u8> {
    let mut m = vec![0xF0, 0x00, 0x20, 0x7F, no, cmd];
    m.extend(data);
    m.push(0xF7);
    m
}

fn ring(pos_ms: u32, dur_ms: u32) -> u8 { if dur_ms == 0 { 0 } else { ((f64::from(pos_ms) / f64::from(dur_ms)).clamp(0.0, 1.0) * 52.0).round() as u8 } }
// Outer spinner ring (Mixxx: CC 0x06, 64..=115); 0 turns it off.
fn spinner(phase: f64) -> u8 { if phase < 0.0 { 0 } else { 64 + (phase * 52.0).floor().min(51.0) as u8 } }
fn vu(level: f64) -> u8 { (level.clamp(0.0, 1.0) * 90.0).round() as u8 }

// Every output message for one deck (ch 0/1); `None` is the unloaded state.
fn deck_messages(ch: u8, deck: Option<&Deck>, tag_route: bool) -> Vec<Vec<u8>> {
    let d = deck.cloned().unwrap_or_default();
    let led = |on: bool| if on { LED_ON } else { LED_DIM };
    let mut m = vec![
        vec![0x90 + ch, 0x00, led(d.playing)],
        vec![0x90 + ch, 0x01, led(d.cue_set)],
        vec![0x90 + ch, 0x02, led(d.sync_flash)],
        vec![0x94 + ch, 0x00, led(deck.is_some() && d.bank == 0)], // pad mode: Cue
        vec![0x94 + ch, 0x40, led(d.loop_on)],
    ];
    let kl = if d.keylock { LED_ON } else { 0x00 };
    m.extend([vec![0x80 + ch, 0x0D, kl], vec![0x90 + ch, 0x0D, kl], vec![0x90 + ch, 0x0E, deck.map_or(RANGE_PCT_DEFAULT, |d| d.range_pct)]]);
    // Pad modes: Auto Loop (0D) = tag bank, Fader Cuts (07) = jump bank, Sampler (0B) = status bank; the Shift variants stay dim.
    // In the jump bank the page reports in `pads` which jumps can be made now, so the pad lights below need nothing more.
    m.extend([(0x0D, d.bank == 1), (0x0B, d.bank == 2), (0x0F, false), (0x02, false)].map(|(c, on)| vec![0x94 + ch, c, led(on && deck.is_some())]));
    m.push(vec![0x94 + ch, 0x07, if d.bank == 3 && deck.is_some() { LED_CUTS } else { LED_DIM }]);
    // Transition-note buttons: FX unit 1 select is 98 00-02, unit 2 is 99 03-05; the pressed one flashes.
    m.extend((0..3u8).map(|i| vec![0x98 + ch, ch * 3 + i, led(d.note_flash == i + 1)]));
    m.extend((0..8u8).map(|i| vec![0x94 + ch, 0x14 + i, led(d.pads[i as usize] && !tag_route)]));
    let no = ch + 1;
    m.push(sysex(no, 0x01, bpm_nibbles(d.bpm_x100)));
    m.push(sysex(no, 0x02, signed_nibbles(d.pitch_x10000, 2)));
    m.push(sysex(no, 0x03, nibbles(d.dur_ms.max(1) - 1, 0)));
    m.push(sysex(no, 0x04, nibbles(d.pos_ms, 0)));
    m.push(vec![0xB0 + ch, 0x3F, ring(d.pos_ms, d.dur_ms)]);
    m.push(vec![0xB0 + ch, 0x1F, vu(d.level)]);
    m.push(vec![0xB0 + ch, 0x06, deck.map_or(0, |d| spinner(d.bar_phase))]);
    m
}

fn snapshot_messages(snap: &Snapshot) -> Vec<Vec<u8>> {
    (0..2u8).flat_map(|ch| deck_messages(ch, snap.decks[usize::from(ch)].as_ref(), snap.tag_route)).collect()
}

// Remembers the last message sent per control so only changes go out.
#[derive(Default)]
struct Feedback { sent: HashMap<Vec<u8>, Vec<u8>> }
impl Feedback {
    fn clear(&mut self) { self.sent.clear(); }
    fn changed(&mut self, msgs: Vec<Vec<u8>>) -> Vec<Vec<u8>> {
        msgs.into_iter().filter(|m| {
            let key = m[..if m[0] == 0xF0 { 6 } else { 2 }].to_vec();
            match self.sent.get(&key) {
                Some(prev) if prev == m => return false,
                // Small VU moves are skipped, but a drop to 0 always goes out so the meter never sticks.
                Some(prev) if m[0] & 0xF0 == 0xB0 && m[1] == 0x1F && m[2] != 0 && prev[2].abs_diff(m[2]) < 2 => return false,
                _ => {}
            }
            self.sent.insert(key, m.clone());
            true
        }).collect()
    }
}

// A failed send forgets the remembered state so the next diff resends everything.
fn send_all(active: &mut Option<Active>, fb: &mut Feedback, msgs: &[Vec<u8>]) {
    if let Some((_, Some(out), _)) = active {
        for m in msgs { if out.send(m).is_err() { fb.clear(); break; } }
    }
}

#[derive(Debug, PartialEq)]
struct Step { reset: bool, request: Option<u64> }
// Single in-flight snapshot request, tagged with a generation so late callbacks from an old generation are discarded.
#[derive(Default)]
struct Link { gen: u64, pending: Option<(u64, Instant)>, was_ready: bool }
impl Link {
    fn restart(&mut self) { self.gen += 1; self.pending = None; }
    fn step(&mut self, ready: bool, now: Instant) -> Step {
        let mut step = Step { reset: false, request: None };
        if !ready {
            if self.was_ready { self.was_ready = false; self.restart(); step.reset = true; }
            return step;
        }
        if !self.was_ready { self.was_ready = true; self.restart(); step.reset = true; }
        else if self.pending.is_some_and(|(_, t)| now.duration_since(t) > STALE) { self.restart(); step.reset = true; }
        if self.pending.is_none() { self.pending = Some((self.gen, now)); step.request = Some(self.gen); }
        step
    }
    fn accept(&mut self, gen: u64) -> bool {
        let ok = gen == self.gen && self.pending.is_some_and(|(g, _)| g == gen);
        if ok { self.pending = None; }
        ok
    }
}

// Lights-off state (the controller's own "waiting for a host" look): unloaded messages with every LED at 0x00.
fn off_messages() -> Vec<Vec<u8>> {
    snapshot_messages(&Snapshot::default()).into_iter().map(|mut m| { if matches!(m[0] & 0xF0, 0x90 | 0x94) { m[2] = 0x00; } m }).collect()
}

// DDJ-FLX4 lights, from today's snapshot (no telemetry change). Every byte is the `out` of a row of
// backend/tests/fixtures/twins/flx4_midi.json ([L] = AlphaTheta's official MIDI list); the official list gives only 00 and 7F.
const FLX4_PLAY: u8 = 0x0B; // [L] 1-1
const FLX4_CUE: u8 = 0x0C; // [L] 1-2
const FLX4_SYNC: u8 = 0x58; // [L] 1-10
const FLX4_LOOP_IN: u8 = 0x10; // [L] 1-5
const FLX4_LOOP_OUT: u8 = 0x11; // [L] 1-6
const FLX4_VU_CC: u8 = 0x02; // [L] 3-15, status B0/B1
// The pad-mode button of each bank, indexed by the telemetry's bank code (cue 0, tag 1, status 2, jump 3): HOT CUE, PAD FX1, SAMPLER, BEAT JUMP.
const FLX4_MODE_NOTES: [u8; 4] = [0x1B, 0x1E, 0x22, 0x20];
// Their SHIFT notes (the unit's own pad modes, dark in CrateMind): always sent 00.
const FLX4_SHIFT_MODE_NOTES: [u8; 4] = [0x69, 0x6B, 0x6F, 0x6D];
// Pad statuses: deck A plain / SHIFT layer, deck B plain / SHIFT layer ([L] p.3-5).
const FLX4_PAD_STATUS: [[u8; 2]; 2] = [[0x97, 0x98], [0x99, 0x9A]];
// Pads lit in the status bank: plain layer, SHIFT layer (the pads that write something there).
const FLX4_STATUS_LIT: [u8; 2] = [7, 6];
// The meter: off, then the lower bound of each of the five segments ([L] 3-15; below 0x26 off is inferred).
const FLX4_VU_STEPS: [u8; 6] = [0x00, 0x26, 0x41, 0x57, 0x65, 0x77];

fn flx4_vu(level: f64) -> u8 {
    let v = (level.clamp(0.0, 1.0) * 127.0).round() as u8;
    *FLX4_VU_STEPS.iter().rev().find(|&&s| v >= s).unwrap()
}

// One layer's eight pad lights: dark when unloaded or on /tag; the tag bank lights all eight, the status bank the pads that act.
fn flx4_pad_lights(deck: Option<&Deck>, tag_route: bool, layer: usize) -> [bool; 8] {
    match deck {
        Some(d) if !tag_route => match d.bank { 1 => [true; 8], 2 => std::array::from_fn(|i| i < usize::from(FLX4_STATUS_LIT[layer])), _ => d.pads },
        _ => [false; 8],
    }
}

fn flx4_deck_messages(ch: u8, deck: Option<&Deck>, tag_route: bool) -> Vec<Vec<u8>> {
    let d = deck.cloned().unwrap_or_default();
    let led = |on: bool| if on { 0x7F } else { 0x00 };
    let statuses = FLX4_PAD_STATUS[usize::from(ch)];
    // Pad bases 40-70 (the unit's KEYBOARD, PAD FX2, BEAT LOOP and KEY SHIFT modes) are always dark, and go first.
    let mut m: Vec<Vec<u8>> = statuses.iter().flat_map(|&s| (4..8u8).flat_map(move |b| (0..8u8).map(move |i| vec![s, b * 0x10 + i, 0x00]))).collect();
    m.extend([
        vec![0x90 + ch, FLX4_PLAY, led(d.playing)], vec![0x90 + ch, FLX4_CUE, led(d.cue_set)], vec![0x90 + ch, FLX4_SYNC, led(d.sync_flash)],
        vec![0x90 + ch, FLX4_LOOP_IN, led(d.loop_on)], vec![0x90 + ch, FLX4_LOOP_OUT, led(d.loop_on)],
    ]);
    m.extend(FLX4_MODE_NOTES.iter().enumerate().map(|(code, n)| vec![0x90 + ch, *n, led(deck.is_some() && usize::from(d.bank) == code)]));
    m.extend(FLX4_SHIFT_MODE_NOTES.iter().map(|n| vec![0x90 + ch, *n, 0x00]));
    // The layer's lights at bases 00-30 (HOT CUE, PAD FX1, BEAT JUMP, SAMPLER), whatever mode the unit is in.
    for (layer, &s) in statuses.iter().enumerate() {
        let lit = flx4_pad_lights(deck, tag_route, layer);
        m.extend((0..4u8).flat_map(|b| (0..8u8).map(move |i| vec![s, b * 0x10 + i, led(lit[usize::from(i)])])));
    }
    m.push(vec![0xB0 + ch, FLX4_VU_CC, flx4_vu(d.level)]);
    m
}

fn flx4_snapshot_messages(snap: &Snapshot) -> Vec<Vec<u8>> {
    (0..2u8).flat_map(|ch| flx4_deck_messages(ch, snap.decks[usize::from(ch)].as_ref(), snap.tag_route)).collect()
}

// Unloaded is already every light 00 and the meter 00.
fn flx4_off_messages() -> Vec<Vec<u8>> { flx4_snapshot_messages(&Snapshot::default()) }

fn messages_for(device: Device, snap: &Snapshot) -> Vec<Vec<u8>> {
    match device { Device::PlatinumFx => snapshot_messages(snap), Device::Flx4 => flx4_snapshot_messages(snap) }
}
fn off_for(device: Device) -> Vec<Vec<u8>> {
    match device { Device::PlatinumFx => off_messages(), Device::Flx4 => flx4_off_messages() }
}

fn device_in(active: &Option<Active>) -> Device { active.as_ref().map_or(Device::PlatinumFx, |a| a.2.device) }

fn shutdown(active: &mut Option<Active>, fb: &mut Feedback) {
    // Last thing sent, so it bypasses the diff.
    let device = device_in(active);
    send_all(active, fb, &off_for(device));
    if let Some((_, Some(out), _)) = active { for m in goodbye(device) { let _ = out.send(&m); } std::thread::sleep(Duration::from_millis(20)); }
}

/// An input connection that has no output yet.
fn needs_output<I, O, N>(active: &Option<(I, Option<O>, N)>) -> bool { matches!(active, Some((_, None, _))) }

fn connect(tx: &mpsc::Sender<Msg>, out_seen: &mut Vec<String>) -> Result<Option<Active>, String> {
    let probe = input().map_err(|e| e.to_string())?;
    let ports = probe.ports();
    let named: Vec<_> = ports.iter().map(|p| probe.port_name(p).ok().and_then(|n| device_of(&n))).collect();
    // The Mixtrack first, then the FLX4.
    let Some((i, device)) = [Device::PlatinumFx, Device::Flx4].into_iter().find_map(|d| named.iter().position(|n| *n == Some(d)).map(|i| (i, d))) else { return Ok(None) };
    let port = &ports[i];
    let name = probe.port_name(port).map_err(|e| e.to_string())?;
    let conn = probe
        .connect(port, "cratemind-in", move |_, msg, tx| { if let Some(m) = forwardable(msg) { let _ = tx.send((device, m)); } }, tx.clone())
        .map_err(|e| e.to_string())?;
    // Output failure is non-fatal: the input keeps working.
    let out = connect_output(device, out_seen).unwrap_or_else(|e| {
        applog::note(&format!("CrateMind midi: output failed: {e}"));
        None
    });
    Ok(Some((conn, out, Port { name, device })))
}

// The backend origin intentionally has no invoke handler/capabilities, so events go in via eval, not IPC.
pub fn spawn(window: tauri::WebviewWindow, stop: Arc<AtomicBool>, allowed: AllowedOrigin, loaded: Arc<AtomicBool>) -> std::thread::JoinHandle<()> {
    let (tx, rx) = mpsc::channel::<Msg>();
    let (status_window, status_allowed) = (window.clone(), allowed.clone());
    std::thread::spawn(move || {
        let mut pending: Option<Msg> = None;
        while let Some(first) = pending.take().or_else(|| rx.recv().ok()) {
            let (device, batch, rest) = batch_of(first, || rx.try_recv().ok());
            pending = rest;
            if allowed.lock().is_ok_and(|g| g.is_some()) {
                if batch.len() >= 16 { eprintln!("CrateMind midi: forwarded {} messages", batch.len()); }
                let _ = window.eval(script_for(device, &batch));
            } else {
                eprintln!("CrateMind midi: dropped {} messages (page not ready)", batch.len());
            }
        }
    });
    std::thread::spawn(move || {
        let (window, allowed) = (status_window, status_allowed);
        let lister = match input() {
            Ok(i) => i,
            Err(e) => {
                applog::note(&format!("CrateMind midi: unavailable: {e}"));
                return;
            }
        };
        let mut active: Option<Active> = None;
        let mut was_loaded = false;
        let (cb_tx, cb_rx) = mpsc::sync_channel::<(u64, String)>(1);
        let cur_gen = Arc::new(AtomicU64::new(0));
        let (mut link, mut fb, mut tick) = (Link::default(), Feedback::default(), 0u32);
        let (mut last_ports_seen, mut out_seen) = (Vec::<String>::new(), Vec::<String>::new());
        let mut last_connect_error: Option<String> = None;
        while !stop.load(Ordering::Acquire) {
            if let Some((_, Some(out), port)) = &mut active { if let Some(k) = keepalive(port.device, tick) { let _ = out.send(k); } }
            if tick % STATUS_EVERY == 0 {
                if let Some((_, _, port)) = &active {
                    if !lister.ports().iter().any(|p| lister.port_name(p).is_ok_and(|n| n == port.name)) {
                        applog::note(&format!("CrateMind midi: disconnected {}", port.name));
                        active = None;
                    }
                }
                if active.is_none() {
                    // An unmatched port is never opened, so without this line a controller whose name the match misses is invisible.
                    let names = lister.ports().iter().filter_map(|p| lister.port_name(p).ok()).collect();
                    if let Some(line) = ports_seen(&mut last_ports_seen, names) {
                        applog::note(&format!("CrateMind midi: ports seen: {line}"));
                    }
                    match connect(&tx, &mut out_seen) {
                        Ok(Some((conn, out, port))) => {
                            last_connect_error = None;
                            applog::note(&format!("CrateMind midi: connected {}", port.name));
                            let device = port.device;
                            active = Some((conn, out, port));
                            fb.clear();
                            link.restart();
                            let msgs = fb.changed(messages_for(device, &Snapshot::default()));
                            send_all(&mut active, &mut fb, &msgs);
                        }
                        Ok(None) => last_connect_error = None,
                        Err(e) if last_connect_error.as_ref() != Some(&e) => {
                            applog::note(&format!("CrateMind midi: connect failed: {e}"));
                            last_connect_error = Some(e);
                        }
                        Err(_) => {}
                    }
                } else if needs_output(&active) {
                    // The input came up without its output (after a hot-plug the output can be listed a scan later, or another
                    // app held it): retry every scan, so LEDs and screens start without a replug. Only the first error is logged (in connect).
                    let device = device_in(&active);
                    if let Ok(Some(out)) = connect_output(device, &mut out_seen) {
                        applog::note("CrateMind midi: output connected");
                        if let Some((_, slot, _)) = &mut active { *slot = Some(out); }
                        // Nothing reached the controller so far, though the diff remembers the defaults: send them in full.
                        fb.clear(); link.restart();
                        let msgs = fb.changed(messages_for(device, &Snapshot::default())); send_all(&mut active, &mut fb, &msgs);
                    }
                }
                if allowed.lock().is_ok_and(|g| g.is_some()) { let _ = window.eval(status_script_for(active.as_ref().map(|a| a.2.device))); }
                // The connect-time position dump lands before the page loads, so ask again once it has (`on_page_load`).
                let is_loaded = loaded.load(Ordering::Acquire);
                if is_loaded && !was_loaded {
                    if let Some((_, Some(out), port)) = &mut active {
                        let msgs = on_page_load(port.device);
                        if !msgs.is_empty() && msgs.iter().all(|m| out.send(m).is_ok()) {
                            applog::note("CrateMind midi: requested control positions");
                        }
                    }
                }
                was_loaded = is_loaded;
            }
            // Feedback: ready = output connected, authenticated origin set, page loaded (diagnostic() clears the origin but not `loaded`).
            let ready = matches!(&active, Some((_, Some(_), _))) && allowed.lock().is_ok_and(|g| g.is_some()) && loaded.load(Ordering::Acquire);
            let step = link.step(ready, Instant::now());
            let device = device_in(&active);
            if step.reset { let msgs = fb.changed(messages_for(device, &Snapshot::default())); send_all(&mut active, &mut fb, &msgs); }
            cur_gen.store(link.gen, Ordering::Release);
            if let Some(gen) = step.request {
                let (cb_tx, cur_gen) = (cb_tx.clone(), cur_gen.clone());
                // A stale generation must not occupy the single slot and starve the current response.
                let _ = window.eval_with_callback(SNAPSHOT_JS, move |raw| { if gen == cur_gen.load(Ordering::Acquire) && raw.len() <= RAW_MAX { let _ = cb_tx.try_send((gen, raw)); } });
            }
            while let Ok((gen, raw)) = cb_rx.try_recv() {
                if !link.accept(gen) { continue; }
                if let Some(snap) = parse_snapshot(&raw) { let msgs = fb.changed(messages_for(device, &snap)); send_all(&mut active, &mut fb, &msgs); }
            }
            tick = tick.wrapping_add(1);
            std::thread::sleep(TICK);
        }
        shutdown(&mut active, &mut fb);
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_platinum_fx_ports_match() {
        for name in ["Mixtrack Platinum FX", "MixTrack Platinum FX MIDI 1", "Numark Mixtrack Platinum FX", "MIXTRACK PLATINUM FX"] {
            assert!(is_platinum_fx(name), "{name}");
        }
        for name in ["Mixtrack Pro FX", "Mixtrack Pro 3", "Launchkey", "Platinum", ""] {
            assert!(!is_platinum_fx(name), "{name}");
        }
    }

    #[test]
    fn forwards_only_three_byte_channel_messages_up_to_cc() {
        assert_eq!(forwardable(&[0x90, 0, 127]), Some([0x90, 0, 127]));
        assert_eq!(forwardable(&[0x80, 1, 2]), Some([0x80, 1, 2]));
        assert_eq!(forwardable(&[0xB0, 6, 1]), Some([0xB0, 6, 1]));
        assert_eq!(forwardable(&[0xBF, 6, 1]), Some([0xBF, 6, 1]));
        assert_eq!(forwardable(&[0xC0, 1, 2]), None);
        assert_eq!(forwardable(&[0xE0, 1, 2]), None);
        assert_eq!(forwardable(&[0x7F, 1, 2]), None);
        assert_eq!(forwardable(&[0xF0, 1, 0xF7]), None);
        assert_eq!(forwardable(&[0xF8]), None);
        assert_eq!(forwardable(&[0x90, 1]), None);
        assert_eq!(forwardable(&[0x90, 1, 2, 3]), None);
        assert_eq!(forwardable(&[]), None);
    }

    #[test]
    fn status_script_carries_bool_only() {
        assert_eq!(status_script(true), "window.dispatchEvent(new CustomEvent(\"cratemind:midi-status\",{detail:{connected:true}}))");
        assert_eq!(status_script(false), "window.dispatchEvent(new CustomEvent(\"cratemind:midi-status\",{detail:{connected:false}}))");
    }

    #[test]
    fn script_is_numbers_only_event() {
        assert_eq!(
            script(&[[144, 0, 127], [176, 6, 1]]),
            "window.dispatchEvent(new CustomEvent(\"cratemind:midi\",{detail:[[144,0,127],[176,6,1]]}))"
        );
    }

    #[test]
    fn plan_table_messages_are_exact() {
        assert_eq!(sysex(1, 0x01, bpm_nibbles(12800)), [0xF0, 0, 0x20, 0x7F, 1, 1, 0, 0, 3, 2, 0, 0, 0xF7]);
        assert_eq!(sysex(1, 0x02, nibbles(0, 2)), [0xF0, 0, 0x20, 0x7F, 1, 2, 8, 0, 0, 0, 0, 0, 0xF7]);
        assert_eq!(sysex(1, 0x04, nibbles(330_000, 0)), [0xF0, 0, 0x20, 0x7F, 1, 4, 8, 0, 0, 5, 0, 9, 1, 0, 0xF7]);
        assert_eq!(sysex(1, 0x03, nibbles(1 - 1, 0)), [0xF0, 0, 0x20, 0x7F, 1, 3, 8, 0, 0, 0, 0, 0, 0, 0, 0xF7]);
    }

    fn loaded() -> Deck { Deck { playing: true, bpm_x100: 12800, pos_ms: 330_000, dur_ms: 660_000, pads: [true, false, false, false, false, false, false, true], level: 0.5, bar_phase: 0.5, pitch_x10000: 0, keylock: false, cue_set: false, range_pct: 8, sync_flash: false, loop_on: false, bank: 0, note_flash: 0 } }

    #[test]
    fn deck_messages_cover_leds_screens_ring_and_vu() {
        let m = deck_messages(1, Some(&loaded()), false);
        for want in [
            vec![0x91, 0x00, 0x7F], vec![0x91, 0x01, 0x01], vec![0x91, 0x02, 0x01], // play, cue, sync
            vec![0x95, 0x00, 0x7F], vec![0x95, 0x0D, 0x01], vec![0x95, 0x07, 0x01], vec![0x95, 0x0B, 0x01], vec![0x95, 0x0F, 0x01], vec![0x95, 0x02, 0x01], // pad modes
            vec![0x95, 0x14, 0x7F], vec![0x95, 0x15, 0x01], vec![0x95, 0x1B, 0x7F],
            vec![0xB1, 0x3F, 26], vec![0xB1, 0x1F, 45], vec![0xB1, 0x06, 90],
            sysex(2, 0x01, vec![0, 0, 3, 2, 0, 0]),
            sysex(2, 0x04, vec![8, 0, 0, 5, 0, 9, 1, 0]),
        ] { assert!(m.contains(&want), "missing {want:02X?}"); }
        assert_eq!(m.len(), 4 + 1 + 3 + 5 + 3 + 8 + 4 + 3);
        assert!(m.contains(&sysex(2, 0x03, nibbles(659_999, 0))));
        assert_eq!(nibbles(659_999, 0), [8, 0, 0, 0xA, 0x1, 0x2, 0x1, 0xF]);
    }

    #[test]
    fn tag_route_dims_pads_and_unloaded_dims_everything() {
        let m = deck_messages(0, Some(&loaded()), true);
        assert!((0..8u8).all(|i| m.contains(&vec![0x94, 0x14 + i, 0x01])));
        let u = deck_messages(0, None, false);
        assert!(u.contains(&vec![0x90, 0x00, 0x01]) && u.contains(&vec![0x94, 0x00, 0x01]) && u.contains(&vec![0xB0, 0x1F, 0]) && u.contains(&vec![0xB0, 0x3F, 0]) && u.contains(&vec![0xB0, 0x06, 0]));
        assert!(u.contains(&sysex(1, 0x01, vec![0; 6])) && u.contains(&sysex(1, 0x04, vec![8, 0, 0, 0, 0, 0, 0, 0])));
    }

    #[test]
    fn off_messages_turn_every_led_off_and_zero_ring_vu_spinner() {
        let m = off_messages();
        assert_eq!(m.len(), snapshot_messages(&Snapshot::default()).len());
        let leds: Vec<_> = m.iter().filter(|m| matches!(m[0] & 0xF0, 0x90 | 0x94)).collect();
        assert_eq!(leds.len(), 2 * (3 + 2 + 1 + 1 + 5 + 3 + 8)); // + loop, FX note buttons, key-lock and range on 0x9n
        assert!(leds.iter().all(|m| m[2] == 0x00));
        assert!(m.contains(&vec![0x80, 0x0D, 0]) && m.contains(&vec![0x91, 0x0D, 0]) && m.contains(&vec![0x91, 0x0E, 0]));
        assert!(m.contains(&vec![0xB0, 0x3F, 0]) && m.contains(&vec![0xB1, 0x3F, 0]) && m.contains(&vec![0xB0, 0x1F, 0]) && m.contains(&vec![0xB1, 0x06, 0]));
        assert!(m.contains(&sysex(1, 0x01, vec![0; 6])) && m.contains(&sysex(2, 0x04, vec![8, 0, 0, 0, 0, 0, 0, 0])));
    }

    #[test]
    fn ring_and_vu_ranges() {
        assert_eq!(ring(5, 0), 0);
        assert_eq!(ring(0, 100), 0);
        assert_eq!(ring(50, 100), 26);
        assert_eq!(ring(200, 100), 52);
        assert_eq!(vu(0.0), 0);
        assert_eq!(vu(1.0), 90);
        assert_eq!(vu(7.0), 90);
    }

    #[test]
    fn spinner_range() {
        assert_eq!((spinner(0.0), spinner(0.5), spinner(0.999), spinner(-1.0)), (64, 90, 115, 0));
        assert_eq!(spinner(1.0), 115);
    }

    fn wrap(json: &str) -> String { serde_json::to_string(json).unwrap() }
    const DECK: &str = r#"{"playing":true,"bpm":128.004,"positionMs":1000.4,"durationMs":5000,"pads":[true,false,false,false,false,false,false,false],"level":0.25,"barPhase":0.5,"rate":1.08,"keylock":true,"cueSet":true,"rangePct":16,"syncFlash":false,"loop":true,"bank":1,"noteFlash":2}"#;

    #[test]
    fn parses_double_encoded_snapshot_and_clamps() {
        let snap = parse_snapshot(&wrap(&format!(r#"{{"tagRoute":true,"A":{DECK},"B":null}}"#))).unwrap();
        assert!(snap.tag_route && snap.decks[1].is_none());
        let a = snap.decks[0].clone().unwrap();
        assert_eq!((a.bpm_x100, a.pos_ms, a.dur_ms, a.level), (13824, 1000, 5000, 0.25));
        let wild = r#"{"tagRoute":false,"A":{"playing":false,"bpm":5000,"positionMs":-3,"durationMs":1e12,"pads":[false,false,false,false,false,false,false,false],"level":9,"barPhase":3,"rate":9,"keylock":false,"cueSet":false,"rangePct":9999,"syncFlash":false,"loop":false,"bank":9,"noteFlash":-4},"B":null}"#;
        let a = parse_snapshot(&wrap(wild)).unwrap().decks[0].clone().unwrap();
        assert_eq!((a.bpm_x100, a.pos_ms, a.dur_ms, a.level), (99_900, 0, 86_400_000, 1.0));
        assert_eq!(a.bar_phase, 1.0);
    }

    #[test]
    fn rate_drives_bpm_pitch_and_keylock() {
        let a = parse_snapshot(&wrap(&format!(r#"{{"tagRoute":false,"A":{DECK},"B":null}}"#))).unwrap().decks[0].clone().unwrap();
        assert_eq!((a.bpm_x100, a.pitch_x10000, a.keylock), (13824, 800, true)); // 128.004 * 1.08 = 138.24
        let rate = |r: &str| parse_snapshot(&wrap(&format!(r#"{{"tagRoute":false,"A":{},"B":null}}"#, DECK.replace("1.08", r)))).unwrap().decks[0].clone().unwrap();
        assert_eq!((rate("9").pitch_x10000, rate("0.1").pitch_x10000, rate("0.92").pitch_x10000), (5000, -5000, -800));
        assert_eq!(rate("0.92").bpm_x100, 11776);
        let raw = |rate: f64| deck(RawDeck { playing: false, bpm: 100.0, position_ms: 0.0, duration_ms: 0.0, pads: [false; 8], level: 0.0, bar_phase: 0.0, rate, keylock: false, cue_set: false, range_pct: 8.0, sync_flash: false, loop_on: false, bank: 0.0, note_flash: 0.0 });
        assert_eq!((raw(f64::NAN).pitch_x10000, raw(f64::INFINITY).bpm_x100), (0, 10_000));
        assert_eq!(Deck::default().pitch_x10000, 0);
    }

    #[test]
    fn pitch_screen_bytes_are_exact() {
        let pitch = |p: i32| deck_messages(0, Some(&Deck { pitch_x10000: p, ..loaded() }), false).into_iter().find(|m| m[0] == 0xF0 && m[5] == 0x02).unwrap();
        assert_eq!(pitch(800), [0xF0, 0, 0x20, 0x7F, 1, 2, 0x08, 0, 0, 3, 2, 0, 0xF7]);
        assert_eq!(pitch(-800), [0xF0, 0, 0x20, 0x7F, 1, 2, 0x07, 0x0F, 0x0F, 0x0C, 0x0E, 0, 0xF7]);
        assert_eq!(pitch(0), [0xF0, 0, 0x20, 0x7F, 1, 2, 8, 0, 0, 0, 0, 0, 0xF7]);
        assert_eq!(deck_messages(1, None, false).into_iter().find(|m| m[0] == 0xF0 && m[5] == 0x02).unwrap(), sysex(2, 0x02, vec![8, 0, 0, 0, 0, 0]));
    }

    #[test]
    fn keylock_led_range_and_distinct_diff_keys() {
        let kl = |on: bool, ch: u8| deck_messages(ch, Some(&Deck { keylock: on, ..loaded() }), false);
        let (on, off) = (kl(true, 1), kl(false, 1));
        assert!(on.contains(&vec![0x81, 0x0D, 0x7F]) && on.contains(&vec![0x91, 0x0D, 0x7F]));
        assert!(off.contains(&vec![0x81, 0x0D, 0x00]) && off.contains(&vec![0x91, 0x0D, 0x00]));
        assert!(on.contains(&vec![0x91, 0x0E, 8]) && deck_messages(0, None, false).contains(&vec![0x90, 0x0E, 8]));
        assert!(deck_messages(0, None, false).contains(&vec![0x80, 0x0D, 0x00]));
        // Both statuses are separate diff entries: toggling key lock resends exactly both.
        let mut fb = Feedback::default();
        fb.changed(off);
        assert_eq!(fb.changed(on), vec![vec![0x81, 0x0D, 0x7F], vec![0x91, 0x0D, 0x7F]]);
    }

    #[test]
    fn cue_led_sync_flash_and_range_percent_outputs() {
        let msgs = |d: Deck, ch: u8| deck_messages(ch, Some(&d), false);
        let on = msgs(Deck { cue_set: true, sync_flash: true, range_pct: 50, ..loaded() }, 1);
        assert!(on.contains(&vec![0x91, 0x01, 0x7F]) && on.contains(&vec![0x91, 0x02, 0x7F]) && on.contains(&vec![0x91, 0x0E, 50]));
        let off = msgs(loaded(), 0);
        assert!(off.contains(&vec![0x90, 0x01, 0x01]) && off.contains(&vec![0x90, 0x02, 0x01]) && off.contains(&vec![0x90, 0x0E, 8]));
        // Unloaded decks show the default range and dim Cue/Sync, whatever the defaults of the struct are.
        let none = deck_messages(0, None, false);
        assert!(none.contains(&vec![0x90, 0x0E, 8]) && none.contains(&vec![0x90, 0x01, 0x01]) && none.contains(&vec![0x90, 0x02, 0x01]));
        // The diff key is per control: only the changed LED goes out.
        let mut fb = Feedback::default();
        fb.changed(off);
        assert_eq!(fb.changed(msgs(Deck { sync_flash: true, ..loaded() }, 0)), vec![vec![0x90, 0x02, 0x7F]]);
        assert_eq!(fb.changed(msgs(Deck { range_pct: 16, ..loaded() }, 0)), vec![vec![0x90, 0x02, 0x01], vec![0x90, 0x0E, 16]]);
    }

    #[test]
    fn loop_led_pad_mode_leds_and_note_buttons() {
        let msgs = |d: Deck, ch: u8| deck_messages(ch, Some(&d), false);
        // Cue bank: Cue mode lit, Auto Loop and Sampler dim; loop LED follows the flag.
        let cue = msgs(Deck { loop_on: true, ..loaded() }, 1);
        assert!(cue.contains(&vec![0x95, 0x40, 0x7F]) && cue.contains(&vec![0x95, 0x00, 0x7F]) && cue.contains(&vec![0x95, 0x0D, 0x01]) && cue.contains(&vec![0x95, 0x0B, 0x01]));
        assert!(msgs(loaded(), 1).contains(&vec![0x95, 0x40, 0x01]));
        // Tag bank lights Auto Loop (0D), status bank lights Sampler (0B); Cue dims; the Shift variants never light.
        let tag = msgs(Deck { bank: 1, ..loaded() }, 0);
        assert!(tag.contains(&vec![0x94, 0x0D, 0x7F]) && tag.contains(&vec![0x94, 0x00, 0x01]) && tag.contains(&vec![0x94, 0x0B, 0x01]));
        let status = msgs(Deck { bank: 2, ..loaded() }, 0);
        assert!(status.contains(&vec![0x94, 0x0B, 0x7F]) && status.contains(&vec![0x94, 0x0D, 0x01]) && status.contains(&vec![0x94, 0x00, 0x01]));
        for m in [&tag, &status] { assert!([0x07, 0x0F, 0x02].iter().all(|c| m.contains(&vec![0x94, *c, 0x01]))); }
        // Jump bank lights Fader Cuts (07) at Mixxx's 0x09 and nothing else; its pads light from `pads` like the cue pads.
        let jump = msgs(Deck { bank: 3, pads: [false, false, true, true, true, true, false, false], ..loaded() }, 1);
        assert!(jump.contains(&vec![0x95, 0x07, 0x09]) && [0x00, 0x0D, 0x0B, 0x0F, 0x02].iter().all(|c| jump.contains(&vec![0x95, *c, 0x01])));
        assert!(jump.contains(&vec![0x95, 0x14, 0x01]) && jump.contains(&vec![0x95, 0x16, 0x7F]) && jump.contains(&vec![0x95, 0x19, 0x7F]) && jump.contains(&vec![0x95, 0x1B, 0x01]));
        assert!(deck_messages(1, Some(&Deck { bank: 3, ..loaded() }), true).contains(&vec![0x95, 0x16, 0x01]), "/tag keeps the pads dim");
        let mut fb = Feedback::default();
        fb.changed(msgs(loaded(), 0));
        assert_eq!(fb.changed(msgs(Deck { bank: 3, ..loaded() }, 0)), vec![vec![0x94, 0x00, 0x01], vec![0x94, 0x07, 0x09]]);
        // An unloaded deck shows no mode, whatever the defaults are.
        let none = deck_messages(0, None, false);
        assert!([0x00, 0x0D, 0x0B, 0x40].iter().all(|c| none.contains(&vec![0x94, *c, 0x01])));
        // FX buttons: unit 1 = 98 00-02, unit 2 = 99 03-05; only the pressed one lights.
        let fx = |ch: u8, flash: u8| msgs(Deck { note_flash: flash, ..loaded() }, ch);
        let a = fx(0, 2);
        assert!(a.contains(&vec![0x98, 0x00, 0x01]) && a.contains(&vec![0x98, 0x01, 0x7F]) && a.contains(&vec![0x98, 0x02, 0x01]));
        let b = fx(1, 3);
        assert!(b.contains(&vec![0x99, 0x03, 0x01]) && b.contains(&vec![0x99, 0x04, 0x01]) && b.contains(&vec![0x99, 0x05, 0x7F]));
        assert!(deck_messages(1, None, false).contains(&vec![0x99, 0x03, 0x01]));
        // Per-control diff keys: a flash resends only its own button.
        let mut fb = Feedback::default();
        fb.changed(fx(0, 0));
        assert_eq!(fb.changed(fx(0, 1)), vec![vec![0x98, 0x00, 0x7F]]);
        assert_eq!(fb.changed(fx(0, 3)), vec![vec![0x98, 0x00, 0x01], vec![0x98, 0x02, 0x7F]]);
    }

    #[test]
    fn loop_bank_and_note_flash_fields_parse_clamp_and_are_required() {
        let parse = |deck: &str| parse_snapshot(&wrap(&format!(r#"{{"tagRoute":false,"A":{deck},"B":null}}"#, deck = deck)));
        let a = parse(DECK).unwrap().decks[0].clone().unwrap();
        assert_eq!((a.loop_on, a.bank, a.note_flash), (true, 1, 2));
        let bank = |v: &str| parse(&DECK.replace(r#""bank":1"#, &format!(r#""bank":{v}"#))).unwrap().decks[0].clone().unwrap().bank;
        assert_eq!((bank("0"), bank("2"), bank("3"), bank("7"), bank("-3"), bank("1.4")), (0, 2, 3, 3, 0, 1));
        let flash = |v: &str| parse(&DECK.replace(r#""noteFlash":2"#, &format!(r#""noteFlash":{v}"#))).unwrap().decks[0].clone().unwrap().note_flash;
        assert_eq!((flash("0"), flash("3"), flash("9")), (0, 3, 3));
        assert!(parse(&DECK.replace(r#""loop":true"#, r#""loop":1"#)).is_none(), "non-bool loop");
        assert!(parse(&DECK.replace(r#""bank":1"#, r#""bank":"1""#)).is_none(), "non-number bank");
    }

    #[test]
    fn new_snapshot_fields_parse_clamp_and_are_required() {
        let parse = |deck: &str| parse_snapshot(&wrap(&format!(r#"{{"tagRoute":false,"A":{deck},"B":null}}"#, deck = deck)));
        let a = parse(DECK).unwrap().decks[0].clone().unwrap();
        assert_eq!((a.cue_set, a.range_pct, a.sync_flash), (true, 16, false));
        let flash = parse(&DECK.replace(r#""syncFlash":false"#, r#""syncFlash":true"#)).unwrap().decks[0].clone().unwrap();
        assert!(flash.sync_flash);
        let pct = |v: &str| parse(&DECK.replace(r#""rangePct":16"#, &format!(r#""rangePct":{v}"#))).unwrap().decks[0].clone().unwrap().range_pct;
        assert_eq!((pct("0"), pct("8"), pct("16.4"), pct("50"), pct("1e9")), (1, 8, 16, 50, 100));
        for field in [r#","cueSet":true"#, r#","rangePct":16"#, r#","syncFlash":false"#, r#","loop":true"#, r#","bank":1"#, r#","noteFlash":2"#] {
            assert!(parse(&DECK.replace(field, "")).is_none(), "missing {field}");
        }
        assert!(parse(&DECK.replace(r#""cueSet":true"#, r#""cueSet":1"#)).is_none(), "non-bool cueSet");
        assert!(parse(&DECK.replace(r#""rangePct":16"#, r#""rangePct":"16""#)).is_none(), "non-number rangePct");
        assert!(parse(&DECK.replace(r#""syncFlash":false"#, r#""syncFlash":false,"extra":false"#)).is_none(), "unknown field");
    }

    #[test]
    fn empty_and_null_are_unloaded_and_garbage_is_skipped() {
        for raw in [r#""""#, r#""null""#, "null"] { assert_eq!(parse_snapshot(raw), Some(Snapshot::default()), "{raw}"); }
        let ok = format!(r#"{{"tagRoute":false,"A":{DECK},"B":null}}"#);
        assert!(parse_snapshot(&ok).is_none(), "raw JSON (single-encoded) rejected");
        assert!(parse_snapshot(&wrap(&format!(r#"{{"tagRoute":false,"A":{DECK},"B":null,"x":1}}"#))).is_none(), "unknown key");
        assert!(parse_snapshot(&wrap(&format!(r#"{{"tagRoute":false,"A":{},"B":null}}"#, DECK.replace(r#","rate":1.08"#, "")))).is_none(), "missing rate");
        assert!(parse_snapshot(&wrap(&format!(r#"{{"tagRoute":false,"A":{},"B":null}}"#, DECK.replace(r#","keylock":true"#, "")))).is_none(), "missing keylock");
        assert!(parse_snapshot(&wrap(&format!(r#"{{"tagRoute":false,"A":{},"B":null}}"#, DECK.replace(r#""keylock":true"#, r#""keylock":true,"extra":1"#)))).is_none(), "unknown deck key");
        assert!(parse_snapshot(&wrap(&format!(r#"{{"tagRoute":false,"A":{},"B":null}}"#, DECK.replace("128.004", "\"128\"")))).is_none(), "non-number");
        assert!(parse_snapshot(&wrap(&DECK.replace("true", "1"))).is_none());
        assert!(parse_snapshot(&wrap(&"x".repeat(JSON_MAX + 1))).is_none(), "inner cap");
        assert!(parse_snapshot(&" ".repeat(RAW_MAX + 1)).is_none(), "raw cap");
        assert!(parse_snapshot("not json").is_none());
    }

    #[test]
    fn diff_sends_only_changes_and_always_sends_vu_zero() {
        let mut fb = Feedback::default();
        let mut snap = Snapshot { tag_route: false, decks: [Some(loaded()), None] };
        assert_eq!(fb.changed(snapshot_messages(&snap)).len(), snapshot_messages(&snap).len());
        assert!(fb.changed(snapshot_messages(&snap)).is_empty());
        // VU 45 -> 46 skipped; 45 -> 47 sent; then drop to level 0 sent.
        snap.decks[0].as_mut().unwrap().level = 46.0 / 90.0;
        assert!(fb.changed(snapshot_messages(&snap)).is_empty());
        snap.decks[0].as_mut().unwrap().level = 47.0 / 90.0;
        assert_eq!(fb.changed(snapshot_messages(&snap)), vec![vec![0xB0, 0x1F, 47]]);
        snap.decks[0].as_mut().unwrap().level = 1.0 / 90.0;
        assert_eq!(fb.changed(snapshot_messages(&snap)), vec![vec![0xB0, 0x1F, 1]]);
        snap.decks[0].as_mut().unwrap().level = 0.0;
        assert_eq!(fb.changed(snapshot_messages(&snap)), vec![vec![0xB0, 0x1F, 0]]);
        snap.decks[0].as_mut().unwrap().playing = false;
        assert_eq!(fb.changed(snapshot_messages(&snap)), vec![vec![0x90, 0x00, 0x01]]);
        fb.clear();
        assert_eq!(fb.changed(snapshot_messages(&snap)).len(), snapshot_messages(&snap).len());
    }

    #[test]
    fn late_callbacks_from_old_generations_are_discarded() {
        let (mut link, t0) = (Link::default(), Instant::now());
        assert_eq!(link.step(false, t0), Step { reset: false, request: None });
        let first = link.step(true, t0);
        assert_eq!(first, Step { reset: true, request: Some(link.gen) });
        let g1 = link.gen;
        assert_eq!(link.step(true, t0 + Duration::from_millis(100)), Step { reset: false, request: None }); // one in flight
        // Stale: reset, new generation, new request; the old callback is dropped.
        let stale = link.step(true, t0 + Duration::from_millis(600));
        assert!(stale.reset && stale.request == Some(link.gen) && link.gen != g1);
        assert!(!link.accept(g1));
        let g2 = link.gen;
        assert!(link.accept(g2) && !link.accept(g2));
    }

    #[test]
    fn losing_readiness_resets_exactly_once() {
        let (mut link, t0) = (Link::default(), Instant::now());
        link.step(true, t0);
        let g = link.gen;
        assert_eq!(link.step(false, t0), Step { reset: true, request: None });
        assert_eq!(link.step(false, t0), Step { reset: false, request: None });
        assert!(!link.accept(g), "callback after readiness loss is discarded");
        let back = link.step(true, t0);
        assert!(back.reset && back.request.is_some());
    }

    #[test]
    fn only_an_input_without_its_output_retries_the_output() {
        assert!(needs_output(&Some(((), None::<()>, "Mixtrack Platinum FX"))));
        assert!(!needs_output(&Some(((), Some(()), "Mixtrack Platinum FX"))));
        assert!(!needs_output::<(), (), &str>(&None));
    }

    #[test]
    fn a_late_output_gets_every_default_message_after_clear() {
        let defaults = snapshot_messages(&Snapshot::default());
        let mut fb = Feedback::default();
        // The connect without an output already ran the defaults through the diff, so they count as sent.
        assert_eq!(fb.changed(defaults.clone()), defaults);
        assert!(fb.changed(defaults.clone()).is_empty());
        fb.clear();
        assert_eq!(fb.changed(defaults.clone()), defaults);
    }

    #[test]
    fn only_ddj_flx4_ports_match() {
        for name in ["DDJ-FLX4", "DDJ-FLX4 MIDI 1", "MIDIIN2 (DDJ-FLX4)", "Pioneer DDJ-FLX4", "ddj flx4", "DDJ_FLX4", "FLX4"] {
            assert!(is_flx4(name), "{name}");
            assert_eq!(device_of(name), Some(Device::Flx4), "{name}");
        }
        for name in ["DDJ-FLX6", "DDJ-FLX10", "DDJ-FLX2", "DDJ-400", "DDJ-REV1", "Mixtrack Platinum FX", "Mixtrack Pro FX", ""] {
            assert!(!is_flx4(name), "{name}");
        }
        for name in ["Mixtrack Platinum FX", "MixTrack Platinum FX MIDI 1", "Numark Mixtrack Platinum FX", "MIXTRACK PLATINUM FX"] {
            assert_eq!(device_of(name), Some(Device::PlatinumFx), "{name}");
        }
        assert_eq!((device_of("DDJ-FLX6"), device_of("Launchkey"), device_of("")), (None, None, None));
        // The port-name log: once per change, an empty list stored but not logged.
        let mut seen = Vec::new();
        assert_eq!(ports_seen(&mut seen, vec![]), None);
        assert_eq!(ports_seen(&mut seen, vec!["IAC".into(), "DDJ-FLX4".into()]), Some("IAC, DDJ-FLX4".into()));
        assert_eq!(ports_seen(&mut seen, vec!["IAC".into(), "DDJ-FLX4".into()]), None);
        assert_eq!(ports_seen(&mut seen, vec![]), None);
        assert!(seen.is_empty());
        assert_eq!(ports_seen(&mut seen, vec!["IAC".into()]), Some("IAC".into()));
    }

    #[test]
    fn the_mixtrack_path_is_byte_for_byte_today() {
        for snap in [Snapshot::default(), Snapshot { tag_route: false, decks: [Some(loaded()), None] }, Snapshot { tag_route: true, decks: [Some(loaded()), Some(Deck { bank: 2, ..loaded() })] }] {
            assert_eq!(messages_for(Device::PlatinumFx, &snap), snapshot_messages(&snap));
        }
        assert_eq!(off_for(Device::PlatinumFx), off_messages());
        let batch = [[0x90, 0x00, 0x7F], [0xB0, 0x06, 0x41]];
        assert_eq!(script_for(Device::PlatinumFx, &batch), script(&batch));
        assert_eq!(status_script_for(Some(Device::PlatinumFx)), status_script(true));
        assert_eq!(status_script_for(None), status_script(false));
        assert!((0..100).all(|t| keepalive(Device::PlatinumFx, t).is_none()));
        assert_eq!(hello(Device::PlatinumFx), vec![SYSEX_EXIT_DEMO.to_vec(), SYSEX_STATUS.to_vec()]);
        assert_eq!(hello(Device::PlatinumFx), vec![vec![0xF0, 0x7E, 0x00, 0x06, 0x01, 0xF7], vec![0xF0, 0x00, 0x20, 0x7F, 0x03, 0x01, 0xF7]]);
        assert_eq!(on_page_load(Device::PlatinumFx), vec![vec![0xF0, 0x00, 0x20, 0x7F, 0x03, 0x01, 0xF7]]);
        assert_eq!(goodbye(Device::PlatinumFx), vec![vec![0xF0, 0x00, 0x20, 0x7F, 0x02, 0xF7]]);
    }

    #[test]
    fn flx4_events_name_their_device() {
        assert_eq!(script_for(Device::Flx4, &[[0x90, 0x0B, 0x7F]]), "window.dispatchEvent(new CustomEvent(\"cratemind:midi-flx4\",{detail:[[144,11,127]]}))");
        assert_eq!(status_script_for(Some(Device::Flx4)), "window.dispatchEvent(new CustomEvent(\"cratemind:midi-status\",{detail:{connected:true,device:\"ddj-flx4\"}}))");
        // The forwarder never mixes devices in one batch and never drops the message that ends a batch.
        let mut queue = vec![(Device::PlatinumFx, [0x90, 1, 2]), (Device::Flx4, [0x90, 0x0B, 0x7F]), (Device::Flx4, [0x90, 0x0C, 0x7F])].into_iter();
        let (device, batch, rest) = batch_of((Device::PlatinumFx, [0x90, 0, 1]), || queue.next());
        assert_eq!((device, batch, rest), (Device::PlatinumFx, vec![[0x90, 0, 1], [0x90, 1, 2]], Some((Device::Flx4, [0x90, 0x0B, 0x7F]))));
        let (device, batch, rest) = batch_of(rest.unwrap(), || queue.next());
        assert_eq!((device, batch, rest), (Device::Flx4, vec![[0x90, 0x0B, 0x7F], [0x90, 0x0C, 0x7F]], None));
        let mut many = std::iter::repeat_n((Device::Flx4, [0xB0, 0x21, 0x41]), BATCH_MAX + 5);
        assert_eq!(batch_of((Device::Flx4, [0xB0, 0x21, 0x41]), || many.next()).1.len(), BATCH_MAX);
    }

    #[test]
    fn flx4_keepalive_every_200_ms() {
        for t in 0..100 { assert_eq!(keepalive(Device::Flx4, t), (t % 4 == 0).then_some(&FLX4_KEEPALIVE[..]), "{t}"); }
        assert_eq!(KEEPALIVE_EVERY * TICK.as_millis() as u32, 200);
        assert_eq!(FLX4_KEEPALIVE, [0xF0, 0x00, 0x40, 0x05, 0x00, 0x00, 0x04, 0x05, 0x00, 0x50, 0x02, 0xF7]);
    }

    fn flx4_snapshots() -> Vec<Snapshot> {
        let mut snaps = vec![Snapshot::default()];
        for bank in 0..4 { for tag_route in [false, true] { snaps.push(Snapshot { tag_route, decks: [Some(Deck { bank, ..loaded() }), Some(Deck { bank, cue_set: true, sync_flash: true, loop_on: true, playing: false, level: 1.0, ..loaded() })] }); } }
        snaps
    }

    #[test]
    fn flx4_never_gets_mixtrack_sysex() {
        assert_eq!(hello(Device::Flx4), vec![vec![0xF0, 0x00, 0x40, 0x05, 0x00, 0x00, 0x04, 0x05, 0x00, 0x50, 0x02, 0xF7]]);
        assert_eq!(on_page_load(Device::Flx4), Vec::<Vec<u8>>::new());
        assert_eq!(goodbye(Device::Flx4), Vec::<Vec<u8>>::new());
        let mixtrack_sysex = |m: &Vec<u8>| m.starts_with(&[0xF0, 0x00, 0x20, 0x7F]) || m.starts_with(&[0xF0, 0x7E]);
        let mut all = hello(Device::Flx4);
        all.extend(on_page_load(Device::Flx4));
        all.extend(goodbye(Device::Flx4));
        all.extend(off_for(Device::Flx4));
        for snap in flx4_snapshots() { all.extend(messages_for(Device::Flx4, &snap)); }
        assert!(all.iter().all(|m| !mixtrack_sysex(m)));
        assert!(all.iter().filter(|m| m[0] != 0xF0).all(|m| m.len() == 3));
        // Off: every light 00 and both meters 00.
        let off = off_for(Device::Flx4);
        assert_eq!(off.len(), 2 * 142);
        assert!(off.iter().all(|m| m[2] == 0x00));
        assert!(off.contains(&vec![0xB0, 0x02, 0x00]) && off.contains(&vec![0xB1, 0x02, 0x00]));
    }

    #[test]
    fn flx4_deck_messages_cover_transport_loop_modes_pads_and_vu() {
        let d = Deck { cue_set: true, loop_on: true, sync_flash: false, ..loaded() }; // playing, pads 1 and 8, level 0.5, cue bank
        let m = flx4_deck_messages(1, Some(&d), false);
        assert_eq!(m.len(), 142);
        let mut want: Vec<Vec<u8>> = [0x99, 0x9A].iter().flat_map(|&s| (4..8u8).flat_map(move |b| (0..8u8).map(move |i| vec![s, b * 0x10 + i, 0x00]))).collect();
        want.extend([vec![0x91, 0x0B, 0x7F], vec![0x91, 0x0C, 0x7F], vec![0x91, 0x58, 0x00], vec![0x91, 0x10, 0x7F], vec![0x91, 0x11, 0x7F]]);
        want.extend([vec![0x91, 0x1B, 0x7F], vec![0x91, 0x1E, 0x00], vec![0x91, 0x22, 0x00], vec![0x91, 0x20, 0x00]]);
        want.extend([vec![0x91, 0x69, 0x00], vec![0x91, 0x6B, 0x00], vec![0x91, 0x6F, 0x00], vec![0x91, 0x6D, 0x00]]);
        for s in [0x99, 0x9A] { for b in 0..4u8 { for i in 0..8u8 { want.push(vec![s, b * 0x10 + i, if i == 0 || i == 7 { 0x7F } else { 0x00 }]); } } }
        want.push(vec![0xB1, 0x02, 0x26]); // level 0.5: 64 of 127, the first segment (0x26-0x40)
        assert_eq!(m, want);
        // Bank 2 (status) lights SAMPLER only; its SHIFT note and the other six stay dark.
        let s = flx4_deck_messages(1, Some(&Deck { bank: 2, ..loaded() }), false);
        assert!(s.contains(&vec![0x91, 0x22, 0x7F]) && s.contains(&vec![0x91, 0x6F, 0x00]));
        for n in [0x1B, 0x1E, 0x20, 0x69, 0x6B, 0x6D] { assert!(s.contains(&vec![0x91, n, 0x00]), "{n:02X}"); }
        // Each bank lights its own button: cue 1B, tag 1E, status 22, jump 20; deck A on 90.
        for (bank, note) in [(0, 0x1B), (1, 0x1E), (2, 0x22), (3, 0x20)] {
            let a = flx4_deck_messages(0, Some(&Deck { bank, ..loaded() }), false);
            assert_eq!(a.iter().filter(|m| m[0] == 0x90 && m[2] == 0x7F && FLX4_MODE_NOTES.contains(&m[1])).map(|m| m[1]).collect::<Vec<_>>(), vec![note]);
        }
        // Unloaded: every light dark, no mode lit.
        assert!(flx4_deck_messages(0, None, false).iter().all(|m| m[2] == 0x00));
        // Only changes go out: a play press resends its own light.
        let mut fb = Feedback::default();
        fb.changed(flx4_deck_messages(0, Some(&loaded()), false));
        assert_eq!(fb.changed(flx4_deck_messages(0, Some(&Deck { playing: false, ..loaded() }), false)), vec![vec![0x90, 0x0B, 0x00]]);
    }

    #[test]
    fn flx4_pads_follow_the_bank_on_both_layers_and_go_dark_on_tag_and_unloaded() {
        let pads = [true, false, true, false, false, false, false, true];
        // The eight values of one layer at bases 00-30 (all four equal), and bases 40-70 dark and first.
        let layer = |m: &[Vec<u8>], status: u8| -> [bool; 8] {
            let at = |base: u8| -> Vec<u8> { (0..8u8).map(|i| m.iter().find(|x| x[0] == status && x[1] == base + i).expect("pad light")[2]).collect() };
            let first = at(0x00);
            for base in [0x10, 0x20, 0x30] { assert_eq!(at(base), first, "{status:02X} base {base:02X}"); }
            for base in [0x40, 0x50, 0x60, 0x70] { assert!(at(base).iter().all(|v| *v == 0x00), "{status:02X} base {base:02X}"); }
            std::array::from_fn(|i| first[i] == 0x7F)
        };
        for ch in 0..2u8 {
            let [plain, shift] = FLX4_PAD_STATUS[usize::from(ch)];
            let msgs = |bank: u8, tag_route: bool| flx4_deck_messages(ch, Some(&Deck { bank, pads, ..loaded() }), tag_route);
            for bank in [0, 3] { let m = msgs(bank, false); assert_eq!((layer(&m, plain), layer(&m, shift)), (pads, pads), "bank {bank}"); }
            let tag = msgs(1, false);
            assert_eq!((layer(&tag, plain), layer(&tag, shift)), ([true; 8], [true; 8]));
            let status = msgs(2, false);
            assert_eq!((layer(&status, plain), layer(&status, shift)), ([true, true, true, true, true, true, true, false], [true, true, true, true, true, true, false, false]));
            for bank in 0..4 { let m = msgs(bank, true); assert_eq!((layer(&m, plain), layer(&m, shift)), ([false; 8], [false; 8]), "/tag bank {bank}"); }
            let none = flx4_deck_messages(ch, None, false);
            assert_eq!((layer(&none, plain), layer(&none, shift)), ([false; 8], [false; 8]));
            for bank in 0..4 {
                let m = msgs(bank, false);
                assert_eq!(m.len(), 142);
                assert!(m[..64].iter().all(|x| [plain, shift].contains(&x[0]) && x[1] >= 0x40 && x[2] == 0x00), "bases 40-70 first");
                assert_eq!(m.iter().filter(|x| x[0] == plain || x[0] == shift).count(), 128);
            }
        }
        assert_eq!(flx4_snapshot_messages(&Snapshot { tag_route: false, decks: [Some(loaded()), None] }).len(), 284);
    }

    #[test]
    fn flx4_vu_lights_whole_segments() {
        let levels = [0.0, 0.29, 0.30, 0.51, 0.69, 0.80, 0.94, 1.0, 7.0, -1.0];
        assert_eq!(levels.map(flx4_vu), [0x00, 0x00, 0x26, 0x41, 0x57, 0x65, 0x77, 0x77, 0x77, 0x00]);
        // The diff sends one meter message per segment change and nothing inside a segment.
        let mut fb = Feedback::default();
        let at = |level: f64| flx4_deck_messages(0, Some(&Deck { level, ..loaded() }), false);
        fb.changed(at(0.30));
        assert!(fb.changed(at(0.40)).is_empty());
        assert_eq!(fb.changed(at(0.51)), vec![vec![0xB0, 0x02, 0x41]]);
        assert_eq!(fb.changed(at(0.0)), vec![vec![0xB0, 0x02, 0x00]]);
    }

    #[test]
    fn flx4_bytes_are_ones_the_unit_accepts() {
        let file: serde_json::Value = serde_json::from_str(include_str!("../../../backend/tests/fixtures/twins/flx4_midi.json")).unwrap();
        let rows = file["rows"].as_array().filter(|r| !r.is_empty()).expect("UNKNOWN: flx4_midi.json has no rows");
        let pair = |v: &serde_json::Value| -> Option<[u8; 2]> { let a = v.as_array()?; Some([a.first()?.as_u64()? as u8, a.get(1)?.as_u64()? as u8]) };
        let accepted: std::collections::HashSet<[u8; 2]> = rows.iter().filter(|r| r["agreement"] != "DISPUTED").filter_map(|r| pair(&r["out"])).collect();
        assert!(!accepted.is_empty(), "UNKNOWN: no light bytes in flx4_midi.json");
        let mut never: Vec<[u8; 2]> = [0x90u8, 0x91].iter().flat_map(|&s| [0x0E, 0x48, 0x4C, 0x4E, 0x4D, 0x50, 0x54, 0x68, 0x60].map(|n| [s, n])).collect();
        never.extend([[0x94, 0x47], [0x95, 0x47], [0x94, 0x43], [0x95, 0x43], [0x96, 0x00], [0x96, 0x01], [0x9F, 0x00], [0x9F, 0x01]]);
        let key = |m: &Vec<u8>| [m[0], m[1]];
        let loaded_keys: std::collections::BTreeSet<[u8; 2]> = messages_for(Device::Flx4, &flx4_snapshots()[1]).iter().map(key).collect();
        for snap in flx4_snapshots() {
            let m = messages_for(Device::Flx4, &snap);
            assert!(!m.is_empty());
            for msg in &m {
                assert_eq!(msg.len(), 3, "{msg:02X?}");
                assert!(accepted.contains(&key(msg)), "{msg:02X?} is not a light the official list gives");
                assert!(!never.contains(&key(msg)), "{msg:02X?} is never sent until tried");
                if msg[0] & 0xF0 == 0x90 { assert!(matches!(msg[2], 0x00 | 0x7F), "{msg:02X?}"); }
            }
            assert_eq!(m.iter().map(key).collect::<std::collections::BTreeSet<_>>(), loaded_keys);
        }
        assert_eq!(off_for(Device::Flx4).iter().map(key).collect::<std::collections::BTreeSet<_>>(), loaded_keys);
        let bytes = |v: &serde_json::Value| -> Vec<u8> { v.as_array().expect("UNKNOWN: fixture field missing").iter().map(|n| n.as_u64().unwrap() as u8).collect() };
        assert_eq!(bytes(&file["keepalive"]), FLX4_KEEPALIVE.to_vec());
        assert_eq!(bytes(&file["meter"]["steps"]), FLX4_VU_STEPS.to_vec());
        assert_eq!(file["meter"]["cc"].as_u64(), Some(u64::from(FLX4_VU_CC)));
    }

    #[test]
    fn the_device_functions_are_the_only_senders() {
        let source = include_str!("midi.rs");
        let code = source.split_once("mod tests").map_or(source, |(code, _)| code);
        let body = |sig: &str| -> &str {
            let start = code.find(sig).unwrap_or_else(|| panic!("UNKNOWN: `{sig}` not found in midi.rs"));
            let open = start + code[start..].find('{').unwrap_or_else(|| panic!("UNKNOWN: no body for `{sig}`"));
            let mut depth = 0;
            for (i, c) in code[open..].char_indices() {
                match c { '{' => depth += 1, '}' => { depth -= 1; if depth == 0 { return &code[open..=open + i]; } } _ => {} }
            }
            panic!("UNKNOWN: unbalanced body for `{sig}`")
        };
        for sig in ["pub fn spawn(", "fn shutdown(", "fn connect_output("] {
            let b = body(sig);
            for banned in ["snapshot_messages(", "off_messages(", "SYSEX_", "status_script(", "eval(script("] {
                assert!(!b.contains(banned), "`{sig}` holds `{banned}`: send through the device functions");
            }
        }
    }
}
