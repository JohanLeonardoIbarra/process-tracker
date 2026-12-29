pub mod commands;
pub mod mcp_server;
pub mod models;
pub mod port_scanner;
pub mod process_manager;
pub mod storage;
pub mod tray;
pub mod win32_job;

use mcp_server::{start_mcp_http_server, McpServerHandle};
use models::ProcessLogEvent;
use process_manager::{list_wsl_distros, ManagerEvent, ProcessManager};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, RwLock};
use storage::StorageService;
use tauri::{Emitter, Manager, RunEvent};
use tokio::sync::Mutex;
use tray::{
    apply_app_icon, attach_window_handlers, configure_instant_window, setup_tray, show_popover,
    update_tray_tooltip, LOGS_WINDOW_LABEL, MAIN_WINDOW_LABEL,
};

pub struct AppState {
    pub storage: Arc<StorageService>,
    pub process_manager: Arc<ProcessManager>,
    pub mcp_handle: Mutex<Option<McpServerHandle>>,
    pub wsl_distros_cache: RwLock<Option<Vec<String>>>,
    pub selected_log_process_id: RwLock<Option<String>>,
    pub logs_window_lock: Mutex<()>,
    pub pinned: AtomicBool,
    pub suppress_blur: AtomicBool,
    pub suppress_blur_until_ms: AtomicU64,
    pub quitting: AtomicBool,
    pub idle_generation: AtomicU64,
    pub last_hidden_ms: AtomicU64,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let start_minimized = std::env::args().any(|a| a == "--minimized");

    let storage = Arc::new(
        StorageService::load_default().expect("Failed to initialize Process Tracker storage"),
    );
    let process_manager = ProcessManager::new(Arc::clone(&storage));

    let state = AppState {
        storage: Arc::clone(&storage),
        process_manager: Arc::clone(&process_manager),
        mcp_handle: Mutex::new(None),
        wsl_distros_cache: RwLock::new(None),
        selected_log_process_id: RwLock::new(None),
        logs_window_lock: Mutex::new(()),
        pinned: AtomicBool::new(false),
        suppress_blur: AtomicBool::new(false),
        suppress_blur_until_ms: AtomicU64::new(0),
        quitting: AtomicBool::new(false),
        idle_generation: AtomicU64::new(0),
        last_hidden_ms: AtomicU64::new(0),
    };

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_positioner::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--minimized"]),
        ))
        .manage(state)
        .invoke_handler(tauri::generate_handler![
            commands::list_processes,
            commands::start_process,
            commands::pause_process,
            commands::resume_process,
            commands::restart_process,
            commands::close_process,
            commands::get_process_logs,
            commands::clear_process_logs,
            commands::get_wsl_distros,
            commands::get_library,
            commands::create_folder,
            commands::rename_folder,
            commands::delete_folder,
            commands::save_command,
            commands::update_saved_command,
            commands::delete_saved_command,
            commands::launch_saved_command,
            commands::delete_history_entry,
            commands::clear_history,
            commands::get_settings,
            commands::update_settings,
            commands::get_pinned,
            commands::set_pinned,
            commands::set_suppress_blur,
            commands::hide_window,
            commands::open_logs_window,
            commands::get_selected_log_process,
            commands::resize_popover_height,
            commands::quit_app,
            commands::get_mcp_status,
        ])
        .setup(move |app| {
            let handle = app.handle().clone();

            setup_tray(&handle)?;

            if let Some(main_win) = handle.get_webview_window(MAIN_WINDOW_LABEL) {
                apply_app_icon(&main_win);
                configure_instant_window(&main_win);
                attach_window_handlers(&handle, &main_win);
            }

            // Warm WSL distros cache in background so UI never blocks on wsl.exe
            {
                let app_wsl = handle.clone();
                tauri::async_runtime::spawn(async move {
                    let distros = list_wsl_distros().await;
                    let st = app_wsl.state::<AppState>();
                    *st.wsl_distros_cache.write().unwrap() = Some(distros);
                });
            }

            // Connect process manager events -> Tauri frontend + tray tooltip
            {
                let app_for_events = handle.clone();
                let st = handle.state::<AppState>();
                let pm_for_events = st.process_manager.clone();
                st.process_manager.set_event_sink(Arc::new(move |ev| match ev {
                    ManagerEvent::ProcessesChanged => {
                        let list = pm_for_events.list_processes();
                        let active_cnt = pm_for_events.active_running_count();
                        update_tray_tooltip(&app_for_events, active_cnt);
                        if let Some(win) = app_for_events.get_webview_window(MAIN_WINDOW_LABEL) {
                            let _ = win.emit("processes-updated", &list);
                        }
                        if let Some(win) = app_for_events.get_webview_window(LOGS_WINDOW_LABEL) {
                            let _ = win.emit("processes-updated", &list);
                        }
                    }
                    ManagerEvent::LogAppended { process_id, line } => {
                        if let Some(win) = app_for_events.get_webview_window(LOGS_WINDOW_LABEL) {
                            let _ = win.emit(
                                "process-log",
                                ProcessLogEvent { process_id, line },
                            );
                        }
                    }
                }));

                // Start background port scanner loop
                let pm_scanner = st.process_manager.clone();
                tauri::async_runtime::spawn(async move {
                    pm_scanner.spawn_port_scanner_loop();
                });

                // Start embedded MCP Streamable HTTP server if enabled
                let settings = st.storage.get_settings();
                if settings.mcp_enabled {
                    let app_mcp = handle.clone();
                    tauri::async_runtime::spawn(async move {
                        let st_mcp = app_mcp.state::<AppState>();
                        match start_mcp_http_server(
                            settings.mcp_port,
                            st_mcp.process_manager.clone(),
                            st_mcp.storage.clone(),
                        )
                        .await
                        {
                            Ok(server_handle) => {
                                *st_mcp.mcp_handle.lock().await = Some(server_handle);
                            }
                            Err(e) => {
                                eprintln!("MCP HTTP server warning: {e}");
                            }
                        }
                    });
                }
            }

            if !start_minimized {
                show_popover(&handle, false);
            }

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Error while building Process Tracker");

    app.run(|app_handle, event| {
        if let RunEvent::ExitRequested { api, .. } = event {
            let state = app_handle.state::<AppState>();
            if !state.quitting.load(Ordering::Relaxed) {
                // Keep tray daemon alive even when idle WebView2 window is destroyed
                api.prevent_exit();
            }
        }
    });
}
