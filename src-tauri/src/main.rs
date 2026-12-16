// Homescreen: Vollbild-Dashboard fuer Windows.
// Dieses Programm startet ein Fenster mit der Web-Oberflaeche aus dem Ordner "src"
// und stellt ihr ein paar Windows-Funktionen zur Verfuegung (Systemauslastung,
// Musiksteuerung, Spiele starten, Autostart, Tastenkuerzel).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod extras;
mod media;
mod sys;

use std::sync::Mutex;

use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State, WindowEvent};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

struct AppState {
    monitor: Mutex<sys::Monitor>,
    net: Mutex<extras::NetMonitor>,
    pending_update: Mutex<Option<tauri_plugin_updater::Update>>,
}

fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

fn toggle_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let visible = w.is_visible().unwrap_or(false);
        let minimized = w.is_minimized().unwrap_or(false);
        let focused = w.is_focused().unwrap_or(false);
        if visible && !minimized && focused {
            let _ = w.hide();
        } else {
            show_main(app);
        }
    }
}

// ---------- Befehle, die die Oberflaeche aufrufen kann ----------

#[tauri::command]
fn system_stats(state: State<AppState>) -> sys::Stats {
    state.monitor.lock().unwrap().stats()
}

#[tauri::command]
fn process_running(state: State<AppState>, names: Vec<String>) -> Vec<bool> {
    state.monitor.lock().unwrap().running(&names)
}

#[tauri::command]
async fn media_info() -> Option<media::MediaInfo> {
    tauri::async_runtime::spawn_blocking(media::info)
        .await
        .ok()
        .flatten()
}

#[tauri::command]
async fn media_control(action: String) -> bool {
    tauri::async_runtime::spawn_blocking(move || media::control(&action))
        .await
        .unwrap_or(false)
}

#[tauri::command]
async fn fetch_text(
    url: String,
    headers: Option<std::collections::HashMap<String, String>>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if !(url.starts_with("https://") || url.starts_with("http://")) {
            return Err("Nur http(s)-Adressen sind erlaubt".to_string());
        }
        let mut req = ureq::get(&url).header(
            "User-Agent",
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Homescreen/1.1",
        );
        for (k, v) in headers.unwrap_or_default() {
            req = req.header(k.as_str(), v.as_str());
        }
        let mut resp = req.call().map_err(|e| match e {
            ureq::Error::StatusCode(code) => format!("HTTP {code}"),
            other => other.to_string(),
        })?;
        resp.body_mut()
            .with_config()
            .limit(20 * 1024 * 1024)
            .read_to_string()
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Startet ein Spiel oder Programm. `target` darf ein Pfad zu einer .exe,
/// eine Verknuepfung (.lnk/.url) oder ein Link wie steam://rungameid/730 sein.
#[tauri::command]
fn launch(target: String, args: Option<String>) -> Result<(), String> {
    let target = target.trim().trim_matches('"').to_string();
    if target.is_empty() {
        return Err("Kein Ziel angegeben".into());
    }
    let args = args.unwrap_or_default();
    // Links wie steam://..., spotify: oder https://... (aber nicht C:\...)
    let is_url = target
        .split_once(':')
        .map(|(scheme, _)| {
            scheme.len() > 1
                && scheme.chars().next().is_some_and(|c| c.is_ascii_alphabetic())
                && scheme.chars().all(|c| c.is_ascii_alphanumeric() || "+-.".contains(c))
        })
        .unwrap_or(false);
    let is_exe = target.to_lowercase().ends_with(".exe");
    if is_exe {
        let path = std::path::Path::new(&target);
        let mut cmd = std::process::Command::new(path);
        cmd.args(split_args(&args));
        if let Some(dir) = path.parent() {
            cmd.current_dir(dir);
        }
        cmd.spawn().map(|_| ()).map_err(|e| format!("Start fehlgeschlagen: {e}"))
    } else if is_url {
        tauri_plugin_opener::open_url(&target, None::<&str>).map_err(|e| e.to_string())
    } else {
        tauri_plugin_opener::open_path(&target, None::<&str>).map_err(|e| e.to_string())
    }
}

fn split_args(s: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut quoted = false;
    for c in s.chars() {
        match c {
            '"' => quoted = !quoted,
            ' ' if !quoted => {
                if !cur.is_empty() {
                    out.push(std::mem::take(&mut cur));
                }
            }
            _ => cur.push(c),
        }
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

/// Liest Daten aus dem laufenden League-Client (offizielle lokale Schnittstelle, die auch
/// Porofessor, Blitz usw. nutzen). Kein API-Schluessel noetig, kein Zugriff auf das Spiel selbst.
#[tauri::command]
async fn lcu_get(path: String, install_dir: Option<String>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        use base64::Engine;
        let mut dirs: Vec<String> = Vec::new();
        if let Some(d) = install_dir.filter(|d| !d.trim().is_empty()) {
            dirs.push(d);
        }
        for drive in ["C", "D", "E", "F"] {
            dirs.push(format!("{drive}:\\Riot Games\\League of Legends"));
        }
        let lock = dirs
            .iter()
            .find_map(|d| std::fs::read_to_string(std::path::Path::new(d).join("lockfile")).ok())
            .ok_or_else(|| "CLIENT_CLOSED".to_string())?;
        let parts: Vec<&str> = lock.trim().split(':').collect();
        if parts.len() < 5 {
            return Err("CLIENT_CLOSED".into());
        }
        let (port, pw) = (parts[2], parts[3]);
        let auth = base64::engine::general_purpose::STANDARD.encode(format!("riot:{pw}"));
        // Der Client nutzt ein eigenes Zertifikat nur fuer 127.0.0.1
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .tls_config(ureq::tls::TlsConfig::builder().disable_verification(true).build())
            .timeout_global(Some(std::time::Duration::from_secs(8)))
            .build()
            .into();
        let url = format!("https://127.0.0.1:{port}{path}");
        let mut resp = agent
            .get(&url)
            .header("Authorization", format!("Basic {auth}"))
            .header("Accept", "application/json")
            .call()
            .map_err(|e| match e {
                ureq::Error::StatusCode(code) => format!("HTTP {code}"),
                ureq::Error::Io(_) | ureq::Error::ConnectionFailed => "CLIENT_CLOSED".into(),
                other => other.to_string(),
            })?;
        resp.body_mut()
            .with_config()
            .limit(20 * 1024 * 1024)
            .read_to_string()
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn net_stats(state: State<AppState>) -> extras::NetStats {
    state.net.lock().unwrap().stats()
}

#[tauri::command]
async fn ping(host: String) -> Option<f64> {
    tauri::async_runtime::spawn_blocking(move || extras::ping(&host)).await.ok().flatten()
}

#[tauri::command]
async fn temps() -> extras::Temps {
    tauri::async_runtime::spawn_blocking(extras::temps).await.unwrap_or_default()
}

#[tauri::command]
fn power(action: String) -> Result<(), String> {
    extras::power(&action)
}

#[tauri::command]
async fn audio_state() -> Option<extras::AudioState> {
    tauri::async_runtime::spawn_blocking(extras::audio_state).await.ok().flatten()
}

#[tauri::command]
async fn set_volume(level: f32) -> bool {
    tauri::async_runtime::spawn_blocking(move || extras::set_volume(level)).await.unwrap_or(false)
}

#[tauri::command]
async fn set_mute(mute: bool) -> bool {
    tauri::async_runtime::spawn_blocking(move || extras::set_mute(mute)).await.unwrap_or(false)
}

#[tauri::command]
async fn set_audio_device(id: String) -> bool {
    tauri::async_runtime::spawn_blocking(move || extras::set_audio_device(&id)).await.unwrap_or(false)
}

#[tauri::command]
fn show_window(app: AppHandle) {
    show_main(&app);
}

#[tauri::command]
fn app_version(app: AppHandle) -> String {
    app.package_info().version.to_string()
}

/// Sucht auf GitHub nach einer neuen Version. Gibt die Versionsnummer zurueck oder nichts.
#[tauri::command]
async fn check_update(app: AppHandle, state: State<'_, AppState>) -> Result<Option<String>, String> {
    use tauri_plugin_updater::UpdaterExt;
    let update = app
        .updater()
        .map_err(|e| e.to_string())?
        .check()
        .await
        .map_err(|e| e.to_string())?;
    let version = update.as_ref().map(|u| u.version.clone());
    *state.pending_update.lock().unwrap() = update;
    Ok(version)
}

/// Laedt das gefundene Update herunter, installiert es und startet neu.
#[tauri::command]
async fn install_update(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    let update = state.pending_update.lock().unwrap().take();
    let Some(update) = update else { return Err("Kein Update gefunden".into()) };
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|e| e.to_string())?;
    app.restart();
}

#[tauri::command]
fn get_autostart(app: AppHandle) -> bool {
    app.autolaunch().is_enabled().unwrap_or(false)
}

#[tauri::command]
fn set_autostart(app: AppHandle, enabled: bool) -> Result<bool, String> {
    let al = app.autolaunch();
    if enabled {
        al.enable().map_err(|e| e.to_string())?;
    } else {
        al.disable().map_err(|e| e.to_string())?;
    }
    Ok(al.is_enabled().unwrap_or(false))
}

#[tauri::command]
fn set_shortcut(app: AppHandle, accelerator: String) -> Result<(), String> {
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();
    if accelerator.trim().is_empty() {
        return Ok(());
    }
    let sc: Shortcut = accelerator
        .parse()
        .map_err(|e| format!("Ungueltiges Tastenkuerzel: {e}"))?;
    gs.register(sc).map_err(|e| format!("Tastenkuerzel belegt oder ungueltig: {e}"))
}

#[tauri::command]
fn set_fullscreen(app: AppHandle, fullscreen: bool) {
    if let Some(w) = app.get_webview_window("main") {
        if fullscreen {
            let _ = w.set_decorations(false);
            let _ = w.set_fullscreen(true);
        } else {
            // Kleines, verschiebbares Fenster auf dem aktuellen Bildschirm
            let _ = w.set_fullscreen(false);
            let _ = w.unmaximize();
            let _ = w.set_decorations(true);
            if let Ok(Some(m)) = w.current_monitor() {
                let sf = m.scale_factor();
                let msize = m.size().to_logical::<f64>(sf);
                let mpos = m.position().to_logical::<f64>(sf);
                let width = (msize.width * 0.75).max(1000.0);
                let height = (msize.height * 0.8).max(640.0);
                let _ = w.set_size(tauri::LogicalSize::new(width, height));
                let _ = w.set_position(tauri::LogicalPosition::new(
                    mpos.x + (msize.width - width) / 2.0,
                    mpos.y + (msize.height - height) / 2.0,
                ));
            }
        }
    }
}

/// Schiebt das Fenster auf einen anderen Bildschirm. Ohne Nummer: auf den naechsten.
/// Gibt die Nummer des Bildschirms und die Anzahl zurueck.
#[tauri::command]
fn move_to_monitor(app: AppHandle, index: Option<usize>) -> (usize, usize) {
    let Some(w) = app.get_webview_window("main") else { return (0, 0) };
    let monitors = w.available_monitors().unwrap_or_default();
    if monitors.is_empty() {
        return (0, 0);
    }
    let current = w.current_monitor().ok().flatten();
    let cur_idx = current
        .as_ref()
        .and_then(|c| monitors.iter().position(|m| m.position() == c.position()))
        .unwrap_or(0);
    let target = match index {
        Some(i) => i.min(monitors.len() - 1),
        None => (cur_idx + 1) % monitors.len(),
    };
    if target == cur_idx && index.is_some() {
        return (target, monitors.len());
    }
    let m = &monitors[target];
    let was_full = w.is_fullscreen().unwrap_or(false);
    if was_full {
        let _ = w.set_fullscreen(false);
    }
    let size = w.outer_size().unwrap_or(*m.size());
    let mpos = m.position();
    let msize = m.size();
    let x = mpos.x + ((msize.width as i32 - size.width.min(msize.width) as i32) / 2);
    let y = mpos.y + ((msize.height as i32 - size.height.min(msize.height) as i32) / 2);
    let _ = w.set_position(tauri::PhysicalPosition::new(x, y));
    if was_full {
        let _ = w.set_fullscreen(true);
    }
    (target, monitors.len())
}

#[tauri::command]
fn minimize_window(app: AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.minimize();
    }
}

#[tauri::command]
fn hide_window(app: AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.hide();
    }
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    app.exit(0);
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main(app);
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec!["--autostart"]),
        ))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        toggle_main(app);
                    }
                })
                .build(),
        )
        .manage(AppState {
            monitor: Mutex::new(sys::Monitor::new()),
            net: Mutex::new(extras::NetMonitor::new()),
            pending_update: Mutex::new(None),
        })
        .setup(|app| {
            // Symbol unten rechts in der Taskleiste (neben der Uhr)
            let show = MenuItem::with_id(app, "toggle", "Anzeigen / Verstecken", true, None::<&str>)?;
            let settings = MenuItem::with_id(app, "settings", "Einstellungen", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Beenden", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show, &settings, &quit])?;
            TrayIconBuilder::with_id("tray")
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip("Homescreen")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "toggle" => toggle_main(app),
                    "settings" => {
                        show_main(app);
                        let _ = app.emit("open-settings", ());
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        toggle_main(tray.app_handle());
                    }
                })
                .build(app)?;

            // Standard-Tastenkuerzel, bis die Oberflaeche das gespeicherte setzt
            let _ = app.global_shortcut().register("Ctrl+Alt+H");
            Ok(())
        })
        .on_window_event(|window, event| {
            // Schliessen versteckt das Fenster nur (Beenden geht ueber das Tray-Menue)
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .invoke_handler(tauri::generate_handler![
            system_stats,
            process_running,
            media_info,
            media_control,
            fetch_text,
            launch,
            get_autostart,
            set_autostart,
            set_shortcut,
            set_fullscreen,
            move_to_monitor,
            minimize_window,
            net_stats,
            lcu_get,
            ping,
            temps,
            power,
            audio_state,
            set_volume,
            set_mute,
            set_audio_device,
            show_window,
            app_version,
            check_update,
            install_update,
            hide_window,
            quit_app
        ])
        .run(tauri::generate_context!())
        .expect("Homescreen konnte nicht gestartet werden");
}
