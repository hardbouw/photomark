//! The Image Preparer window: a second window with the Image Preparer app (src/image-preparer,
//! copied from its own repo). The file and settings commands are the native surface that app expects.
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

pub const LABEL: &str = "image-preparer";

/// Opens the Image Preparer, or brings it to the front when it is already open.
#[tauri::command]
pub async fn open_image_preparer(app: AppHandle) -> Result<(), String> {
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.unminimize();
        let _ = w.show();
        return w.set_focus().map_err(|e| e.to_string());
    }
    let window = WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::App("image-preparer.html".into()))
        .title("Image Preparer")
        .inner_size(1280.0, 860.0)
        .min_inner_size(980.0, 640.0)
        .center()
        .disable_drag_drop_handler() // it takes dropped files as ordinary DOM drops
        .build()
        .map_err(|e| e.to_string())?;
    // On Linux and Windows the app menu sits in every window; its commands are for the editor.
    #[cfg(not(target_os = "macos"))]
    let _ = window.remove_menu();
    let _ = window;
    Ok(())
}

/// Quits. Returns false without quitting when the Image Preparer is still open, unless forced.
#[tauri::command]
pub fn quit_app(app: AppHandle, force: bool) -> bool {
    if !force && app.get_webview_window(LABEL).is_some() {
        return false;
    }
    app.exit(0);
    true
}

/// Menu commands chosen while the Image Preparer is in front (macOS has one menu for all windows).
/// Returns true when the command was dealt with here and must not reach the editor.
pub fn handle_menu(app: &AppHandle, id: &str) -> bool {
    let Some(w) = app.get_webview_window(LABEL) else {
        return false;
    };
    if !w.is_focused().unwrap_or(false) {
        return false;
    }
    match id {
        "quit" | "about" => return false,
        "close-image" => {
            let _ = w.close();
        }
        // Its own ⌘Z works in the page; these reach it only from a text field or the menu itself.
        "undo" | "redo" => {
            let shift = id == "redo";
            let _ = w.eval(format!(
                "if (/^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName ?? '')) document.execCommand('{id}'); \
                 else window.dispatchEvent(new KeyboardEvent('keydown', {{ key: 'z', metaKey: true, shiftKey: {shift}, cancelable: true }}))"
            ));
        }
        "select-all" => {
            let _ = w.eval("document.execCommand('selectAll')");
        }
        _ => {}
    }
    true
}

/// Writes the exported PNG to the path chosen in the Save dialog.
#[tauri::command]
pub fn write_file(path: String, bytes: Vec<u8>) -> Result<(), String> {
    std::fs::write(&path, &bytes).map_err(|e| e.to_string())
}

fn settings_path(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("image-preparer-settings.json"))
}

#[tauri::command]
pub fn read_settings(app: AppHandle) -> Result<Option<String>, String> {
    let path = settings_path(&app)?;
    if !path.exists() {
        return Ok(None);
    }
    std::fs::read_to_string(&path).map(Some).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn write_settings(app: AppHandle, json: String) -> Result<(), String> {
    std::fs::write(settings_path(&app)?, json).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn clear_settings(app: AppHandle) -> Result<(), String> {
    let path = settings_path(&app)?;
    if path.exists() {
        std::fs::remove_file(&path).map_err(|e| e.to_string())?;
    }
    Ok(())
}
