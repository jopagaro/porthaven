//! The Mac's LAN IPv4 addresses, best first (the same ranking as packages/server/src/lan.ts).
use serde::Serialize;
use std::ffi::CStr;
use std::net::Ipv4Addr;

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
pub struct LanAddress {
    pub iface: String,
    pub address: String,
}

/// Interfaces that are never "the Wi-Fi friends are on": VPN tunnels, AirDrop, bridges, VMs.
fn virtual_iface(iface: &str) -> bool {
    ["utun", "tun", "tap", "bridge", "vmnet", "docker", "veth", "llw", "awdl", "anpi", "ap"]
        .iter()
        .any(|p| iface.starts_with(p))
}

fn rank(a: &LanAddress) -> i32 {
    let ip: Ipv4Addr = a.address.parse().unwrap_or(Ipv4Addr::UNSPECIFIED);
    let o = ip.octets();
    let mut r = 0;
    if o[0] == 192 && o[1] == 168 {
        r -= 30;
    } else if o[0] == 10 {
        r -= 20;
    } else if o[0] == 172 && (16..=31).contains(&o[1]) {
        r -= 10;
    }
    if a.iface.starts_with("en") || a.iface.starts_with("eth") || a.iface.starts_with("wl") {
        r -= 5;
    }
    if virtual_iface(&a.iface) {
        r += 50;
    }
    if o[0] == 169 && o[1] == 254 {
        r += 100;
    }
    r
}

/// Every up, non-loopback IPv4 address, best first.
pub fn all_addresses() -> Vec<LanAddress> {
    let mut out: Vec<LanAddress> = Vec::new();
    unsafe {
        let mut head: *mut libc::ifaddrs = std::ptr::null_mut();
        if libc::getifaddrs(&mut head) != 0 {
            return out;
        }
        let mut cur = head;
        while !cur.is_null() {
            let ifa = &*cur;
            cur = ifa.ifa_next;
            if ifa.ifa_addr.is_null() || (*ifa.ifa_addr).sa_family as i32 != libc::AF_INET {
                continue;
            }
            let flags = ifa.ifa_flags as i32;
            if flags & libc::IFF_UP == 0 || flags & libc::IFF_LOOPBACK != 0 {
                continue;
            }
            let sin = &*(ifa.ifa_addr as *const libc::sockaddr_in);
            let ip = Ipv4Addr::from(u32::from_be(sin.sin_addr.s_addr));
            let iface = CStr::from_ptr(ifa.ifa_name).to_string_lossy().into_owned();
            let a = LanAddress { iface, address: ip.to_string() };
            if !out.contains(&a) {
                out.push(a);
            }
        }
        libc::freeifaddrs(head);
    }
    out.sort_by_key(rank);
    out
}

/// The addresses a friend's browser should use: real (non-virtual, non-link-local)
/// interfaces, or every address when there is none of those.
pub fn lan_addresses() -> Vec<LanAddress> {
    let all = all_addresses();
    let real: Vec<LanAddress> = all
        .iter()
        .filter(|a| !virtual_iface(&a.iface) && !a.address.starts_with("169.254."))
        .cloned()
        .collect();
    if real.is_empty() {
        all
    } else {
        real
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ranks_wifi_first() {
        let mut v = vec![
            LanAddress { iface: "utun3".into(), address: "10.8.0.2".into() },
            LanAddress { iface: "en0".into(), address: "192.168.1.20".into() },
            LanAddress { iface: "en5".into(), address: "169.254.3.4".into() },
        ];
        v.sort_by_key(rank);
        assert_eq!(v[0].address, "192.168.1.20");
        assert_eq!(v[2].address, "169.254.3.4");
    }

    #[test]
    fn finds_some_interfaces() {
        // Not asserting non-empty (a CI box may be offline); just that it doesn't crash
        // and never returns loopback.
        assert!(all_addresses().iter().all(|a| !a.address.starts_with("127.")));
    }
}
