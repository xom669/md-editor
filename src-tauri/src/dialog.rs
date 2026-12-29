use crate::error::MdResult;

/// Native file dialogs.
///
/// macOS uses AppKit (`NSOpenPanel` / `NSSavePanel`) via the objc runtime.
/// Windows uses PowerShell's `System.Windows.Forms` file dialogs.
/// Both are blocking and are invoked from the Tauri command thread pool.

#[cfg(target_os = "macos")]
mod platform {
    use objc::{msg_send, sel, sel_impl};
    use objc::runtime::{Class, Object, NO, YES};
    use std::ffi::{CStr, CString};

    /// A raw `id` (Objective-C object pointer).
    type Id = *mut std::ffi::c_void;

    /// Cast an Objective-C `id` to a pointer the `objc` runtime's `msg_send`
    /// accepts (the `Message` trait is implemented for `Object`, not `c_void`).
    fn as_obj(ptr: Id) -> *const Object {
        ptr as *const Object
    }

    const OK: i32 = 1; // NSModalResponseOK / NSFileHandlingPanelOKButton

    fn utf8(obj: Id) -> Option<String> {
        if obj.is_null() {
            return None;
        }
        unsafe {
            let cstr: *const std::os::raw::c_char = msg_send![as_obj(obj), UTF8String];
            if cstr.is_null() {
                None
            } else {
                Some(CStr::from_ptr(cstr).to_string_lossy().into_owned())
            }
        }
    }

    pub fn pick_open(multiple: bool) -> Option<Vec<String>> {
        unsafe {
            objc::rc::autoreleasepool(|| {
                let panel: Id = msg_send![Class::get("NSOpenPanel")?, openPanel];
                let _: () = msg_send![as_obj(panel), setCanChooseFiles: YES];
                let _: () = msg_send![as_obj(panel), setCanChooseDirectories: NO];
                let _: () = msg_send![as_obj(panel), setAllowsMultipleSelection: multiple];
                let button: i32 = msg_send![as_obj(panel), runModal];
                if button != OK {
                    return None;
                }
                let urls: Id = msg_send![as_obj(panel), URLs];
                let count: usize = msg_send![as_obj(urls), count];
                let mut out = Vec::with_capacity(count);
                for i in 0..count {
                    let url: Id = msg_send![as_obj(urls), objectAtIndex: i];
                    let path: Id = msg_send![as_obj(url), path];
                    if let Some(p) = utf8(path) {
                        out.push(p);
                    }
                }
                Some(out)
            })
        }
    }

    pub fn pick_folder() -> Option<String> {
        unsafe {
            objc::rc::autoreleasepool(|| {
                let panel: Id = msg_send![Class::get("NSOpenPanel")?, openPanel];
                let _: () = msg_send![as_obj(panel), setCanChooseFiles: NO];
                let _: () = msg_send![as_obj(panel), setCanChooseDirectories: YES];
                let _: () = msg_send![as_obj(panel), setAllowsMultipleSelection: NO];
                let button: i32 = msg_send![as_obj(panel), runModal];
                if button != OK {
                    return None;
                }
                let urls: Id = msg_send![as_obj(panel), URLs];
                let count: usize = msg_send![as_obj(urls), count];
                if count == 0 {
                    return None;
                }
                let url: Id = msg_send![as_obj(urls), objectAtIndex: 0];
                let path: Id = msg_send![as_obj(url), path];
                utf8(path)
            })
        }
    }

    pub fn pick_save(default_name: &str) -> Option<String> {
        let c_name = CString::new(default_name).ok()?;
        unsafe {
            objc::rc::autoreleasepool(|| {
                let panel: Id = msg_send![Class::get("NSSavePanel")?, savePanel];
                let name: Id = msg_send![
                    Class::get("NSString")?,
                    stringWithUTF8String: c_name.as_ptr()
                ];
                let _: () = msg_send![as_obj(panel), setNameFieldStringValue: name];
                let button: i32 = msg_send![as_obj(panel), runModal];
                if button != OK {
                    return None;
                }
                let url: Id = msg_send![as_obj(panel), URL];
                let path: Id = msg_send![as_obj(url), path];
                utf8(path)
            })
        }
    }
}

#[cfg(target_os = "windows")]
mod platform {
    /// PowerShell-backed native dialogs. Compiles on any host; runs on Windows.
    fn ps(script: &str) -> Option<String> {
        let out = std::process::Command::new("powershell")
            .args(["-NoProfile", "-Command", script])
            .output()
            .ok()?;
        if !out.status.success() {
            return None;
        }
        Some(String::from_utf8_lossy(&out.stdout).trim().to_string())
    }

    pub fn pick_open(_multiple: bool) -> Option<Vec<String>> {
        // Single-file open is the common path; multiselect returns newline-joined paths.
        let script = r#"
Add-Type -AssemblyName System.Windows.Forms
$dlg = New-Object System.Windows.Forms.OpenFileDialog
$dlg.Filter = "Markdown (*.md;*.markdown)|*.md;*.markdown|All files (*.*)|*.*"
if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { $dlg.FileName } else { exit 1 }
"#;
        let s = ps(script)?;
        if s.is_empty() { return None; }
        Some(vec![s])
    }

    pub fn pick_folder() -> Option<String> {
        let script = r#"
Add-Type -AssemblyName System.Windows.Forms
$dlg = New-Object System.Windows.Forms.FolderBrowserDialog
$dlg.Description = "Select a folder"
if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { $dlg.SelectedPath } else { exit 1 }
"#;
        ps(script).filter(|s| !s.is_empty())
    }

    pub fn pick_save(default_name: &str) -> Option<String> {
        let escaped = default_name.replace('\'', "''");
        let script = format!(
            r#"
Add-Type -AssemblyName System.Windows.Forms
$dlg = New-Object System.Windows.Forms.SaveFileDialog
$dlg.Filter = "Markdown (*.md;*.markdown)|*.md;*.markdown|All files (*.*)|*.*"
$dlg.DefaultExt = "md"
$dlg.FileName = '{}'
if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {{ $dlg.FileName }} else {{ exit 1 }}
"#,
            escaped
        );
        ps(&script).filter(|s| !s.is_empty())
    }
}

pub use platform::{pick_folder, pick_open, pick_save};

/// Show an open-file dialog. `multiple` allows selecting several files.
pub fn open_files(multiple: bool) -> MdResult<Vec<String>> {
    Ok(pick_open(multiple).unwrap_or_default())
}

/// Show a save-file dialog with a suggested default file name.
pub fn save_file(default_name: Option<&str>) -> MdResult<Option<String>> {
    Ok(pick_save(default_name.unwrap_or("untitled.md")))
}

/// Show a folder selection dialog.
pub fn select_folder() -> MdResult<Option<String>> {
    Ok(pick_folder())
}
