/* Stands in for the Mac app's Tauri bridge (headless: no Tauri). host_start / host_status / host_stop answer with the
   HostStatus of the room server already running on this page's origin (read from its /status.json), as the app's
   Rust Host would after starting the sidecar. Every call is logged. */
(function () {
  const log = (m) => { try { window.webkit.messageHandlers.ctl.postMessage({ log: "[fake-tauri] " + m }); } catch (e) {} };
  async function status(running) {
    const j = await (await fetch("/status.json", { cache: "no-store" })).json();
    const http = (j.urls && j.urls.http) || [], ws = (j.urls && j.urls.ws) || [];
    const lan = (u) => !/localhost|127\.0\.0\.1/.test(u);
    const port = Number(location.port);
    return { running, starting: false, port, pid: null, lan: true, code: null, hostToken: null,
      lanUrls: http.filter(lan), wsUrls: ws.filter(lan), localUrl: `http://127.0.0.1:${port}/`, localWsUrl: `ws://127.0.0.1:${port}/ws`,
      addresses: (j.lan || []), saveDir: null, clientDir: null, servingClient: ((j.urls && j.urls.game) || []).length > 0, ready: j, exitCode: null, error: null, log: [] };
  }
  window.__TAURI__ = {
    core: { invoke: async (cmd, args) => { log(cmd + " " + JSON.stringify(args || {})); if (cmd === "host_stop") return status(false); return status(true); } },
    event: { listen: async (ev) => { log("listen " + ev); return () => {}; } },
  };
})();
