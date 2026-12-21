// Opens a page in the Mac app's own web engine (WKWebView) at a given window size, prints where the named boxes stand
// and captures the window. For .claude/rules/whole-pixels.md: Chromium snaps boxes differently, so only WebKit shows
// whether a surface is sharp in the app.
//
//   swiftc -O scripts/desktop/webkit_shot.swift -o /tmp/webkit_shot
//   /tmp/webkit_shot <page.html | http://localhost:…> <out.png> <width> <height> [css selector …]
//
// Every selector's getBoundingClientRect() is printed, with FRACTIONAL beside one that is not on whole pixels. Run it
// at an even and at an odd width and height. The window is borderless, ordered behind the others and never takes
// focus; the capture is of this program's own window, so it needs no screen-recording permission. Pass only pages
// built from synthetic fixtures: never the live dataset.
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
// A window behind others stops drawing unless occlusion detection is off.
let occlusion = NSSelectorFromString("_setWindowOcclusionDetectionEnabled:")
if window.responds(to: occlusion) {
    typealias Setter = @convention(c) (AnyObject, Selector, Bool) -> Void
    unsafeBitCast(window.method(for: occlusion), to: Setter.self)(window, occlusion, false)
}
let configuration = WKWebViewConfiguration()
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

/// Closes every audio context the page made, gives the output a moment to stop, then ends.
@MainActor func finish(_ code: Int32) {
    web.callAsyncJavaScript("const made = window.__shotAudio || []; await Promise.all(made.map(c => c.close().catch(() => 0))); return made.length",
                            in: nil, in: .page) { result in
        if case .success(let count) = result, let closed = count as? Int, closed > 0 { print("closed \(closed) audio context(s)") }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { exit(code) }
    }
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
// Long enough for entrance animations to end.
DispatchQueue.main.asyncAfter(deadline: .now() + 3.5) {
    web.evaluateJavaScript(probe) { value, error in
        print(value ?? "", error.map { "\($0)" } ?? "")
        // CGWindowListCreateImage is closed to new SDKs but still exported; an own window needs no permission.
        typealias Capture = @convention(c) (CGRect, UInt32, UInt32, UInt32) -> Unmanaged<CGImage>?
        let capture = unsafeBitCast(dlsym(UnsafeMutableRawPointer(bitPattern: -2), "CGWindowListCreateImage"), to: Capture.self)
        guard let image = capture(.null, 8, UInt32(window.windowNumber), 1)?.takeRetainedValue(),
              let png = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:]) else {
            print("no capture")
            finish(1)
            return
        }
        try! png.write(to: URL(fileURLWithPath: out))
        print("saved \(out) \(image.width) x \(image.height)")
        finish(0)
    }
}
app.run()
