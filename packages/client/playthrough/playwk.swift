import Cocoa
import WebKit

// usage: playwk <url> <W> <H> <bot.js> <timeoutSec> [importFile]
// The bot script runs at document end on every page. It talks to the harness through
// window.webkit.messageHandlers.ctl.postMessage({shot: "/abs.png"} | {done: true, code: n} | {log: "..."}).
// Console errors/warnings and uncaught errors are printed as they happen.
let args = CommandLine.arguments
let target = args[1]
let W = Double(args[2])!, Hh = Double(args[3])!
let botSrc = try! String(contentsOfFile: args[4])
let timeout = Double(args[5])!
let importFile: String? = args.count > 6 ? args[6] : nil
let downloadDir = ProcessInfo.processInfo.environment["DL_DIR"] ?? "/tmp"

setvbuf(stdout, nil, _IOLBF, 0)
let activity = ProcessInfo.processInfo.beginActivity(options: [.userInitiated, .latencyCritical, .idleSystemSleepDisabled], reason: "play-through")

func ts() -> String { String(format: "%8.1f", Date().timeIntervalSince(t0)) }
let t0 = Date()
var finished = false
var exitCode: Int32 = 0
var pendingShots: [String] = []
var pendingEvals: [String] = []
var pendingClicks: [(Double, Double)] = []

class Del: NSObject, WKNavigationDelegate, WKScriptMessageHandler, WKUIDelegate, WKDownloadDelegate {
  var loaded = false
  func webView(_ w: WKWebView, didFinish n: WKNavigation!) { loaded = true; print(ts(), "NAV-DONE", w.url?.absoluteString ?? "") }
  func webView(_ w: WKWebView, didFail n: WKNavigation!, withError e: Error) { print(ts(), "NAV-FAIL", e) }
  func webViewWebContentProcessDidTerminate(_ w: WKWebView) { print(ts(), "CRASH web content process terminated"); finished = true; exitCode = 3 }
  func userContentController(_ u: WKUserContentController, didReceive m: WKScriptMessage) {
    if m.name == "log" { print(ts(), "CONSOLE", m.body); return }
    guard let d = m.body as? [String: Any] else { print(ts(), "CTL?", m.body); return }
    if let s = d["shot"] as? String { pendingShots.append(s) }
    if let l = d["log"] as? String { print(ts(), l) }
    if let code = d["eval"] as? String { pendingEvals.append(code) }
    // a native click (a trusted user gesture: what a file chooser needs), at page coordinates
    if let c = d["native"] as? [Double], c.count == 2 { pendingClicks.append((c[0], c[1])) }
    if d["done"] != nil { finished = true; exitCode = Int32((d["code"] as? Int) ?? 0) }
  }
  // downloads (save export): every blob/data link with download= becomes a file in DL_DIR
  func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    if a.shouldPerformDownload || a.request.url?.scheme == "blob" { decisionHandler(.download) } else { decisionHandler(.allow) }
  }
  func webView(_ w: WKWebView, decidePolicyFor r: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
    decisionHandler(r.canShowMIMEType ? .allow : .download)
  }
  func webView(_ w: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
  func webView(_ w: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = self }
  func download(_ d: WKDownload, decideDestinationUsing r: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
    let u = URL(fileURLWithPath: downloadDir).appendingPathComponent(suggestedFilename)
    try? FileManager.default.removeItem(at: u)
    print(ts(), "DOWNLOAD", u.path); completionHandler(u)
  }
  func downloadDidFinish(_ d: WKDownload) { print(ts(), "DOWNLOAD-DONE") }
  func download(_ d: WKDownload, didFailWithError e: Error, resumeData: Data?) { print(ts(), "DOWNLOAD-FAIL", e) }
  // file chooser (save import)
  func webView(_ w: WKWebView, runOpenPanelWith p: WKOpenPanelParameters, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
    if var f = importFile {
      if f == "LATEST" { let fm = FileManager.default; let items = (try? fm.contentsOfDirectory(atPath: downloadDir)) ?? []
        let js = items.filter { $0.hasSuffix(".json") }.map { downloadDir + "/" + $0 }.sorted { ((try? fm.attributesOfItem(atPath: $0)[.modificationDate] as? Date) ?? Date.distantPast) < ((try? fm.attributesOfItem(atPath: $1)[.modificationDate] as? Date) ?? Date.distantPast) }
        f = js.last ?? "" }
      print(ts(), "OPEN-PANEL ->", f); completionHandler([URL(fileURLWithPath: f)]) } else { print(ts(), "OPEN-PANEL (none)"); completionHandler(nil) }
  }
  func webView(_ w: WKWebView, runJavaScriptAlertPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping () -> Void) { print(ts(), "ALERT", m); completionHandler() }
  func webView(_ w: WKWebView, runJavaScriptConfirmPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) { print(ts(), "CONFIRM", m); completionHandler(true) }
}

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let cfg = WKWebViewConfiguration()
let del = Del()
let uc = WKUserContentController()
uc.add(del, name: "log")
uc.add(del, name: "ctl")
let hook = """
(function(){ const post=(k,a)=>{ try{ window.webkit.messageHandlers.log.postMessage(k+': '+Array.from(a).map(x=>{ try{ return x instanceof Error ? (x.message+' '+(x.stack||'').split('\\n').slice(0,3).join(' | ')) : (typeof x==='object'? JSON.stringify(x).slice(0,400) : String(x)); }catch(e){ return String(x);} }).join(' ')); }catch(e){} };
 const oe=console.error, ow=console.warn; console.error=function(){ post('error',arguments); return oe.apply(console,arguments); }; console.warn=function(){ post('warn',arguments); return ow.apply(console,arguments); };
 window.addEventListener('error',e=>post('uncaught',[e.message+' @'+(e.filename||'').split('/').pop()+':'+e.lineno+':'+e.colno]));
 window.addEventListener('unhandledrejection',e=>post('unhandledrejection',[e.reason]));
})();
"""
uc.addUserScript(WKUserScript(source: hook, injectionTime: .atDocumentStart, forMainFrameOnly: true))
if let pre = ProcessInfo.processInfo.environment["PRE_JS"], let preSrc = try? String(contentsOfFile: pre) { uc.addUserScript(WKUserScript(source: preSrc, injectionTime: .atDocumentStart, forMainFrameOnly: true)) }
uc.addUserScript(WKUserScript(source: botSrc, injectionTime: .atDocumentEnd, forMainFrameOnly: true))

// Silence (added by the orchestrator): no game sound reaches the user's speakers.
uc.addUserScript(WKUserScript(source: """
(function(){
  function silence(AC){ if(!AC) return AC;
    var S = function(){ var c = new AC(...arguments); try{ c.suspend(); }catch(e){} c.resume = function(){ return Promise.resolve(); }; return c; };
    S.prototype = AC.prototype; return S; }
  window.AudioContext = silence(window.AudioContext); window.webkitAudioContext = silence(window.webkitAudioContext);
  var mp = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function(){ this.muted = true; this.volume = 0; return mp.apply(this, arguments); };
})();
""", injectionTime: .atDocumentStart, forMainFrameOnly: false))
cfg.userContentController = uc
cfg.websiteDataStore = WKWebsiteDataStore.nonPersistent()
// keep timers and frames running although the window is off screen
func spi(_ obj: NSObject, _ name: String, _ v: Bool) {
  let sel = NSSelectorFromString(name)
  if obj.responds(to: sel) { typealias F = @convention(c) (AnyObject, Selector, Bool) -> Void; unsafeBitCast(obj.method(for: sel), to: F.self)(obj, sel, v) } else { print("no SPI", name) }
}
spi(cfg.preferences, "_setHiddenPageDOMTimerThrottlingEnabled:", false)
spi(cfg.preferences, "_setHiddenPageDOMTimerThrottlingAutoIncreases:", false)
spi(cfg.preferences, "_setPageVisibilityBasedProcessSuppressionEnabled:", false)
spi(cfg.preferences, "_setBackgroundWebContentRunningBoardThrottlingEnabled:", false)
spi(cfg.preferences, "_setShouldTakeNearSuspendedAssertions:", true)
spi(cfg.preferences, "_setDeveloperExtrasEnabled:", true)
let win = NSWindow(contentRect: NSRect(x: -40000, y: -40000, width: W, height: Hh), styleMask: [.borderless], backing: .buffered, defer: false)
win.ignoresMouseEvents = true
win.hasShadow = false
win.collectionBehavior = [.transient, .ignoresCycle, .stationary]
let wv = WKWebView(frame: NSRect(x: 0, y: 0, width: W, height: Hh), configuration: cfg)

// Native page mute (private WebKit API; audio + capture devices) so nothing can play aloud.
do { typealias SetMuted = @convention(c) (AnyObject, Selector, UInt) -> Void
  let sel = NSSelectorFromString("_setPageMuted:")
  if wv.responds(to: sel) { let f = unsafeBitCast(wv.method(for: sel), to: SetMuted.self); f(wv, sel, 1 | 2 | 4 | 8) } }
wv.navigationDelegate = del
wv.uiDelegate = del
spi(wv, "_setWindowOcclusionDetectionEnabled:", false)
win.contentView = wv
win.orderFrontRegardless()
win.setFrameOrigin(NSPoint(x: -40000, y: -40000))
wv.load(URLRequest(url: URL(string: target)!))

func spin(_ ms: Double) { let end = Date().addingTimeInterval(ms / 1000); while Date() < end { RunLoop.main.run(until: Date().addingTimeInterval(0.005)) } }
while !del.loaded && Date().timeIntervalSince(t0) < 30 { spin(20) }
while !finished && Date().timeIntervalSince(t0) < timeout {
  spin(50)
  while let code = pendingEvals.first {
    pendingEvals.removeFirst()
    wv.evaluateJavaScript(code) { r, e in print(ts(), "EVAL", e.map { "\($0)" } ?? "ok") }
  }
  while let c = pendingClicks.first {
    pendingClicks.removeFirst()
    let p = NSPoint(x: c.0, y: Hh - c.1)
    let t = ProcessInfo.processInfo.systemUptime
    if let down = NSEvent.mouseEvent(with: .leftMouseDown, location: p, modifierFlags: [], timestamp: t, windowNumber: win.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1),
       let up = NSEvent.mouseEvent(with: .leftMouseUp, location: p, modifierFlags: [], timestamp: t + 0.08, windowNumber: win.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 0),
       let target = wv.hitTest(p) {
      target.mouseDown(with: down); spin(80); target.mouseUp(with: up)
      print(ts(), "NATIVE-CLICK", c.0, c.1, String(describing: type(of: target)))
    } else { print(ts(), "NATIVE-CLICK failed", c.0, c.1) }
  }
  while let shot = pendingShots.first {
    pendingShots.removeFirst()
    var done = false
    let c = WKSnapshotConfiguration(); c.afterScreenUpdates = true
    wv.takeSnapshot(with: c) { img, e in
      if let img = img, let t = img.tiffRepresentation, let b = NSBitmapImageRep(data: t), let png = b.representation(using: .png, properties: [:]) { try? png.write(to: URL(fileURLWithPath: shot)); print(ts(), "SHOT", shot) } else { print(ts(), "SHOTERR", shot, e as Any) }
      done = true }
    let s0 = Date(); while !done && Date().timeIntervalSince(s0) < 10 { spin(10) }
  }
}
if !finished { print(ts(), "TIMEOUT"); exitCode = 2 }
// a last word from the page
var last = false
wv.evaluateJavaScript("window.__bot && window.__bot.summary ? window.__bot.summary() : 'no summary'") { r, e in print(ts(), "SUMMARY", r ?? e ?? "nil"); last = true }
let s1 = Date(); while !last && Date().timeIntervalSince(s1) < 5 { spin(10) }
ProcessInfo.processInfo.endActivity(activity)
exit(exitCode)
