use crate::dialog::{open_files, save_file, select_folder};
use crate::error::{MdError, MdResult};
use crate::file::{Eol, FileInfo, read_file, write_file_atomic};
use crate::state::{AppState, RecentFile};
use crate::watcher::start_watching;
use serde::{Deserialize, Serialize};
use std::path::Path;
use tauri::{AppHandle, State};

#[derive(Debug, Serialize)]
pub struct ReadResponse {
    pub info: FileInfo,
}

#[derive(Debug, Deserialize)]
pub struct SaveRequest {
    pub path: String,
    pub content: String,
    pub eol: String, // "lf" | "crlf"
    pub bom: bool,
}

#[derive(Debug, Deserialize)]
pub struct WatchRequest {
    pub path: String,
}

#[derive(Debug, Deserialize)]
pub struct RecentRequest {
    pub id: u64,
}

#[derive(Debug, Deserialize)]
pub struct DirRequest {
    pub path: String,
}

#[derive(Debug, Serialize)]
pub struct DirEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
}

/// Reads a file with full lossless metadata capture (EOL, BOM, encoding).
#[tauri::command]
pub fn read_file_cmd(path: String) -> MdResult<ReadResponse> {
    let info = read_file(Path::new(&path))?;
    Ok(ReadResponse { info })
}

/// Atomically saves content to disk, restoring the original EOL/BOM.
#[tauri::command]
pub fn save_file_cmd(req: SaveRequest) -> MdResult<()> {
    let eol = match req.eol.as_str() {
        "crlf" => Eol::Crlf,
        _ => Eol::Lf,
    };
    write_file_atomic(Path::new(&req.path), &req.content, eol, req.bom)?;
    Ok(())
}

/// Opens a file selection dialog (multiple .md/.markdown files).
#[tauri::command]
pub fn open_dialog_cmd() -> MdResult<Vec<String>> {
    open_files(true)
}

/// Opens a save file dialog.
#[tauri::command]
pub fn save_dialog_cmd(default_name: Option<String>) -> MdResult<Option<String>> {
    save_file(default_name.as_deref())
}

/// Opens a folder selection dialog for the sidebar explorer.
#[tauri::command]
pub fn select_folder_cmd() -> MdResult<Option<String>> {
    select_folder()
}

/// Lists entries in a directory (for the file explorer sidebar).
#[tauri::command]
pub fn read_dir_cmd(req: DirRequest) -> MdResult<Vec<DirEntry>> {
    let path = Path::new(&req.path);
    let entries = std::fs::read_dir(path).map_err(MdError::from)?;
    let mut out: Vec<DirEntry> = entries
        .filter_map(|e| e.ok())
        .map(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            let path = e.path().to_string_lossy().to_string();
            let is_dir = e.file_type().map(|t| t.is_dir()).unwrap_or(false);
            DirEntry { name, path, is_dir }
        })
        .collect();
    out.sort_by(|a, b| b.is_dir.cmp(&a.is_dir).then_with(|| a.name.cmp(&b.name)));
    Ok(out)
}

/// Returns the list of recently opened files.
#[tauri::command]
pub fn get_recent_files_cmd(state: State<'_, AppState>) -> MdResult<Vec<RecentFile>> {
    Ok(state.get_recent())
}

/// Adds/refreshes a recent-file entry.
#[tauri::command]
pub fn add_recent_file_cmd(state: State<'_, AppState>, path: String) -> MdResult<()> {
    state.add_recent(Path::new(&path))
}

/// Removes a recent-file entry by id.
#[tauri::command]
pub fn remove_recent_file_cmd(state: State<'_, AppState>, req: RecentRequest) -> MdResult<()> {
    state.remove_recent(req.id)
}

/// Returns the platform identifier for shortcut labels.
#[tauri::command]
pub fn get_platform_cmd() -> MdResult<String> {
    #[cfg(target_os = "macos")]
    return Ok("macos".to_string());
    #[cfg(target_os = "windows")]
    return Ok("windows".to_string());
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    return Ok("linux".to_string());
}

/// Starts watching a file for external (on-disk) changes.
#[tauri::command]
pub fn watch_file_cmd(app: AppHandle, state: State<'_, AppState>, req: WatchRequest) -> MdResult<()> {
    let path = req.path.clone();
    if state.has_watcher(&path) {
        return Ok(());
    }
    let watcher = start_watching(app, path.clone())?;
    state.add_watcher(path, watcher);
    Ok(())
}

/// Stops watching a file (dropping the watcher unsubscribes it).
#[tauri::command]
pub fn unwatch_file_cmd(state: State<'_, AppState>, req: WatchRequest) -> MdResult<()> {
    if state.remove_watcher(&req.path).is_some() {
        // The watcher is dropped here, which cancels the subscription.
    }
    Ok(())
}
