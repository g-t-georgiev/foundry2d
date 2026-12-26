//! Game Studio 2D's desktop app (roadmap 13.1): the built site
//! (`vp run build:site`) in windows of its own.

// No console window next to the app on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod target;
mod windows;

use tauri::{Manager, WindowEvent};

fn main() {
    tauri::Builder::default()
        // First: a second start only shows the running studio, whose storage it would share.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            let app = app.clone();
            std::thread::spawn(move || {
                if let Err(error) = windows::open_hub(&app) {
                    eprintln!("could not open the hub: {error}");
                }
            });
        }))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_opener::init())
        .manage(windows::Windows::default())
        .invoke_handler(tauri::generate_handler![
            windows::close_window,
            #[cfg(debug_assertions)]
            windows::ask_to_close
        ])
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { api, .. } => {
                if !windows::may_close(window.app_handle(), window.label()) {
                    api.prevent_close();
                }
            }
            WindowEvent::Destroyed => windows::closed(window.app_handle(), window.label()),
            _ => {}
        })
        .setup(|app| {
            // Without its first window the app would run unseen: it stops instead.
            Ok(windows::open_hub(app.handle())?)
        })
        .run(tauri::generate_context!())
        .expect("the studio could not start");
}
