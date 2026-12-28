#[cfg(desktop)]
mod image_preparer;

use tauri::AppHandle;
use tauri::ipc::{InvokeBody, Request, Response};
#[cfg(desktop)]
use tauri::menu::{MenuBuilder, MenuItem, MenuItemBuilder, SubmenuBuilder};
#[cfg(desktop)]
use tauri::{Emitter, Wry};
#[cfg(desktop)]
use tauri_plugin_clipboard_manager::ClipboardExt;

/// Bytes sent with `invoke(cmd, uint8array)`. Desktop delivers them raw; Android's IPC sends JSON
/// (an array of numbers), so both are accepted.
fn raw_body<'a>(request: &'a Request<'_>) -> Result<std::borrow::Cow<'a, [u8]>, String> {
    match request.body() {
        InvokeBody::Raw(bytes) => Ok(std::borrow::Cow::Borrowed(bytes)),
        InvokeBody::Json(serde_json::Value::Array(items)) => items
            .iter()
            .map(|v| v.as_u64().and_then(|n| u8::try_from(n).ok()))
            .collect::<Option<Vec<u8>>>()
            .map(std::borrow::Cow::Owned)
            .ok_or_else(|| "expected bytes".into()),
        _ => Err("expected bytes".into()),
    }
}

/// Writes PNG bytes to the system clipboard as an image.
#[cfg(desktop)]
#[tauri::command]
async fn clipboard_write_png(app: AppHandle, request: Request<'_>) -> Result<(), String> {
    let bytes = raw_body(&request)?;
    let img = tauri::image::Image::from_bytes(&bytes).map_err(|e| e.to_string())?;
    app.clipboard().write_image(&img).map_err(|e| e.to_string())
}

/// Image clipboard is not available to the clipboard plugin on mobile.
#[cfg(mobile)]
#[tauri::command]
async fn clipboard_write_png(_app: AppHandle, _request: Request<'_>) -> Result<(), String> {
    Err("Copying images is not supported on this device".into())
}

/// Reads an image from the clipboard. Returns [width u32 LE][height u32 LE][RGBA bytes].
#[cfg(mobile)]
#[tauri::command]
async fn clipboard_read_image(_app: AppHandle) -> Result<Response, String> {
    Err("Pasting images is not supported on this device".into())
}

#[cfg(desktop)]
#[tauri::command]
async fn clipboard_read_image(app: AppHandle) -> Result<Response, String> {
    let img = app.clipboard().read_image().map_err(|e| e.to_string())?;
    let mut out = Vec::with_capacity(8 + img.rgba().len());
    out.extend_from_slice(&img.width().to_le_bytes());
    out.extend_from_slice(&img.height().to_le_bytes());
    out.extend_from_slice(img.rgba());
    Ok(Response::new(out))
}

/// Converts PNG bytes to lossless WebP (WKWebView cannot encode WebP from a canvas).
#[tauri::command]
async fn encode_webp(request: Request<'_>) -> Result<Response, String> {
    let bytes = raw_body(&request)?;
    let img = image::load_from_memory_with_format(&bytes, image::ImageFormat::Png)
        .map_err(|e| e.to_string())?
        .to_rgba8();
    let mut out = Vec::new();
    image::codecs::webp::WebPEncoder::new_lossless(&mut out)
        .encode(
            img.as_raw(),
            img.width(),
            img.height(),
            image::ExtendedColorType::Rgba8,
        )
        .map_err(|e| e.to_string())?;
    Ok(Response::new(out))
}

/// Writes base64 `data` to <app cache>/shared/<name> and returns the path. Android's gallery
/// and share bridge (PhotoMarkBridge.kt) read the file from there.
#[tauri::command]
async fn write_cache_file(app: AppHandle, name: String, data: String) -> Result<String, String> {
    use base64::Engine;
    use tauri::Manager;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data)
        .map_err(|e| e.to_string())?;
    // Keep only a plain file name.
    let name: String = name
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
        .collect();
    if name.is_empty() || name.starts_with('.') {
        return Err("invalid file name".into());
    }
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?
        .join("shared");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(name);
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

/// Opens a web or mailto: link from the About page in the system browser or mail app.
/// (The Android app opens links through PhotoMarkBridge.openUrl instead.)
#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    let lower = url.to_ascii_lowercase();
    if !(lower.starts_with("https://") || lower.starts_with("http://") || lower.starts_with("mailto:")) {
        return Err("only web and mailto: links can be opened".into());
    }
    #[cfg(target_os = "macos")]
    let mut cmd = std::process::Command::new("open");
    #[cfg(target_os = "windows")]
    let mut cmd = {
        let mut c = std::process::Command::new("rundll32");
        c.arg("url.dll,FileProtocolHandler");
        c
    };
    #[cfg(all(desktop, not(any(target_os = "macos", target_os = "windows"))))]
    let mut cmd = std::process::Command::new("xdg-open");
    #[cfg(desktop)]
    return cmd.arg(&url).spawn().map(|_| ()).map_err(|e| e.to_string());
    #[cfg(mobile)]
    Err("not available on this platform".into())
}

/// The project last opened from Finder, kept until the editor asks for it: at launch the file
/// arrives before the page is ready to listen.
#[derive(Default)]
struct OpenedFile(std::sync::Mutex<Option<String>>);

#[tauri::command]
fn take_opened_file(opened: tauri::State<'_, OpenedFile>) -> Option<String> {
    opened.0.lock().ok()?.take()
}

/// Finder opened files with PhotoMark (double-click, Open With, or dropped on the Dock icon).
#[cfg(target_os = "macos")]
fn open_from_finder(app: &AppHandle, urls: &[tauri::Url]) {
    use tauri::Manager;
    let Some(path) = urls.iter().find_map(|u| u.to_file_path().ok()) else {
        return;
    };
    if let Ok(mut slot) = app.state::<OpenedFile>().0.lock() {
        *slot = Some(path.to_string_lossy().into_owned());
    }
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.set_focus();
        let _ = app.emit_to("main", "open-file", ());
    } else if let Some(conf) = app.config().app.windows.first() {
        // With no window at all the app is still launching, and Tauri makes the editor itself.
        // Otherwise the editor was closed while the Image Preparer stayed open.
        if !app.webview_windows().is_empty() {
            let _ = tauri::WebviewWindowBuilder::from_config(app, conf).and_then(|b| b.build());
        }
    }
}

#[cfg(desktop)]
fn item(
    app: &AppHandle,
    id: &str,
    text: &str,
    accel: Option<&str>,
) -> tauri::Result<MenuItem<Wry>> {
    let mut b = MenuItemBuilder::with_id(id, text);
    if let Some(a) = accel {
        b = b.accelerator(a);
    }
    b.build(app)
}

#[cfg(desktop)]
fn build_menu(app: &AppHandle) -> tauri::Result<tauri::menu::Menu<Wry>> {
    let app_menu = SubmenuBuilder::new(app, "PhotoMark")
        .item(&item(app, "about", "About PhotoMark", None)?)
        .separator();
    // Services and Hide only exist on the Mac.
    #[cfg(target_os = "macos")]
    let app_menu = app_menu
        .services()
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator();
    let app_menu = app_menu
        .item(&item(app, "quit", "Quit PhotoMark", Some("CmdOrCtrl+Q"))?)
        .build()?;

    let file = SubmenuBuilder::new(app, "File")
        .item(&item(
            app,
            "new-image",
            "New Blank Image…",
            Some("CmdOrCtrl+N"),
        )?)
        .item(&item(app, "open", "Open…", Some("CmdOrCtrl+O"))?)
        .item(&item(
            app,
            "paste-image",
            "New from Clipboard",
            Some("CmdOrCtrl+Alt+V"),
        )?)
        .separator()
        .item(&item(app, "save", "Save", Some("CmdOrCtrl+S"))?)
        .item(&item(
            app,
            "save-as",
            "Export Image…",
            Some("CmdOrCtrl+Shift+S"),
        )?)
        .item(&item(
            app,
            "save-project",
            "Save Project",
            Some("CmdOrCtrl+Alt+S"),
        )?)
        .item(&item(
            app,
            "save-project-as",
            "Save Project As…",
            Some("CmdOrCtrl+Alt+Shift+S"),
        )?)
        .item(&item(
            app,
            "copy-result",
            "Copy Result",
            Some("CmdOrCtrl+Shift+C"),
        )?)
        .item(&item(app, "image-preparer", "Image Preparer…", None)?)
        .separator()
        .item(&item(
            app,
            "close-image",
            "Close Image",
            Some("CmdOrCtrl+W"),
        )?)
        .build()?;

    let edit = SubmenuBuilder::new(app, "Edit")
        .item(&item(app, "undo", "Undo", Some("CmdOrCtrl+Z"))?)
        .item(&item(app, "redo", "Redo", Some("CmdOrCtrl+Shift+Z"))?)
        .separator()
        .cut()
        .copy()
        .paste()
        .item(&item(app, "select-all", "Select All", Some("CmdOrCtrl+A"))?)
        .item(&item(
            app,
            "invert-selection",
            "Invert Selection",
            Some("CmdOrCtrl+Shift+I"),
        )?)
        .item(&item(app, "deselect", "Deselect", None)?)
        .separator()
        .item(&item(app, "duplicate", "Duplicate", Some("CmdOrCtrl+D"))?)
        .item(&item(app, "delete", "Delete", None)?)
        .separator()
        .item(&item(
            app,
            "bring-forward",
            "Bring Forward",
            Some("CmdOrCtrl+]"),
        )?)
        .item(&item(
            app,
            "send-backward",
            "Send Backward",
            Some("CmdOrCtrl+["),
        )?)
        .build()?;

    let image = SubmenuBuilder::new(app, "Image")
        .item(&item(app, "crop", "Crop", None)?)
        .item(&item(
            app,
            "crop-selection",
            "Crop to Selection",
            Some("CmdOrCtrl+Shift+X"),
        )?)
        .item(&item(
            app,
            "resize",
            "Resize Image…",
            Some("CmdOrCtrl+Alt+I"),
        )?)
        .item(&item(
            app,
            "canvas-size",
            "Canvas Size…",
            Some("CmdOrCtrl+Alt+C"),
        )?)
        .item(&item(
            app,
            "adjust",
            "Adjust (Brightness, Contrast…)",
            Some("CmdOrCtrl+Shift+A"),
        )?)
        .separator()
        .item(&item(
            app,
            "rotate-left",
            "Rotate Left",
            Some("CmdOrCtrl+Alt+L"),
        )?)
        .item(&item(
            app,
            "rotate-right",
            "Rotate Right",
            Some("CmdOrCtrl+Alt+R"),
        )?)
        .item(&item(app, "rotate-180", "Rotate 180°", None)?)
        .item(&item(app, "flip-h", "Flip Horizontal", None)?)
        .item(&item(app, "flip-v", "Flip Vertical", None)?)
        .separator()
        .item(&item(
            app,
            "remove-background",
            "Remove Background",
            Some("CmdOrCtrl+Shift+B"),
        )?)
        .item(&item(
            app,
            "ai-cutout",
            "AI Cut-out (Keep Subject)",
            Some("CmdOrCtrl+Alt+Shift+B"),
        )?)
        .item(&item(
            app,
            "clear-transparency",
            "Clear Transparency",
            None,
        )?)
        .build()?;

    let view = SubmenuBuilder::new(app, "View")
        .item(&item(
            app,
            "zoom-fit",
            "Fit to Window",
            Some("CmdOrCtrl+0"),
        )?)
        .item(&item(app, "zoom-100", "Actual Size", Some("CmdOrCtrl+1"))?)
        .item(&item(app, "zoom-in", "Zoom In", Some("CmdOrCtrl+="))?)
        .item(&item(app, "zoom-out", "Zoom Out", Some("CmdOrCtrl+-"))?)
        .separator()
        .item(&item(app, "toggle-rulers", "Rulers", Some("CmdOrCtrl+R"))?)
        .item(&item(app, "toggle-grid", "Gridlines", Some("CmdOrCtrl+G"))?)
        .item(&item(app, "toggle-status", "Status Bar", None)?)
        .separator()
        .fullscreen()
        .build()?;

    let window = SubmenuBuilder::new(app, "Window").minimize().build()?;

    MenuBuilder::new(app)
        .items(&[&app_menu, &file, &edit, &image, &view, &window])
        .build()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_http::init());
    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(OpenedFile::default())
        .invoke_handler(tauri::generate_handler![
            clipboard_write_png,
            clipboard_read_image,
            encode_webp,
            write_cache_file,
            open_url,
            take_opened_file,
            #[cfg(desktop)]
            image_preparer::open_image_preparer,
            #[cfg(desktop)]
            image_preparer::quit_app,
            #[cfg(desktop)]
            image_preparer::write_file,
            #[cfg(desktop)]
            image_preparer::read_settings,
            #[cfg(desktop)]
            image_preparer::write_settings,
            #[cfg(desktop)]
            image_preparer::clear_settings
        ])
        .setup(|app| {
            #[cfg(desktop)]
            {
                let menu = build_menu(app.handle())?;
                app.set_menu(menu)?;
                app.on_menu_event(|app, event| {
                    if !image_preparer::handle_menu(app, &event.id().0) {
                        let _ = app.emit("menu", event.id().0.clone());
                    }
                });
            }
            let _ = app;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|_app, _event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = &_event {
                open_from_finder(_app, urls);
            }
        });
}
