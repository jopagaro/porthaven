//! The solo typewriter: the bundled `lien-server` sidecar in Notary-only mode, for single-player games (whose engine
//! runs in the page, so there is no room server to ask).
//!
//! JS (see packages/mac/README.md):
//!   invoke("notary_start") -> { port, token }   start it (or return the one running); lazily, on the first draft
//!   invoke("notary_stop")  -> null              stop it
//!
//! The page then calls http://127.0.0.1:<port>/notary/{draft,review,status} with `Authorization: Bearer <token>`
//! (packages/server/src/notary-http.ts). The token is 32 random bytes made here for each start and handed to the
//! sidecar in its environment (LIEN_NOTARY_TOKEN), so it never passes through stdout or a log. The service binds
//! 127.0.0.1 only. The OpenAI key stays in the Keychain: the sidecar reads it there itself when a call is about to
//! be made; nothing here touches it, and no command returns it.
//!
//! Like the room server, it runs with LIEN_EXIT_ON_STDIN_CLOSE=1 and a stdin pipe only this process holds, so it
//! exits whenever the app goes away (notary_stop, quit, or a crash).
use serde::Serialize;
use serde_json::Value;
use std::fs::File;
use std::io::{BufRead, BufReader, Read};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::State;

const READY_PREFIX: &str = "LIEN_NOTARY_READY ";
const READY_TIMEOUT: Duration = Duration::from_secs(30);
const STOP_GRACE: Duration = Duration::from_secs(2);

/// Where the page reaches the Notary: http://127.0.0.1:<port>/, with this bearer token.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NotaryEndpoint {
    pub port: u16,
    pub token: String,
}

struct Running {
    child: Child,
    /// Dropping this closes the sidecar's stdin, which makes it exit.
    stdin: Option<ChildStdin>,
    endpoint: NotaryEndpoint,
}

#[derive(Default, Clone)]
pub struct NotarySidecar {
    inner: Arc<Mutex<Option<Running>>>,
}

/// 32 bytes from the system's random source, as hex.
fn random_token() -> Result<String, String> {
    let mut buf = [0u8; 32];
    File::open("/dev/urandom").and_then(|mut f| f.read_exact(&mut buf)).map_err(|e| format!("no random source: {e}"))?;
    Ok(buf.iter().map(|b| format!("{b:02x}")).collect())
}

/// The port from a `LIEN_NOTARY_READY {"port":…}` line.
fn ready_port(line: &str) -> Option<u16> {
    let json = line.strip_prefix(READY_PREFIX)?;
    let v: Value = serde_json::from_str(json).ok()?;
    v.get("port").and_then(Value::as_u64).and_then(|p| u16::try_from(p).ok()).filter(|p| *p != 0)
}

impl NotarySidecar {
    /// Start the Notary-only sidecar, or return the one already running.
    pub fn start(&self) -> Result<NotaryEndpoint, String> {
        let mut g = self.inner.lock().unwrap();
        if let Some(r) = g.as_mut() {
            if matches!(r.child.try_wait(), Ok(None)) {
                return Ok(r.endpoint.clone());
            }
            *g = None; // it died: start a fresh one
        }
        let exe = crate::host::sidecar_path()?;
        let token = random_token()?;
        let mut child = Command::new(&exe)
            .arg("--notary-only")
            .arg("--quiet")
            .env("LIEN_EXIT_ON_STDIN_CLOSE", "1")
            .env("LIEN_NOTARY_TOKEN", &token)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("could not start the Notary: {e}"))?;
        let stdin = child.stdin.take();
        let stdout = child.stdout.take().unwrap();
        let stderr = child.stderr.take().unwrap();
        let (tx, rx) = mpsc::channel::<u16>();
        std::thread::spawn(move || {
            let mut tx = Some(tx);
            // Keep reading (and dropping) its output so it never blocks on a full pipe. Nothing is logged.
            for line in BufReader::new(stdout).lines() {
                let Ok(line) = line else { break };
                if let (Some(t), Some(p)) = (tx.as_ref(), ready_port(&line)) {
                    let _ = t.send(p);
                    tx = None;
                }
            }
        });
        std::thread::spawn(move || {
            let mut sink = Vec::new();
            let _ = BufReader::new(stderr).read_to_end(&mut sink);
        });
        let deadline = Instant::now() + READY_TIMEOUT;
        loop {
            match rx.recv_timeout(Duration::from_millis(200)) {
                Ok(port) => {
                    let endpoint = NotaryEndpoint { port, token };
                    *g = Some(Running { child, stdin, endpoint: endpoint.clone() });
                    return Ok(endpoint);
                }
                Err(mpsc::RecvTimeoutError::Disconnected) => {
                    let _ = child.wait();
                    return Err("the Notary stopped before it was ready".into());
                }
                Err(mpsc::RecvTimeoutError::Timeout) if Instant::now() > deadline => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err("the Notary did not start in time".into());
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {}
            }
        }
    }

    /// Close its stdin (it exits), wait a little, then kill.
    pub fn stop(&self) {
        let mut g = self.inner.lock().unwrap();
        if let Some(mut r) = g.take() {
            drop(r.stdin.take());
            let deadline = Instant::now() + STOP_GRACE;
            loop {
                match r.child.try_wait() {
                    Ok(Some(_)) => break,
                    Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(50)),
                    _ => {
                        let _ = r.child.kill();
                        let _ = r.child.wait();
                        break;
                    }
                }
            }
        }
    }
}

// ------------------------------------------------------------------ commands

#[tauri::command]
pub async fn notary_start(notary: State<'_, NotarySidecar>) -> Result<NotaryEndpoint, String> {
    let n = notary.inner().clone();
    tauri::async_runtime::spawn_blocking(move || n.start()).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn notary_stop(notary: State<'_, NotarySidecar>) -> Result<(), String> {
    let n = notary.inner().clone();
    tauri::async_runtime::spawn_blocking(move || n.stop()).await.map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tokens_are_random_hex() {
        let a = random_token().unwrap();
        let b = random_token().unwrap();
        assert_eq!(a.len(), 64);
        assert!(a.chars().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(a, b);
    }

    #[test]
    fn reads_the_ready_line() {
        assert_eq!(ready_port(r#"LIEN_NOTARY_READY {"port":51234,"host":"127.0.0.1"}"#), Some(51234));
        assert_eq!(ready_port(r#"LIEN_NOTARY_READY {"port":0}"#), None);
        assert_eq!(ready_port("LIEN_SERVER_READY {\"port\":4560}"), None);
        assert_eq!(ready_port("notary draft for s0: drafted"), None);
    }
}
