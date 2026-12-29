use crate::AppState;
use std::sync::atomic::Ordering;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::image::Image;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_positioner::{Position, WindowExt};

pub const TRAY_ID: &str = "main-tray";
pub const MAIN_WINDOW_LABEL: &str = "main";
pub const LOGS_WINDOW_LABEL: &str = "logs";

const TRAY_ICON_BYTES: &[u8] = include_bytes!("../icons/tray-icon.png");
const APP_ICON_BYTES: &[u8] = include_bytes!("../icons/128x128@2x.png");

pub fn apply_app_icon(window: &WebviewWindow) {
    if let Ok(icon) = Image::from_bytes(APP_ICON_BYTES) {
        let _ = window.set_icon(icon);
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Disables Windows DWM show/hide fade/zoom animations so the tray popover appears in <10ms.
pub fn configure_instant_window(window: &WebviewWindow) {
    #[cfg(windows)]
    {
        use std::ffi::c_void;
        use windows::Win32::Foundation::HWND;
        use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_TRANSITIONS_FORCEDISABLED};

        if let Ok(hwnd) = window.hwnd() {
            let disable: i32 = 1;
            unsafe {
                let _ = DwmSetWindowAttribute(
                    HWND(hwnd.0),
                    DWMWA_TRANSITIONS_FORCEDISABLED,
                    &disable as *const i32 as *const c_void,
                    std::mem::size_of::<i32>() as u32,
                );
            }
        }
    }
    #[cfg(not(windows))]
    {
        let _ = window;
    }
}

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
                if let Some(win) = app.get_webview_window(MAIN_WINDOW_LABEL) {
                    let _ = win.emit("open-new-process-modal", ());
                }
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
                button_state: MouseButtonState::Down,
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
            if state.pinned.load(Ordering::Relaxed)
                || state.suppress_blur.load(Ordering::Relaxed)
                || state.quitting.load(Ordering::Relaxed)
                || now_ms() < state.suppress_blur_until_ms.load(Ordering::Relaxed)
            {
                return;
            }

            if app_handle.get_webview_window(LOGS_WINDOW_LABEL).is_some() {
                let app_clone = app_handle.clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(std::time::Duration::from_millis(40)).await;
                    let st = app_clone.state::<AppState>();
                    if st.pinned.load(Ordering::Relaxed)
                        || st.suppress_blur.load(Ordering::Relaxed)
                        || st.quitting.load(Ordering::Relaxed)
                        || now_ms() < st.suppress_blur_until_ms.load(Ordering::Relaxed)
                    {
                        return;
                    }
                    let main_focused = app_clone
                        .get_webview_window(MAIN_WINDOW_LABEL)
                        .and_then(|w| w.is_focused().ok())
                        .unwrap_or(false);
                    let logs_focused = app_clone
                        .get_webview_window(LOGS_WINDOW_LABEL)
                        .and_then(|w| w.is_focused().ok())
                        .unwrap_or(false);
                    if !main_focused && !logs_focused {
                        hide_popover(&app_clone);
                    }
                });
            } else {
                hide_popover(&app_handle);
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
    .inner_size(440.0, 420.0)
    .resizable(false)
    .decorations(false)
    .transparent(true)
    .shadow(false)
    .theme(Some(tauri::Theme::Dark))
    .visible(false)
    .skip_taskbar(!pinned)
    .always_on_top(true);

    match builder.build() {
        Ok(win) => {
            apply_app_icon(&win);
            configure_instant_window(&win);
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
    let state = app.state::<AppState>();
    if let Some(win) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        if win.is_visible().unwrap_or(false) {
            hide_popover(app);
            return;
        }
    }
    // If clicking the tray icon just triggered blur-hide milliseconds ago, treat this click as close
    let elapsed = now_ms().saturating_sub(state.last_hidden_ms.load(Ordering::Relaxed));
    if elapsed < 260 {
        return;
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
        if win.is_minimized().unwrap_or(false) {
            let _ = win.unminimize();
        }
        let _ = win.show();
        let _ = win.set_focus();
    }
}

pub fn hide_popover(app: &AppHandle) {
    let state = app.state::<AppState>();
    if let Some(win) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        if win.is_visible().unwrap_or(false) {
            state.last_hidden_ms.store(now_ms(), Ordering::Relaxed);
            let _ = win.hide();
        }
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

pub fn open_logs_window(app: &AppHandle, process_id: &str) -> Result<(), String> {
    let title = {
        let state = app.state::<AppState>();
        state
            .suppress_blur_until_ms
            .store(now_ms() + 800, Ordering::Relaxed);
        *state.selected_log_process_id.write().unwrap() = Some(process_id.to_string());
        state
            .process_manager
            .get_process(process_id)
            .map(|p| format!("Logs — {} · Process Tracker", p.name))
            .unwrap_or_else(|| "Logs · Process Tracker".to_string())
    };

    if let Some(win) = app.get_webview_window(LOGS_WINDOW_LABEL) {
        let _ = win.set_title(&title);
        if win.is_minimized().unwrap_or(false) {
            let _ = win.unminimize();
        }
        let _ = win.show();
        let _ = win.set_focus();
        let _ = win.emit("logs-select-process", process_id);
        return Ok(());
    }

    let mut builder = WebviewWindowBuilder::new(
        app,
        LOGS_WINDOW_LABEL,
        WebviewUrl::App("index.html".into()),
    )
    .title(&title)
    .inner_size(960.0, 640.0)
    .min_inner_size(640.0, 420.0)
    .resizable(true)
    .decorations(false)
    .transparent(true)
    .shadow(false)
    .theme(Some(tauri::Theme::Dark))
    .visible(true)
    .skip_taskbar(false)
    .always_on_top(false)
    .center();

    if let Ok(icon) = Image::from_bytes(APP_ICON_BYTES) {
        builder = builder.icon(icon).map_err(|e| e.to_string())?;
    }

    let win = builder
        .build()
        .map_err(|e| format!("No se pudo abrir la ventana de logs: {e}"))?;

    apply_app_icon(&win);
    let _ = win.set_focus();
    Ok(())
}

pub fn resize_popover_height(app: &AppHandle, height: f64) -> Result<(), String> {
    let Some(win) = app.get_webview_window(MAIN_WINDOW_LABEL) else {
        return Ok(());
    };

    let clamped_h = height.clamp(360.0, 600.0).round();
    let scale = win.scale_factor().unwrap_or(1.0);
    let was_visible = win.is_visible().unwrap_or(false);

    let old_pos = if was_visible {
        win.outer_position().ok()
    } else {
        None
    };
    let old_size = if was_visible {
        win.outer_size().ok()
    } else {
        None
    };

    win.set_size(tauri::Size::Logical(tauri::LogicalSize::new(
        440.0, clamped_h,
    )))
    .map_err(|e| e.to_string())?;

    if let (Some(pos), Some(prev_size)) = (old_pos, old_size) {
        let new_size = win.outer_size().unwrap_or(tauri::PhysicalSize::new(
            (440.0 * scale).round() as u32,
            (clamped_h * scale).round() as u32,
        ));
        let delta_h = new_size.height as i32 - prev_size.height as i32;
        if delta_h != 0 {
            let mut new_y = pos.y - delta_h;
            if let Ok(Some(monitor)) = win.current_monitor() {
                let work = monitor.work_area();
                let min_y = work.position.y;
                let max_y = work.position.y + work.size.height as i32 - new_size.height as i32;
                new_y = new_y.clamp(min_y, max_y.max(min_y));
            }
            let _ = win.set_position(tauri::Position::Physical(
                tauri::PhysicalPosition::new(pos.x, new_y),
            ));
        }
    }

    Ok(())
}
