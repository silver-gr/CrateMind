// Opens a page in the Mac app's own web engine (WKWebView) at a given window size, prints where the named boxes stand
// and captures the window. For .claude/rules/whole-pixels.md: Chromium snaps boxes differently, so only WebKit shows
// whether a surface is sharp in the app.
//
//   swiftc -O scripts/desktop/webkit_shot.swift -o /tmp/webkit_shot
//   /tmp/webkit_shot <page.html | http://localhost:…> <out.png> <width> <height> [css selector …]
//
// Every selector's getBoundingClientRect() is printed, with FRACTIONAL beside one that is not on whole pixels. Run it
// at an even and at an odd width and height. The window is borderless, ordered behind the others and never takes
// focus; the capture is of this program's own window, so it needs no screen-recording permission. Pass pages built
// from a synthetic library by default; a capture of the real one stays out of the repo.
//
// Exit codes: 0 measured, 1 no capture, 2 usage, 3 UNKNOWN: the page could not be seen (screen locked or asleep, page
// drawing no frames as a hidden one does, capture of one flat colour). Then one line says why, and no rects and no
// capture are given: a hidden page still answers with rects, its entrance animations standing still. Report a 3 as
// not measured.
// WEBKIT_SHOT_TEST_UNSEEN=locked | hidden | blank is a test switch for that path: it fakes the lock reading, takes the
// window off the screen or empties the page. Never set it for a measurement.
// WEBKIT_SHOT_CLICK=<css selector> clicks that element once the page stands and measures after what it opened has
// settled: for a surface that only a click shows (a dialog, a menu). No such element: the page is measured as it is.
// WEBKIT_SHOT_STORAGE={"key": value, …} puts those entries into the page's localStorage before its own scripts run (a
// chosen profile, a preference); a value that is not a string is stored as its JSON.
//
// Audio: a page that starts its audio engine opens the Mac's default output, and a script this tool runs counts as a
// user gesture, so nothing holds the engine back. A web process killed while its output runs can leave that output
// held open inside coreaudiod for good (2026-12-21: 56 such leftovers on a USB output, each failing every cycle, kept
// coreaudiod near four cores for days). So every audio context a page makes is noted, and all are closed before exit.
import Cocoa
import WebKit

let args = CommandLine.arguments
guard args.count >= 5, let width = Double(args[3]), let height = Double(args[4]) else {
    print("usage: webkit_shot <page.html | url> <out.png> <width> <height> [css selector …]")
    exit(2)
}
let target = args[1], out = args[2]
let selectors = Array(args.dropFirst(5))

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let window = NSWindow(contentRect: NSRect(x: 60, y: 60, width: width, height: height), styleMask: [.borderless], backing: .buffered, defer: false)
let configuration = WKWebViewConfiguration()
if let storage = ProcessInfo.processInfo.environment["WEBKIT_SHOT_STORAGE"] {
    configuration.userContentController.addUserScript(WKUserScript(source: """
    try {
      const entries = \(storage);
      for (const key in entries) localStorage.setItem(key, typeof entries[key] === "string" ? entries[key] : JSON.stringify(entries[key]));
    } catch {}
    """, injectionTime: .atDocumentStart, forMainFrameOnly: true))
}
configuration.userContentController.addUserScript(WKUserScript(source: """
(() => {
  const made = window.__shotAudio = [];
  for (const name of ["AudioContext", "webkitAudioContext"]) {
    const Real = window[name];
    if (Real) window[name] = class extends Real { constructor(...args) { super(...args); made.push(this); } };
  }
})()
""", injectionTime: .atDocumentStart, forMainFrameOnly: false))
let web = WKWebView(frame: NSRect(x: 0, y: 0, width: width, height: height), configuration: configuration)
// A page behind other windows counts as hidden and stops drawing unless its view's occlusion detection is off.
let occlusion = NSSelectorFromString("_setWindowOcclusionDetectionEnabled:")
if web.responds(to: occlusion) {
    typealias Setter = @convention(c) (AnyObject, Selector, Bool) -> Void
    unsafeBitCast(web.method(for: occlusion), to: Setter.self)(web, occlusion, false)
}
let testUnseen = ProcessInfo.processInfo.environment["WEBKIT_SHOT_TEST_UNSEEN"]

/// Why nothing on this Mac's screen can be seen now, or nil. With occlusion detection off the page itself cannot tell.
func screenUnseen() -> String? {
    guard let session = CGSessionCopyCurrentDictionary() as? [String: Any] else { return "there is no screen session" }
    // The key is there only while the screen is locked.
    if session["CGSSessionScreenIsLocked"] as? Bool == true || testUnseen == "locked" { return "the screen is locked" }
    return CGDisplayIsAsleep(CGMainDisplayID()) != 0 ? "the display is asleep" : nil
}

/// True when every pixel is the same: nothing was drawn.
func isBlank(_ image: CGImage) -> Bool {
    guard let data = image.dataProvider?.data, let bytes = CFDataGetBytePtr(data) else { return false }
    let pixel = image.bitsPerPixel / 8, row = image.width * pixel
    return memcmp(bytes, bytes + pixel, row - pixel) == 0
        && (1..<image.height).allSatisfy { memcmp(bytes, bytes + $0 * image.bytesPerRow, row) == 0 }
}

/// Closes every audio context the page made, gives the output a moment to stop, then ends.
@MainActor func finish(_ code: Int32) {
    web.callAsyncJavaScript("const made = window.__shotAudio || []; await Promise.all(made.map(c => c.close().catch(() => 0))); return made.length",
                            in: nil, in: .page) { result in
        if case .success(let count) = result, let closed = count as? Int, closed > 0 { print("closed \(closed) audio context(s)") }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { exit(code) }
    }
}

@MainActor func unknown(_ reason: String) {
    print("UNKNOWN: not measured, \(reason). No rects and no capture.")
    finish(3)
}
window.contentView = web
window.orderBack(nil)
if target.hasPrefix("http://") || target.hasPrefix("https://") {
    web.load(URLRequest(url: URL(string: target)!))
} else {
    let file = URL(fileURLWithPath: target)
    web.loadFileURL(file, allowingReadAccessTo: file.deletingLastPathComponent())
}

let list = String(data: try! JSONSerialization.data(withJSONObject: selectors), encoding: .utf8)!
let probe = """
(() => \(list).map(s => {
  const el = document.querySelector(s);
  if (!el) return s + ": not found";
  const r = el.getBoundingClientRect();
  const v = [r.x, r.y, r.width, r.height];
  return s + ": " + v.join(", ") + (v.some(n => Math.abs(n - Math.round(n)) > 0.01) ? "  FRACTIONAL" : "");
}).concat("devicePixelRatio " + devicePixelRatio).join("\\n"))()
"""
// Two frames in a row prove that the page is being drawn; a hidden page gets none, and its timer answers instead.
let drawn = """
const frame = () => new Promise(done => requestAnimationFrame(() => done("")));
const late = new Promise(done => setTimeout(() => done("the page draws no frames"), 3000));
return await Promise.race([frame().then(frame), late]);
"""
// Long enough for entrance animations to end.
let settle = 3.5
let click = ProcessInfo.processInfo.environment["WEBKIT_SHOT_CLICK"]
func measure() {
    if testUnseen == "hidden" { window.orderOut(nil) }
    if testUnseen == "blank" { web.evaluateJavaScript("document.documentElement.replaceChildren()", completionHandler: nil) }
    // In a world of its own, so that a page with timers or frames of its own making cannot answer for WebKit.
    web.callAsyncJavaScript(drawn, in: nil, in: .defaultClient) { result in
        guard case .success(let answer) = result, let reason = answer as? String else { return unknown("the page did not answer") }
        guard reason.isEmpty else { return unknown(reason) }
        web.evaluateJavaScript(probe) { value, error in
            // CGWindowListCreateImage is closed to new SDKs but still exported; an own window needs no permission.
            typealias Capture = @convention(c) (CGRect, UInt32, UInt32, UInt32) -> Unmanaged<CGImage>?
            let capture = unsafeBitCast(dlsym(UnsafeMutableRawPointer(bitPattern: -2), "CGWindowListCreateImage"), to: Capture.self)
            let image = capture(.null, 8, UInt32(window.windowNumber), 1)?.takeRetainedValue()
            if let reason = screenUnseen() { return unknown(reason) }
            if let image, isBlank(image) { return unknown("the capture is one flat colour") }
            print(value ?? "", error.map { "\($0)" } ?? "")
            guard let image, let png = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:]) else {
                print("no capture")
                finish(1)
                return
            }
            try! png.write(to: URL(fileURLWithPath: out))
            print("saved \(out) \(image.width) x \(image.height)")
            finish(0)
        }
    }
}
DispatchQueue.main.asyncAfter(deadline: .now() + settle) {
    guard let click, let quoted = String(data: try! JSONEncoder().encode(click), encoding: .utf8) else { return measure() }
    web.evaluateJavaScript("document.querySelector(\(quoted))?.click()") { _, _ in
        DispatchQueue.main.asyncAfter(deadline: .now() + settle) { measure() }
    }
}
app.run()
