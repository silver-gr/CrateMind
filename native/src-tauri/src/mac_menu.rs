//! The Mac menu bar's menus that the page fills (frontend `lib/nativeMenu.ts`): «Αρχείο», «Προβολή», «Οθόνες», the two decks
//! and «Βοήθεια». muda builds the bar and its titles; the entries are plain AppKit items made here, because they carry what
//! muda has no word for: SF Symbols, a tick that only the page moves, the reason of a disabled entry, and keys that are
//! shown but never taken.
//!
//! Every time a menu opens the page is asked for all of them (`window.__cratemindMenu`), and the answer is drawn over what
//! stands there, item by item, so an open menu is corrected in place and never closes. A pick goes back as `cm:menu`.
//!
//! The keys: the web view hands every key the page leaves alone to the menu bar (wry's `keyDown:`), and AppKit performs an
//! item whose key matches, whatever `menuHasKeyEquivalent` answers (tried on macOS 15.8). An item with Space on it would so
//! start a deck behind a dialog. So an item holds its key only while its menu is open, from `menuWillOpen:` to
//! `menuDidClose:`; `menuNeedsUpdate:` will not do, since accessibility clients call it without ever opening the menu.
use objc2::{
    define_class, msg_send,
    rc::Retained,
    runtime::{AnyObject, ProtocolObject},
    sel, AnyThread, DefinedClass, MainThreadMarker, MainThreadOnly, Message,
};
use objc2_app_kit::{
    NSApplication, NSControlStateValueOff, NSControlStateValueOn, NSEventModifierFlags, NSImage, NSMenu, NSMenuDelegate, NSMenuItem,
};
use objc2_foundation::{NSObject, NSObjectProtocol, NSString};
use serde::Deserialize;
use std::cell::RefCell;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::Manager;

/// The page's menus: its id for each (`PAGE_MENUS` in lib/nativeMenu.ts) and the title in the bar.
pub const PAGE_MENUS: [(&str, &str); 6] =
    [("file", "Αρχείο"), ("view", "Προβολή"), ("screens", "Οθόνες"), ("deck-a", "Deck A"), ("deck-b", "Deck B"), ("help", "Βοήθεια")];
pub fn title(id: &str) -> &'static str {
    PAGE_MENUS.iter().find(|(known, _)| *known == id).map_or("", |(_, title)| title)
}
/// The symbols of the items muda makes (lib.rs `menu`), by their titles.
const STANDARD_SYMBOLS: [(&str, &str); 9] = [
    ("Σχετικά με το CrateMind", "info.circle"),
    ("Ρυθμίσεις…", "gearshape"),
    ("Επανάληψη εκκίνησης", "arrow.clockwise"),
    ("Αναίρεση", "arrow.uturn.backward"),
    ("Επανάληψη", "arrow.uturn.forward"),
    ("Αποκοπή", "scissors"),
    ("Αντιγραφή", "doc.on.doc"),
    ("Επικόλληση", "doc.on.clipboard"),
    ("Επιλογή όλων", "selection.pin.in.out"),
];

#[derive(Debug, Deserialize)]
struct PageMenu {
    id: String,
    entries: Vec<Entry>,
}
/// `ShellEntry` of lib/nativeMenu.ts.
#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
enum Entry {
    Separator,
    Item {
        id: String,
        label: String,
        symbol: Option<String>,
        keys: Option<String>,
        #[serde(default)]
        checked: bool,
        #[serde(default)]
        disabled: bool,
        tip: Option<String>,
    },
    Sub {
        label: String,
        symbol: Option<String>,
        #[serde(default)]
        disabled: bool,
        tip: Option<String>,
        entries: Vec<Entry>,
    },
}

const ANSWER_MAX: usize = 1 << 20;
/// The page's answer: a JSON text that wry has JSON-encoded once more. None before the page can answer.
fn read_answer(raw: &str) -> Option<Result<Vec<PageMenu>, String>> {
    let text = serde_json::from_str::<String>(raw).ok().filter(|text| !text.is_empty())?;
    if text.len() > ANSWER_MAX { return Some(Err("too long".into())); }
    Some(serde_json::from_str(&text).map_err(|error| error.to_string()))
}
fn ask_script(opening: bool) -> String {
    format!("(()=>{{try{{return window.__cratemindMenu?window.__cratemindMenu({opening}):''}}catch(e){{return 'page: '+e}}}})()")
}
fn pick_script(id: &str) -> String {
    format!("window.dispatchEvent(new CustomEvent('cm:menu',{{detail:{}}}))", serde_json::to_string(id).unwrap())
}

/// «⌘⇧O», «Space», «⇧←», «?» as AppKit writes a key equivalent; None for a text that is no single key.
fn key_equivalent(text: &str) -> Option<(String, NSEventModifierFlags)> {
    let mut flags = NSEventModifierFlags::empty();
    let mut rest = text;
    while let Some(first) = rest.chars().next() {
        let flag = match first {
            '⌘' => NSEventModifierFlags::Command,
            '⇧' => NSEventModifierFlags::Shift,
            '⌥' => NSEventModifierFlags::Option,
            '⌃' => NSEventModifierFlags::Control,
            _ => break,
        };
        flags |= flag;
        rest = &rest[first.len_utf8()..];
    }
    let key = match rest {
        "Space" => " ".to_string(),
        "↑" => "\u{F700}".to_string(),
        "↓" => "\u{F701}".to_string(),
        "←" => "\u{F702}".to_string(),
        "→" => "\u{F703}".to_string(),
        one if one.chars().count() == 1 => one.to_lowercase(),
        _ => return None,
    };
    Some((key, flags))
}

/// What an item of ours remembers beside what AppKit shows.
#[derive(Default)]
struct Facts {
    id: String,
    symbol: Option<String>,
    keys: Option<(String, NSEventModifierFlags)>,
}
define_class!(
    #[unsafe(super(NSObject))]
    #[name = "CrateMindMenuFacts"]
    #[ivars = RefCell<Facts>]
    struct ItemFacts;
);
impl ItemFacts {
    fn new() -> Retained<Self> {
        let this = Self::alloc().set_ivars(RefCell::default());
        unsafe { msg_send![super(this), init] }
    }
}
fn facts(item: &NSMenuItem) -> Option<Retained<ItemFacts>> {
    item.representedObject().and_then(|object| object.downcast::<ItemFacts>().ok())
}

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "CrateMindMenuHost"]
    struct MenuHost;

    unsafe impl NSObjectProtocol for MenuHost {}
    unsafe impl NSMenuDelegate for MenuHost {
        #[unsafe(method(menuWillOpen:))]
        fn menu_will_open(&self, menu: &NSMenu) { opened(menu); }
        #[unsafe(method(menuDidClose:))]
        fn menu_did_close(&self, menu: &NSMenu) { closed(menu); }
    }
    impl MenuHost {
        #[unsafe(method(pick:))]
        fn pick(&self, item: &NSMenuItem) {
            let (Some(app), Some(facts)) = (with_bar(|bar| bar.app.clone()), facts(item)) else { return };
            let script = pick_script(&facts.ivars().borrow().id);
            if let Some(window) = app.get_webview_window("main") { let _ = window.eval(script); }
        }
    }
);
impl MenuHost {
    fn new(mtm: MainThreadMarker) -> Retained<Self> {
        let this = Self::alloc(mtm).set_ivars(());
        unsafe { msg_send![super(this), init] }
    }
}

struct Bar {
    app: tauri::AppHandle,
    host: Retained<MenuHost>,
    menus: Vec<(&'static str, Retained<NSMenu>)>,
    open: Vec<Retained<NSMenu>>,
}
thread_local! {
    // Main thread only, as everything here but `prime`'s waiting.
    static BAR: RefCell<Option<Bar>> = const { RefCell::new(None) };
}
/// Never held across a call into AppKit that can call back.
fn with_bar<T>(act: impl FnOnce(&mut Bar) -> T) -> Option<T> {
    BAR.with(|bar| bar.borrow_mut().as_mut().map(act))
}

fn opened(menu: &NSMenu) {
    let Some((app, top)) = with_bar(|bar| {
        bar.open.push(menu.retain());
        (bar.app.clone(), bar.menus.iter().any(|(_, own)| std::ptr::eq(&**own, menu)))
    }) else { return };
    show_keys(menu, true);
    ask(&app, top);
}
fn closed(menu: &NSMenu) {
    with_bar(|bar| bar.open.retain(|open| !std::ptr::eq(&**open, menu)));
    show_keys(menu, false);
}
fn show_keys(menu: &NSMenu, shown: bool) {
    for index in 0..menu.numberOfItems() {
        let Some((item, facts)) = menu.itemAtIndex(index).and_then(|item| facts(&item).map(|facts| (item, facts))) else { continue };
        let facts = facts.ivars().borrow();
        let (key, flags) = facts.keys.as_ref().filter(|_| shown).map_or(("", NSEventModifierFlags::empty()), |(key, flags)| (key, *flags));
        item.setKeyEquivalent(&NSString::from_str(key));
        item.setKeyEquivalentModifierMask(flags);
    }
}

static ANSWERED: AtomicBool = AtomicBool::new(false);

fn ask(app: &tauri::AppHandle, opening: bool) {
    let Some(window) = app.get_webview_window("main") else { return };
    let back = app.clone();
    let _ = window.eval_with_callback(ask_script(opening), move |raw| match read_answer(&raw) {
        None => {}
        Some(Err(error)) => crate::applog::note(&format!("menu bar: {error}")),
        Some(Ok(menus)) => {
            ANSWERED.store(true, Ordering::Release);
            let _ = back.run_on_main_thread(move || draw(&menus));
        }
    });
}

/// After the page has loaded: fills the menus before the first one is opened. The page answers once React has drawn it.
pub fn prime(app: &tauri::AppHandle) {
    ANSWERED.store(false, Ordering::Release);
    let app = app.clone();
    std::thread::spawn(move || {
        for _ in 0..40 {
            std::thread::sleep(Duration::from_millis(500));
            if ANSWERED.load(Ordering::Acquire) { return; }
            ask(&app, false);
        }
    });
}

/// Takes over the page's menus of the bar that muda has just set. Main thread, once.
pub fn install(app: &tauri::AppHandle) {
    let Some(mtm) = MainThreadMarker::new() else { return };
    let Some(main) = NSApplication::sharedApplication(mtm).mainMenu() else { return };
    let host = MenuHost::new(mtm);
    let menus: Vec<_> = PAGE_MENUS.iter().filter_map(|(id, title)| {
        let menu = main.itemWithTitle(&NSString::from_str(title))?.submenu()?;
        menu.setDelegate(Some(ProtocolObject::from_ref(&*host)));
        // What stands there until the page has loaded.
        let waiting = Entry::Item { id: String::new(), label: "Φορτώνει…".into(), symbol: None, keys: None, checked: false, disabled: true, tip: None };
        fill(mtm, &menu, &[waiting], &host, &[]);
        Some((*id, menu))
    }).collect();
    for index in 0..main.numberOfItems() {
        let Some(menu) = main.itemAtIndex(index).and_then(|item| item.submenu()) else { continue };
        for (title, symbol) in STANDARD_SYMBOLS {
            if let Some(item) = menu.itemWithTitle(&NSString::from_str(title)) { item.setImage(symbol_image(symbol).as_deref()); }
        }
    }
    BAR.with(|bar| *bar.borrow_mut() = Some(Bar { app: app.clone(), host, menus, open: Vec::new() }));
}

fn draw(answer: &[PageMenu]) {
    let Some(mtm) = MainThreadMarker::new() else { return };
    let Some((host, menus, open)) = with_bar(|bar| (bar.host.clone(), bar.menus.clone(), bar.open.clone())) else { return };
    for page in answer {
        if let Some((_, menu)) = menus.iter().find(|(id, _)| *id == page.id) { fill(mtm, menu, &page.entries, &host, &open); }
    }
}

fn symbol_image(name: &str) -> Option<Retained<NSImage>> {
    NSImage::imageWithSystemSymbolName_accessibilityDescription(&NSString::from_str(name), None)
}

/// Makes `menu` show `entries`: an item of the same kind is changed where it stands, any other is put in, the rest go.
fn fill(mtm: MainThreadMarker, menu: &NSMenu, entries: &[Entry], host: &Retained<MenuHost>, open: &[Retained<NSMenu>]) {
    for (index, entry) in entries.iter().enumerate() {
        let at = index as isize;
        let standing = (at < menu.numberOfItems()).then(|| menu.itemAtIndex(at)).flatten().filter(|item| match entry {
            Entry::Separator => item.isSeparatorItem(),
            Entry::Item { .. } => !item.isSeparatorItem() && item.submenu().is_none(),
            Entry::Sub { .. } => item.submenu().is_some(),
        });
        let item = standing.unwrap_or_else(|| {
            let item = new_item(mtm, entry, host);
            menu.insertItem_atIndex(&item, at);
            item
        });
        match entry {
            Entry::Separator => {}
            Entry::Item { id, label, symbol, keys, checked, disabled, tip } => {
                dress(&item, label, symbol, *disabled, tip);
                item.setState(if *checked { NSControlStateValueOn } else { NSControlStateValueOff });
                if let Some(facts) = facts(&item) {
                    let mut facts = facts.ivars().borrow_mut();
                    facts.id.clone_from(id);
                    facts.keys = keys.as_deref().and_then(key_equivalent);
                }
            }
            Entry::Sub { label, symbol, disabled, tip, entries } => {
                dress(&item, label, symbol, *disabled, tip);
                if let Some(submenu) = item.submenu() { fill(mtm, &submenu, entries, host, open); }
            }
        }
    }
    while menu.numberOfItems() > entries.len() as isize { menu.removeItemAtIndex(menu.numberOfItems() - 1); }
    if open.iter().any(|open| std::ptr::eq(&**open, menu)) { show_keys(menu, true); }
}

fn new_item(mtm: MainThreadMarker, entry: &Entry, host: &Retained<MenuHost>) -> Retained<NSMenuItem> {
    if matches!(entry, Entry::Separator) { return NSMenuItem::separatorItem(mtm); }
    let item = NSMenuItem::new(mtm);
    // The keys are the app's own words for them, on every keyboard layout.
    item.setAllowsAutomaticKeyEquivalentLocalization(false);
    unsafe { item.setRepresentedObject(Some(&ItemFacts::new())) };
    if matches!(entry, Entry::Sub { .. }) {
        let submenu = NSMenu::new(mtm);
        submenu.setAutoenablesItems(false);
        submenu.setDelegate(Some(ProtocolObject::from_ref(&**host)));
        item.setSubmenu(Some(&submenu));
    } else {
        let target: &AnyObject = host;
        unsafe {
            item.setTarget(Some(target));
            item.setAction(Some(sel!(pick:)));
        }
    }
    item
}

fn dress(item: &NSMenuItem, label: &str, symbol: &Option<String>, disabled: bool, tip: &Option<String>) {
    item.setTitle(&NSString::from_str(label));
    item.setEnabled(!disabled);
    item.setToolTip(tip.as_deref().map(NSString::from_str).as_deref());
    let Some(facts) = facts(item) else { return };
    let mut facts = facts.ivars().borrow_mut();
    if facts.symbol != *symbol {
        item.setImage(symbol.as_deref().and_then(symbol_image).as_deref());
        facts.symbol.clone_from(symbol);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_pages_answer_is_read_as_it_writes_it() {
        let page = r#"[{"id":"deck-a","entries":[
            {"kind":"item","id":"3.deck-a.0","label":"Παύση","symbol":"pause","keys":"Space"},{"kind":"separator"},
            {"kind":"item","id":"3.deck-a.2","label":"Quantize","checked":true,"disabled":true,"tip":"μόνο με δύο decks"},
            {"kind":"sub","label":"Loop","entries":[{"kind":"item","id":"3.deck-a.3.0","label":"Loop ενεργό","checked":false}]}]}]"#;
        let menus = read_answer(&serde_json::to_string(page).unwrap()).unwrap().unwrap();
        assert_eq!(menus[0].id, "deck-a");
        assert!(matches!(&menus[0].entries[0], Entry::Item { keys: Some(keys), checked: false, disabled: false, .. } if keys == "Space"));
        assert!(matches!(menus[0].entries[1], Entry::Separator));
        assert!(matches!(&menus[0].entries[2], Entry::Item { checked: true, disabled: true, tip: Some(_), .. }));
        assert!(matches!(&menus[0].entries[3], Entry::Sub { entries, .. } if entries.len() == 1));
        // No page yet, or one that threw: the menus stay as they are.
        for quiet in ["", "null", "\"\"", "3"] { assert!(read_answer(quiet).is_none(), "{quiet}"); }
        assert!(read_answer("\"page: TypeError\"").unwrap().is_err());
    }

    #[test]
    fn an_id_reaches_the_page_as_a_quoted_text() {
        assert_eq!(pick_script("3.deck-a.0"), r#"window.dispatchEvent(new CustomEvent('cm:menu',{detail:"3.deck-a.0"}))"#);
        assert!(pick_script(r#"");alert(""#).contains(r#""\");alert(\"""#));
    }

    #[test]
    fn the_apps_words_for_keys_become_key_equivalents() {
        let command = NSEventModifierFlags::Command;
        let shift = NSEventModifierFlags::Shift;
        for (text, key, flags) in [
            ("⌘B", "b", command), ("⌘⇧O", "o", command | shift), ("⌘.", ".", command), ("⌘\\", "\\", command), ("⌘[", "[", command),
            ("Space", " ", NSEventModifierFlags::empty()), ("⇧←", "\u{F702}", shift), ("?", "?", NSEventModifierFlags::empty()), ("I", "i", NSEventModifierFlags::empty()),
        ] { assert_eq!(key_equivalent(text), Some((key.to_string(), flags)), "{text}"); }
        for none in ["", "⌘", "1–8", "Home"] { assert_eq!(key_equivalent(none), None, "{none}"); }
    }

    #[test]
    fn the_page_and_the_shell_name_the_same_menus_and_every_symbol_exists() {
        let ids = PAGE_MENUS.map(|(id, _)| format!("\"{id}\"")).join(", ");
        assert!(include_str!("../../../frontend/src/lib/nativeMenu.ts").contains(&format!("PAGE_MENUS = [{ids}] as const")));
        let page: Vec<&str> = include_str!("../../../frontend/src/lib/menuSymbols.ts").lines()
            .filter(|line| line.starts_with("  [")).filter_map(|line| line.split('"').nth(1)).collect();
        assert!(page.len() > 50, "{}", page.len());
        for symbol in page.into_iter().chain(STANDARD_SYMBOLS.map(|(_, symbol)| symbol)) { assert!(symbol_image(symbol).is_some(), "{symbol}"); }
    }
}
