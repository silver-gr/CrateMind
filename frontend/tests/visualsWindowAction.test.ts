import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

// «Οπτικά» in a window of its own: one native action, named the same in the page, the backend and the shell, and checked
// by both of them (the page never names an address: the shell builds the window on this launch's backend itself).
test("the visuals window's action is known to the three layers and takes one of three shapes", () => {
  expect(read("../src/lib/desktopRuntime.ts")).toMatch(/export type NativeAction = [^;]*\| "visuals_window";/);
  const backend = read("../../backend/app/desktop_runtime/native_actions.py");
  expect(backend).toContain('elif req.action == "visuals_window":');
  expect(backend).toContain('arguments == {"open": True} or arguments == {"close": True}');
  expect(backend).toContain('set(arguments) == {"fullscreen"} and type(arguments["fullscreen"]) is bool');
  const shell = read("../../native/src-tauri/src/lib.rs");
  expect(shell).toContain('if action == "visuals_window" {');
  expect(shell).toContain('native_actions::strict_keys(arguments, &["open", "close", "fullscreen"])?;');
  // It builds on a blank page, takes the session cookie itself, then goes to the backend's page with the mark.
  const open = shell.slice(shell.indexOf("fn open_visuals_window("), shell.indexOf("fn close_visuals_window("));
  expect(open).toContain('WebviewUrl::External(blank)');
  expect(open.indexOf("security::install_cookie(&window, origin, cookie_name, secret)")).toBeGreaterThan(open.indexOf(".build()"));
  expect(open.indexOf("window.navigate(visuals_url(origin))")).toBeGreaterThan(open.indexOf("security::install_cookie("));
  expect(shell).toContain('url.set_query(Some("visuals-window=1"));');
  // It leaves the backend's origin for nothing, opens no window, has no developer tools and gets no capability.
  // Only the visuals document itself: another page of the backend would boot a second full app with its own player.
  expect(open).toContain('.on_navigation(move |url| url.as_str() == "about:blank" || *url == page)');
  expect(open).toContain(".on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)");
  expect(open).toContain(".devtools(false)");
  expect(open).not.toContain("add_capability");
  // The backend it shows stops: the window goes first.
  expect(shell).toMatch(/close_visuals_window\(window\.app_handle\(\)\);\s*running\.stop\(\);/);
  expect(shell).toMatch(/fn show_splash[^}]*close_visuals_window\(window\.app_handle\(\)\);/);
});
