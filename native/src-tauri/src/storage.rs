use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use tauri::Manager;
#[derive(Default, Deserialize, Serialize)]
pub struct Geometry {
    pub width: u32,
    pub height: u32,
    pub x: i32,
    pub y: i32,
    pub maximized: bool,
}
pub fn app_data(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let args: Vec<String> = std::env::args().collect();
    // Explicit fixture-only seam for installed-artifact QA. Never follows environment overrides.
    let path = if let Some(i) = args.iter().position(|arg| arg == "--qa-app-data") {
        let path = PathBuf::from(args.get(i + 1).ok_or("Λείπει φάκελος δοκιμής")?);
        if !path.is_absolute() || !path.join(".cratemind-qa-fixture").is_file() {
            return Err("Ο φάκελος δοκιμής απαιτεί .cratemind-qa-fixture".into());
        }
        path
    } else {
        app.path().app_data_dir().map_err(|e| e.to_string())?
    };
    std::fs::create_dir_all(&path).map_err(|e| e.to_string())?;
    Ok(path)
}
pub fn load_geometry(root: &Path) -> Option<Geometry> {
    let value: Geometry =
        serde_json::from_slice(&std::fs::read(root.join("window.json")).ok()?).ok()?;
    (value.width >= 640 && value.width <= 16384 && value.height >= 480 && value.height <= 16384)
        .then_some(value)
}
pub fn load_theme(root: &Path) -> &'static str {
    let path = root.join("preferences.json");
    if std::fs::metadata(&path).map_or(true, |value| value.len() > 512 * 1024) {
        return "dark";
    }
    let preferences = std::fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok());
    match preferences
        .as_ref()
        .and_then(|value| value.get("cratemind-theme"))
        .and_then(|value| value.as_str())
    {
        Some("light") => "light",
        _ => "dark",
    }
}
pub fn save_geometry(root: &Path, window: &tauri::WebviewWindow) {
    if let (Ok(size), Ok(position), Ok(maximized)) = (
        window.inner_size(),
        window.outer_position(),
        window.is_maximized(),
    ) {
        let value = Geometry {
            width: size.width,
            height: size.height,
            x: position.x,
            y: position.y,
            maximized,
        };
        if let Ok(bytes) = serde_json::to_vec(&value) {
            let temporary = root.join("window.json.tmp");
            if std::fs::write(&temporary, bytes).is_ok() {
                let _ = std::fs::rename(temporary, root.join("window.json"));
            }
        }
    }
}
/// «Αυτόματες ενημερώσεις» (`Prefs.updateCheck`, frontend lib/prefs.ts), read from the page's saved preferences: the
/// key "cratemind:prefs:v1" holds the preferences as a JSON string. A missing file, key or field reads as on (the
/// default); a file that exists but is too large, unreadable or not JSON reads as off, with the reason.
pub const PREFS_KEY: &str = "cratemind:prefs:v1";
pub const UPDATE_SWITCH: &str = "updateCheck";
pub fn load_update_switch(root: &Path) -> Result<bool, String> {
    let path = root.join("preferences.json");
    let size = match std::fs::metadata(&path) {
        Ok(meta) => meta.len(),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(true),
        Err(error) => return Err(format!("preferences unreadable: {error}")),
    };
    if size > 512 * 1024 {
        return Err("preferences too large".into());
    }
    let bytes = std::fs::read(&path).map_err(|error| format!("preferences unreadable: {error}"))?;
    let file: serde_json::Value = serde_json::from_slice(&bytes).map_err(|_| "preferences are not JSON".to_string())?;
    let Some(blob) = file.get(PREFS_KEY) else { return Ok(true) };
    let prefs: serde_json::Value = blob
        .as_str()
        .and_then(|text| serde_json::from_str(text).ok())
        .ok_or_else(|| "saved preferences are not JSON".to_string())?;
    Ok(prefs.get(UPDATE_SWITCH).and_then(|value| value.as_bool()).unwrap_or(true))
}
#[cfg(test)]
mod tests {
    use super::*;
    fn folder(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("cm-switch-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }
    #[test]
    fn the_update_switch_is_on_unless_saved_off_and_off_when_the_file_cannot_be_read() {
        let dir = folder("a");
        assert_eq!(load_update_switch(&dir), Ok(true), "no file");
        let write = |text: &str| std::fs::write(dir.join("preferences.json"), text).unwrap();
        write(r#"{"cratemind-theme":"light"}"#);
        assert_eq!(load_update_switch(&dir), Ok(true), "no key");
        write(r#"{"cratemind:prefs:v1":"{\"theme\":\"dark\"}"}"#);
        assert_eq!(load_update_switch(&dir), Ok(true), "no field");
        write(r#"{"cratemind:prefs:v1":"{\"updateCheck\":false}"}"#);
        assert_eq!(load_update_switch(&dir), Ok(false));
        write(r#"{"cratemind:prefs:v1":"{\"updateCheck\":true}"}"#);
        assert_eq!(load_update_switch(&dir), Ok(true));
        write("not json");
        assert!(load_update_switch(&dir).is_err());
        write(r#"{"cratemind:prefs:v1":"{oops"}"#);
        assert!(load_update_switch(&dir).is_err());
        write(r#"{"cratemind:prefs:v1":5}"#);
        assert!(load_update_switch(&dir).is_err());
        write(&format!(r#"{{"pad":"{}"}}"#, "x".repeat(600 * 1024)));
        assert!(load_update_switch(&dir).is_err(), "too large");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
