use process_tracker_lib::mcp_server::start_mcp_http_server;
use process_tracker_lib::process_manager::ProcessManager;
use process_tracker_lib::storage::StorageService;
use serde_json::Value;
use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::process::{Command, Stdio};
use std::sync::Arc;
use tempfile::tempdir;

fn pick_free_port() -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    listener.local_addr().unwrap().port()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn test_stdio_bridge_binary_end_to_end() {
    let dir = tempdir().unwrap();
    let storage = Arc::new(StorageService::with_path(dir.path().join("store.json")).unwrap());
    let pm = ProcessManager::new(Arc::clone(&storage));
    let port = pick_free_port();

    let mut handle = start_mcp_http_server(port, pm, storage)
        .await
        .expect("start test MCP HTTP server");

    let bridge_exe = env!("CARGO_BIN_EXE_process-tracker-mcp");
    let mut child = Command::new(bridge_exe)
        .args(["--port", &port.to_string(), "--no-auto-start"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("spawn process-tracker-mcp");

    let mut stdin = child.stdin.take().unwrap();
    let stdout = child.stdout.take().unwrap();
    let mut reader = BufReader::new(stdout);

    // 1. Initialize
    writeln!(
        stdin,
        r#"{{"jsonrpc":"2.0","id":1,"method":"initialize","params":{{"protocolVersion":"2025-03-26","clientInfo":{{"name":"e2e","version":"1.0"}}}}}}"#
    )
    .unwrap();
    stdin.flush().unwrap();

    let mut line = String::new();
    reader.read_line(&mut line).unwrap();
    let init_resp: Value = serde_json::from_str(&line).expect("valid JSON initialize response");
    assert_eq!(init_resp["id"], 1);
    assert_eq!(init_resp["result"]["serverInfo"]["name"], "process-tracker");

    // 2. Notification (should produce no stdout line)
    writeln!(
        stdin,
        r#"{{"jsonrpc":"2.0","method":"notifications/initialized"}}"#
    )
    .unwrap();

    // 3. Call list_processes tool
    writeln!(
        stdin,
        r#"{{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{{"name":"list_processes","arguments":{{}}}}}}"#
    )
    .unwrap();
    stdin.flush().unwrap();

    line.clear();
    reader.read_line(&mut line).unwrap();
    let call_resp: Value = serde_json::from_str(&line).expect("valid JSON tools/call response");
    assert_eq!(call_resp["id"], 2);
    assert_eq!(call_resp["result"]["isError"], false);

    drop(stdin);
    let status = child.wait().unwrap();
    assert!(status.success());
    handle.stop();
}
