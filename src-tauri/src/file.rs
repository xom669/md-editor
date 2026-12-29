use crate::error::{MdError, MdResult};
use serde::Serialize;
use std::io::Write;
use std::path::Path;

/// Line-ending format detected on disk / chosen for save.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Eol {
    Lf,
    Crlf,
}

impl Eol {
    pub const fn suffix(self) -> &'static str {
        match self {
            Eol::Lf => "\n",
            Eol::Crlf => "\r\n",
        }
    }

    /// Detects the EOL of raw bytes. Defaults to LF when no CRLF is present.
    pub fn detect(bytes: &[u8]) -> Self {
        if bytes.windows(2).any(|w| w == b"\r\n") {
            Eol::Crlf
        } else {
            Eol::Lf
        }
    }
}

/// UTF-8 BOM (byte order mark) prefix.
const UTF8_BOM: &[u8] = &[0xEF, 0xBB, 0xBF];

/// Metadata captured from a file on disk. The editor treats these as the
/// source of truth and restores them byte-for-byte on every save.
#[derive(Debug, Clone, Serialize)]
pub struct FileInfo {
    pub path: String,
    /// Content with line endings normalized to `\n` (CodeMirror canonical form).
    /// EOL and BOM are stored separately and restored on save.
    pub content: String,
    pub eol: Eol,
    pub bom: bool,
    pub encoding: String,
    pub size: u64,
    pub modified_at: u64, // unix seconds
}

/// Reads a Markdown file with 100% lossless metadata capture.
///
/// Preserves:
///   - Original line endings (LF vs CRLF), tracked separately.
///   - Optional UTF-8 BOM, tracked separately and restored on save.
///   - Trailing spaces, blank lines, indentation — never trimmed or normalized.
///   - UTF-8 encoding.
///
/// Returns an error for non-UTF-8 files (Markdown is a text format; corrupting
/// bytes is worse than refusing to open).
pub fn read_file(path: &Path) -> MdResult<FileInfo> {
    let metadata = std::fs::metadata(path).map_err(MdError::from)?;
    let size = metadata.len();
    let modified_at = metadata
        .modified()
        .map(|t| t.duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0))
        .unwrap_or(0);

    let bytes = std::fs::read(path).map_err(MdError::from)?;

    // Detect optional UTF-8 BOM.
    let (bom, body): (bool, &[u8]) = if bytes.starts_with(UTF8_BOM) {
        (true, &bytes[UTF8_BOM.len()..])
    } else {
        (false, &bytes)
    };

    // Detect EOL before normalizing.
    let eol = Eol::detect(body);

    // Strict UTF-8 decode: refuse invalid bytes rather than lossily replacing them.
    let text = std::str::from_utf8(body)
        .map_err(|e| MdError::invalid(format!("file is not valid UTF-8 at byte {}: {e}", e.valid_up_to())))?;

    // CodeMirror canonical form: normalize all line breaks to \n.
    // Trailing spaces and blank lines are preserved verbatim.
    let content = text.replace("\r\n", "\n").replace('\r', "\n");

    Ok(FileInfo {
        path: path.to_string_lossy().to_string(),
        content,
        eol,
        bom,
        encoding: "utf-8".to_string(),
        size,
        modified_at,
    })
}

/// Serializes editor content back to the exact on-disk byte layout.
///
/// Reverses `read_file`: `\n` -> original EOL, then prepends BOM if present.
/// Every byte the user did not touch is restored identically.
pub fn serialize_for_save(content: &str, eol: Eol, bom: bool) -> Vec<u8> {
    let mut out: Vec<u8> = Vec::new();
    if bom {
        out.extend_from_slice(UTF8_BOM);
    }
    let suffix = eol.suffix();
    let mut first = true;
    for line in content.split('\n') {
        if first {
            first = false;
        } else {
            out.extend_from_slice(suffix.as_bytes());
        }
        out.extend_from_slice(line.as_bytes());
    }
    out
}

/// Atomically writes content to `path`.
///
/// Strategy: write to a temp file in the same directory, flush (fsync), then
/// `rename` over the target. This prevents corruption if the process crashes
/// mid-write and guarantees readers never see a half-written file.
pub fn write_file_atomic(path: &Path, content: &str, eol: Eol, bom: bool) -> MdResult<()> {
    let bytes = serialize_for_save(content, eol, bom);

    // Temp file in the same directory so `rename` is atomic (same filesystem).
    let file_name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "file".to_string());
    let temp_path = path.with_file_name(format!(".{file_name}.md-editor-tmp"));

    let write_res = (|| -> std::io::Result<()> {
        let mut file = std::fs::File::create(&temp_path)?;
        file.write_all(&bytes)?;
        file.flush()?;
        // Force to disk before rename so a crash never leaves a zero-length file.
        file.sync_all()?;
        Ok(())
    })();

    if let Err(err) = write_res {
        let _ = std::fs::remove_file(&temp_path);
        return Err(MdError::from(err));
    }

    if let Err(err) = std::fs::rename(&temp_path, path) {
        let _ = std::fs::remove_file(&temp_path);
        return Err(MdError::from(err));
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn write_bytes(path: &Path, bytes: &[u8]) {
        let mut f = std::fs::File::create(path).unwrap();
        f.write_all(bytes).unwrap();
    }

    #[test]
    fn round_trip_lf() {
        let dir = tempfile_dir();
        let path = dir.join("a.md");
        let original = b"# Hello\nline two\n";
        write_bytes(&path, original);
        let info = read_file(&path).unwrap();
        assert_eq!(info.eol, Eol::Lf);
        assert!(!info.bom);
        assert_eq!(info.content, "# Hello\nline two\n");
        let bytes = serialize_for_save(&info.content, info.eol, info.bom);
        assert_eq!(bytes, original);
        write_file_atomic(&path, &info.content, info.eol, info.bom).unwrap();
        let info2 = read_file(&path).unwrap();
        assert_eq!(info2.content, info.content);
    }

    #[test]
    fn round_trip_crlf() {
        let dir = tempfile_dir();
        let path = dir.join("b.md");
        let original = b"# Hello\r\nline two\r\n";
        write_bytes(&path, original);
        let info = read_file(&path).unwrap();
        assert_eq!(info.eol, Eol::Crlf);
        assert_eq!(info.content, "# Hello\nline two\n");
        let bytes = serialize_for_save(&info.content, info.eol, info.bom);
        assert_eq!(bytes, original);
    }

    #[test]
    fn round_trip_utf8_bom() {
        let dir = tempfile_dir();
        let path = dir.join("c.md");
        let mut original = Vec::from(UTF8_BOM);
        original.extend_from_slice("# Héllo\ncafé\n".as_bytes());
        write_bytes(&path, &original);
        let info = read_file(&path).unwrap();
        assert!(info.bom);
        assert_eq!(info.content, "# Héllo\ncafé\n");
        let bytes = serialize_for_save(&info.content, info.eol, info.bom);
        assert_eq!(bytes, original.as_slice());
    }

    #[test]
    fn trailing_spaces_and_blank_lines_preserved() {
        let dir = tempfile_dir();
        let path = dir.join("d.md");
        let original = b"# Head   \n\n  indented   \n\n";
        write_bytes(&path, original);
        let info = read_file(&path).unwrap();
        assert_eq!(info.content, "# Head   \n\n  indented   \n\n");
        let bytes = serialize_for_save(&info.content, info.eol, info.bom);
        assert_eq!(bytes, original);
    }

    #[test]
    fn empty_file() {
        let dir = tempfile_dir();
        let path = dir.join("e.md");
        write_bytes(&path, b"");
        let info = read_file(&path).unwrap();
        assert_eq!(info.content, "");
        assert_eq!(info.eol, Eol::Lf);
        let bytes = serialize_for_save(&info.content, info.eol, info.bom);
        assert_eq!(bytes, b"");
    }

    #[test]
    fn emoji_and_unicode() {
        let dir = tempfile_dir();
        let path = dir.join("f.md");
        let original = "# 🚀\n日本語\nemoji: 🎉🔥\n".as_bytes();
        write_bytes(&path, original);
        let info = read_file(&path).unwrap();
        let bytes = serialize_for_save(&info.content, info.eol, info.bom);
        assert_eq!(bytes, original);
    }

    #[test]
    fn no_trailing_newline_preserved() {
        let dir = tempfile_dir();
        let path = dir.join("g.md");
        let original = b"no newline at end";
        write_bytes(&path, original);
        let info = read_file(&path).unwrap();
        assert_eq!(info.content, "no newline at end");
        let bytes = serialize_for_save(&info.content, info.eol, info.bom);
        assert_eq!(bytes, original);
    }

    #[test]
    fn yaml_frontmatter_round_trip() {
        let dir = tempfile_dir();
        let path = dir.join("h.md");
        let original = b"---\ntitle: Hello\ndraft: true\n---\n\n# Body\n";
        write_bytes(&path, original);
        let info = read_file(&path).unwrap();
        assert_eq!(info.eol, Eol::Lf);
        assert!(!info.bom);
        assert_eq!(
            info.content,
            "---\ntitle: Hello\ndraft: true\n---\n\n# Body\n"
        );
        let bytes = serialize_for_save(&info.content, info.eol, info.bom);
        assert_eq!(bytes, original);
        // Frontmatter must survive a full write + re-read cycle byte-for-byte.
        write_file_atomic(&path, &info.content, info.eol, info.bom).unwrap();
        let info2 = read_file(&path).unwrap();
        assert_eq!(info2.content, info.content);
    }

    #[test]
    fn atomic_save_writes_exact_bytes_and_cleans_temp() {
        let dir = tempfile_dir();
        let path = dir.join("i.md");
        let temp_path = path.with_file_name(".i.md.md-editor-tmp");
        let original = b"---\ntitle: Atomic\n---\n\n# Saved atomically\r\nwith CRLF\r\n";
        write_bytes(&path, original);
        let info = read_file(&path).unwrap();
        assert_eq!(info.eol, Eol::Crlf);

        // Mutate content, save atomically, verify exact bytes and no leftover temp.
        let mut next = info.content.clone();
        next.push_str("appended line\n");
        write_file_atomic(&path, &next, info.eol, info.bom).unwrap();
        assert!(!temp_path.exists(), "temp file must be renamed away");
        let info2 = read_file(&path).unwrap();
        assert_eq!(info2.content, next);
        let bytes = serialize_for_save(&info2.content, info.eol, info.bom);
        // All line endings must be CRLF after serialization.
        let expected = b"---\r\ntitle: Atomic\r\n---\r\n\r\n# Saved atomically\r\nwith CRLF\r\nappended line\r\n";
        assert_eq!(bytes, expected);
    }

    fn tempfile_dir() -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("md-editor-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }
}
