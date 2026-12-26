use crate::AppState;
use std::sync::atomic::Ordering;
use tauri::image::Image;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_positioner::{Position, WindowExt};

pub const TRAY_ID: &str = "main-tray";
pub const MAIN_WINDOW_LABEL: &str = "main";

const TRAY_ICON_BYTES: &[u8] = include_bytes!("../icons/tray-icon.png");

pub fn setup_tray(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let show_item = MenuItem::with_id(app, "show", "Abrir Process Tracker", true, None::<&str>)?;
    let new_item = MenuItem::with_id(app, "new_process", "Nuevo proceso...", true, None::<&str>)?;
    let pause_all_item = MenuItem::with_id(app, "pause_all", "Pausar todos", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, "quit", "Salir", true, None::<&str>)?;

    let menu = Menu::with_items(app, &[&show_item, &new_item, &pause_all_item, &sep, &quit_item])?;
    let icon = Image::from_bytes(TRAY_ICON_BYTES)?;

    TrayIconBuilder::with_id(TRAY_ID)
        .icon(icon)
        .tooltip("Process Tracker — 0 activos")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => {
                show_popover(app, false);
            }
            "new_process" => {
                show_popover(app, false);
                let app_clone = app.clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(std::time::Duration::from_millis(180)).await;
                    if let Some(win) = app_clone.get_webview_window(MAIN_WINDOW_LABEL) {
                        let _ = win.emit("open-new-process-modal", ());
                    }
                });
            }
            "pause_all" => {
                let state = app.state::<AppState>();
                let pm = state.process_manager.clone();
                tauri::async_runtime::spawn(async move {
                    pm.pause_all().await;
                });
            }
            "quit" => {
                let app_clone = app.clone();
                tauri::async_runtime::spawn(async move {
                    graceful_quit(&app_clone).await;
                });
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            let app = tray.app_handle();
            tauri_plugin_positioner::on_tray_event(app, &event);
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle_popover(app);
            }
        })
        .build(app)?;

    Ok(())
}

pub fn update_tray_tooltip(app: &AppHandle, active_count: usize) {
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let text = match active_count {
            0 => "Process Tracker — Sin procesos activos".to_string(),
            1 => "Process Tracker — 1 proceso activo".to_string(),
            n => format!("Process Tracker — {n} procesos activos"),
        };
        let _ = tray.set_tooltip(Some(text));
    }
}

pub fn attach_window_handlers(app: &AppHandle, window: &WebviewWindow) {
    let app_handle = app.clone();
    window.on_window_event(move |event| match event {
        WindowEvent::CloseRequested { api, .. } => {
            let state = app_handle.state::<AppState>();
            if !state.quitting.load(Ordering::Relaxed) {
                api.prevent_close();
                hide_popover(&app_handle);
            }
        }
        WindowEvent::Focused(false) => {
            let state = app_handle.state::<AppState>();
            if !state.pinned.load(Ordering::Relaxed)
                && !state.suppress_blur.load(Ordering::Relaxed)
                && !state.quitting.load(Ordering::Relaxed)
            {
                // Tiny delay avoids race with tray icon click toggling
                let app_c = app_handle.clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(std::time::Duration::from_millis(90)).await;
                    let st = app_c.state::<AppState>();
                    if !st.pinned.load(Ordering::Relaxed)
                        && !st.suppress_blur.load(Ordering::Relaxed)
                        && !st.quitting.load(Ordering::Relaxed)
                    {
                        if let Some(w) = app_c.get_webview_window(MAIN_WINDOW_LABEL) {
                            if !w.is_focused().unwrap_or(false) && w.is_visible().unwrap_or(false) {
                                hide_popover(&app_c);
                            }
                        }
                    }
                });
            }
        }
        _ => {}
    });
}

fn ensure_main_window(app: &AppHandle) -> Option<WebviewWindow> {
    if let Some(win) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        return Some(win);
    }

    let state = app.state::<AppState>();
    let pinned = state.pinned.load(Ordering::Relaxed);

    let builder = WebviewWindowBuilder::new(
        app,
        MAIN_WINDOW_LABEL,
        WebviewUrl::App("index.html".into()),
    )
    .title("Process Tracker")
    .inner_size(340.0, 330.0)
    .min_inner_size(310.0, 220.0)
    .resizable(true)
    .decorations(false)
    .shadow(true)
    .visible(false)
    .skip_taskbar(!pinned)
    .always_on_top(true);

    match builder.build() {
        Ok(win) => {
            attach_window_handlers(app, &win);
            Some(win)
        }
        Err(e) => {
            eprintln!("Failed to recreate main window: {e}");
            None
        }
    }
}

pub fn toggle_popover(app: &AppHandle) {
    if let Some(win) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        if win.is_visible().unwrap_or(false) {
            hide_popover(app);
            return;
        }
    }
    show_popover(app, true);
}

pub fn show_popover(app: &AppHandle, anchor_to_tray: bool) {
    let state = app.state::<AppState>();
    // Cancel any pending idle unload timer
    state.idle_generation.fetch_add(1, Ordering::Relaxed);

    if let Some(win) = ensure_main_window(app) {
        let pinned = state.pinned.load(Ordering::Relaxed);
        if !pinned {
            if anchor_to_tray {
                if win.move_window(Position::TrayCenter).is_err() {
                    let _ = win.move_window(Position::BottomRight);
                }
            } else {
                let _ = win.move_window(Position::BottomRight);
            }
        }
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}

pub fn hide_popover(app: &AppHandle) {
    if let Some(win) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        let _ = win.hide();
    }
    schedule_idle_unload(app);
}

pub fn schedule_idle_unload(app: &AppHandle) {
    let state = app.state::<AppState>();
    if state.pinned.load(Ordering::Relaxed) || state.quitting.load(Ordering::Relaxed) {
        return;
    }
    let settings = state.storage.get_settings();
    if !settings.idle_unload_webview {
        return;
    }

    let wait_secs = settings.idle_unload_secs.max(15);
    let my_gen = state.idle_generation.fetch_add(1, Ordering::Relaxed) + 1;
    let app_clone = app.clone();

    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(wait_secs)).await;
        let st = app_clone.state::<AppState>();
        if st.idle_generation.load(Ordering::Relaxed) != my_gen
            || st.pinned.load(Ordering::Relaxed)
            || st.quitting.load(Ordering::Relaxed)
        {
            return;
        }
        if let Some(win) = app_clone.get_webview_window(MAIN_WINDOW_LABEL) {
            if !win.is_visible().unwrap_or(false) {
                let _ = win.destroy();
            }
        }
    });
}

pub async fn graceful_quit(app: &AppHandle) {
    let state = app.state::<AppState>();
    state.quitting.store(true, Ordering::Relaxed);

    {
        let mut mcp_guard = state.mcp_handle.lock().await;
        if let Some(mut handle) = mcp_guard.take() {
            handle.stop();
        }
    }

    state.process_manager.shutdown_all().await;
    app.exit(0);
}
