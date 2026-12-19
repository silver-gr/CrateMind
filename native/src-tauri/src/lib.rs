pub mod applog;
#[cfg(target_os = "macos")]
pub mod master_host;
pub mod midi;
pub mod native_actions;
pub mod process_tree;
pub mod protocol;
pub mod qa;
pub mod security;
pub mod storage;
pub mod supervisor;
pub mod update_flow;
#[cfg(windows)]
mod updates;
#[cfg(target_os = "macos")]
mod updates_mac;

use protocol::BackendEvent;
use std::{
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
#[cfg(not(windows))]
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu, WINDOW_SUBMENU_ID};
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

struct Host {
    stop: Arc<AtomicBool>,
    retry: AtomicBool,
}
struct Diagnostic(Mutex<Option<String>>);
// The bundled startup page. Tauri serves it at tauri://localhost on macOS and Linux but at http://tauri.localhost on
// Windows: WebView2 gets a navigate's address unchanged (wry rewrites only the first one), so the tauri:// form would go
// nowhere there on every restart after the first (security.rs accepts both forms).
fn startup_url_for(windows: bool) -> tauri::Url {
    tauri::Url::parse(if windows { "http://tauri.localhost/index.html" } else { "tauri://localhost/index.html" }).unwrap()
}
fn startup_url() -> tauri::Url { startup_url_for(cfg!(windows)) }
// Unload the app page in main (stops audio), hide it, and show the reset splash card.
fn show_splash(window: &tauri::WebviewWindow) -> tauri::Result<()> {
    // The visuals window shows this launch's backend page, which is about to go.
    close_visuals_window(window.app_handle());
    window.navigate(startup_url())?;
    // Show the splash before hiding main so a splash failure never leaves no window.
    if let Some(splash) = window.app_handle().get_webview_window("splash") { let _ = splash.navigate(startup_url()); splash.show()?; }
    window.hide()
}
const SPLASH_SIZE: (f64, f64) = (520.0, 640.0);
// The large splash (an 800 x 850 card, native/startup/index.html), used when the screen's work area has room for it.
const SPLASH_SIZE_LARGE: (f64, f64) = (880.0, 930.0);
// `work` is a monitor's work area in logical units (x, y, width, height); an unknown screen gets the small splash.
fn splash_size(work: Option<(f64, f64, f64, f64)>) -> (f64, f64) {
    match work { Some(w) if w.2 >= SPLASH_SIZE_LARGE.0 && w.3 >= SPLASH_SIZE_LARGE.1 => SPLASH_SIZE_LARGE, _ => SPLASH_SIZE }
}
// Splash placement: centred over the saved main rect, clamped inside the work area (all logical units).
fn splash_origin(saved: (f64, f64, f64, f64), size: (f64, f64), work: (f64, f64, f64, f64)) -> (f64, f64) {
    let place = |pos: f64, extent: f64, own: f64, w_pos: f64, w_extent: f64| {
        (pos + (extent - own) / 2.0).min((w_pos + w_extent - own).max(w_pos)).max(w_pos)
    };
    (place(saved.0, saved.2, size.0, work.0, work.2), place(saved.1, saved.3, size.1, work.1, work.3))
}
#[cfg(target_os = "macos")]
fn titlebar_script(fullscreen: bool) -> &'static str {
    if fullscreen { "document.documentElement.dataset.nativeTitlebar='fullscreen'" } else { "document.documentElement.dataset.nativeTitlebar='overlay'" }
}
// «Σχετικά με το CrateMind»: the page listens for this event (frontend lib/appInfo.ts); the startup document ignores it.
const ABOUT_JS: &str = "window.dispatchEvent(new Event('cm:about'))";
// «Ρυθμίσεις…» (Cmd+,): opens the page's Settings window, or closes it when it is open (frontend lib/settingsWindow.ts).
const SETTINGS_JS: &str = "window.dispatchEvent(new CustomEvent('cm:settings',{detail:{toggle:true}}))";
// «Βοήθεια › Πρώτα βήματα»: opens the page's guide window (frontend lib/firstSteps.ts).
const FIRST_STEPS_JS: &str = "window.dispatchEvent(new Event('cm:first-steps'))";
// What a menu item asks the page. Never a full page load (`window.navigate`): that would throw away the Library's
// list, the background and every page's state, and stop a playing deck. The screens route inside the app through
// the page's router (frontend lib/settingsWindow.ts onNavigateRequest); the startup document has no listener, so
// before the app's page has loaded every item does nothing, as «Σχετικά» always did.
fn menu_script(id: &str) -> Option<String> {
    match id {
        "about" => Some(ABOUT_JS.to_string()),
        "nav:settings" => Some(SETTINGS_JS.to_string()),
        "first-steps" => Some(FIRST_STEPS_JS.to_string()),
        _ => id.strip_prefix("nav:").map(|route| {
            let path = serde_json::to_string(&format!("/{route}")).unwrap();
            format!("window.dispatchEvent(new CustomEvent('cm:navigate',{{detail:{path}}}))")
        }),
    }
}
// The About window shows where the app runs; only the shell knows the CPU (the macOS WebView reports Intel on every Mac).
fn host_script() -> String {
    format!("document.documentElement.dataset.nativeHost='{} {}'", std::env::consts::OS, std::env::consts::ARCH)
}
fn diagnostic(window: &tauri::WebviewWindow, allowed: &security::AllowedOrigin, message: &str) {
    applog::note(&format!("CrateMind startup diagnostic: {message}"));
    if window.state::<Arc<Host>>().stop.load(Ordering::Acquire) { return; }
    *allowed.lock().unwrap() = None;
    // The splash names the log file, which a stranger can send (the app's own «Άνοιγμα φακέλου logs» needs the app open).
    let shown = match storage::app_data(window.app_handle()) {
        Ok(data) => format!("{message}\n\nΛεπτομέρειες στο αρχείο καταγραφής:\n{}", applog::path(&data).display()),
        Err(_) => message.to_string(),
    };
    *window.state::<Diagnostic>().0.lock().unwrap() = Some(shown);
    // Only the bundled document receives diagnostic markup (evaluated by the splash's page-load hook); JSON quoting prevents script interpolation.
    let _ = show_splash(window);
}
const QUIT_QUESTION: &str = "Ένα deck παίζει. Κλείσιμο του CrateMind;";
/// «Εγκατάσταση τώρα» asks this when a deck holds a track, telemetry is missing or a job runs.
fn install_question(version: &str) -> String {
    format!("Το CrateMind θα κλείσει για να εγκατασταθεί η {} και θα ανοίξει ξανά μόνο του. Ένα deck έχει track ή τρέχει μια εργασία. Κλείσιμο τώρα;", update_flow::version_text(version))
}
/// Why the main window closes: the user's close, or «Εγκατάσταση τώρα» (which reopens the app after the install).
enum Quit { Close, Install { version: String, busy: bool } }
/// `update_install_now`'s one argument, which the backend adds: whether a scan, analysis, names run or recording
/// conversion runs.
fn install_busy(arguments: &serde_json::Value) -> Result<bool, String> {
    native_actions::strict_keys(arguments, &["busy"])?;
    arguments.get("busy").and_then(|v| v.as_bool()).ok_or_else(|| "Μη έγκυρες παράμετροι ενημέρωσης".to_string())
}
/// `update_check_now` and `update_download_now` take no arguments.
fn check_now_arguments(arguments: &serde_json::Value) -> Result<(), String> { native_actions::strict_keys(arguments, &[]) }
// One quit check at a time: a request while one runs is dropped (its close was already prevented).
static QUIT_CHECK: AtomicBool = AtomicBool::new(false);
// "1" while deck A or B plays; never throws. wry JSON-encodes the result, so the callback receives "\"1\"".
const PLAYING_JS: &str = r#"(()=>{try{const f=window.__cratemindDecks;const s=typeof f==="function"?f():null;return s&&((s.A&&s.A.playing===true)||(s.B&&s.B.playing===true))?"1":"0"}catch(e){return "0"}})()"#;
// "1" while deck A or B holds a track, playing or paused (frontend lib/deckTelemetry.ts); "?" without usable telemetry.
const LOADED_JS: &str = r#"(()=>{
    try {
        const f=window.__cratemindDecks;
        const s=typeof f==="function"?f():null;
        if(!s||![s.A,s.B].every(d=>d===null||Number.isFinite(d?.durationMs))) return "?";
        return (s.A&&s.A.durationMs>0)||(s.B&&s.B.durationMs>0)?"1":"0";
    } catch(e) { return "?"; }
})()"#;

fn quit_needs_confirmation(why: &Quit, asked: bool, telemetry: impl FnOnce() -> Option<bool>) -> bool {
    match why {
        Quit::Close => asked && telemetry().unwrap_or(false),
        Quit::Install { busy, .. } => *busy || !asked || telemetry().unwrap_or(true),
    }
}
// The main window's close, as before: save the geometry, stop the supervisor (it stops the backend, then exits), hide.
fn close_main(window: &tauri::WebviewWindow, host: &Host, data: &Path) {
    storage::save_geometry(data, window);
    host.stop.store(true, Ordering::Release);
    let _ = window.hide();
}
// Red button, Alt+F4, the page's caption button, «Έξοδος» and Cmd+Q: ask first only while a deck plays.
// «Εγκατάσταση τώρα»: ask if a deck may hold a track or a job runs; on yes the app closes, installs and reopens.
// The eval reply and the macOS alert both run on the main thread, so the wait happens on a thread of its own.
fn request_quit(window: tauri::WebviewWindow, host: Arc<Host>, data: PathBuf, why: Quit) {
    if host.stop.load(Ordering::Acquire) || QUIT_CHECK.swap(true, Ordering::AcqRel) { return; }
    std::thread::spawn(move || {
        let (script, question, yes) = match &why {
            Quit::Close => (PLAYING_JS, QUIT_QUESTION.to_string(), "Κλείσιμο"),
            Quit::Install { version, .. } => (LOADED_JS, install_question(version), "Εγκατάσταση"),
        };
        let (tx, rx) = std::sync::mpsc::sync_channel(1);
        let asked = window.eval_with_callback(script, move |raw| {
            let reply = match raw.as_str() {
                "\"1\"" => Some(true),
                "\"0\"" => Some(false),
                _ => None,
            };
            let _ = tx.try_send(reply);
        }).is_ok();
        let held = quit_needs_confirmation(&why, asked, || rx.recv_timeout(Duration::from_secs(1)).ok().flatten());
        let close = !held || ask_to_close(&window, &question, yes);
        if close {
            if matches!(why, Quit::Install { .. }) { update_flow::RESTART.store(true, std::sync::atomic::Ordering::SeqCst); }
            close_main(&window, &host, &data);
        }
        QUIT_CHECK.store(false, Ordering::Release);
    });
}
/// The quit question with «Άκυρο» and `yes`; true for `yes`. Called from `request_quit`'s own thread.
/// The Mac: the system alert rfd's async dialog shows, called here so that it carries the app's icon (the owner's,
/// 2026-12-12), on this thread, so the main thread, and with it the controller, the LEDs and the window, stays free.
#[cfg(target_os = "macos")]
fn ask_to_close(window: &tauri::WebviewWindow, question: &str, yes: &str) -> bool {
    mac_alert(question, yes, window.app_handle().path().resource_dir().ok().map(|dir| dir.join(ALERT_ICON)))
}
/// Windows (rfd without common-controls-v6) shows OK/Cancel and answers Ok; elsewhere rfd's async dialog, from a
/// thread of its own.
#[cfg(not(target_os = "macos"))]
fn ask_to_close(window: &tauri::WebviewWindow, question: &str, yes: &str) -> bool {
    let buttons = rfd::MessageButtons::OkCancelCustom(yes.into(), "Άκυρο".into());
    #[cfg(windows)]
    let answer = rfd::MessageDialog::new().set_level(rfd::MessageLevel::Warning).set_title("CrateMind")
        .set_description(question).set_buttons(buttons).set_parent(window).show();
    #[cfg(not(windows))]
    let answer = {
        let _ = window;
        tauri::async_runtime::block_on(rfd::AsyncMessageDialog::new().set_level(rfd::MessageLevel::Warning)
            .set_title("CrateMind").set_description(question).set_buttons(buttons).show())
    };
    match answer {
        rfd::MessageDialogResult::Ok => true,
        rfd::MessageDialogResult::Custom(label) => label == yes,
        _ => false,
    }
}
/// The app icon without the transparent margin the Dock's icon keeps (`icons/alert-icon.icns`, a bundle resource):
/// the system alert draws its icon in a fixed 64 pt box, so the bare squircle comes out about 16% larger. Every size
/// from 16 to 512 px is resampled ahead (Lanczos), so a 1x screen draws a real 64 px image, not a squeezed 256 px one.
#[cfg(target_os = "macos")]
const ALERT_ICON: &str = "alert-icon.icns";
/// A two-button system alert (CFUserNotification, as rfd's async dialog on the Mac) with the app's icon; true for
/// `yes`. Without the icon file (a development run) it shows the caution icon, as before. It blocks the calling
/// thread only, never the main one.
#[cfg(target_os = "macos")]
fn mac_alert(question: &str, yes: &str, icon: Option<PathBuf>) -> bool {
    use objc2_core_foundation::{
        kCFUserNotificationCautionAlertLevel, kCFUserNotificationDefaultResponse, kCFUserNotificationNoteAlertLevel,
        CFOptionFlags, CFString, CFUserNotification, CFURL,
    };
    let icon = icon.filter(|path| path.is_file()).and_then(CFURL::from_file_path);
    let level = if icon.is_some() { kCFUserNotificationNoteAlertLevel } else { kCFUserNotificationCautionAlertLevel };
    let (header, message) = (CFString::from_str("CrateMind"), CFString::from_str(question));
    let (ok, cancel) = (CFString::from_str(yes), CFString::from_str("Άκυρο"));
    let mut response: CFOptionFlags = 0;
    // SAFETY: every pointer is a live CF object or None, and `response` outlives the call.
    let failed = unsafe {
        CFUserNotification::display_alert(0.0, level, icon.as_deref(), None, None, Some(&header), Some(&message), Some(&ok),
            Some(&cancel), None, &mut response)
    };
    // The low two bits name the button.
    failed == 0 && response & 0x3 == kCFUserNotificationDefaultResponse
}
// «Οθόνες» lists the pages this install and profile have: the page sends the sidebar's list once it loads
// (`set_menu_screens`, frontend lib/nativeMenu.ts). Until then, the pages every install has in either profile.
#[cfg_attr(windows, allow(dead_code))]
const SCREENS_ID: &str = "screens";
#[cfg_attr(windows, allow(dead_code))]
const BASE_SCREENS: [(&str, &str); 10] = [
    ("dashboard", "Πίνακας"),
    ("library", "Αρχεία"),
    ("tag", "Χαρακτηρισμός tracks"),
    ("sets", "Χτίσιμο set"),
    ("duplicates", "Διπλότυπα"),
    ("names", "Καθαρισμός ονομάτων"),
    ("artists", "Καλλιτέχνες"),
    ("history", "Ιστορικό"),
    ("glossary", "Λεξικό όρων"),
    ("settings", "Ρυθμίσεις"),
];
const MAX_MENU_SCREENS: usize = 40;
// The page's list, checked again here (the backend checked it too): in-app routes and short printable names only.
fn menu_screens(arguments: &serde_json::Value) -> Result<Vec<(String, String)>, String> {
    native_actions::strict_keys(arguments, &["screens"])?;
    let invalid = || "Μη έγκυρες οθόνες μενού".to_string();
    let list = arguments.get("screens").and_then(|v| v.as_array()).filter(|l| l.len() <= MAX_MENU_SCREENS).ok_or_else(invalid)?;
    let mut screens: Vec<(String, String)> = Vec::new();
    for entry in list {
        native_actions::strict_keys(entry, &["route", "label"])?;
        let route = entry.get("route").and_then(|v| v.as_str()).filter(|r| (1..=32).contains(&r.len()) && r.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')).ok_or_else(invalid)?;
        let label = entry.get("label").and_then(|v| v.as_str()).filter(|l| (1..=64).contains(&l.chars().count()) && !l.chars().any(char::is_control)).ok_or_else(invalid)?;
        if !screens.iter().any(|(known, _)| known == route) { screens.push((route.into(), label.into())); }
    }
    Ok(screens)
}
// No reload and no developer tools from the keyboard, in every window that shows the app's page.
const KEY_SCRIPT: &str = "document.addEventListener('keydown',e=>{if(e.key==='F5'||e.key==='F12'||((e.ctrlKey||e.metaKey)&&((e.key.toLowerCase()==='r')||(e.shiftKey&&['i','j','c'].includes(e.key.toLowerCase()))))){e.preventDefault();e.stopImmediatePropagation()}},true)";

// «Οπτικά» in a window of its own (the owner, 2026-12-11: "to put it on my 2nd screen"): the same backend page, opened on
// `?visuals-window=1`, where the frontend mounts the visuals alone (frontend main.tsx, visualsWindow/). The page asks through
// the `visuals_window` action; it never names an address.
const VISUALS_LABEL: &str = "visuals";
/// `visuals_window`'s argument: exactly one of open, close, or a full-screen state.
#[derive(Debug, PartialEq)]
enum VisualsAsk { Open, Close, Fullscreen(bool) }
fn visuals_ask(arguments: &serde_json::Value) -> Result<VisualsAsk, String> {
    native_actions::strict_keys(arguments, &["open", "close", "fullscreen"])?;
    let invalid = || "Μη έγκυρη ενέργεια παραθύρου οπτικών".to_string();
    let map = arguments.as_object().filter(|map| map.len() == 1).ok_or_else(invalid)?;
    match (map.get("open"), map.get("close"), map.get("fullscreen")) {
        (Some(serde_json::Value::Bool(true)), None, None) => Ok(VisualsAsk::Open),
        (None, Some(serde_json::Value::Bool(true)), None) => Ok(VisualsAsk::Close),
        (None, None, Some(serde_json::Value::Bool(full))) => Ok(VisualsAsk::Fullscreen(*full)),
        _ => Err(invalid()),
    }
}
/// The page the visuals window shows: this launch's backend, with the mark the frontend reads.
fn visuals_url(origin: &tauri::Url) -> tauri::Url {
    let mut url = origin.clone();
    url.set_path("/");
    url.set_query(Some("visuals-window=1"));
    url.set_fragment(None);
    url
}
// The window's own full-screen state, for its page's button (the Mac's green button changes it too).
fn visuals_fullscreen_script(full: bool) -> &'static str {
    if full { "document.documentElement.dataset.visualsFullscreen='1'" } else { "document.documentElement.dataset.visualsFullscreen='0'" }
}
/// Opens the visuals window, or shows the one that is open. Runs on the supervisor thread only (`install_cookie`).
/// The window starts on a blank page and is given this launch's session cookie itself before it goes to the backend,
/// so its first request is authenticated whether or not the platform shares cookies between two webviews. It gets no
/// capability (its page uses no Tauri call), leaves the backend's origin for nothing, and opens no window of its own.
fn open_visuals_window(app: &tauri::AppHandle, origin: &tauri::Url, cookie_name: &str, secret: &str) -> Result<(), String> {
    if let Some(open) = app.get_webview_window(VISUALS_LABEL) {
        let _ = open.unminimize(); let _ = open.show(); let _ = open.set_focus();
        return Ok(());
    }
    let failed = || "Το παράθυρο των οπτικών δεν άνοιξε.".to_string();
    let blank = tauri::Url::parse("about:blank").map_err(|_| failed())?;
    // Only the visuals document: any other page of the backend would start a second full app, with its own player.
    let page = visuals_url(origin); let load_origin = origin.clone();
    let window = WebviewWindowBuilder::new(app, VISUALS_LABEL, WebviewUrl::External(blank))
        .title("CrateMind · Οπτικά").visible(false).inner_size(1280.0, 720.0).min_inner_size(480.0, 270.0)
        .background_color(tauri::window::Color(0, 0, 0, 255))
        .devtools(false)
        .initialization_script(KEY_SCRIPT)
        .on_navigation(move |url| url.as_str() == "about:blank" || *url == page)
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
        .on_page_load(move |window, event| {
            if event.event() == tauri::webview::PageLoadEvent::Finished && security::same_origin(event.url(), &load_origin) {
                let _ = window.eval(host_script());
                let _ = window.eval(visuals_fullscreen_script(window.is_fullscreen().unwrap_or(false)));
            }
        })
        .build().map_err(|_| failed())?;
    let was_full = Arc::new(AtomicBool::new(false));
    let resized = window.clone();
    window.on_window_event(move |event| if let tauri::WindowEvent::Resized(_) = event {
        let full = resized.is_fullscreen().unwrap_or(false);
        if was_full.swap(full, Ordering::AcqRel) != full { let _ = resized.eval(visuals_fullscreen_script(full)); }
    });
    let opened = security::install_cookie(&window, origin, cookie_name, secret)
        .and_then(|_| window.navigate(visuals_url(origin)).map_err(|e| e.to_string()))
        .and_then(|_| window.show().map_err(|e| e.to_string()));
    if opened.is_err() { let _ = window.destroy(); } else { let _ = window.set_focus(); }
    opened
}
/// Closes the visuals window if it is open: asked by its page, and whenever the backend it shows stops.
fn close_visuals_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window(VISUALS_LABEL) { let _ = window.destroy(); }
}

/// `set_window_material`'s one argument: whether the macOS sidebar blur stands behind the page.
fn window_material(arguments: &serde_json::Value) -> Result<bool, String> {
    native_actions::strict_keys(arguments, &["sidebar"])?;
    arguments.get("sidebar").and_then(|v| v.as_bool()).ok_or_else(|| "Μη έγκυρο υλικό παραθύρου".to_string())
}

/// `set_window_theme`'s one argument: the appearance the window takes, or None to follow the system's.
fn window_theme(arguments: &serde_json::Value) -> Result<Option<tauri::Theme>, String> {
    native_actions::strict_keys(arguments, &["theme"])?;
    match arguments.get("theme").and_then(|v| v.as_str()) {
        Some("light") => Ok(Some(tauri::Theme::Light)),
        Some("dark") => Ok(Some(tauri::Theme::Dark)),
        Some("system") => Ok(None),
        _ => Err("Μη έγκυρο θέμα παραθύρου".to_string()),
    }
}

/// A macOS material (the blurred desktop; FullScreenUI, which lets more of the desktop's colour through than the
/// sidebar material it replaced, the owner's choice of 2026-12-03; the switch keeps its first name, `sidebar`) behind
/// the whole page, or none. The webview already draws no
/// background of its own (wry turns `drawsBackground` off for a window with a background colour), so the material shows
/// wherever the page paints nothing: the page decides where that is (frontend lib/seeThrough.ts) and paints everything
/// else as before. No transparent window and no private-API switch are needed for it.
#[cfg(target_os = "macos")]
fn set_window_material(window: &tauri::WebviewWindow, sidebar: bool) -> Result<(), String> {
    use tauri::window::{Effect, EffectState, EffectsBuilder};
    let effects = sidebar.then(|| EffectsBuilder::new().effect(Effect::FullScreenUI).state(EffectState::Active).build());
    window.set_effects(effects).map_err(|e| e.to_string())
}
#[cfg(not(target_os = "macos"))]
fn set_window_material(_window: &tauri::WebviewWindow, _sidebar: bool) -> Result<(), String> {
    Err("Το υλικό του παραθύρου υπάρχει μόνο στο macOS.".into())
}

#[cfg(not(windows))]
fn set_menu_screens(app: &tauri::AppHandle, screens: &[(String, String)]) -> tauri::Result<()> {
    let Some(submenu) = app.menu().and_then(|menu| menu.get(SCREENS_ID)).and_then(|kind| kind.as_submenu().cloned()) else { return Ok(()) };
    for item in submenu.items()? { submenu.remove(&item)?; }
    for (route, label) in screens {
        submenu.append(&MenuItem::with_id(app, format!("nav:{route}"), label, true, None::<&str>)?)?;
    }
    Ok(())
}
// Windows has no native menu: its screens live in the sidebar and command palette.
#[cfg(not(windows))]
fn menu(app: &tauri::AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let retry = MenuItem::with_id(app, "retry", "Επανάληψη εκκίνησης", true, None::<&str>)?;
    let app_menu = Submenu::with_items(
        app,
        "CrateMind",
        true,
        &[
            // Not PredefinedMenuItem::about: the page draws its own About window (frontend AboutDialog).
            &MenuItem::with_id(app, "about", "Σχετικά με το CrateMind", true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "nav:settings", "Ρυθμίσεις…", true, Some("CmdOrCtrl+,"))?,
            &retry,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::services(app, Some("Υπηρεσίες"))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, Some("Απόκρυψη του CrateMind"))?,
            &PredefinedMenuItem::hide_others(app, Some("Απόκρυψη άλλων"))?,
            &PredefinedMenuItem::show_all(app, Some("Εμφάνιση όλων"))?,
            &PredefinedMenuItem::separator(app)?,
            // Not PredefinedMenuItem::quit: muda maps it to terminate:, which quits without a CloseRequested or ExitRequested.
            &MenuItem::with_id(app, "quit", "Έξοδος", true, Some("CmdOrCtrl+Q"))?,
        ],
    )?;
    let edit = Submenu::with_items(
        app,
        "Επεξεργασία",
        true,
        &[
            &PredefinedMenuItem::undo(app, Some("Αναίρεση"))?,
            &PredefinedMenuItem::redo(app, Some("Επανάληψη"))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, Some("Αποκοπή"))?,
            &PredefinedMenuItem::copy(app, Some("Αντιγραφή"))?,
            &PredefinedMenuItem::paste(app, Some("Επικόλληση"))?,
            &PredefinedMenuItem::select_all(app, Some("Επιλογή όλων"))?,
        ],
    )?;
    let screens = Submenu::with_id(app, SCREENS_ID, "Οθόνες", true)?;
    for (path, name) in BASE_SCREENS {
        screens.append(&MenuItem::with_id(app, format!("nav:{path}"), name, true, None::<&str>)?)?;
    }
    // macOS adds its own window items (Fill, Center, Move & Resize, the window list) to the submenu with this id.
    let window = Submenu::with_id_and_items(
        app,
        WINDOW_SUBMENU_ID,
        "Παράθυρο",
        true,
        &[
            &PredefinedMenuItem::minimize(app, Some("Ελαχιστοποίηση"))?,
            &PredefinedMenuItem::maximize(app, Some("Ζουμ"))?,
        ],
    )?;
    // A plain submenu, not HELP_SUBMENU_ID: macOS would add its own search field, in the system's language.
    let help = Submenu::with_items(
        app,
        "Βοήθεια",
        true,
        &[&MenuItem::with_id(app, "first-steps", "Πρώτα βήματα", true, None::<&str>)?],
    )?;
    Menu::with_items(app, &[&app_menu, &edit, &screens, &window, &help])
}

pub fn run() {
    let allowed: security::AllowedOrigin = Arc::new(Mutex::new(None));
    let navigation = allowed.clone();
    let builder = tauri::Builder::default()
        // Ownership plugin must be first; second launches only focus the existing main window, and do nothing once the
        // app is closing (a hidden window must not come back during an update's install).
        .plugin(tauri_plugin_single_instance::init(|app, _, _| { if app.try_state::<Arc<Host>>().is_some_and(|host| host.stop.load(Ordering::Acquire)) { return; } let main = app.get_webview_window("main"); let splash = app.get_webview_window("splash"); let target = if splash.as_ref().is_some_and(|w| w.is_visible().unwrap_or(false)) { splash } else { main }; if let Some(window) = target { let _ = window.unminimize(); let _ = window.show(); let _ = window.set_focus(); } }))
        .setup(move |app| {
            let data = storage::app_data(app.handle()).map_err(std::io::Error::other)?;
            applog::init(&data);
            applog::note(&format!("CrateMind {} start ({} {})", env!("CARGO_PKG_VERSION"), std::env::consts::OS, std::env::consts::ARCH));
            let resources = app.path().resource_dir()?;
            let host = Arc::new(Host { stop: Arc::new(AtomicBool::new(false)), retry: AtomicBool::new(false) });
            app.manage(host.clone());
            app.manage(Diagnostic(Mutex::new(None)));
            let loaded = Arc::new(AtomicBool::new(false));
            let page_loaded = loaded.clone();
            // Separate from the backend page flag used by native QA below.
            let startup_loaded = Arc::new(AtomicBool::new(false));
            let startup_page_loaded = startup_loaded.clone();
            let startup_theme = storage::load_theme(&data);
            let startup_background = if startup_theme == "light" { tauri::window::Color(242, 243, 246, 255) } else { tauri::window::Color(20, 21, 24, 255) };
            #[cfg(not(windows))]
            app.set_menu(menu(app.handle())?)?;
            let menu_data = data.clone();
            app.on_menu_event(move |app, event| {
                if event.id().as_ref() == "retry" { app.state::<Arc<Host>>().retry.store(true, Ordering::Release); }
                if event.id().as_ref() == "quit" { if let Some(window) = app.get_webview_window("main") { request_quit(window, app.state::<Arc<Host>>().inner().clone(), menu_data.clone(), Quit::Close); } }
                if let Some(script) = menu_script(event.id().as_ref()) { if let Some(window) = app.get_webview_window("main") { let _ = window.eval(script); } }
            });
            let nav_hook = navigation.clone();
            let page_origin = navigation.clone();
            let theme_script = format!(r#"(() => {{
                    const url = new URL(location.href);
                    const bundled = ((url.protocol === 'tauri:' && url.hostname === 'localhost') || (['http:', 'https:'].includes(url.protocol) && url.hostname === 'tauri.localhost')) && !url.port && !url.username && !url.password && ['', '/', '/index.html'].includes(url.pathname) && !url.search && !url.hash;
                    if (!bundled) return;
                    const apply = () => {{ if (!document.documentElement) return false; document.documentElement.dataset.theme = '{startup_theme}'; return true; }};
                    if (!apply()) {{ const observer = new MutationObserver(() => {{ if (apply()) observer.disconnect(); }}); observer.observe(document, {{ childList: true, subtree: true }}); }}
                }})();"#);
            let key_script = KEY_SCRIPT;
            let mut window_builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("CrateMind").visible(false).inner_size(1440.0, 900.0).min_inner_size(800.0, 600.0)
                .background_color(startup_background)
                .devtools(false)
                // Tauri's file-drop handler claims every native drag and never passes it on to the page,
                // so HTML5 drag and drop (a track onto a deck) needs it off. Nothing listens for its events.
                .disable_drag_drop_handler()
                .initialization_script(theme_script.clone())
                .initialization_script(key_script)
                .on_navigation(move |url| {
                    if security::allow_navigation(url, &nav_hook) { true } else {
                        if nav_hook.lock().ok().and_then(|g|g.clone()).is_some() { let _ = native_actions::open_external(url.as_str()); }
                        false
                    }
                })
                .on_new_window(|url, _| { let _ = native_actions::open_external(url.as_str()); tauri::webview::NewWindowResponse::Deny })
                .on_page_load(move |window, event| {
                    if window.state::<Arc<Host>>().stop.load(Ordering::Acquire) { return; }
                    if event.event() == tauri::webview::PageLoadEvent::Finished {
                        // Main's startup document is only an inert unload page; the splash owns the loading UI.
                        if page_origin.lock().ok().and_then(|g|g.clone()).is_some_and(|origin| security::same_origin(event.url(), &origin)) {
                            #[cfg(target_os = "macos")]
                            let _ = window.eval(titlebar_script(window.is_fullscreen().unwrap_or(false)));
                            let _ = window.eval(host_script());
                            // First backend load of this cycle: hand off from the splash to main.
                            if !page_loaded.swap(true, Ordering::SeqCst) {
                                let _ = window.show(); let _ = window.set_focus();
                                if let Some(splash) = window.app_handle().get_webview_window("splash") { let _ = splash.hide(); }
                            }
                            // The updater's state, read after the flag the publisher checks is set: a change the
                            // publisher dropped before then is in this read (both sides SeqCst).
                            let _ = window.eval(update_flow::page_script(&update_flow::current()));
                        }
                    }
                });
            app.add_capability(security::window_drag_capability(None).map_err(std::io::Error::other)?)?;
            #[cfg(target_os = "macos")]
            {
                window_builder = window_builder
                    .title_bar_style(tauri::TitleBarStyle::Overlay)
                    .hidden_title(true)
                    // The lights' centre sits 20 pt below the top: the middle of the page's 40 px top bar, where every item of the
                    // bar sits (frontend TopBar.tsx). macOS 15 draws the close button 14x16 pt at (7, 6) in a 28 pt title bar;
                    // wry's inset makes that bar 16 + y pt tall and keeps the buttons 6 pt off its bottom, so y = 18 puts their
                    // centre at 16 + 18 - 6 - 8 = 20. x = 13 insets them about as far from the left as from the top.
                    .traffic_light_position(tauri::LogicalPosition::new(13.0, 18.0))
                    .initialization_script(r#"(() => {
                        const apply = () => { if (!document.documentElement) return false; document.documentElement.dataset.nativeTitlebar = 'overlay'; return true; };
                        if (!apply()) { const observer = new MutationObserver(() => { if (apply()) observer.disconnect(); }); observer.observe(document, { childList: true, subtree: true }); }
                    })();"#);
            }
            // Windows has no overlay title bar style: the main window is borderless and the page draws the strip and the caption buttons.
            #[cfg(windows)]
            {
                window_builder = window_builder
                    .decorations(false)
                    .initialization_script(r#"(() => {
                        const apply = () => { if (!document.documentElement) return false; document.documentElement.dataset.nativeTitlebar = 'custom'; return true; };
                        if (!apply()) { const observer = new MutationObserver(() => { if (apply()) observer.disconnect(); }); observer.observe(document, { childList: true, subtree: true }); }
                    })();"#);
            }
            let geometry = storage::load_geometry(&data);
            if let Some(value) = geometry.as_ref() { window_builder = window_builder.maximized(value.maximized); }
            let window = window_builder.build()?;
            if let Some(value) = &geometry {
                let _ = window.set_size(tauri::PhysicalSize::new(value.width,value.height));
                let attached = app.available_monitors()?.iter().any(|m| { let p=m.position(); let size=m.size(); value.x < p.x+size.width as i32 && value.x+value.width as i32 > p.x && value.y < p.y+size.height as i32 && value.y+value.height as i32 > p.y });
                if attached { let _ = window.set_position(tauri::PhysicalPosition::new(value.x,value.y)); } else { let _ = window.center(); }
            }
            let splash_theme = theme_script;
            let nav_host = host.clone();
            let spot = geometry.as_ref().and_then(|value| {
                let monitors = app.available_monitors().ok()?;
                // Monitor and saved geometry are physical in their own scale; compare and place in logical units.
                monitors.iter().find_map(|m| {
                    let k = m.scale_factor();
                    let (p, s, w) = (m.position(), m.size(), m.work_area());
                    let logical = |x: f64, y: f64, width: f64, height: f64| (x / k, y / k, width / k, height / k);
                    let (mx, my, mw, mh) = logical(p.x as f64, p.y as f64, s.width as f64, s.height as f64);
                    let saved = logical(value.x as f64, value.y as f64, value.width as f64, value.height as f64);
                    let (cx, cy) = (saved.0 + saved.2 / 2.0, saved.1 + saved.3 / 2.0);
                    if cx < mx || cx >= mx + mw || cy < my || cy >= my + mh { return None; }
                    let work = logical(w.position.x as f64, w.position.y as f64, w.size.width as f64, w.size.height as f64);
                    Some((saved, work))
                })
            });
            // No saved window: the splash is centred on the primary monitor, so that screen decides its size.
            let splash_dims = splash_size(spot.map(|(_, work)| work).or_else(|| {
                let m = app.primary_monitor().ok().flatten()?;
                let (k, w) = (m.scale_factor(), m.work_area());
                Some((w.position.x as f64 / k, w.position.y as f64 / k, w.size.width as f64 / k, w.size.height as f64 / k))
            }));
            let placed = spot.map(|(saved, work)| splash_origin(saved, splash_dims, work));
            let splash = WebviewWindowBuilder::new(app, "splash", WebviewUrl::App("index.html".into()))
                .title("CrateMind").visible(false).decorations(false).transparent(true).shadow(false).resizable(false)
                .inner_size(splash_dims.0, splash_dims.1).devtools(false)
                .initialization_script(splash_theme)
                .initialization_script(key_script)
                .on_navigation(move |url| if security::is_retry_request(url) { nav_host.retry.store(true, Ordering::Release); false } else { security::is_startup_document(url) })
                .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
                .on_page_load(move |window, event| {
                    if window.state::<Arc<Host>>().stop.load(Ordering::Acquire) { return; }
                    if event.event() == tauri::webview::PageLoadEvent::Finished && security::is_startup_document(event.url()) {
                        if let Some(message) = window.state::<Diagnostic>().0.lock().unwrap().as_ref() {
                            let text = serde_json::to_string(message).unwrap();
                            let _ = window.eval(format!("document.body.dataset.state='error';document.getElementById('startup-title').textContent='Η εκκίνηση δεν ολοκληρώθηκε';document.getElementById('startup-message').textContent={text};document.getElementById('startup-detail').hidden=true;document.getElementById('startup-retry').hidden=false"));
                        }
                        startup_page_loaded.store(true, Ordering::Release);
                        applog::note("CrateMind startup phase: loading-document-ready");
                    }
                })
                .build()?;
            if let Some((x, y)) = placed { let _ = splash.set_position(tauri::LogicalPosition::new(x, y)); } else { let _ = splash.center(); }
            #[cfg(target_os = "macos")]
            let was_fullscreen = AtomicBool::new(false);
            // Closing the startup window quits the app (otherwise the hidden main window and the backend keep running); this also covers the page's window commands, whose optional label argument can target the splash (Tauri's ACL cannot scope that argument).
            let splash_host = host.clone();
            splash.on_window_event(move |event| if let tauri::WindowEvent::CloseRequested { api, .. } = event { api.prevent_close(); splash_host.stop.store(true, Ordering::Release); });
            let save_window = window.clone(); let save_data = data.clone();
            let close_host = host.clone(); let handle = app.handle().clone();
            window.on_window_event(move |event| match event {
                tauri::WindowEvent::CloseRequested { api, .. } => { api.prevent_close(); request_quit(save_window.clone(), close_host.clone(), save_data.clone(), Quit::Close); },
                tauri::WindowEvent::Resized(_) => {
                    storage::save_geometry(&save_data, &save_window);
                    // The overlay title strip is pointless in fullscreen; tao emits Resized after the transition settles.
                    #[cfg(target_os = "macos")]
                    { let full = save_window.is_fullscreen().unwrap_or(false); if was_fullscreen.swap(full, Ordering::AcqRel) != full { let _ = save_window.eval(titlebar_script(full)); } }
                },
                tauri::WindowEvent::Moved(_) => storage::save_geometry(&save_data, &save_window),
                _ => {},
            });
            // Main stays hidden until the backend page loads; the splash card covers startup.
            splash.show()?;
            let midi_thread = midi::spawn(window.clone(), host.stop.clone(), navigation.clone(), loaded.clone());
            // The updater tells the page each change while the backend page is loaded (and the page-load hook above
            // tells a page loaded later). The state is copied out of its lock before the eval.
            {
                let (publish_window, publish_origin, publish_loaded) = (window.clone(), navigation.clone(), loaded.clone());
                let _publish = move |state: &update_flow::UpdateState| {
                    if publish_loaded.load(Ordering::SeqCst) && publish_origin.lock().is_ok_and(|g| g.is_some()) {
                        let _ = publish_window.eval(update_flow::page_script(state));
                    }
                };
                #[cfg(any(windows, target_os = "macos"))]
                let update_switch = |field: &'static str, action: &'static str| {
                    let switch_data = data.clone();
                    // Each switch reports an unreadable preference once, until the reason changes or goes away.
                    let reason = Mutex::new(None);
                    move || match storage::load_update_switch(&switch_data, field) {
                        Ok(on) => { update_flow::log_changed(&reason, None); on }
                        Err(why) => { update_flow::log_changed(&reason, Some(&format!("automatic {action} off: {why}"))); false }
                    }
                };
                #[cfg(windows)]
                updates::start(
                    &data, update_switch(storage::UPDATE_SWITCH, "checks"),
                    update_switch(storage::UPDATE_DOWNLOAD, "downloads"), _publish,
                );
                #[cfg(target_os = "macos")]
                updates_mac::start(
                    app.handle().clone(), &data, update_switch(storage::UPDATE_SWITCH, "checks"),
                    update_switch(storage::UPDATE_DOWNLOAD, "downloads"), _publish,
                );
                #[cfg(not(any(windows, target_os = "macos")))]
                update_flow::set(update_flow::UpdateState { phase: update_flow::Phase::Unavailable, ..Default::default() });
            }
            // Experimental VST3 master host: one loopback listener for the whole run; its port goes into every init record.
            #[cfg(target_os = "macos")]
            let master = std::net::TcpListener::bind("127.0.0.1:0").ok().map(|listener| {
                let main_handle = app.handle().clone();
                let main: master_host::MainThread = Arc::new(move |task: Box<dyn FnOnce() + Send>| { let _ = main_handle.run_on_main_thread(task); });
                native_actions::MasterHost { listener: Arc::new(listener), main, state_dir: data.join("master-host") }
            });
            #[cfg(target_os = "macos")]
            { if let Some(address) = master.as_ref().and_then(|m| m.listener.local_addr().ok()) { let _ = supervisor::MASTER_HOST_PORT.set(address.port()); } }
            let loop_origin = navigation.clone();
            std::thread::spawn(move || {
                let config = || supervisor::BackendConfig { app_data: data.clone(), resources: resources.clone(), startup_timeout: Duration::from_secs(300), shutdown: Some(host.stop.clone()) };
                let mut first_start = true;
                loop {
                    if host.stop.load(Ordering::Acquire) { break; }
                    *loop_origin.lock().unwrap() = None;
                    loaded.store(false, Ordering::Release);
                    *window.state::<Diagnostic>().0.lock().unwrap() = None;
                    if !first_start {
                        startup_loaded.store(false, Ordering::Release);
                        if let Err(error) = show_splash(&window) {
                            diagnostic(&window, &loop_origin, &error.to_string());
                            while !host.retry.swap(false, Ordering::AcqRel) && !host.stop.load(Ordering::Acquire) { std::thread::sleep(Duration::from_millis(100)); }
                            continue;
                        }
                    }
                    first_start = false;
                    // This worker waits for the bundled DOM, leaving the native event
                    // loop free to paint the loading state and handle close requests.
                    let loading_deadline = std::time::Instant::now() + Duration::from_secs(10);
                    while !startup_loaded.load(Ordering::Acquire) && !host.stop.load(Ordering::Acquire) && std::time::Instant::now() < loading_deadline {
                        std::thread::sleep(Duration::from_millis(10));
                    }
                    if host.stop.load(Ordering::Acquire) { break; }
                    if !startup_loaded.load(Ordering::Acquire) {
                        diagnostic(&window, &loop_origin, "Η οθόνη εκκίνησης δεν ολοκλήρωσε τη φόρτωση");
                        while !host.retry.swap(false, Ordering::AcqRel) && !host.stop.load(Ordering::Acquire) { std::thread::sleep(Duration::from_millis(100)); }
                        continue;
                    }
                    applog::note("CrateMind startup phase: backend-start");
                    let mut running = match supervisor::RunningBackend::start(config()) {
                        Ok(value) => value,
                        Err(error) => { diagnostic(&window, &loop_origin, &error); while !host.retry.swap(false, Ordering::AcqRel) && !host.stop.load(Ordering::Acquire) { std::thread::sleep(Duration::from_millis(100)); } continue; }
                    };
                    applog::note("CrateMind startup phase: backend-ready");
                    let startup = security::install_cookie(&window, &running.origin, &running.init.cookie_name(), &running.init.session_secret).and_then(|_| {
                        applog::note("CrateMind startup phase: cookie-confirmed");
                        // Runtime ACL additions last until exit; the navigation hook
                        // continues to admit only this launch's authenticated origin.
                        window.app_handle().add_capability(security::window_drag_capability(Some(&running.origin))?).map_err(|error| error.to_string())?;
                        *loop_origin.lock().unwrap() = Some(running.origin.clone());
                        window.navigate(running.origin.clone()).map_err(|e| e.to_string())
                    });
                    if let Err(error) = startup { running.stop(); *loop_origin.lock().unwrap() = None; diagnostic(&window, &loop_origin, &error); while !host.retry.swap(false, Ordering::AcqRel) && !host.stop.load(Ordering::Acquire) { std::thread::sleep(Duration::from_millis(100)); } continue; }
                    let mut actions = native_actions::NativeActions::default();
                    let navigation_deadline = std::time::Instant::now() + Duration::from_secs(30);
                    let mut restart = false;
                    let qa_enabled = std::env::args().any(|arg|arg=="--qa-run") && data.join(".cratemind-qa-fixture").is_file() && std::env::args().any(|arg|arg=="--qa-app-data");
                    let mut qa_started = false;
                    while !host.stop.load(Ordering::Acquire) {
                        if host.retry.swap(false, Ordering::AcqRel) { restart = true; break; }
                        if qa_enabled && !qa_started && loaded.load(Ordering::Acquire) {
                            applog::note("CrateMind startup phase: native-qa");
                            qa_started = true;
                            let qa_window=window.clone();let qa_data=data.clone();let qa_host=host.clone();
                            std::thread::spawn(move||{
                                if let Err(error)=qa::run(&qa_window,&qa_data){let _=std::fs::write(qa_data.join("native-qa-report.json"),serde_json::json!({"ok":false,"error":error}).to_string());}
                                if !std::env::args().any(|arg|arg=="--qa-stay-open"){qa_host.stop.store(true,Ordering::Release);}
                            });
                        }
                        if !loaded.load(Ordering::Acquire) && std::time::Instant::now() > navigation_deadline { diagnostic(&window, &loop_origin, "Η προβολή δεν ολοκλήρωσε τη φόρτωση"); break; }
                        if running.exited() { diagnostic(&window, &loop_origin, "Η υπηρεσία συλλογής σταμάτησε"); break; }
                        match running.events.recv_timeout(Duration::from_millis(100)) {
                            Ok(Ok(BackendEvent::ExchangePrepared { protocol_version: 1, preview_id, digest, decision, expires_at_unix, local_digest })) => { if actions.register(preview_id, native_actions::Prepared { digest, decision, expires_at_unix, local_digest }).is_err() { diagnostic(&window, &loop_origin, "Μη έγκυρη προεπισκόπηση εισαγωγής"); } },
                            Ok(Ok(BackendEvent::NativeRequest { protocol_version: 1, id, action, arguments })) if protocol::valid_id(&id) => {
                                if native_actions::MASTER_HOST_ACTIONS.contains(&action.as_str()) {
                                    // Answered later from a waiter thread (a plugin load can take seconds); never focuses the window.
                                    let stdin = running.stdin.clone();
                                    let reply = move |result: Result<serde_json::Value, String>| { let _ = supervisor::send_record(&stdin, &native_actions::result_record(&id, result.map(|value| (false, value)))); };
                                    #[cfg(target_os = "macos")]
                                    native_actions::master_host_action(master.as_ref(), &action, &arguments, &running.origin.origin().ascii_serialization(), reply);
                                    #[cfg(not(target_os = "macos"))]
                                    reply(Err("Το plugin master υπάρχει μόνο στο macOS.".into()));
                                    continue;
                                }
                                if action == "set_menu_screens" {
                                    // Answered at once and never focuses the window; Windows has no menu bar, so nothing to change there.
                                    let result = menu_screens(&arguments).and_then(|_screens| {
                                        #[cfg(not(windows))]
                                        set_menu_screens(window.app_handle(), &_screens).map_err(|e| e.to_string())?;
                                        Ok((false, serde_json::Value::Null))
                                    });
                                    let _ = running.send(&native_actions::result_record(&id, result));
                                    continue;
                                }
                                if action == "update_check_now" {
                                    // «Έλεγχος τώρα»: wakes the updater, which checks only when idle and not within a minute.
                                    let result = check_now_arguments(&arguments).and_then(|_| {
                                        if update_flow::wake() { Ok((false, serde_json::Value::Null)) } else { Err("Αυτή η εγκατάσταση δεν ενημερώνεται μόνη της.".into()) }
                                    });
                                    let _ = running.send(&native_actions::result_record(&id, result));
                                    continue;
                                }
                                if action == "update_download_now" {
                                    let result = check_now_arguments(&arguments).and_then(|_| {
                                        update_flow::download_now().map(|()| (false, serde_json::Value::Null)).map_err(str::to_string)
                                    });
                                    let _ = running.send(&native_actions::result_record(&id, result));
                                    continue;
                                }
                                if action == "update_install_now" {
                                    // «Εγκατάσταση τώρα»: answered at once (the page may be gone when the app closes), then the
                                    // close, with a question first when a deck holds a track or a job runs. Never focuses the window.
                                    let result = install_busy(&arguments).and_then(|busy| {
                                        if update_flow::ready() { Ok(busy) } else { Err("Δεν υπάρχει ενημέρωση έτοιμη για εγκατάσταση.".to_string()) }
                                    });
                                    let _ = running.send(&native_actions::result_record(&id, result.clone().map(|_| (false, serde_json::Value::Null))));
                                    if let Ok(busy) = result {
                                        let version = update_flow::current().version.unwrap_or_default();
                                        request_quit(window.clone(), host.clone(), data.clone(), Quit::Install { version, busy });
                                    }
                                    continue;
                                }
                                if action == "set_window_material" {
                                    // Answered at once and never focuses the window.
                                    let result = window_material(&arguments).and_then(|sidebar| set_window_material(&window, sidebar)).map(|_| (false, serde_json::Value::Null));
                                    let _ = running.send(&native_actions::result_record(&id, result));
                                    continue;
                                }
                                if action == "set_window_theme" {
                                    // Answered at once and never focuses the window.
                                    let result = window_theme(&arguments).and_then(|theme| window.set_theme(theme).map_err(|e| e.to_string())).map(|_| (false, serde_json::Value::Null));
                                    let _ = running.send(&native_actions::result_record(&id, result));
                                    continue;
                                }
                                if action == "visuals_window" {
                                    // Answered at once and never focuses main.
                                    let app = window.app_handle();
                                    let result = visuals_ask(&arguments).and_then(|ask| match ask {
                                        VisualsAsk::Open => open_visuals_window(app, &running.origin, &running.init.cookie_name(), &running.init.session_secret),
                                        VisualsAsk::Close => { close_visuals_window(app); Ok(()) },
                                        VisualsAsk::Fullscreen(full) => app.get_webview_window(VISUALS_LABEL)
                                            .ok_or_else(|| "Το παράθυρο των οπτικών δεν είναι ανοιχτό.".to_string())
                                            .and_then(|visuals| visuals.set_fullscreen(full).map_err(|e| e.to_string())),
                                    }).map(|_| (false, serde_json::Value::Null));
                                    let _ = running.send(&native_actions::result_record(&id, result));
                                    continue;
                                }
                                if action == "restart_for_config" {
                                    let result = native_actions::strict_keys(&arguments, &["revision"]).and_then(|_| arguments.get("revision").filter(|v| v.as_u64().is_some_and(|n| n>0) || v.as_str().is_some_and(protocol::valid_id)).map(|_|()).ok_or("Μη έγκυρη έκδοση ρυθμίσεων".into()));
                                    if result.is_ok() { restart = true; break; }
                                }
                                if action == "apply_exchange" {
                                    match actions.take_prepared(&arguments) {
                                        Ok((preview_id, prepared)) => {
                                            let init = running.init.clone();
                                            // Clear the origin first (security.rs rejects the navigation otherwise), then unload main so buffered audio stops.
                                            *loop_origin.lock().unwrap() = None;
                                            let _ = show_splash(&window); running.stop();
                                            if let Err(error) = supervisor::apply_exchange(&init, &preview_id, &prepared.decision, prepared.local_digest.as_deref(), Some(&host.stop)) {
                                                diagnostic(&window, &loop_origin, &error);
                                                // Keep the failure visible until an explicit retry.
                                                // The next backend start recovers the preserved dataset.
                                                while !host.retry.swap(false, Ordering::AcqRel) && !host.stop.load(Ordering::Acquire) { std::thread::sleep(Duration::from_millis(100)); }
                                            }
                                            restart = true; break;
                                        },
                                        Err(error) => { let _ = running.send(&serde_json::json!({"type":"NATIVE_RESULT","protocol_version":1,"id":id,"canceled":false,"error":error})); continue; }
                                    }
                                }
                                let record = native_actions::result_record(&id, native_actions::dialog_action(&action, &arguments));
                                let _ = running.send(&record); let _ = window.set_focus();
                            },
                            Ok(_) => { diagnostic(&window, &loop_origin, "Μη έγκυρη επικοινωνία με την υπηρεσία"); break; },
                            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
                            Err(_) => {},
                        }
                    }
                    // The host plays the page's stream: tear it down (on the main thread) before the backend stops.
                    #[cfg(target_os = "macos")]
                    { if let Some(master) = &master { let _ = master_host::stop(&master.main); } }
                    close_visuals_window(window.app_handle());
                    running.stop();
                    let cookie = tauri::webview::Cookie::build((running.init.cookie_name(), "")).domain("127.0.0.1").path("/").build();
                    let _ = window.delete_cookie(cookie);
                    if host.stop.load(Ordering::Acquire) { break; }
                    if !restart && !host.retry.swap(false, Ordering::AcqRel) { while !host.retry.swap(false, Ordering::AcqRel) && !host.stop.load(Ordering::Acquire) { std::thread::sleep(Duration::from_millis(100)); } }
                }
                let _ = midi_thread.join();
                // The Mac installs a downloaded update here: the backend has stopped and the event loop still runs (its
                // password prompt needs the main thread). After «Εγκατάσταση τώρα» the app reopens; `request_restart`
                // goes through ExitRequested and Exit, where single-instance removes its socket before Tauri relaunches.
                #[cfg(target_os = "macos")]
                if updates_mac::finish() { handle.request_restart(); } else { handle.exit(0); }
                #[cfg(not(target_os = "macos"))]
                handle.exit(0);
            });
            Ok(())
        });
    let context = tauri::generate_context!();
    // The updater only where the build's config carries its key and endpoint (the preview config of every shipped
    // build); registered after single-instance, and no capability grants it to a page.
    #[cfg(target_os = "macos")]
    let builder = if updates_mac::configured(context.config()) {
        builder.plugin(tauri_plugin_updater::Builder::new().build())
    } else {
        builder
    };
    let app = builder
        .build(context)
        .expect("Αδυναμία αρχικοποίησης CrateMind");
    app.run(move |app, event| match event {
        tauri::RunEvent::ExitRequested { api, .. } => {
            if let Some(host) = app.try_state::<Arc<Host>>() {
                if !host.stop.swap(true, Ordering::AcqRel) {
                    api.prevent_exit();
                }
            }
        }
        // The supervisor stopped the backend before handle.exit(0), so installing is safe now.
        #[cfg(windows)]
        tauri::RunEvent::Exit => updates::on_exit(),
        // A quit macOS does not let the app prevent (the Dock's «Quit», a logout, a shutdown) waits for an install under
        // way, at most EXIT_WAIT: the bundle swap is one step, so the wait only keeps the process alive until it is done.
        #[cfg(target_os = "macos")]
        tauri::RunEvent::Exit => { update_flow::wait_flag(&update_flow::INSTALLING, updates_mac::EXIT_WAIT); }
        _ => {}
    });
    drop(allowed);
}

#[cfg(test)]
mod tests {
    use super::{
        check_now_arguments, install_busy, install_question, menu_screens, menu_script, quit_needs_confirmation,
        splash_origin, splash_size, startup_url_for, visuals_ask, visuals_fullscreen_script, visuals_url, window_theme, Quit,
        VisualsAsk, BASE_SCREENS, LOADED_JS, PLAYING_JS, SPLASH_SIZE, SPLASH_SIZE_LARGE,
    };
    #[test]
    fn the_window_theme_is_light_dark_or_the_systems() {
        assert_eq!(window_theme(&serde_json::json!({"theme": "light"})), Ok(Some(tauri::Theme::Light)));
        assert_eq!(window_theme(&serde_json::json!({"theme": "dark"})), Ok(Some(tauri::Theme::Dark)));
        assert_eq!(window_theme(&serde_json::json!({"theme": "system"})), Ok(None));
        for bad in [serde_json::json!({}), serde_json::json!({"theme": "sepia"}), serde_json::json!({"theme": null}),
            serde_json::json!({"theme": "dark", "window": "main"}), serde_json::json!(null)] {
            assert!(window_theme(&bad).is_err(), "{bad}");
        }
    }
    #[test]
    fn the_visuals_window_action_takes_exactly_one_of_three_shapes() {
        assert_eq!(visuals_ask(&serde_json::json!({"open": true})), Ok(VisualsAsk::Open));
        assert_eq!(visuals_ask(&serde_json::json!({"close": true})), Ok(VisualsAsk::Close));
        assert_eq!(visuals_ask(&serde_json::json!({"fullscreen": true})), Ok(VisualsAsk::Fullscreen(true)));
        assert_eq!(visuals_ask(&serde_json::json!({"fullscreen": false})), Ok(VisualsAsk::Fullscreen(false)));
        for bad in [serde_json::json!({}), serde_json::json!({"open": false}), serde_json::json!({"close": false}), serde_json::json!({"open": 1}),
            serde_json::json!({"fullscreen": 1}), serde_json::json!({"fullscreen": "true"}), serde_json::json!({"open": true, "close": true}),
            serde_json::json!({"open": true, "fullscreen": true}), serde_json::json!({"open": true, "url": "http://example.com"}),
            serde_json::json!({"url": "http://example.com"}), serde_json::json!(null), serde_json::json!([true])] {
            assert!(visuals_ask(&bad).is_err(), "{bad}");
        }
    }
    #[test]
    fn the_visuals_window_shows_this_launch_backend_and_nothing_the_page_names() {
        let origin = tauri::Url::parse("http://127.0.0.1:49152").unwrap();
        let url = visuals_url(&origin);
        assert_eq!(url.as_str(), "http://127.0.0.1:49152/?visuals-window=1");
        assert!(crate::security::same_origin(&url, &origin));
        assert_eq!(visuals_fullscreen_script(true), "document.documentElement.dataset.visualsFullscreen='1'");
        assert_eq!(visuals_fullscreen_script(false), "document.documentElement.dataset.visualsFullscreen='0'");
    }
    #[test]
    fn the_install_question_names_the_version_and_its_argument_is_strict() {
        assert_eq!(install_question("1.0.1"), "Το CrateMind θα κλείσει για να εγκατασταθεί η v1.0.1 και θα ανοίξει ξανά μόνο του. Ένα deck έχει track ή τρέχει μια εργασία. Κλείσιμο τώρα;");
        assert!(install_question("1.0.0").contains(" η v1.0 και "));
        assert_eq!(install_busy(&serde_json::json!({"busy": true})), Ok(true));
        assert_eq!(install_busy(&serde_json::json!({"busy": false})), Ok(false));
        for bad in [serde_json::json!({}), serde_json::json!({"busy": 1}), serde_json::json!({"busy": true, "x": 1}), serde_json::json!("busy")] {
            assert!(install_busy(&bad).is_err(), "{bad}");
        }
        // A loaded deck is one with a length, playing or paused; the close question still asks only for a playing one.
        assert!(LOADED_JS.contains("s.A.durationMs>0") && LOADED_JS.contains("s.B.durationMs>0"));
        assert!(LOADED_JS.contains("catch(e) { return \"?\"; }"));
        assert!(PLAYING_JS.contains("s.A.playing===true"));
        assert_eq!(check_now_arguments(&serde_json::json!({})), Ok(()));
        for bad in [serde_json::json!({"x": 1}), serde_json::json!(null), serde_json::json!([])] {
            assert!(check_now_arguments(&bad).is_err(), "{bad}");
        }
    }
    #[test]
    fn only_install_asks_when_deck_telemetry_fails() {
        let install = Quit::Install { version: "1.0.1".into(), busy: false };
        assert!(quit_needs_confirmation(&install, false, || unreachable!()), "eval failed");
        assert!(!quit_needs_confirmation(&Quit::Close, false, || unreachable!()));
        for why in [&install, &Quit::Close] {
            assert!(quit_needs_confirmation(why, true, || Some(true)));
            assert!(!quit_needs_confirmation(why, true, || Some(false)));
        }
        assert!(quit_needs_confirmation(&install, true, || None), "timeout or unknown telemetry");
        assert!(!quit_needs_confirmation(&Quit::Close, true, || None));
        let busy = Quit::Install { version: "1.0.1".into(), busy: true };
        assert!(quit_needs_confirmation(&busy, true, || unreachable!()), "the backend reports work");
    }
    use crate::security;
    #[test]
    fn the_startup_page_address_is_the_one_each_platform_serves() {
        assert_eq!(startup_url_for(false).as_str(), "tauri://localhost/index.html");
        assert_eq!(startup_url_for(true).as_str(), "http://tauri.localhost/index.html");
        for windows in [false, true] {
            assert!(security::is_startup_document(&startup_url_for(windows)), "{windows}");
            assert!(!security::is_retry_request(&startup_url_for(windows)), "{windows}");
        }
    }
    #[test]
    fn the_screens_menu_takes_only_in_app_routes_and_short_names() {
        let ok = serde_json::json!({"screens": [{"route": "library", "label": "Αρχεία"}, {"route": "energy-maps", "label": "Χάρτης συναισθήματος"}, {"route": "library", "label": "x"}]});
        assert_eq!(menu_screens(&ok).unwrap(), vec![("library".into(), "Αρχεία".into()), ("energy-maps".into(), "Χάρτης συναισθήματος".into())]);
        for bad in [
            serde_json::json!({"screens": [{"route": "/library", "label": "x"}]}),
            serde_json::json!({"screens": [{"route": "library?tab=crates", "label": "x"}]}),
            serde_json::json!({"screens": [{"route": "Library", "label": "x"}]}),
            serde_json::json!({"screens": [{"route": "library", "label": ""}]}),
            serde_json::json!({"screens": [{"route": "library", "label": "a\nb"}]}),
            serde_json::json!({"screens": [{"route": "library", "label": "x", "url": "https://x"}]}),
            serde_json::json!({"screens": "library"}),
            serde_json::json!({"screens": [], "extra": 1}),
            serde_json::json!({"screens": vec![serde_json::json!({"route": "a", "label": "a"}); 41]}),
        ] { assert!(menu_screens(&bad).is_err(), "{bad}"); }
        // Every route the menu can hold is one `menu_script` turns into an in-app navigation, never a page load.
        for (route, _) in BASE_SCREENS { assert!(menu_script(&format!("nav:{route}")).unwrap().contains("cm:")); }
    }
    #[test]
    fn menu_items_ask_the_page_and_never_load_it() {
        assert_eq!(menu_script("about").as_deref(), Some("window.dispatchEvent(new Event('cm:about'))"));
        assert_eq!(menu_script("nav:settings").as_deref(), Some("window.dispatchEvent(new CustomEvent('cm:settings',{detail:{toggle:true}}))"));
        assert_eq!(menu_script("first-steps").as_deref(), Some("window.dispatchEvent(new Event('cm:first-steps'))"));
        assert_eq!(menu_script("nav:library").as_deref(), Some(r#"window.dispatchEvent(new CustomEvent('cm:navigate',{detail:"/library"}))"#));
        assert_eq!(menu_script("nav:energy-maps").as_deref(), Some(r#"window.dispatchEvent(new CustomEvent('cm:navigate',{detail:"/energy-maps"}))"#));
        for id in ["retry", "quit", "unknown"] { assert_eq!(menu_script(id), None, "{id}"); }
        for id in ["about", "first-steps", "nav:settings", "nav:library", "nav:crates"] { assert!(!menu_script(id).unwrap().contains("navigate(")); }
    }
    #[test]
    fn splash_is_centred_then_clamped_inside_work_area() {
        let work = (0.0, 25.0, 1440.0, 875.0);
        let size = (520.0, 600.0);
        assert_eq!(splash_origin((100.0, 100.0, 1000.0, 700.0), size, work), (340.0, 150.0));
        assert_eq!(splash_origin((-900.0, -400.0, 1000.0, 700.0), size, work), (0.0, 25.0));
        assert_eq!(splash_origin((1300.0, 700.0, 1000.0, 700.0), size, work), (920.0, 300.0));
        assert_eq!(splash_origin((0.0, 0.0, 100.0, 100.0), (2000.0, 2000.0), work), (0.0, 25.0));
    }
    #[test]
    fn splash_is_large_only_where_the_work_area_holds_it() {
        assert_eq!(splash_size(Some((0.0, 25.0, 2560.0, 1415.0))), SPLASH_SIZE_LARGE);
        assert_eq!(splash_size(Some((0.0, 0.0, 880.0, 930.0))), SPLASH_SIZE_LARGE);
        assert_eq!(splash_size(Some((0.0, 25.0, 1440.0, 875.0))), SPLASH_SIZE);
        assert_eq!(splash_size(Some((0.0, 0.0, 1536.0, 816.0))), SPLASH_SIZE);
        assert_eq!(splash_size(Some((0.0, 0.0, 800.0, 1400.0))), SPLASH_SIZE);
        assert_eq!(splash_size(None), SPLASH_SIZE);
    }
    #[test]
    fn splash_is_placed_on_negative_origin_monitor() {
        let work = (-1920.0, 25.0, 1920.0, 1055.0);
        let size = (520.0, 640.0);
        assert_eq!(splash_origin((-1800.0, 100.0, 1000.0, 700.0), size, work), (-1560.0, 130.0));
        assert_eq!(splash_origin((-2000.0, 100.0, 400.0, 300.0), size, work), (-1920.0, 25.0));
        assert_eq!(splash_origin((-300.0, 900.0, 400.0, 300.0), size, work), (-520.0, 440.0));
    }
}
