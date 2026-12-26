use std::collections::{BTreeSet, HashMap, HashSet};

#[cfg(windows)]
use crate::win32_job::CREATE_NO_WINDOW;

/// Scans all local TCP listening ports on Windows (IPv4 + IPv6) grouped by owning PID.
#[cfg(windows)]
pub fn scan_windows_listening_ports() -> HashMap<u32, Vec<u16>> {
    use std::ffi::c_void;
    use windows::Win32::Foundation::{ERROR_INSUFFICIENT_BUFFER, NO_ERROR};
    use windows::Win32::NetworkManagement::IpHelper::{
        GetExtendedTcpTable, MIB_TCP6ROW_OWNER_PID, MIB_TCP6TABLE_OWNER_PID, MIB_TCPROW_OWNER_PID,
        MIB_TCPTABLE_OWNER_PID, TCP_TABLE_OWNER_PID_LISTENER,
    };
    use windows::Win32::Networking::WinSock::{AF_INET, AF_INET6};

    let mut map: HashMap<u32, BTreeSet<u16>> = HashMap::new();

    unsafe {
        // IPv4 listeners
        let mut size: u32 = 0;
        let first = GetExtendedTcpTable(
            None,
            &mut size,
            false,
            AF_INET.0 as u32,
            TCP_TABLE_OWNER_PID_LISTENER,
            0,
        );
        if (first == ERROR_INSUFFICIENT_BUFFER.0 || first == NO_ERROR.0) && size > 0 {
            let mut buf = vec![0u8; size as usize];
            let res = GetExtendedTcpTable(
                Some(buf.as_mut_ptr() as *mut c_void),
                &mut size,
                false,
                AF_INET.0 as u32,
                TCP_TABLE_OWNER_PID_LISTENER,
                0,
            );
            if res == NO_ERROR.0 && buf.len() >= std::mem::size_of::<u32>() {
                let num_entries = std::ptr::read_unaligned(buf.as_ptr() as *const u32) as usize;
                let table_offset = std::mem::offset_of!(MIB_TCPTABLE_OWNER_PID, table);
                let row_size = std::mem::size_of::<MIB_TCPROW_OWNER_PID>();
                for i in 0..num_entries {
                    let offset = table_offset + i * row_size;
                    if offset + row_size > buf.len() {
                        break;
                    }
                    let row = std::ptr::read_unaligned(
                        buf.as_ptr().add(offset) as *const MIB_TCPROW_OWNER_PID
                    );
                    let port = u16::from_be((row.dwLocalPort & 0xFFFF) as u16);
                    if port > 0 {
                        map.entry(row.dwOwningPid).or_default().insert(port);
                    }
                }
            }
        }

        // IPv6 listeners
        let mut size6: u32 = 0;
        let first6 = GetExtendedTcpTable(
            None,
            &mut size6,
            false,
            AF_INET6.0 as u32,
            TCP_TABLE_OWNER_PID_LISTENER,
            0,
        );
        if (first6 == ERROR_INSUFFICIENT_BUFFER.0 || first6 == NO_ERROR.0) && size6 > 0 {
            let mut buf = vec![0u8; size6 as usize];
            let res = GetExtendedTcpTable(
                Some(buf.as_mut_ptr() as *mut c_void),
                &mut size6,
                false,
                AF_INET6.0 as u32,
                TCP_TABLE_OWNER_PID_LISTENER,
                0,
            );
            if res == NO_ERROR.0 && buf.len() >= std::mem::size_of::<u32>() {
                let num_entries = std::ptr::read_unaligned(buf.as_ptr() as *const u32) as usize;
                let table_offset = std::mem::offset_of!(MIB_TCP6TABLE_OWNER_PID, table);
                let row_size = std::mem::size_of::<MIB_TCP6ROW_OWNER_PID>();
                for i in 0..num_entries {
                    let offset = table_offset + i * row_size;
                    if offset + row_size > buf.len() {
                        break;
                    }
                    let row = std::ptr::read_unaligned(
                        buf.as_ptr().add(offset) as *const MIB_TCP6ROW_OWNER_PID
                    );
                    let port = u16::from_be((row.dwLocalPort & 0xFFFF) as u16);
                    if port > 0 {
                        map.entry(row.dwOwningPid).or_default().insert(port);
                    }
                }
            }
        }
    }

    map.into_iter()
        .map(|(pid, ports)| (pid, ports.into_iter().collect()))
        .collect()
}

#[cfg(not(windows))]
pub fn scan_windows_listening_ports() -> HashMap<u32, Vec<u16>> {
    HashMap::new()
}

/// Collects listening TCP ports inside WSL grouped by tracked Linux PGID.
pub async fn scan_wsl_listening_ports(
    distro: Option<&str>,
    tracked_pgids: &[u32],
) -> HashMap<u32, Vec<u16>> {
    if tracked_pgids.is_empty() {
        return HashMap::new();
    }

    let mut cmd = tokio::process::Command::new("wsl.exe");
    if let Some(d) = distro.filter(|s| !s.trim().is_empty()) {
        cmd.arg("-d").arg(d.trim());
    }
    cmd.args([
        "--exec",
        "sh",
        "-c",
        "ps -eo pid=,ppid=,pgid=; echo ___SS___; ss -tlnpH 2>/dev/null || true",
    ]);
    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let output = match tokio::time::timeout(
        std::time::Duration::from_secs(3),
        cmd.output(),
    )
    .await
    {
        Ok(Ok(out)) if out.status.success() => String::from_utf8_lossy(&out.stdout).to_string(),
        _ => return HashMap::new(),
    };

    parse_wsl_ps_and_ss(&output, tracked_pgids)
}

pub fn parse_wsl_ps_and_ss(output: &str, tracked_pgids: &[u32]) -> HashMap<u32, Vec<u16>> {
    let mut parts = output.split("___SS___");
    let ps_part = parts.next().unwrap_or("");
    let ss_part = parts.next().unwrap_or("");

    let tracked_set: HashSet<u32> = tracked_pgids.iter().copied().collect();
    let mut pid_to_pgid: HashMap<u32, u32> = HashMap::new();
    let mut ppid_map: HashMap<u32, u32> = HashMap::new();

    for line in ps_part.lines() {
        let cols: Vec<&str> = line.split_whitespace().collect();
        if cols.len() >= 3 {
            if let (Ok(pid), Ok(ppid), Ok(pgid)) = (
                cols[0].parse::<u32>(),
                cols[1].parse::<u32>(),
                cols[2].parse::<u32>(),
            ) {
                pid_to_pgid.insert(pid, pgid);
                ppid_map.insert(pid, ppid);
            }
        }
    }

    // Resolve any pid to its tracked ancestor/pgid
    let resolve_tracked = |pid: u32| -> Option<u32> {
        let mut cur = pid;
        for _ in 0..32 {
            if let Some(&pgid) = pid_to_pgid.get(&cur) {
                if tracked_set.contains(&pgid) {
                    return Some(pgid);
                }
            }
            if tracked_set.contains(&cur) {
                return Some(cur);
            }
            match ppid_map.get(&cur) {
                Some(&parent) if parent != cur && parent > 1 => cur = parent,
                _ => break,
            }
        }
        None
    };

    let mut result: HashMap<u32, BTreeSet<u16>> = HashMap::new();

    for line in ss_part.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let cols: Vec<&str> = trimmed.split_whitespace().collect();
        if cols.len() < 4 {
            continue;
        }
        let local_addr = cols[3];
        let port = match local_addr.rsplit(':').next().and_then(|p| p.parse::<u16>().ok()) {
            Some(p) if p > 0 => p,
            _ => continue,
        };

        // Extract all pid=<num> occurrences in the users:(...) field
        let mut rest = trimmed;
        while let Some(idx) = rest.find("pid=") {
            let after = &rest[idx + 4..];
            let digits: String = after.chars().take_while(|c| c.is_ascii_digit()).collect();
            if let Ok(pid) = digits.parse::<u32>() {
                if let Some(pgid) = resolve_tracked(pid) {
                    result.entry(pgid).or_default().insert(port);
                }
            }
            rest = after;
        }
    }

    result
        .into_iter()
        .map(|(pgid, ports)| (pgid, ports.into_iter().collect()))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_wsl_ps_and_ss() {
        let sample = "\
  100    1  100
  101  100  100
  102  101  102
  200    1  200
___SS___
LISTEN 0 511 127.0.0.1:5173 0.0.0.0:* users:((\"node\",pid=101,fd=20))
LISTEN 0 511 [::]:8080 [::]:* users:((\"python3\",pid=102,fd=3))
LISTEN 0 128 127.0.0.1:9999 0.0.0.0:* users:((\"other\",pid=200,fd=4))
";
        let res = parse_wsl_ps_and_ss(sample, &[100]);
        assert_eq!(res.get(&100), Some(&vec![5173, 8080]));
        assert!(!res.contains_key(&200));
    }
}
