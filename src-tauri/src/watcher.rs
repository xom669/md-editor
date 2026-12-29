use crate::error::{MdError, MdResult};
use notify::{Config, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::path::Path;
use tauri::{AppHandle, Emitter};

/// Starts watching a single file for external changes.
///
/// When the file is modified on disk by another process, a
/// `md-editor::file-changed` event is emitted so the frontend can prompt the
/// user to reload (non-destructively).
pub fn start_watching(app: AppHandle, path: String) -> MdResult<RecommendedWatcher> {
    let path_clone = path.clone();
    let app_inner = app.clone();
    let (tx, rx) = std::sync::mpsc::channel();

    let mut watcher = RecommendedWatcher::new(tx, Config::default()).map_err(MdError::from)?;

    // Watch the parent directory non-recursively and filter to our exact file
    // (atomic saves replace the inode via rename, so watching the file directly
    // would stop receiving events after the first save).
    let parent = Path::new(&path)
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .to_path_buf();

    watcher
        .watch(&parent, RecursiveMode::NonRecursive)
        .map_err(MdError::from)?;

    std::thread::spawn(move || {
        let target = Path::new(&path_clone);
        let target_canon = std::fs::canonicalize(target).unwrap_or_else(|_| target.to_path_buf());
        let target_name = target.file_name();
        for res in rx {
            match res {
                Ok(event) => {
                    if matches!(event.kind, EventKind::Access(_)) {
                        continue;
                    }
                    let touches = event.paths.iter().any(|p| {
                        if p == target || p == &target_canon {
                            return true;
                        }
                        if let (Some(pn), Some(tn)) = (p.file_name(), target_name) {
                            if pn == tn {
                                let p_canon = std::fs::canonicalize(p).unwrap_or_else(|_| p.clone());
                                return p_canon == target_canon;
                            }
                        }
                        false
                    });
                    if touches {
                        let payload = serde_json::json!({
                            "path": path_clone,
                            "kind": "external_change",
                        });
                        let _ = app_inner.emit("md-editor::file-changed", payload);
                    }
                }
                Err(e) => eprintln!("[md-editor] file watcher error: {e}"),
            }
        }
    });

    Ok(watcher)
}

#[allow(dead_code)]
pub fn stop_watching(_watcher: &mut RecommendedWatcher) -> MdResult<()> {
    // Dropping the watcher unsubscribes it; no explicit stop required.
    Ok(())
}

#[allow(dead_code)]
pub fn is_same_path(a: &Path, b: &Path) -> bool {
    a == b
}
