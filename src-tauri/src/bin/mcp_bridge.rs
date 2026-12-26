use process_tracker_lib::models::default_mcp_port;
use process_tracker_lib::storage::StorageService;
use reqwest::Client;
use serde_json::{json, Value};
use std::io::{self, BufRead, Write};
use std::process::Command;
use std::time::Duration;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

struct BridgeArgs {
    port: u16,
    auto_start: bool,
}

fn parse_args() -> BridgeArgs {
    let mut port: Option<u16> = None;
    let mut auto_start = true;
    let mut args = std::env::args().skip(1);

    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--port" | "-p" => {
                if let Some(val) = args.next() {
                    if let Ok(p) = val.parse::<u16>() {
                        port = Some(p);
                    }
                }
            }
            "--no-auto-start" => {
                auto_start = false;
            }
            _ => {}
        }
    }

    let resolved_port = port.unwrap_or_else(|| {
        StorageService::load_default()
            .map(|s| s.get_settings().mcp_port)
            .unwrap_or_else(|_| default_mcp_port())
    });

    BridgeArgs {
        port: resolved_port,
        auto_start,
    }
}

async fn check_health(client: &Client, base_url: &str) -> bool {
    client
        .get(format!("{base_url}/health"))
        .timeout(Duration::from_millis(800))
        .send()
        .await
        .map(|r| r.status().is_success())
        .unwrap_or(false)
}

async fn ensure_daemon_running(client: &Client, base_url: &str, auto_start: bool) -> bool {
    if check_health(client, base_url).await {
        return true;
    }
    if !auto_start {
        return false;
    }

    if let Ok(current_exe) = std::env::current_exe() {
        if let Some(dir) = current_exe.parent() {
            let gui_exe = dir.join(if cfg!(windows) {
                "process-tracker.exe"
            } else {
                "process-tracker"
            });
            if gui_exe.is_file() {
                let mut cmd = Command::new(&gui_exe);
                cmd.arg("--minimized");
                #[cfg(windows)]
                {
                    cmd.creation_flags(CREATE_NO_WINDOW);
                }
                let _ = cmd.spawn();
                for _ in 0..24 {
                    tokio::time::sleep(Duration::from_millis(250)).await;
                    if check_health(client, base_url).await {
                        return true;
                    }
                }
            }
        }
    }

    check_health(client, base_url).await
}

#[tokio::main]
async fn main() {
    let cfg = parse_args();
    let base_url = format!("http://127.0.0.1:{}", cfg.port);
    let mcp_url = format!("{base_url}/mcp");

    let client = Client::builder()
        .timeout(Duration::from_secs(70))
        .build()
        .expect("Failed to create HTTP client");

    let stdin = io::stdin();
    let mut stdout = io::stdout();
    let mut session_id: Option<String> = None;

    for line_res in stdin.lock().lines() {
        let Ok(line) = line_res else {
            break;
        };
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }

        let payload: Value = match serde_json::from_str(trimmed) {
            Ok(v) => v,
            Err(e) => {
                let err_resp = json!({
                    "jsonrpc": "2.0",
                    "id": Value::Null,
                    "error": { "code": -32700, "message": format!("Parse error: {e}") }
                });
                let _ = writeln!(stdout, "{err_resp}");
                let _ = stdout.flush();
                continue;
            }
        };

        let req_id = payload.get("id").cloned();

        if !ensure_daemon_running(&client, &base_url, cfg.auto_start).await {
            if let Some(id) = req_id {
                let err_resp = json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "error": {
                        "code": -32001,
                        "message": format!("Process Tracker no está ejecutándose en {base_url}. Abre la aplicación Process Tracker primero.")
                    }
                });
                let _ = writeln!(stdout, "{err_resp}");
                let _ = stdout.flush();
            }
            continue;
        }

        let mut req_builder = client
            .post(&mcp_url)
            .header("Content-Type", "application/json")
            .header("Accept", "application/json, text/event-stream")
            .json(&payload);

        if let Some(ref sid) = session_id {
            req_builder = req_builder.header("Mcp-Session-Id", sid);
        }

        match req_builder.send().await {
            Ok(resp) => {
                if let Some(sid) = resp
                    .headers()
                    .get("mcp-session-id")
                    .and_then(|v| v.to_str().ok())
                {
                    session_id = Some(sid.to_string());
                }

                let status = resp.status();
                if status == reqwest::StatusCode::ACCEPTED || status == reqwest::StatusCode::NO_CONTENT {
                    continue;
                }

                if let Ok(text) = resp.text().await {
                    let body = text.trim();
                    if !body.is_empty() {
                        let _ = writeln!(stdout, "{body}");
                        let _ = stdout.flush();
                    }
                }
            }
            Err(e) => {
                if let Some(id) = req_id {
                    let err_resp = json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "error": {
                            "code": -32002,
                            "message": format!("Error comunicando con Process Tracker ({mcp_url}): {e}")
                        }
                    });
                    let _ = writeln!(stdout, "{err_resp}");
                    let _ = stdout.flush();
                }
            }
        }
    }
}
