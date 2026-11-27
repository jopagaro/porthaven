// Lien & Ledger — Mac app shell. Hosts the web client in a native window.
fn main() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("error while running Lien & Ledger");
}
