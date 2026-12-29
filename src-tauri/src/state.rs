use crate::error::{MdError, MdResult};
use crate::file::FileInfo;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::RwLock;

static NEXT_ID: AtomicU64 = AtomicU64::new(1);

fn next_id() -> u64 {
    NEXT_ID.fetch_add(1, Ordering::Relaxed)
}

/// A recent-file entry persisted to disk.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RecentFile {
    pub id: u64,
    pub path: String,
    pub name: String,
    /// Last opened timestamp (unix seconds).
    pub opened_at: u64,
}

impl RecentFile {
    pub fn new(path: &Path) -> Self {
        let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("").to_string();
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        Self { id: next_id(), path: path.to_string_lossy().to_string(), name, opened_at: now }
    }
}

/// Shared application state. Accessed through Tauri's `State` extractor.
pub struct AppState {
    pub current: RwLock<Option<FileInfo>>,
    pub recent: RwLock<Vec<RecentFile>>,
    /// Watchers keyed by watched file path for external-change detection.
    pub watchers: RwLock<HashMap<String, notify::RecommendedWatcher>>,
    /// Path to the recent-files JSON store.
    pub recent_path: PathBuf,
    pub max_recent: usize,
}

impl AppState {
    pub fn new(recent_path: PathBuf) -> Self {
        Self {
            current: RwLock::new(None),
            recent: RwLock::new(Vec::new()),
            watchers: RwLock::new(HashMap::new()),
            recent_path,
            max_recent: 20,
        }
    }

    /// Loads recent files from disk if present.
    pub fn load_recent(&self) -> MdResult<()> {
        if !self.recent_path.exists() {
            return Ok(());
        }
        let data = std::fs::read_to_string(&self.recent_path).map_err(MdError::from)?;
        let mut list: Vec<RecentFile> = serde_json::from_str(&data).unwrap_or_default();
        // Remove entries whose files no longer exist.
        list.retain(|e| Path::new(&e.path).exists());
        list.sort_by(|a, b| b.opened_at.cmp(&a.opened_at));
        list.truncate(self.max_recent);
        if let Some(max_id) = list.iter().map(|e| e.id).max() {
            NEXT_ID.fetch_max(max_id + 1, Ordering::Relaxed);
        }
        *self.recent.write().unwrap() = list;
        Ok(())
    }

    /// Persists recent files to disk.
    pub fn save_recent(&self) -> MdResult<()> {
        if let Some(parent) = self.recent_path.parent() {
            std::fs::create_dir_all(parent).map_err(MdError::from)?;
        }
        let list = self.recent.read().unwrap();
        let data = serde_json::to_string_pretty(&*list).map_err(MdError::from)?;
        std::fs::write(&self.recent_path, data).map_err(MdError::from)?;
        Ok(())
    }

    /// Adds or refreshes a recent-file entry.
    pub fn add_recent(&self, path: &Path) -> MdResult<()> {
        let mut list = self.recent.write().unwrap();
        let path_str = path.to_string_lossy().to_string();
        // Remove existing entry for same path, then push to front.
        list.retain(|e| e.path != path_str);
        list.insert(0, RecentFile::new(path));
        list.truncate(self.max_recent);
        drop(list);
        self.save_recent()
    }

    pub fn remove_recent(&self, id: u64) -> MdResult<()> {
        let mut list = self.recent.write().unwrap();
        list.retain(|e| e.id != id);
        drop(list);
        self.save_recent()
    }

    pub fn get_recent(&self) -> Vec<RecentFile> {
        self.recent.read().unwrap().clone()
    }

    pub fn set_current(&self, info: Option<FileInfo>) {
        *self.current.write().unwrap() = info;
    }

    pub fn get_current(&self) -> Option<FileInfo> {
        self.current.read().unwrap().clone()
    }

    pub fn has_watcher(&self, path: &str) -> bool {
        self.watchers.read().unwrap().contains_key(path)
    }

    pub fn add_watcher(&self, path: String, watcher: notify::RecommendedWatcher) {
        self.watchers.write().unwrap().insert(path, watcher);
    }

    pub fn remove_watcher(&self, path: &str) -> Option<notify::RecommendedWatcher> {
        self.watchers.write().unwrap().remove(path)
    }
}
