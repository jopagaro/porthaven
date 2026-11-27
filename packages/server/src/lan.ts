/** LAN discovery helpers: the host's addresses, best first. */
import { networkInterfaces } from "node:os";

export interface LanAddress {
  iface: string;
  address: string;
}

/** Private-range IPv4 addresses of this machine (Wi-Fi / Ethernet first), excluding loopback. */
export function lanAddresses(): LanAddress[] {
  const out: LanAddress[] = [];
  for (const [iface, list] of Object.entries(networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family !== "IPv4" || a.internal) continue;
      out.push({ iface, address: a.address });
    }
  }
  const rank = (a: LanAddress) => {
    let r = 0;
    if (/^192\.168\./.test(a.address)) r -= 30;
    else if (/^10\./.test(a.address)) r -= 20;
    else if (/^172\.(1[6-9]|2\d|3[01])\./.test(a.address)) r -= 10;
    if (/^(en|eth|wl)/.test(a.iface)) r -= 5;
    if (/^(utun|tun|tap|bridge|vmnet|docker|veth|llw|awdl)/.test(a.iface)) r += 50;
    if (/^169\.254\./.test(a.address)) r += 100;
    return r;
  };
  return out.sort((x, y) => rank(x) - rank(y));
}

/** http:// and ws:// URLs for every address the server can be reached on. */
export function serverUrls(host: string, port: number): { http: string[]; ws: string[] } {
  const hosts =
    host === "0.0.0.0" || host === "::" || host === ""
      ? [...lanAddresses().map((a) => a.address), "localhost"]
      : [host];
  return {
    http: hosts.map((h) => `http://${h}:${port}/`),
    ws: hosts.map((h) => `ws://${h}:${port}/ws`),
  };
}
