// Isolated host for test_library_nav_max.py. Only the final result goes to stdout.
import AppKit
import WebKit

private let viewport = NSSize(width: 2304, height: 1334)
private let fixtureHost = "127.0.0.1"
private let channel = "navMax"

private enum Status: String {
    case pass = "PASS"
    case fail = "FAIL"
    case unknown = "UNKNOWN"

    var exitCode: Int32 {
        switch self {
        case .pass: return 0
        case .fail: return 1
        case .unknown: return 2
        }
    }
}

private func log(_ message: String) {
    FileHandle.standardError.write(Data((message + "\n").utf8))
}

private func report(_ status: Status, _ reason: String, data: [String: Any] = [:]) -> Never {
    var payload = data
    payload["status"] = status.rawValue
    payload["reason"] = reason
    if status != .pass { log(reason) }
    guard let json = try? JSONSerialization.data(withJSONObject: payload, options: [.sortedKeys]) else {
        print(#"{"status":"UNKNOWN","reason":"Could not encode the WKWebView result"}"#)
        exit(Status.unknown.exitCode)
    }
    print(String(decoding: json, as: UTF8.self))
    exit(status.exitCode)
}

@MainActor
private final class Host: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKScriptMessageHandler {
    let url: URL
    let token: String
    let source: String
    private var web: WKWebView?
    private var window: NSWindow?
    private var activity: NSObjectProtocol?
    private var switchDeadline: DispatchWorkItem?
    private var progress: [String: Any]?
    private var initialDisplay: [String: Any]?
    private var ordering = "back"

    init(url: URL, token: String, source: String) {
        self.url = url
        self.token = token
        self.source = source
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let screens = NSScreen.screens.filter {
            $0.frame.width >= viewport.width && $0.frame.height >= viewport.height
        }
        let secondary = screens.first { $0 != NSScreen.main }
        guard let screen = secondary ?? screens.first else {
            finish(.unknown, "No display fits the 2304 × 1334 WKWebView viewport")
        }
        activity = ProcessInfo.processInfo.beginActivity(
            options: .userInitiatedAllowingIdleSystemSleep,
            reason: "CrateMind Library navigation regression test"
        )
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.mediaTypesRequiringUserActionForPlayback = []
        config.userContentController.add(self, name: channel)
        config.userContentController.addUserScript(
            WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        )
        let web = WKWebView(frame: NSRect(origin: .zero, size: viewport), configuration: config)
        web.navigationDelegate = self
        let visible = screen.visibleFrame
        let area = visible.width >= viewport.width && visible.height >= viewport.height ? visible : screen.frame
        let frame = NSRect(
            x: (area.midX - viewport.width / 2).rounded(.down),
            y: (area.midY - viewport.height / 2).rounded(.down),
            width: viewport.width, height: viewport.height
        )
        let window = NSWindow(contentRect: frame, styleMask: .borderless, backing: .buffered, defer: false)
        window.ignoresMouseEvents = true
        window.collectionBehavior = [.ignoresCycle, .stationary]
        window.contentView = web
        self.web = web
        self.window = window
        window.orderBack(nil)

        // Allow the WindowServer to publish the initial occlusion state before loading the page.
        DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(500)) {
            if !self.isWindowVisible, secondary != nil {
                self.ordering = "front"
                window.orderFrontRegardless()
                DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(500)) { self.start() }
            } else {
                self.start()
            }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + .seconds(400)) {
            self.finish(.unknown, "WKWebView did not finish within 400 seconds")
        }
    }

    private func start() {
        guard isWindowVisible, let window, let web, let info = displayInfo() else {
            finish(.unknown, "WKWebView is occluded or has an invalid viewport before loading")
        }
        initialDisplay = info
        for name in [NSWindow.didChangeOcclusionStateNotification, NSWindow.didChangeScreenNotification,
                     NSWindow.didChangeBackingPropertiesNotification] {
            NotificationCenter.default.addObserver(self, selector: #selector(windowChanged(_:)), name: name, object: window)
        }
        let workspace = NSWorkspace.shared.notificationCenter
        for name in [NSWorkspace.willSleepNotification, NSWorkspace.screensDidSleepNotification] {
            workspace.addObserver(self, selector: #selector(sleeping(_:)), name: name, object: nil)
        }
        log("Visible WKWebView on \(window.screen?.localizedName ?? "display"), ordered \(ordering)")
        var request = URLRequest(url: url)
        request.setValue(token, forHTTPHeaderField: "X-CrateMind-Nav-Run")
        web.load(request)
    }

    private var isWindowVisible: Bool {
        guard let window else { return false }
        return window.isVisible && window.occlusionState.contains(.visible)
    }

    private func displayInfo() -> [String: Any]? {
        guard let window, let web, let screen = window.screen, screen.frame.contains(window.frame),
              web.bounds.size == viewport, [1.0, 2.0].contains(window.backingScaleFactor) else { return nil }
        let backing = web.convertToBacking(web.bounds)
        return [
            "viewportWidth": viewport.width, "viewportHeight": viewport.height,
            "backingWidth": backing.width, "backingHeight": backing.height,
            "backingScaleFactor": window.backingScaleFactor, "windowOrdering": ordering,
            "screenName": screen.localizedName, "screenWidth": screen.frame.width, "screenHeight": screen.frame.height,
            "screenNumber": screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber ?? 0
        ]
    }

    @objc private func windowChanged(_ notification: Notification) { checkWindow() }

    private func checkWindow() {
        guard isWindowVisible else { finish(.unknown, "WKWebView became hidden or fully occluded") }
        guard let initialDisplay, let current = displayInfo(),
              NSDictionary(dictionary: initialDisplay).isEqual(to: current) else {
            finish(.unknown, "WKWebView display or backing geometry changed")
        }
    }

    @objc private func sleeping(_ notification: Notification) {
        finish(.unknown, "Mac or display entered sleep during the WKWebView run")
    }

    private func finish(_ status: Status, _ reason: String, data: [String: Any] = [:]) -> Never {
        switchDeadline?.cancel()
        NotificationCenter.default.removeObserver(self)
        NSWorkspace.shared.notificationCenter.removeObserver(self)
        var payload = data
        var native = displayInfo() ?? initialDisplay ?? [:]
        native["windowVisible"] = window?.isVisible ?? false
        native["occlusionVisible"] = window?.occlusionState.contains(.visible) ?? false
        payload["native"] = native
        if let progress { payload["lastProgress"] = progress }
        web?.navigationDelegate = nil
        web?.stopLoading()
        window?.orderOut(nil)
        if let activity { ProcessInfo.processInfo.endActivity(activity) }
        report(status, reason, data: payload)
    }

    private func fixtureOrigin(_ candidate: URL?) -> Bool {
        candidate?.scheme == "http" && candidate?.host == fixtureHost && candidate?.port == url.port
            && candidate?.user == nil && candidate?.password == nil
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let allowed = action.targetFrame != nil && fixtureOrigin(action.request.url) && !action.shouldPerformDownload
        decisionHandler(allowed ? .allow : .cancel)
        if !allowed { finish(.unknown, "WKWebView blocked navigation away from the fixture") }
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigation: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        let response = navigation.response as? HTTPURLResponse
        let allowed = fixtureOrigin(response?.url) && response?.statusCode == 200 && navigation.canShowMIMEType
            && response?.value(forHTTPHeaderField: "Content-Security-Policy")?.isEmpty == false
        decisionHandler(allowed ? .allow : .cancel)
        if !allowed { finish(.unknown, "Invalid WKWebView navigation response or missing fixture CSP") }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        finish(.unknown, "WKWebView could not load the fixture: \(error.localizedDescription)")
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        finish(.unknown, "WKWebView navigation failed: \(error.localizedDescription)")
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        finish(.unknown, "WKWebView content process terminated")
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == channel, message.frameInfo.isMainFrame,
              fixtureOrigin(message.frameInfo.request.url),
              let body = message.body as? String,
              let data = try? JSONSerialization.jsonObject(with: Data(body.utf8)) as? [String: Any],
              let status = data["status"] as? String, let reason = data["reason"] as? String, !reason.isEmpty else {
            finish(.unknown, "Invalid result message from the WKWebView fixture")
        }
        checkWindow()
        if status == "PROGRESS" {
            progress = data
            log(reason)
            switch data["switching"] as? Bool {
            case true where switchDeadline == nil:
                let deadline = DispatchWorkItem { [weak self] in
                    guard let self else { return }
                    self.checkWindow()
                    self.finish(.fail, "Library switch exceeded the native 10-second watchdog: \(reason)")
                }
                switchDeadline = deadline
                DispatchQueue.main.asyncAfter(deadline: .now() + .seconds(10), execute: deadline)
            case false:
                switchDeadline?.cancel()
                switchDeadline = nil
            default:
                break
            }
        } else {
            guard let terminal = Status(rawValue: status) else { finish(.unknown, "Invalid WKWebView result status") }
            finish(terminal, reason, data: data)
        }
    }
}

let arguments = CommandLine.arguments
guard arguments.count == 3, let url = URL(string: arguments[1]),
      url.scheme == "http", url.host == fixtureHost, let port = url.port, (1...65535).contains(port),
      url.user == nil, url.password == nil, url.path == "/library",
      url.query == "q=NavMaxFixture", url.fragment == nil, arguments[2].hasPrefix("/") else {
    report(.unknown, "Usage: library_nav_max 'http://127.0.0.1:<port>/library?q=NavMaxFixture' /absolute/path/to/library_nav_max.js")
}
guard let token = ProcessInfo.processInfo.environment["NAV_MAX_RUN_TOKEN"], !token.isEmpty else {
    report(.unknown, "Missing NAV_MAX_RUN_TOKEN for the isolated fixture")
}
guard let source = try? String(contentsOfFile: arguments[2], encoding: .utf8), !source.isEmpty else {
    report(.unknown, "Could not read the injected library_nav_max.js")
}
MainActor.assumeIsolated {
    let app = NSApplication.shared
    guard app.setActivationPolicy(.accessory) else {
        report(.unknown, "Could not start the WKWebView host without activating it")
    }
    let host = Host(url: url, token: token, source: source)
    app.delegate = host
    withExtendedLifetime(host) { app.run() }
}
report(.unknown, "WKWebView application event loop exited")
