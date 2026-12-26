use crate::models::{LaunchSource, ProcessStatus, SaveCommandRequest, ShellType, StartProcessRequest};
use crate::process_manager::ProcessManager;
use crate::storage::StorageService;
use axum::extract::State;
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tokio::net::TcpListener;
use tokio::sync::oneshot;
use uuid::Uuid;

const PROTOCOL_VERSION: &str = "2025-03-26";

#[derive(Clone)]
pub struct McpState {
    pub process_manager: Arc<ProcessManager>,
    pub storage: Arc<StorageService>,
}

pub struct McpServerHandle {
    running: Arc<AtomicBool>,
    port: u16,
    shutdown_tx: Option<oneshot::Sender<()>>,
}

impl McpServerHandle {
    pub fn is_running(&self) -> bool {
        self.running.load(Ordering::Relaxed)
    }

    pub fn port(&self) -> u16 {
        self.port
    }

    pub fn stop(&mut self) {
        if let Some(tx) = self.shutdown_tx.take() {
            let _ = tx.send(());
        }
        self.running.store(false, Ordering::Relaxed);
    }
}

pub fn build_mcp_router(state: McpState) -> Router {
    Router::new()
        .route("/health", get(health_handler))
        .route(
            "/mcp",
            post(mcp_post_handler)
                .get(mcp_get_handler)
                .delete(mcp_delete_handler),
        )
        .with_state(state)
}

pub async fn start_mcp_http_server(
    port: u16,
    process_manager: Arc<ProcessManager>,
    storage: Arc<StorageService>,
) -> Result<McpServerHandle, String> {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let listener = TcpListener::bind(addr)
        .await
        .map_err(|e| format!("No se pudo abrir el servidor MCP en 127.0.0.1:{port}: {e}"))?;

    let state = McpState {
        process_manager,
        storage,
    };
    let router = build_mcp_router(state);
    let running = Arc::new(AtomicBool::new(true));
    let running_clone = Arc::clone(&running);
    let (shutdown_tx, shutdown_rx) = oneshot::channel::<()>();

    tokio::spawn(async move {
        let _ = axum::serve(listener, router)
            .with_graceful_shutdown(async move {
                let _ = shutdown_rx.await;
            })
            .await;
        running_clone.store(false, Ordering::Relaxed);
    });

    Ok(McpServerHandle {
        running,
        port,
        shutdown_tx: Some(shutdown_tx),
    })
}

fn validate_loopback_headers(headers: &HeaderMap) -> Result<(), (StatusCode, Json<Value>)> {
    if let Some(origin) = headers.get("origin").and_then(|v| v.to_str().ok()) {
        let lower = origin.to_ascii_lowercase();
        let allowed = lower.starts_with("http://127.0.0.1")
            || lower.starts_with("http://localhost")
            || lower.starts_with("http://[::1]")
            || lower.starts_with("https://127.0.0.1")
            || lower.starts_with("https://localhost")
            || lower.starts_with("tauri://localhost")
            || lower == "null";
        if !allowed {
            return Err((
                StatusCode::FORBIDDEN,
                Json(json!({
                    "jsonrpc": "2.0",
                    "error": { "code": -32000, "message": "Forbidden Origin header" }
                })),
            ));
        }
    }

    if let Some(host) = headers.get("host").and_then(|v| v.to_str().ok()) {
        let lower = host.to_ascii_lowercase();
        let host_only = if lower.starts_with('[') {
            lower
                .split(']')
                .next()
                .map(|s| format!("{s}]"))
                .unwrap_or(lower)
        } else {
            lower.split(':').next().unwrap_or(&lower).to_string()
        };
        if host_only != "127.0.0.1" && host_only != "localhost" && host_only != "[::1]" {
            return Err((
                StatusCode::FORBIDDEN,
                Json(json!({
                    "jsonrpc": "2.0",
                    "error": { "code": -32000, "message": "Forbidden Host header" }
                })),
            ));
        }
    }

    Ok(())
}

async fn health_handler(State(state): State<McpState>) -> impl IntoResponse {
    Json(json!({
        "ok": true,
        "name": "process-tracker",
        "version": env!("CARGO_PKG_VERSION"),
        "active_count": state.process_manager.active_running_count()
    }))
}

async fn mcp_get_handler(headers: HeaderMap) -> Response {
    if let Err(err) = validate_loopback_headers(&headers) {
        return err.into_response();
    }
    StatusCode::METHOD_NOT_ALLOWED.into_response()
}

async fn mcp_delete_handler(headers: HeaderMap) -> Response {
    if let Err(err) = validate_loopback_headers(&headers) {
        return err.into_response();
    }
    StatusCode::NO_CONTENT.into_response()
}

async fn mcp_post_handler(
    State(state): State<McpState>,
    headers: HeaderMap,
    Json(payload): Json<Value>,
) -> Response {
    if let Err(err) = validate_loopback_headers(&headers) {
        return err.into_response();
    }

    let existing_session = headers
        .get("mcp-session-id")
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);

    // Handle JSON-RPC batch or single request
    if let Some(arr) = payload.as_array() {
        let mut responses = Vec::new();
        for item in arr {
            if let Some(resp) = handle_jsonrpc_message(&state, item).await {
                responses.push(resp);
            }
        }
        if responses.is_empty() {
            return StatusCode::ACCEPTED.into_response();
        }
        return Json(Value::Array(responses)).into_response();
    }

    let is_initialize = payload
        .get("method")
        .and_then(|m| m.as_str())
        .map(|m| m == "initialize")
        .unwrap_or(false);

    match handle_jsonrpc_message(&state, &payload).await {
        Some(resp) => {
            let mut response = Json(resp).into_response();
            let session_id = if is_initialize {
                Uuid::new_v4().to_string()
            } else {
                existing_session.unwrap_or_else(|| Uuid::new_v4().to_string())
            };
            if let Ok(val) = HeaderValue::from_str(&session_id) {
                response.headers_mut().insert("mcp-session-id", val);
            }
            response
        }
        None => StatusCode::ACCEPTED.into_response(),
    }
}

async fn handle_jsonrpc_message(state: &McpState, msg: &Value) -> Option<Value> {
    let id = msg.get("id").cloned();
    let method = match msg.get("method").and_then(|m| m.as_str()) {
        Some(m) => m,
        None => {
            return id.map(|req_id| {
                jsonrpc_error(req_id, -32600, "Invalid Request: missing 'method'")
            });
        }
    };

    // Notifications (no id) do not return a JSON-RPC response body
    if id.is_none() || method.starts_with("notifications/") {
        return None;
    }
    let req_id = id.unwrap();
    let params = msg.get("params").cloned().unwrap_or_else(|| json!({}));

    match method {
        "initialize" => {
            let client_ver = params
                .get("protocolVersion")
                .and_then(|v| v.as_str())
                .unwrap_or(PROTOCOL_VERSION);
            let negotiated = match client_ver {
                "2024-11-05" | "2025-03-26" | "2025-06-18" => client_ver,
                _ => PROTOCOL_VERSION,
            };
            Some(jsonrpc_ok(
                req_id,
                json!({
                    "protocolVersion": negotiated,
                    "capabilities": {
                        "tools": { "listChanged": false },
                        "resources": { "subscribe": false, "listChanged": false }
                    },
                    "serverInfo": {
                        "name": "process-tracker",
                        "version": env!("CARGO_PKG_VERSION")
                    },
                    "instructions": "Use Process Tracker to start, monitor, pause, restart, inspect ports, and read logs for local dev/test servers across PowerShell (ps1), WSL (wsl), and CMD (cmd). Every started process appears live in the user's Windows taskbar tray."
                }),
            ))
        }
        "ping" => Some(jsonrpc_ok(req_id, json!({}))),
        "tools/list" => Some(jsonrpc_ok(req_id, json!({ "tools": mcp_tool_definitions() }))),
        "tools/call" => {
            let tool_name = params.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let args = params
                .get("arguments")
                .cloned()
                .unwrap_or_else(|| json!({}));
            let result = execute_mcp_tool(state, tool_name, &args).await;
            Some(jsonrpc_ok(req_id, result))
        }
        "resources/list" => Some(jsonrpc_ok(
            req_id,
            json!({
                "resources": [
                    {
                        "uri": "process-tracker://processes",
                        "name": "Active & Paused Processes",
                        "description": "Live list of tracked processes, status, detected TCP ports, and shell info",
                        "mimeType": "application/json"
                    },
                    {
                        "uri": "process-tracker://library",
                        "name": "Saved Folders, Commands & History",
                        "description": "Persistent command folders, saved presets, and recently launched commands",
                        "mimeType": "application/json"
                    }
                ]
            }),
        )),
        "resources/read" => {
            let uri = params.get("uri").and_then(|v| v.as_str()).unwrap_or("");
            match uri {
                "process-tracker://processes" => {
                    let list = state.process_manager.list_processes();
                    let text = serde_json::to_string_pretty(&list).unwrap_or_else(|_| "[]".into());
                    Some(jsonrpc_ok(
                        req_id,
                        json!({
                            "contents": [{
                                "uri": uri,
                                "mimeType": "application/json",
                                "text": text
                            }]
                        }),
                    ))
                }
                "process-tracker://library" => {
                    let lib = state.storage.get_library();
                    let text = serde_json::to_string_pretty(&lib).unwrap_or_else(|_| "{}".into());
                    Some(jsonrpc_ok(
                        req_id,
                        json!({
                            "contents": [{
                                "uri": uri,
                                "mimeType": "application/json",
                                "text": text
                            }]
                        }),
                    ))
                }
                _ => Some(jsonrpc_error(
                    req_id,
                    -32602,
                    &format!("Unknown resource URI: {uri}"),
                )),
            }
        }
        _ => Some(jsonrpc_error(
            req_id,
            -32601,
            &format!("Method not found: {method}"),
        )),
    }
}

fn jsonrpc_ok(id: Value, result: Value) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "result": result
    })
}

fn jsonrpc_error(id: Value, code: i32, message: &str) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "error": {
            "code": code,
            "message": message
        }
    })
}

fn tool_ok(payload: Value) -> Value {
    let text = serde_json::to_string_pretty(&payload).unwrap_or_else(|_| payload.to_string());
    json!({
        "content": [{ "type": "text", "text": text }],
        "isError": false
    })
}

fn tool_err(message: impl Into<String>) -> Value {
    json!({
        "content": [{ "type": "text", "text": message.into() }],
        "isError": true
    })
}

fn parse_shell(raw: &str) -> Result<ShellType, String> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "ps1" | "powershell" | "pwsh" => Ok(ShellType::Ps1),
        "wsl" | "bash" | "linux" => Ok(ShellType::Wsl),
        "cmd" | "batch" => Ok(ShellType::Cmd),
        other => Err(format!("Shell inválido '{other}'. Usa 'ps1', 'wsl' o 'cmd'.")),
    }
}

async fn execute_mcp_tool(state: &McpState, name: &str, args: &Value) -> Value {
    match name {
        "list_processes" => {
            let status_filter = args.get("status").and_then(|v| v.as_str());
            let mut list = state.process_manager.list_processes();
            if let Some(st) = status_filter {
                let target = match st.to_ascii_lowercase().as_str() {
                    "running" => Some(ProcessStatus::Running),
                    "paused" => Some(ProcessStatus::Paused),
                    "exited" => Some(ProcessStatus::Exited),
                    "failed" => Some(ProcessStatus::Failed),
                    _ => None,
                };
                if let Some(t) = target {
                    list.retain(|p| p.status == t);
                }
            }
            tool_ok(json!({ "processes": list, "count": list.len() }))
        }
        "start_process" => {
            let Some(command) = args.get("command").and_then(|v| v.as_str()) else {
                return tool_err("Falta el parámetro obligatorio 'command'.");
            };
            let shell_raw = args.get("shell").and_then(|v| v.as_str()).unwrap_or("ps1");
            let shell = match parse_shell(shell_raw) {
                Ok(s) => s,
                Err(e) => return tool_err(e),
            };
            let proc_name = args
                .get("name")
                .and_then(|v| v.as_str())
                .map(str::to_string);
            let cwd = args.get("cwd").and_then(|v| v.as_str()).map(str::to_string);
            let wsl_distro = args
                .get("wsl_distro")
                .and_then(|v| v.as_str())
                .map(str::to_string);
            let port_hint = args
                .get("port_hint")
                .and_then(|v| v.as_u64())
                .and_then(|p| u16::try_from(p).ok());
            let env: HashMap<String, String> = args
                .get("env")
                .and_then(|v| serde_json::from_value(v.clone()).ok())
                .unwrap_or_default();

            let mut saved_command_id = None;
            if let Some(folder_name) = args
                .get("save_to_folder")
                .and_then(|v| v.as_str())
                .filter(|s| !s.trim().is_empty())
            {
                if let Ok(folder) = state.storage.get_or_create_folder_by_name(folder_name) {
                    if let Ok(saved) = state.storage.save_command(SaveCommandRequest {
                        folder_id: Some(folder.id),
                        name: proc_name.clone().unwrap_or_default(),
                        command: command.to_string(),
                        shell,
                        cwd: cwd.clone(),
                        wsl_distro: wsl_distro.clone(),
                        port_hint,
                        env: env.clone(),
                    }) {
                        saved_command_id = Some(saved.id);
                    }
                }
            }

            let started = match state
                .process_manager
                .start_process(StartProcessRequest {
                    name: proc_name,
                    command: command.to_string(),
                    shell,
                    cwd,
                    wsl_distro,
                    port_hint,
                    env,
                    saved_command_id,
                    source: LaunchSource::Mcp,
                })
                .await
            {
                Ok(p) => p,
                Err(e) => return tool_err(e),
            };

            let wait_for_port = args
                .get("wait_for_port")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let final_summary = if wait_for_port {
                let timeout = args
                    .get("wait_timeout_secs")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(15);
                state
                    .process_manager
                    .wait_for_listening_port(&started.id, port_hint, timeout)
                    .await
                    .unwrap_or(started)
            } else {
                started
            };

            tool_ok(json!({ "process": final_summary }))
        }
        "pause_process" => {
            let Some(id) = args.get("id").and_then(|v| v.as_str()) else {
                return tool_err("Falta el parámetro obligatorio 'id'.");
            };
            match state.process_manager.pause_process(id).await {
                Ok(proc_summary) => tool_ok(json!({ "process": proc_summary })),
                Err(e) => tool_err(e),
            }
        }
        "resume_process" => {
            let Some(id) = args.get("id").and_then(|v| v.as_str()) else {
                return tool_err("Falta el parámetro obligatorio 'id'.");
            };
            match state.process_manager.resume_process(id).await {
                Ok(proc_summary) => tool_ok(json!({ "process": proc_summary })),
                Err(e) => tool_err(e),
            }
        }
        "restart_process" => {
            let Some(id) = args.get("id").and_then(|v| v.as_str()) else {
                return tool_err("Falta el parámetro obligatorio 'id'.");
            };
            match state.process_manager.restart_process(id).await {
                Ok(proc_summary) => tool_ok(json!({ "process": proc_summary })),
                Err(e) => tool_err(e),
            }
        }
        "close_process" => {
            let Some(id) = args.get("id").and_then(|v| v.as_str()) else {
                return tool_err("Falta el parámetro obligatorio 'id'.");
            };
            match state.process_manager.close_process(id).await {
                Ok(()) => tool_ok(json!({ "closed": true, "id": id })),
                Err(e) => tool_err(e),
            }
        }
        "get_process_logs" => {
            let Some(id) = args.get("id").and_then(|v| v.as_str()) else {
                return tool_err("Falta el parámetro obligatorio 'id'.");
            };
            let tail = args
                .get("tail")
                .and_then(|v| v.as_u64())
                .map(|n| n as usize)
                .or(Some(100));
            let stream = args.get("stream").and_then(|v| v.as_str());
            match state.process_manager.get_logs(id, tail, stream) {
                Ok(lines) => tool_ok(json!({ "id": id, "count": lines.len(), "lines": lines })),
                Err(e) => tool_err(e),
            }
        }
        "list_saved_commands" => {
            let lib = state.storage.get_library();
            let folder_filter = args.get("folder_id").and_then(|v| v.as_str());
            let include_history = args
                .get("include_history")
                .and_then(|v| v.as_bool())
                .unwrap_or(true);
            let saved_commands: Vec<_> = match folder_filter {
                Some(fid) => lib
                    .saved_commands
                    .into_iter()
                    .filter(|c| c.folder_id.as_deref() == Some(fid))
                    .collect(),
                None => lib.saved_commands,
            };
            let history = if include_history {
                lib.history
            } else {
                Vec::new()
            };
            tool_ok(json!({
                "folders": lib.folders,
                "saved_commands": saved_commands,
                "history": history
            }))
        }
        "launch_saved_command" => {
            let saved_id = args.get("saved_command_id").and_then(|v| v.as_str());
            let saved_name = args.get("name").and_then(|v| v.as_str());
            let folder_name = args.get("folder_name").and_then(|v| v.as_str());

            let Some(saved) = state
                .storage
                .find_saved_command(saved_id, saved_name, folder_name)
            else {
                return tool_err("No se encontró el comando guardado especificado.");
            };

            let started = match state
                .process_manager
                .start_process(StartProcessRequest {
                    name: Some(saved.name),
                    command: saved.command,
                    shell: saved.shell,
                    cwd: saved.cwd,
                    wsl_distro: saved.wsl_distro,
                    port_hint: saved.port_hint,
                    env: saved.env,
                    saved_command_id: Some(saved.id),
                    source: LaunchSource::Mcp,
                })
                .await
            {
                Ok(p) => p,
                Err(e) => return tool_err(e),
            };

            let wait_for_port = args
                .get("wait_for_port")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let final_summary = if wait_for_port {
                let timeout = args
                    .get("wait_timeout_secs")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(15);
                state
                    .process_manager
                    .wait_for_listening_port(&started.id, saved.port_hint, timeout)
                    .await
                    .unwrap_or(started)
            } else {
                started
            };

            tool_ok(json!({ "process": final_summary }))
        }
        "save_command" => {
            let Some(command) = args.get("command").and_then(|v| v.as_str()) else {
                return tool_err("Falta el parámetro obligatorio 'command'.");
            };
            let shell_raw = args.get("shell").and_then(|v| v.as_str()).unwrap_or("ps1");
            let shell = match parse_shell(shell_raw) {
                Ok(s) => s,
                Err(e) => return tool_err(e),
            };
            let cmd_name = args
                .get("name")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let folder_id = match args
                .get("folder_name")
                .and_then(|v| v.as_str())
                .filter(|s| !s.trim().is_empty())
            {
                Some(fnm) => match state.storage.get_or_create_folder_by_name(fnm) {
                    Ok(f) => Some(f.id),
                    Err(e) => return tool_err(e),
                },
                None => None,
            };
            let cwd = args.get("cwd").and_then(|v| v.as_str()).map(str::to_string);
            let wsl_distro = args
                .get("wsl_distro")
                .and_then(|v| v.as_str())
                .map(str::to_string);
            let port_hint = args
                .get("port_hint")
                .and_then(|v| v.as_u64())
                .and_then(|p| u16::try_from(p).ok());
            let env: HashMap<String, String> = args
                .get("env")
                .and_then(|v| serde_json::from_value(v.clone()).ok())
                .unwrap_or_default();

            match state.storage.save_command(SaveCommandRequest {
                folder_id,
                name: cmd_name,
                command: command.to_string(),
                shell,
                cwd,
                wsl_distro,
                port_hint,
                env,
            }) {
                Ok(saved) => tool_ok(json!({ "saved_command": saved })),
                Err(e) => tool_err(e),
            }
        }
        unknown => tool_err(format!("Herramienta desconocida: '{unknown}'")),
    }
}

fn mcp_tool_definitions() -> Vec<Value> {
    vec![
        json!({
            "name": "list_processes",
            "description": "List all active, paused, exited, and failed processes managed in Process Tracker, including their auto-detected listening TCP ports, shell, working directory, and PID.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "status": {
                        "type": "string",
                        "enum": ["running", "paused", "exited", "failed"],
                        "description": "Optional status filter"
                    }
                }
            }
        }),
        json!({
            "name": "start_process",
            "description": "Start a new process (e.g., dev server, API server, test watcher) inside PowerShell (ps1), WSL (wsl), or CMD (cmd). It appears immediately in the user's Windows tray popover with an MCP badge.",
            "inputSchema": {
                "type": "object",
                "required": ["command", "shell"],
                "properties": {
                    "command": { "type": "string", "description": "Shell command to execute" },
                    "shell": { "type": "string", "enum": ["ps1", "wsl", "cmd"], "description": "Shell runner" },
                    "name": { "type": "string", "description": "Friendly display name" },
                    "cwd": { "type": "string", "description": "Working directory path (Windows path or Linux path for WSL)" },
                    "wsl_distro": { "type": "string", "description": "Optional WSL distribution name (e.g. Ubuntu-26.04)" },
                    "port_hint": { "type": "integer", "description": "Expected listening TCP port" },
                    "env": { "type": "object", "additionalProperties": { "type": "string" }, "description": "Optional environment variables" },
                    "save_to_folder": { "type": "string", "description": "Optional folder name to save this command for reuse" },
                    "wait_for_port": { "type": "boolean", "description": "If true, waits until a listening TCP port (or port_hint) is detected before returning" },
                    "wait_timeout_secs": { "type": "integer", "description": "Max seconds to wait when wait_for_port is true (default 15, max 60)" }
                }
            }
        }),
        json!({
            "name": "pause_process",
            "description": "Stop a running process tree immediately (freeing its ports) while keeping it in the active tray list as 'paused' so it can be resumed with one click or resume_process.",
            "inputSchema": {
                "type": "object",
                "required": ["id"],
                "properties": {
                    "id": { "type": "string", "description": "Process ID returned by start_process or list_processes" }
                }
            }
        }),
        json!({
            "name": "resume_process",
            "description": "Resume (relaunch) a paused, exited, or failed process by ID.",
            "inputSchema": {
                "type": "object",
                "required": ["id"],
                "properties": {
                    "id": { "type": "string", "description": "Process ID" }
                }
            }
        }),
        json!({
            "name": "restart_process",
            "description": "Cleanly stop and immediately restart a managed process by ID.",
            "inputSchema": {
                "type": "object",
                "required": ["id"],
                "properties": {
                    "id": { "type": "string", "description": "Process ID" }
                }
            }
        }),
        json!({
            "name": "close_process",
            "description": "Cleanly stop a process (if running) and remove it from the active tray list.",
            "inputSchema": {
                "type": "object",
                "required": ["id"],
                "properties": {
                    "id": { "type": "string", "description": "Process ID" }
                }
            }
        }),
        json!({
            "name": "get_process_logs",
            "description": "Retrieve recent stdout/stderr/system logs for a managed process to check startup URLs, readiness, or errors.",
            "inputSchema": {
                "type": "object",
                "required": ["id"],
                "properties": {
                    "id": { "type": "string", "description": "Process ID" },
                    "tail": { "type": "integer", "description": "Number of most recent lines to return (default 100)" },
                    "stream": { "type": "string", "enum": ["all", "stdout", "stderr", "system"], "description": "Optional stream filter" }
                }
            }
        }),
        json!({
            "name": "list_saved_commands",
            "description": "List saved command folders, command presets, and recently launched process history.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "folder_id": { "type": "string", "description": "Optional folder ID filter" },
                    "include_history": { "type": "boolean", "description": "Include recent launch history (default true)" }
                }
            }
        }),
        json!({
            "name": "launch_saved_command",
            "description": "Launch a previously saved command preset by its ID or name.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "saved_command_id": { "type": "string", "description": "Saved command ID" },
                    "name": { "type": "string", "description": "Saved command name (case-insensitive)" },
                    "folder_name": { "type": "string", "description": "Optional folder name to disambiguate" },
                    "wait_for_port": { "type": "boolean", "description": "Wait for port readiness before returning" },
                    "wait_timeout_secs": { "type": "integer", "description": "Timeout seconds (default 15)" }
                }
            }
        }),
        json!({
            "name": "save_command",
            "description": "Save a reusable command into a folder (creating the folder if it does not exist yet).",
            "inputSchema": {
                "type": "object",
                "required": ["name", "command", "shell"],
                "properties": {
                    "name": { "type": "string", "description": "Preset display name" },
                    "command": { "type": "string", "description": "Shell command" },
                    "shell": { "type": "string", "enum": ["ps1", "wsl", "cmd"] },
                    "folder_name": { "type": "string", "description": "Target folder name" },
                    "cwd": { "type": "string", "description": "Working directory" },
                    "wsl_distro": { "type": "string", "description": "Optional WSL distro" },
                    "port_hint": { "type": "integer", "description": "Expected port" },
                    "env": { "type": "object", "additionalProperties": { "type": "string" } }
                }
            }
        }),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use axum::http::Request;
    use http_body_util::BodyExt;
    use tempfile::tempdir;
    use tower::ServiceExt;

    async fn call_json(router: &Router, body: Value, origin: Option<&str>) -> (StatusCode, Value) {
        let mut req = Request::builder()
            .method("POST")
            .uri("/mcp")
            .header("content-type", "application/json")
            .header("host", "127.0.0.1:47831");
        if let Some(o) = origin {
            req = req.header("origin", o);
        }
        let resp = router
            .clone()
            .oneshot(req.body(Body::from(body.to_string())).unwrap())
            .await
            .unwrap();
        let status = resp.status();
        let bytes = resp.into_body().collect().await.unwrap().to_bytes();
        let val = serde_json::from_slice(&bytes).unwrap_or(json!({}));
        (status, val)
    }

    #[tokio::test]
    async fn test_mcp_initialize_tools_and_origin_guard() {
        let dir = tempdir().unwrap();
        let storage = Arc::new(StorageService::with_path(dir.path().join("store.json")).unwrap());
        let pm = ProcessManager::new(Arc::clone(&storage));
        let router = build_mcp_router(McpState {
            process_manager: pm,
            storage,
        });

        // Reject malicious external Origin
        let (st_bad, _) = call_json(
            &router,
            json!({"jsonrpc": "2.0", "id": 1, "method": "ping"}),
            Some("https://evil.example.com"),
        )
        .await;
        assert_eq!(st_bad, StatusCode::FORBIDDEN);

        // Initialize
        let (st_init, init_res) = call_json(
            &router,
            json!({
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": { "protocolVersion": "2025-03-26", "clientInfo": { "name": "test", "version": "1.0" } }
            }),
            None,
        )
        .await;
        assert_eq!(st_init, StatusCode::OK);
        assert_eq!(init_res["result"]["serverInfo"]["name"], "process-tracker");

        // List tools
        let (st_tools, tools_res) = call_json(
            &router,
            json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" }),
            None,
        )
        .await;
        assert_eq!(st_tools, StatusCode::OK);
        let tools = tools_res["result"]["tools"].as_array().unwrap();
        assert_eq!(tools.len(), 10);

        // Start, list, pause, close a process via MCP
        let (_, start_res) = call_json(
            &router,
            json!({
                "jsonrpc": "2.0",
                "id": 3,
                "method": "tools/call",
                "params": {
                    "name": "start_process",
                    "arguments": {
                        "name": "MCP Echo",
                        "command": "echo MCP_OK && ping -n 10 127.0.0.1 >nul",
                        "shell": "cmd"
                    }
                }
            }),
            None,
        )
        .await;
        assert_eq!(start_res["result"]["isError"], false);
        let text = start_res["result"]["content"][0]["text"].as_str().unwrap();
        let parsed: Value = serde_json::from_str(text).unwrap();
        let proc_id = parsed["process"]["id"].as_str().unwrap().to_string();
        assert_eq!(parsed["process"]["source"], "mcp");

        // Pause via MCP
        let (_, pause_res) = call_json(
            &router,
            json!({
                "jsonrpc": "2.0",
                "id": 4,
                "method": "tools/call",
                "params": { "name": "pause_process", "arguments": { "id": proc_id } }
            }),
            None,
        )
        .await;
        assert_eq!(pause_res["result"]["isError"], false);

        // Close via MCP
        let (_, close_res) = call_json(
            &router,
            json!({
                "jsonrpc": "2.0",
                "id": 5,
                "method": "tools/call",
                "params": { "name": "close_process", "arguments": { "id": proc_id } }
            }),
            None,
        )
        .await;
        assert_eq!(close_res["result"]["isError"], false);
    }
}
