// Lien & Ledger — Mac app shell. Hosts the web client in a native window, runs the LAN room server (the lien-server
// sidecar) when the player hosts a game, and the same sidecar in Notary-only mode for the typewriter in solo games.

mod host;
mod lan;
mod notary;

use tauri::{Manager, RunEvent};

fn main() {
    tauri::Builder::default()
        .manage(host::Host::default())
        .manage(notary::NotarySidecar::default())
        .invoke_handler(tauri::generate_handler![host::host_start, host::host_stop, host::host_status, notary::notary_start, notary::notary_stop])
        .build(tauri::generate_context!())
        .expect("error while building Lien & Ledger")
        .run(|app, event| {
            // Quitting the app stops the room server (it saves its rooms first) and the Notary.
            if let RunEvent::Exit = event {
                app.state::<host::Host>().stop();
                app.state::<notary::NotarySidecar>().stop();
            }
        });
}
