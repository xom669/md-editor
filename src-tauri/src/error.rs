use serde::Serialize;
use std::fmt;

/// Structured error returned to the frontend via Tauri IPC.
/// Never unwraps in production paths; every failure is converted into a
/// typed error the UI can render in a user-friendly way.
#[derive(Debug, Serialize, Clone)]
pub struct MdError {
    pub code: String,
    pub message: String,
}

impl MdError {
    pub fn io(msg: impl Into<String>) -> Self {
        Self { code: "io_error".into(), message: msg.into() }
    }
    pub fn invalid(msg: impl Into<String>) -> Self {
        Self { code: "invalid".into(), message: msg.into() }
    }
    pub fn not_found(msg: impl Into<String>) -> Self {
        Self { code: "not_found".into(), message: msg.into() }
    }
}

impl fmt::Display for MdError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{} ({})", self.message, self.code)
    }
}

impl std::error::Error for MdError {}

impl From<std::io::Error> for MdError {
    fn from(err: std::io::Error) -> Self {
        MdError::io(format!("I/O error: {err}"))
    }
}

impl From<serde_json::Error> for MdError {
    fn from(err: serde_json::Error) -> Self {
        MdError::invalid(format!("serialization error: {err}"))
    }
}

impl From<notify::Error> for MdError {
    fn from(err: notify::Error) -> Self {
        MdError::io(format!("file watcher error: {err}"))
    }
}

impl From<tauri::Error> for MdError {
    fn from(err: tauri::Error) -> Self {
        MdError::io(format!("tauri error: {err}"))
    }
}

/// Converts any `T: std::error::Error` into an `MdError` for command returns.
pub fn map_err<T: std::error::Error>(err: T) -> MdError {
    MdError::io(format!("{err}"))
}

pub type MdResult<T> = Result<T, MdError>;
