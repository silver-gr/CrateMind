use crate::security::AllowedOrigin;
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
type Active = (MidiInputConnection<mpsc::Sender<[u8; 3]>>, Option<MidiOutputConnection>, String);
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

fn port_is_mixtrack(input: &MidiInput, port: &midir::MidiInputPort) -> bool {
    input.port_name(port).is_ok_and(|name| is_platinum_fx(&name))
}

fn connect_output() -> Result<Option<MidiOutputConnection>, String> {
    let out = MidiOutput::new("CrateMind").map_err(|e| e.to_string())?;
    let Some(port) = out.ports().into_iter().find(|p| out.port_name(p).is_ok_and(|n| is_platinum_fx(&n))) else { return Ok(None) };
    let mut conn = out.connect(&port, "cratemind-out").map_err(|e| e.to_string())?;
    conn.send(&SYSEX_EXIT_DEMO).map_err(|e| e.to_string())?;
    conn.send(&SYSEX_STATUS).map_err(|e| e.to_string())?;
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

fn shutdown(active: &mut Option<Active>, fb: &mut Feedback) {
    // Last thing sent, so it bypasses the diff.
    send_all(active, fb, &off_messages());
    if let Some((_, Some(out), _)) = active { let _ = out.send(&SYSEX_SHUTDOWN); std::thread::sleep(Duration::from_millis(20)); }
}

/// An input connection that has no output yet.
fn needs_output<I, O, N>(active: &Option<(I, Option<O>, N)>) -> bool { matches!(active, Some((_, None, _))) }

fn connect(tx: &mpsc::Sender<[u8; 3]>) -> Result<Option<Active>, String> {
    let probe = input().map_err(|e| e.to_string())?;
    let Some(port) = probe.ports().into_iter().find(|p| port_is_mixtrack(&probe, p)) else { return Ok(None) };
    let name = probe.port_name(&port).map_err(|e| e.to_string())?;
    let conn = probe
        .connect(&port, "cratemind-in", |_, msg, tx| { if let Some(m) = forwardable(msg) { let _ = tx.send(m); } }, tx.clone())
        .map_err(|e| e.to_string())?;
    // Output failure is non-fatal: the input keeps working.
    let out = connect_output().unwrap_or_else(|e| { eprintln!("CrateMind midi: output failed: {e}"); None });
    Ok(Some((conn, out, name)))
}

// The backend origin intentionally has no invoke handler/capabilities, so events go in via eval, not IPC.
pub fn spawn(window: tauri::WebviewWindow, stop: Arc<AtomicBool>, allowed: AllowedOrigin, loaded: Arc<AtomicBool>) -> std::thread::JoinHandle<()> {
    let (tx, rx) = mpsc::channel::<[u8; 3]>();
    let (status_window, status_allowed) = (window.clone(), allowed.clone());
    std::thread::spawn(move || {
        while let Ok(first) = rx.recv() {
            let mut batch = vec![first];
            while batch.len() < BATCH_MAX { match rx.try_recv() { Ok(m) => batch.push(m), Err(_) => break } }
            if allowed.lock().is_ok_and(|g| g.is_some()) {
                if batch.len() >= 16 { eprintln!("CrateMind midi: forwarded {} messages", batch.len()); }
                let _ = window.eval(script(&batch));
            } else {
                eprintln!("CrateMind midi: dropped {} messages (page not ready)", batch.len());
            }
        }
    });
    std::thread::spawn(move || {
        let (window, allowed) = (status_window, status_allowed);
        let lister = match input() { Ok(i) => i, Err(e) => { eprintln!("CrateMind midi: unavailable: {e}"); return; } };
        let mut active: Option<Active> = None;
        let mut was_loaded = false;
        let (cb_tx, cb_rx) = mpsc::sync_channel::<(u64, String)>(1);
        let cur_gen = Arc::new(AtomicU64::new(0));
        let (mut link, mut fb, mut tick) = (Link::default(), Feedback::default(), 0u32);
        while !stop.load(Ordering::Acquire) {
            if tick % STATUS_EVERY == 0 {
                if let Some((_, _, name)) = &active {
                    if !lister.ports().iter().any(|p| lister.port_name(p).is_ok_and(|n| &n == name)) {
                        eprintln!("CrateMind midi: disconnected {name}");
                        active = None;
                    }
                }
                if active.is_none() {
                    match connect(&tx) {
                        Ok(Some((conn, out, name))) => { eprintln!("CrateMind midi: connected {name}"); active = Some((conn, out, name)); fb.clear(); link.restart();
                            let msgs = fb.changed(snapshot_messages(&Snapshot::default())); send_all(&mut active, &mut fb, &msgs);
                        }
                        Ok(None) => {}
                        Err(e) => eprintln!("CrateMind midi: connect failed: {e}"),
                    }
                } else if needs_output(&active) {
                    // The input came up without its output (after a hot-plug the output can be listed a scan later, or another
                    // app held it): retry every scan, so LEDs and screens start without a replug. Only the first error is logged (in connect).
                    if let Ok(Some(out)) = connect_output() {
                        eprintln!("CrateMind midi: output connected");
                        if let Some((_, slot, _)) = &mut active { *slot = Some(out); }
                        // Nothing reached the controller so far, though the diff remembers the defaults: send them in full.
                        fb.clear(); link.restart();
                        let msgs = fb.changed(snapshot_messages(&Snapshot::default())); send_all(&mut active, &mut fb, &msgs);
                    }
                }
                if allowed.lock().is_ok_and(|g| g.is_some()) { let _ = window.eval(status_script(active.is_some())); }
                // The controller dumps its control positions on SYSEX_STATUS; the connect-time dump lands before the page loads, so ask again once it has.
                let is_loaded = loaded.load(Ordering::Acquire);
                if is_loaded && !was_loaded {
                    if let Some((_, Some(out), _)) = &mut active {
                        if out.send(&SYSEX_STATUS).is_ok() { eprintln!("CrateMind midi: requested control positions"); }
                    }
                }
                was_loaded = is_loaded;
            }
            // Feedback: ready = output connected, authenticated origin set, page loaded (diagnostic() clears the origin but not `loaded`).
            let ready = matches!(&active, Some((_, Some(_), _))) && allowed.lock().is_ok_and(|g| g.is_some()) && loaded.load(Ordering::Acquire);
            let step = link.step(ready, Instant::now());
            if step.reset { let msgs = fb.changed(snapshot_messages(&Snapshot::default())); send_all(&mut active, &mut fb, &msgs); }
            cur_gen.store(link.gen, Ordering::Release);
            if let Some(gen) = step.request {
                let (cb_tx, cur_gen) = (cb_tx.clone(), cur_gen.clone());
                // A stale generation must not occupy the single slot and starve the current response.
                let _ = window.eval_with_callback(SNAPSHOT_JS, move |raw| { if gen == cur_gen.load(Ordering::Acquire) && raw.len() <= RAW_MAX { let _ = cb_tx.try_send((gen, raw)); } });
            }
            while let Ok((gen, raw)) = cb_rx.try_recv() {
                if !link.accept(gen) { continue; }
                if let Some(snap) = parse_snapshot(&raw) { let msgs = fb.changed(snapshot_messages(&snap)); send_all(&mut active, &mut fb, &msgs); }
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
}
