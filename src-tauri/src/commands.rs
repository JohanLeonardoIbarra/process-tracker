use crate::mcp_server::start_mcp_http_server;
use crate::models::{
    AppSettings, CommandFolder, LaunchSource, LibrarySnapshot, LogLine, ManagedProcessSummary,
    McpStatusInfo, SaveCommandRequest, SavedCommand, StartProcessRequest,
    UpdateSavedCommandRequest,
};
use crate::process_manager::list_wsl_distros;
use crate::tray::{
    graceful_quit, hide_popover, open_logs_window as open_logs_win,
    resize_popover_height as resize_popover_h, MAIN_WINDOW_LABEL,
};
use crate::AppState;
use std::sync::atomic::Ordering;
use tauri::{AppHandle, Manager, State};

#[tauri::command]
pub fn list_processes(state: State<'_, AppState>) -> Vec<ManagedProcessSummary> {
    state.process_manager.list_processes()
}

#[tauri::command]
pub async fn start_process(
    state: State<'_, AppState>,
    req: StartProcessRequest,
) -> Result<ManagedProcessSummary, String> {
    state.process_manager.start_process(req).await
}

#[tauri::command]
pub async fn pause_process(
    state: State<'_, AppState>,
    id: String,
) -> Result<ManagedProcessSummary, String> {
    state.process_manager.pause_process(&id).await
}

#[tauri::command]
pub async fn resume_process(
    state: State<'_, AppState>,
    id: String,
) -> Result<ManagedProcessSummary, String> {
    state.process_manager.resume_process(&id).await
}

#[tauri::command]
pub async fn restart_process(
    state: State<'_, AppState>,
    id: String,
) -> Result<ManagedProcessSummary, String> {
    state.process_manager.restart_process(&id).await
}

#[tauri::command]
pub async fn close_process(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.process_manager.close_process(&id).await
}

#[tauri::command]
pub fn get_process_logs(
    state: State<'_, AppState>,
    id: String,
    tail: Option<usize>,
    stream: Option<String>,
) -> Result<Vec<LogLine>, String> {
    state
        .process_manager
        .get_logs(&id, tail, stream.as_deref())
}

#[tauri::command]
pub fn clear_process_logs(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.process_manager.clear_logs(&id)
}

#[tauri::command]
pub async fn get_wsl_distros(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    if let Some(cached) = state.wsl_distros_cache.read().unwrap().clone() {
        return Ok(cached);
    }
    let distros = list_wsl_distros().await;
    *state.wsl_distros_cache.write().unwrap() = Some(distros.clone());
    Ok(distros)
}

#[tauri::command]
pub fn get_library(state: State<'_, AppState>) -> LibrarySnapshot {
    state.storage.get_library()
}

#[tauri::command]
pub fn create_folder(
    state: State<'_, AppState>,
    name: String,
    color: Option<String>,
) -> Result<CommandFolder, String> {
    state.storage.create_folder(name, color)
}

#[tauri::command]
pub fn rename_folder(
    state: State<'_, AppState>,
    id: String,
    name: String,
    color: Option<String>,
) -> Result<CommandFolder, String> {
    state.storage.rename_folder(&id, name, color)
}

#[tauri::command]
pub fn delete_folder(
    state: State<'_, AppState>,
    id: String,
    delete_commands: bool,
) -> Result<(), String> {
    state.storage.delete_folder(&id, delete_commands)
}

#[tauri::command]
pub fn save_command(
    state: State<'_, AppState>,
    req: SaveCommandRequest,
) -> Result<SavedCommand, String> {
    state.storage.save_command(req)
}

#[tauri::command]
pub fn update_saved_command(
    state: State<'_, AppState>,
    req: UpdateSavedCommandRequest,
) -> Result<SavedCommand, String> {
    state.storage.update_saved_command(req)
}

#[tauri::command]
pub fn delete_saved_command(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.storage.delete_saved_command(&id)
}

#[tauri::command]
pub async fn launch_saved_command(
    state: State<'_, AppState>,
    id: String,
) -> Result<ManagedProcessSummary, String> {
    let saved = state
        .storage
        .find_saved_command(Some(&id), None, None)
        .ok_or_else(|| "Comando guardado no encontrado".to_string())?;
    state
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
            source: LaunchSource::Ui,
        })
        .await
}

#[tauri::command]
pub fn delete_history_entry(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.storage.delete_history_entry(&id)
}

#[tauri::command]
pub fn clear_history(state: State<'_, AppState>) -> Result<(), String> {
    state.storage.clear_history()
}

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> AppSettings {
    state.storage.get_settings()
}

#[tauri::command]
pub async fn update_settings(
    state: State<'_, AppState>,
    settings: AppSettings,
) -> Result<AppSettings, String> {
    let prev = state.storage.get_settings();
    let updated = state.storage.update_settings(settings)?;

    // Restart MCP HTTP server if enabled status or port changed
    if prev.mcp_enabled != updated.mcp_enabled || prev.mcp_port != updated.mcp_port {
        let mut guard = state.mcp_handle.lock().await;
        if let Some(mut existing) = guard.take() {
            existing.stop();
        }
        if updated.mcp_enabled {
            let handle = start_mcp_http_server(
                updated.mcp_port,
                state.process_manager.clone(),
                state.storage.clone(),
            )
            .await?;
            *guard = Some(handle);
        }
    }

    Ok(updated)
}

#[tauri::command]
pub fn get_pinned(state: State<'_, AppState>) -> bool {
    state.pinned.load(Ordering::Relaxed)
}

#[tauri::command]
pub fn set_pinned(app: AppHandle, state: State<'_, AppState>, pinned: bool) -> bool {
    state.pinned.store(pinned, Ordering::Relaxed);
    state.idle_generation.fetch_add(1, Ordering::Relaxed);
    if let Some(win) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        let _ = win.set_skip_taskbar(!pinned);
        let _ = win.set_always_on_top(true);
    }
    pinned
}

#[tauri::command]
pub fn set_suppress_blur(state: State<'_, AppState>, suppress: bool) {
    state.suppress_blur.store(suppress, Ordering::Relaxed);
}

#[tauri::command]
pub fn hide_window(app: AppHandle) {
    hide_popover(&app);
}

#[tauri::command]
pub async fn open_logs_window(
    app: AppHandle,
    state: State<'_, AppState>,
    process_id: String,
) -> Result<(), String> {
    let _guard = state.logs_window_lock.lock().await;
    open_logs_win(&app, &process_id)
}

#[tauri::command]
pub fn get_selected_log_process(state: State<'_, AppState>) -> Option<String> {
    state.selected_log_process_id.read().unwrap().clone()
}

#[tauri::command]
pub async fn resize_popover_height(app: AppHandle, height: f64) -> Result<(), String> {
    resize_popover_h(&app, height)
}

#[tauri::command]
pub async fn quit_app(app: AppHandle) {
    graceful_quit(&app).await;
}

#[tauri::command]
pub async fn get_mcp_status(state: State<'_, AppState>) -> Result<McpStatusInfo, String> {
    let settings = state.storage.get_settings();
    let guard = state.mcp_handle.lock().await;
    let (running, port) = match guard.as_ref() {
        Some(h) => (h.is_running(), h.port()),
        None => (false, settings.mcp_port),
    };

    let bridge_path = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.join(if cfg!(windows) {
            "process-tracker-mcp.exe"
        } else {
            "process-tracker-mcp"
        })))
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|| "process-tracker-mcp.exe".to_string());

    Ok(McpStatusInfo {
        enabled: settings.mcp_enabled,
        running,
        port,
        http_url: format!("http://127.0.0.1:{port}/mcp"),
        bridge_path,
    })
}
