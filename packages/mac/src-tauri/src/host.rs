//! Hosting a LAN game: runs the room server (the `lien-server` sidecar, a Node single
//! executable built by scripts/sidecar.mjs) and tells the page where friends connect.
//!
//! JS (see packages/mac/README.md):
//!   invoke("host_start", { settings })  -> HostStatus   start (or return the running one)
//!   invoke("host_stop")                 -> HostStatus   stop; rooms are saved first
//!   invoke("host_status")               -> HostStatus   poll; LAN addresses are re-read
//!   event "lien-host-exited"            {code, log}     the server stopped on its own
//!
//! The server is started with LIEN_EXIT_ON_STDIN_CLOSE=1 and a pipe on its stdin that
//! only this process holds, so it shuts down (saving its rooms) whenever the app goes
//! away: on host_stop, on quit (RunEvent::Exit), and even if the app crashes.
use crate::lan::{lan_addresses, LanAddress};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Read};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};

/// Tells the page the server exited on its own (the app emits `lien-host-exited`).
pub type Notify = Arc<dyn Fn(Value) + Send + Sync>;

pub const DEFAULT_PORT: u16 = 4560;
/// Ports tried after the asked-for one is busy: port, port+1, ... port+PORT_TRIES-1, then any.
const PORT_TRIES: u16 = 20;
const READY_TIMEOUT: Duration = Duration::from_secs(30);
const STOP_GRACE: Duration = Duration::from_secs(4);
const LOG_LINES: usize = 300;

/// What the page passes to host_start. Every field is optional.
#[derive(Deserialize, Default, Debug, Clone)]
#[serde(rename_all = "camelCase", default)]
pub struct HostSettings {
    /// First port to try (default 4560). If busy, the next free one is used; 0 = any.
    pub port: Option<u16>,
    /// false binds 127.0.0.1 only (nobody else can join). Default true (0.0.0.0).
    pub lan: Option<bool>,
    /// Autosaves, host saves and shutdown saves. Default: <app data>/saves.
    pub save_dir: Option<String>,
    /// Open a room from this save file at start-up (its code and host token come back).
    pub load: Option<String>,
    /// The same, from save JSON the page already holds (written to save_dir first).
    pub load_save: Option<Value>,
    pub ai_delay_ms: Option<u64>,
    pub takeover_ms: Option<u64>,
    pub idle_ms: Option<u64>,
    /// The client build the server offers browsers (LIEN_CLIENT_DIR). Default: the app's
    /// bundled Contents/Resources/www/.
    pub client_dir: Option<String>,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct HostStatus {
    pub running: bool,
    pub starting: bool,
    pub port: Option<u16>,
    pub pid: Option<u32>,
    /// true when bound to 0.0.0.0 (friends can join).
    pub lan: bool,
    /// Room code and host token of a room opened from `load` / `loadSave`.
    pub code: Option<String>,
    pub host_token: Option<String>,
    /// What friends type into a browser: http://<lan ip>:<port>/ , best first.
    pub lan_urls: Vec<String>,
    /// The WebSocket endpoints for the same addresses: ws://<lan ip>:<port>/ws.
    pub ws_urls: Vec<String>,
    /// For this Mac's own window: http://127.0.0.1:<port>/ and ws://127.0.0.1:<port>/ws.
    pub local_url: Option<String>,
    pub local_ws_url: Option<String>,
    pub addresses: Vec<LanAddress>,
    pub save_dir: Option<String>,
    /// The client build passed to the server, and whether the server is serving it
    /// (its ready line names it). When false, lanUrls show the status page only.
    pub client_dir: Option<String>,
    pub serving_client: bool,
    /// The sidecar's LIEN_SERVER_READY payload, as sent.
    pub ready: Option<Value>,
    /// Set when the last server exited (crash, or host_stop).
    pub exit_code: Option<i32>,
    pub error: Option<String>,
    /// The last lines the server printed (stdout and stderr). Only from host_status.
    pub log: Vec<String>,
}

struct Running {
    child: Child,
    /// Dropping this closes the server's stdin, which makes it save and exit.
    stdin: Option<ChildStdin>,
    port: u16,
    lan: bool,
    ready: Value,
    save_dir: PathBuf,
    client_dir: Option<PathBuf>,
}

#[derive(Default)]
struct Inner {
    running: Option<Running>,
    starting: bool,
    last_exit: Option<i32>,
    last_error: Option<String>,
    /// Bumped on every start and stop, so a reader thread for an old server doesn't
    /// report a newer one as exited.
    generation: u64,
}

#[derive(Default, Clone)]
pub struct Host {
    inner: Arc<Mutex<Inner>>,
    log: Arc<Mutex<VecDeque<String>>>,
}

fn push_log(log: &Arc<Mutex<VecDeque<String>>>, line: String) {
    let mut l = log.lock().unwrap();
    if l.len() >= LOG_LINES {
        l.pop_front();
    }
    l.push_back(line);
}

/// The sidecar: next to the app's executable (Contents/MacOS/lien-server in the bundle,
/// target/<profile>/lien-server under `tauri dev`). LIEN_SIDECAR overrides it.
pub(crate) fn sidecar_path() -> Result<PathBuf, String> {
    if let Ok(p) = std::env::var("LIEN_SIDECAR") {
        return Ok(PathBuf::from(p));
    }
    let exe = std::env::current_exe().map_err(|e| format!("cannot find the app: {e}"))?;
    let dir = exe.parent().ok_or("cannot find the app's folder")?;
    let p = dir.join("lien-server");
    if p.exists() {
        Ok(p)
    } else {
        Err(format!("the room server is missing from the app ({})", p.display()))
    }
}

fn port_free(host: &str, port: u16) -> bool {
    TcpListener::bind((host, port)).is_ok()
}

/// The ports to try, in order: the asked-for one and the next few that are free now,
/// then 0 (the OS picks).
fn candidate_ports(host: &str, first: u16) -> Vec<u16> {
    if first == 0 {
        return vec![0];
    }
    let mut v: Vec<u16> = (0..PORT_TRIES)
        .filter_map(|i| first.checked_add(i))
        .filter(|&p| port_free(host, p))
        .take(3)
        .collect();
    v.push(0);
    v
}

fn status_of(inner: &Inner, log: Option<&Arc<Mutex<VecDeque<String>>>>) -> HostStatus {
    let mut s = HostStatus {
        starting: inner.starting,
        exit_code: inner.last_exit,
        error: inner.last_error.clone(),
        log: log.map(|l| l.lock().unwrap().iter().cloned().collect()).unwrap_or_default(),
        ..Default::default()
    };
    if let Some(r) = &inner.running {
        let addresses = if r.lan { lan_addresses() } else { vec![] };
        s.running = true;
        s.port = Some(r.port);
        s.pid = Some(r.child.id());
        s.lan = r.lan;
        s.lan_urls = addresses.iter().map(|a| format!("http://{}:{}/", a.address, r.port)).collect();
        s.ws_urls = addresses.iter().map(|a| format!("ws://{}:{}/ws", a.address, r.port)).collect();
        s.local_url = Some(format!("http://127.0.0.1:{}/", r.port));
        s.local_ws_url = Some(format!("ws://127.0.0.1:{}/ws", r.port));
        s.addresses = addresses;
        s.save_dir = Some(r.save_dir.display().to_string());
        s.client_dir = r.client_dir.as_ref().map(|p| p.display().to_string());
        s.serving_client = r.ready.get("clientDir").map(|v| !v.is_null()).unwrap_or(false);
        s.ready = Some(r.ready.clone());
        if let Some(l) = r.ready.get("loaded") {
            s.code = l.get("room").and_then(Value::as_str).map(String::from);
            s.host_token = l.get("hostToken").and_then(Value::as_str).map(String::from);
        }
        s.exit_code = None;
        s.error = None;
    }
    s
}

/// Reap a server that died on its own, so status reflects it.
fn reap(inner: &mut Inner) {
    if let Some(r) = inner.running.as_mut() {
        if let Ok(Some(st)) = r.child.try_wait() {
            inner.last_exit = st.code();
            inner.last_error = Some(format!("the room server stopped ({st})"));
            inner.running = None;
        }
    }
}

enum Spawned {
    Ready(Running),
    /// Exited before it was ready; `busy` when the port was taken.
    Failed { msg: String, busy: bool },
}

impl Host {
    fn spawn_once(&self, notify: &Notify, exe: &Path, args: &[String], port: u16, lan: bool, save_dir: &Path, www: Option<&PathBuf>, generation: u64) -> Spawned {
        let mut cmd = Command::new(exe);
        cmd.args(args)
            .arg("--port")
            .arg(port.to_string())
            .env("LIEN_EXIT_ON_STDIN_CLOSE", "1")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        if let Some(w) = www {
            cmd.env("LIEN_CLIENT_DIR", w);
        }
        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => return Spawned::Failed { msg: format!("could not start the room server: {e}"), busy: false },
        };
        push_log(&self.log, format!("[host] started {} (pid {}) on port {}", exe.display(), child.id(), port));
        let stdin = child.stdin.take();
        let stdout = child.stdout.take().unwrap();
        let stderr = child.stderr.take().unwrap();

        let (tx, rx) = mpsc::channel::<Value>();
        let log = self.log.clone();
        let host = self.clone();
        let notify2 = notify.clone();
        std::thread::spawn(move || {
            let mut tx = Some(tx);
            for line in BufReader::new(stdout).lines() {
                let Ok(line) = line else { break };
                if let Some(json) = line.strip_prefix("LIEN_SERVER_READY ") {
                    if let (Some(t), Ok(v)) = (tx.as_ref(), serde_json::from_str::<Value>(json)) {
                        let _ = t.send(v);
                        tx = None;
                    }
                }
                push_log(&log, line);
            }
            drop(tx);
            // stdout closed: the server has exited (or is about to).
            host.on_exit(&notify2, generation);
        });
        let log = self.log.clone();
        let mut err_thread = Some(std::thread::spawn(move || {
            let mut r = BufReader::new(stderr);
            let mut buf = Vec::new();
            loop {
                buf.clear();
                match r.by_ref().take(64 * 1024).read_until(b'\n', &mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(_) => push_log(&log, format!("! {}", String::from_utf8_lossy(&buf).trim_end())),
                }
            }
        }));

        let deadline = Instant::now() + READY_TIMEOUT;
        loop {
            match rx.recv_timeout(Duration::from_millis(200)) {
                Ok(ready) => {
                    let port = ready.get("port").and_then(Value::as_u64).map(|p| p as u16).unwrap_or(port);
                    return Spawned::Ready(Running { child, stdin, port, lan, ready, save_dir: save_dir.to_path_buf(), client_dir: www.cloned() });
                }
                Err(mpsc::RecvTimeoutError::Disconnected) => {
                    let _ = child.wait();
                    // Its stderr (where the reason is) ends when it exits.
                    if let Some(t) = err_thread.take() {
                        let _ = t.join();
                    }
                    let tail: Vec<String> = self.log.lock().unwrap().iter().rev().take(6).cloned().collect();
                    let tail: Vec<String> = tail.into_iter().rev().collect();
                    let busy = tail.iter().any(|l| l.contains("EADDRINUSE"));
                    return Spawned::Failed { msg: format!("the room server stopped before it was ready: {}", tail.join(" | ")), busy };
                }
                Err(mpsc::RecvTimeoutError::Timeout) if Instant::now() > deadline => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Spawned::Failed { msg: "the room server did not start in time".into(), busy: false };
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {}
            }
        }
    }

    fn on_exit(&self, notify: &Notify, generation: u64) {
        let mut inner = self.inner.lock().unwrap();
        if inner.generation != generation || inner.running.is_none() {
            return; // an old server, or one host_stop already took care of
        }
        // Give the process a moment to finish exiting after closing stdout.
        let mut code = None;
        if let Some(r) = inner.running.as_mut() {
            for _ in 0..20 {
                if let Ok(Some(st)) = r.child.try_wait() {
                    code = st.code();
                    break;
                }
                std::thread::sleep(Duration::from_millis(50));
            }
        }
        if code.is_none() {
            // Still alive with stdout closed: treat as gone and make sure it is.
            if let Some(mut r) = inner.running.take() {
                let _ = r.child.kill();
                let _ = r.child.wait();
            }
        }
        inner.running = None;
        inner.last_exit = code;
        inner.last_error = Some("the room server stopped".into());
        let log: Vec<String> = self.log.lock().unwrap().iter().rev().take(20).cloned().collect::<Vec<_>>().into_iter().rev().collect();
        drop(inner);
        notify(serde_json::json!({ "code": code, "log": log }));
    }

    /// Start from the app: default save folder <app data>/saves, default client the bundled www/.
    pub fn start(&self, app: &AppHandle, mut settings: HostSettings) -> Result<HostStatus, String> {
        let paths = app.path();
        if settings.save_dir.is_none() {
            let d = paths.app_data_dir().map_err(|e| format!("no app data folder: {e}"))?.join("saves");
            settings.save_dir = Some(d.display().to_string());
        }
        if settings.client_dir.is_none() {
            settings.client_dir = paths
                .resource_dir()
                .ok()
                .map(|r| r.join("www"))
                .filter(|p| p.join("index.html").exists())
                .map(|p| p.display().to_string());
        }
        let app = app.clone();
        let notify: Notify = Arc::new(move |v| {
            let _ = app.emit("lien-host-exited", v);
        });
        self.start_with(settings, notify)
    }

    pub fn start_with(&self, settings: HostSettings, notify: Notify) -> Result<HostStatus, String> {
        let generation;
        {
            let mut inner = self.inner.lock().unwrap();
            reap(&mut inner);
            if inner.running.is_some() {
                return Ok(status_of(&inner, None));
            }
            if inner.starting {
                return Err("the room server is already starting".into());
            }
            inner.starting = true;
            inner.generation += 1;
            generation = inner.generation;
        }
        let result = self.start_inner(&notify, settings, generation);
        let mut inner = self.inner.lock().unwrap();
        inner.starting = false;
        match result {
            Ok(r) => {
                inner.running = Some(r);
                inner.last_exit = None;
                inner.last_error = None;
                Ok(status_of(&inner, None))
            }
            Err(e) => {
                inner.last_error = Some(e.clone());
                Err(e)
            }
        }
    }

    fn start_inner(&self, notify: &Notify, s: HostSettings, generation: u64) -> Result<Running, String> {
        let exe = sidecar_path()?;
        let lan = s.lan.unwrap_or(true);
        let bind = if lan { "0.0.0.0" } else { "127.0.0.1" };
        let save_dir = PathBuf::from(s.save_dir.as_deref().ok_or("no save folder")?);
        std::fs::create_dir_all(&save_dir).map_err(|e| format!("cannot create {}: {e}", save_dir.display()))?;
        let www = s.client_dir.as_ref().map(PathBuf::from);

        let mut args: Vec<String> = vec!["--host".into(), bind.into(), "--save-dir".into(), save_dir.display().to_string()];
        let load = match (&s.load, &s.load_save) {
            (Some(p), _) => Some(PathBuf::from(p)),
            (None, Some(v)) => {
                let p = save_dir.join(format!("loaded-{}.json", std::process::id()));
                std::fs::write(&p, serde_json::to_vec(v).map_err(|e| e.to_string())?).map_err(|e| format!("cannot write {}: {e}", p.display()))?;
                Some(p)
            }
            _ => None,
        };
        if let Some(p) = load {
            args.push("--load".into());
            args.push(p.display().to_string());
        }
        for (flag, v) in [("--ai-delay", s.ai_delay_ms), ("--takeover", s.takeover_ms), ("--idle", s.idle_ms)] {
            if let Some(v) = v {
                args.push(flag.into());
                args.push(v.to_string());
            }
        }

        let mut last = String::from("no port to try");
        for port in candidate_ports(bind, s.port.unwrap_or(DEFAULT_PORT)) {
            match self.spawn_once(notify, &exe, &args, port, lan, &save_dir, www.as_ref(), generation) {
                Spawned::Ready(r) => return Ok(r),
                Spawned::Failed { msg, busy } => {
                    push_log(&self.log, format!("[host] {msg}"));
                    last = msg;
                    if !busy {
                        break;
                    }
                }
            }
        }
        Err(last)
    }

    /// Close the server's stdin (it saves its rooms and exits), wait a little, then kill.
    pub fn stop(&self) -> HostStatus {
        let mut inner = self.inner.lock().unwrap();
        inner.generation += 1;
        if let Some(mut r) = inner.running.take() {
            drop(r.stdin.take());
            let deadline = Instant::now() + STOP_GRACE;
            let mut code = None;
            loop {
                match r.child.try_wait() {
                    Ok(Some(st)) => {
                        code = st.code();
                        break;
                    }
                    Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(50)),
                    _ => {
                        let _ = r.child.kill();
                        let _ = r.child.wait();
                        push_log(&self.log, "[host] the room server did not stop in time and was killed".into());
                        break;
                    }
                }
            }
            push_log(&self.log, format!("[host] stopped (exit {code:?})"));
            inner.last_exit = code;
            inner.last_error = None;
        }
        status_of(&inner, None)
    }

    pub fn status(&self) -> HostStatus {
        let mut inner = self.inner.lock().unwrap();
        reap(&mut inner);
        status_of(&inner, Some(&self.log))
    }
}

// ------------------------------------------------------------------ commands

#[tauri::command]
pub async fn host_start(app: AppHandle, host: State<'_, Host>, settings: Option<HostSettings>) -> Result<HostStatus, String> {
    let host = host.inner().clone();
    tauri::async_runtime::spawn_blocking(move || host.start(&app, settings.unwrap_or_default()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn host_stop(host: State<'_, Host>) -> Result<HostStatus, String> {
    let host = host.inner().clone();
    tauri::async_runtime::spawn_blocking(move || host.stop()).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub fn host_status(host: State<'_, Host>) -> HostStatus {
    host.status()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn busy_ports_are_skipped() {
        let hold = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let busy = hold.local_addr().unwrap().port();
        let c = candidate_ports("127.0.0.1", busy);
        assert!(!c.contains(&busy));
        assert_eq!(*c.last().unwrap(), 0);
    }

    #[test]
    fn settings_parse_from_camel_case() {
        let s: HostSettings = serde_json::from_str(r#"{"port":4600,"lan":false,"saveDir":"/tmp/x","aiDelayMs":0}"#).unwrap();
        assert_eq!(s.port, Some(4600));
        assert_eq!(s.lan, Some(false));
        assert_eq!(s.save_dir.as_deref(), Some("/tmp/x"));
        assert_eq!(s.ai_delay_ms, Some(0));
        let d: HostSettings = serde_json::from_str("{}").unwrap();
        assert!(d.port.is_none());
    }

    /// Drives the real sidecar (src-tauri/binaries/lien-server-<host triple>) through
    /// Host: start, a second start returns the same server, /healthz answers on every
    /// LAN URL, stop shuts it down cleanly, and a crash is reported. (Skipping a busy
    /// port is busy_ports_are_skipped.) Skipped unless LIEN_TEST_PORT names a free port.
    #[test]
    fn real_sidecar_lifecycle() {
        let Ok(port) = std::env::var("LIEN_TEST_PORT").map(|p| p.parse::<u16>().unwrap()) else {
            eprintln!("skipped: set LIEN_TEST_PORT");
            return;
        };
        let triple = if cfg!(target_arch = "aarch64") { "aarch64-apple-darwin" } else { "x86_64-apple-darwin" };
        let bin = Path::new(env!("CARGO_MANIFEST_DIR")).join("binaries").join(format!("lien-server-{triple}"));
        std::env::set_var("LIEN_SIDECAR", &bin);
        let dir = std::env::temp_dir().join(format!("lien-host-test-{}", std::process::id()));
        let exited = Arc::new(Mutex::new(Vec::<Value>::new()));
        let ex2 = exited.clone();
        let notify: Notify = Arc::new(move |v| ex2.lock().unwrap().push(v));
        let get = |url: &str| -> String {
            use std::io::Write;
            let u = url.trim_start_matches("http://");
            let (hostport, path) = u.split_once('/').unwrap();
            let mut s = std::net::TcpStream::connect(hostport).unwrap();
            write!(s, "GET /{path} HTTP/1.0\r\nHost: {hostport}\r\n\r\n").unwrap();
            let mut out = String::new();
            s.read_to_string(&mut out).unwrap();
            out
        };

        let host = Host::default();
        let www = Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("www");
        let settings = HostSettings {
            port: Some(port),
            save_dir: Some(dir.display().to_string()),
            ai_delay_ms: Some(0),
            client_dir: Some(www.display().to_string()),
            ..Default::default()
        };
        let st = host.start_with(settings.clone(), notify.clone()).expect("start");
        assert!(st.running);
        assert_eq!(st.port, Some(port));
        let p = st.port.unwrap();
        assert!(st.lan);
        assert_eq!(st.local_url.as_deref(), Some(format!("http://127.0.0.1:{p}/").as_str()));
        assert!(get(&format!("http://127.0.0.1:{p}/healthz")).ends_with("ok"));
        for u in &st.lan_urls {
            assert!(get(&format!("{u}healthz")).ends_with("ok"), "{u}");
        }
        eprintln!("lanUrls {:?}", st.lan_urls);
        // The game itself (packages/mac/www, the client build) is what a friend's browser gets.
        if www.join("index.html").exists() {
            assert!(st.serving_client, "ready: {:?}", st.ready);
            let page = get(st.lan_urls.first().unwrap_or(st.local_url.as_ref().unwrap()));
            assert!(page.starts_with("HTTP/1.1 200"), "{}", &page[..page.len().min(200)]);
            assert!(!page.contains("<title>Lien &amp; Ledger server</title>"), "got the status page, not the game");
        }
        let again = host.start_with(settings.clone(), notify.clone()).unwrap();
        assert_eq!(again.pid, st.pid);
        assert!(host.status().log.iter().any(|l| l.starts_with("LIEN_SERVER_READY")));

        // host_stop: stdin closes, the server exits by itself (no kill), the port frees.
        let stopped = host.stop();
        assert!(!stopped.running);
        assert_eq!(stopped.exit_code, Some(0));
        assert!(host.status().log.iter().any(|l| l.contains("stdin closed")));
        assert!(port_free("0.0.0.0", p));

        // A crash (SIGKILL from outside) is noticed and reported.
        let st = host.start_with(settings, notify).unwrap();
        unsafe { libc::kill(st.pid.unwrap() as i32, libc::SIGKILL) };
        for _ in 0..100 {
            if !exited.lock().unwrap().is_empty() {
                break;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        assert_eq!(exited.lock().unwrap().len(), 1);
        let s = host.status();
        assert!(!s.running);
        assert!(s.error.is_some());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
