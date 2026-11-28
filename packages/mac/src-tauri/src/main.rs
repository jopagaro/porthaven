// Lien & Ledger — Mac app shell. Hosts the web client in a native window, and runs
// the LAN room server (the lien-server sidecar) when the player hosts a game.

mod host;
mod lan;

use tauri::{Manager, RunEvent};

fn main() {
    tauri::Builder::default()
        .manage(host::Host::default())
        .invoke_handler(tauri::generate_handler![host::host_start, host::host_stop, host::host_status])
        .build(tauri::generate_context!())
        .expect("error while building Lien & Ledger")
        .run(|app, event| {
            // Quitting the app stops the room server (it saves its rooms first).
            if let RunEvent::Exit = event {
                app.state::<host::Host>().stop();
            }
        });
}
