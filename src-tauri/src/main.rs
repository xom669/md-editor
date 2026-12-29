use tauri::{AppHandle, Emitter, Manager, Runtime};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use crate::commands::{
    add_recent_file_cmd, get_platform_cmd, get_recent_files_cmd, open_dialog_cmd,
    read_dir_cmd, read_file_cmd, remove_recent_file_cmd, save_dialog_cmd,
    save_file_cmd, select_folder_cmd, unwatch_file_cmd, watch_file_cmd,
};
use crate::state::AppState;
use crate::error::{MdError, MdResult};

mod commands;
mod dialog;
mod error;
mod file;
mod state;
mod watcher;

fn config_dir() -> MdResult<std::path::PathBuf> {
    let base = if cfg!(target_os = "macos") {
        dirs::data_dir().or_else(|| dirs::home_dir().map(|h| h.join("Library/Application Support")))
    } else if cfg!(target_os = "windows") {
        std::env::var_os("APPDATA").map(std::path::PathBuf::from)
    } else {
        dirs::config_dir().or_else(|| dirs::home_dir().map(|h| h.join(".config")))
    };
    let base = base.ok_or_else(|| MdError::io("could not determine config directory"))?;
    Ok(base.join("MD Editor"))
}

fn build_menu<R: Runtime>(app: &AppHandle<R>) -> MdResult<Menu<R>> {
    let menu = Menu::new(app)?;
    menu.append(&PredefinedMenuItem::about(app, Some("MD Editor"), None)?)?;
    menu.append(&PredefinedMenuItem::separator(app)?)?;
    menu.append(&MenuItem::with_id(app, "new", "New", true, None::<&str>)?)?;
    menu.append(&MenuItem::with_id(app, "open", "Open...", true, None::<&str>)?)?;
    menu.append(&MenuItem::with_id(app, "save", "Save", true, None::<&str>)?)?;
    menu.append(&MenuItem::with_id(app, "save_as", "Save As...", true, None::<&str>)?)?;
    menu.append(&PredefinedMenuItem::separator(app)?)?;
    menu.append(&PredefinedMenuItem::quit(app, None)?)?;
    Ok(menu)
}

/// Best-effort native translucency. Tauri applies frosted-glass primarily
/// through CSS `backdrop-filter` (see `src/styles/glass.css`), which works on
/// both WKWebView (macOS) and WebView2 (Windows) and gracefully degrades.
fn setup_vibrancy(_window: &tauri::WebviewWindow) -> MdResult<()> {
    // Native NSVisualEffectView / Mica would require the internal window handle
    // which is not exposed outside the tauri crate. CSS backdrop-filter is the
    // supported cross-platform fallback and delivers the same glassware look.
    Ok(())
}

pub fn run() -> MdResult<()> {
    let recent_path = config_dir()?.join("recent.json");
    std::fs::create_dir_all(recent_path.parent().unwrap()).ok();

    let state = AppState::new(recent_path.clone());
    state.load_recent().ok();

    tauri::Builder::default()
        .plugin(tauri_plugin_log::Builder::default().build())
        .manage(state)
        .invoke_handler(tauri::generate_handler![
            read_file_cmd,
            save_file_cmd,
            open_dialog_cmd,
            save_dialog_cmd,
            select_folder_cmd,
            read_dir_cmd,
            get_recent_files_cmd,
            add_recent_file_cmd,
            remove_recent_file_cmd,
            get_platform_cmd,
            watch_file_cmd,
            unwatch_file_cmd,
        ])
        .setup(move |app| {
            let handle = app.handle();
            let window = app.get_webview_window("main").expect("main window");
            setup_vibrancy(&window).ok();

            // Native menu (macOS global menu bar; Windows in-window menu bar).
            if let Ok(menu) = build_menu(&handle) {
                let _ = handle.set_menu(menu);
            }

            app.on_menu_event(|app_handle, event| {
                let id = event.id().as_ref();
                if matches!(id, "new" | "open" | "save" | "save_as") {
                    let _ = app_handle.emit("md-editor::menu-action", id);
                }
            });

            Ok(())
        })
        .run(tauri::generate_context!())
        .map_err(MdError::from)?;

    Ok(())
}

fn main() {
    if let Err(e) = run() {
        eprintln!("[MD Editor] fatal: {e}");
        std::process::exit(1);
    }
}
