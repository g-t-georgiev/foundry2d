//! Game Studio 2D's desktop app (roadmap 13.1, 13.2): the built site
//! (`vp run build:site`) in windows of its own, and the files, watching and
//! dev servers a page can't reach.

// No console window next to the app on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod access;
mod agents;
mod files;
mod launch;
mod programs;
#[cfg(windows)]
mod programs_heard;
mod recorder;
mod server;
mod session;
mod target;
mod updates;
mod watch;
mod windows;

use std::path::{Path, PathBuf};

use tauri::{App, Manager, RunEvent, WindowEvent};

/// Where the studio keeps its own files; the desktop tests use another place.
fn data_folder(app: &App) -> tauri::Result<PathBuf> {
    #[cfg(debug_assertions)]
    if let Some(folder) = std::env::var_os("GS2D_TEST_DATA") {
        return Ok(folder.into());
    }
    app.path().app_data_dir()
}

/// Keeps the pages' own `confirm` and `alert`. The dialog plugin, here for
/// its file pickers, puts a `confirm` in their place that answers later: the
/// pages would take every question as answered with yes.
fn own_dialogs() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("own-dialogs")
        .js_init_script(
            "for (const name of ['confirm', 'alert']) {
                const own = window[name].bind(window);
                Object.defineProperty(window, name, { get: () => own, set: () => {} });
            }",
        )
        .build()
}

fn context() -> tauri::Context {
    #[allow(unused_mut)]
    let mut context = tauri::generate_context!();
    // The tests' studio is another program than the user's, which may be open beside it.
    #[cfg(debug_assertions)]
    if std::env::var_os("GS2D_TEST_DATA").is_some() {
        context.config_mut().identifier.push_str(".test");
    }
    context
}

fn main() {
    tauri::Builder::default()
        // First: a second start only shows the running studio, whose storage it would share.
        .plugin(tauri_plugin_single_instance::init(|app, args, folder| {
            let app = app.clone();
            std::thread::spawn(move || {
                let files = launch::files(&args, Path::new(&folder));
                if let Err(error) = launch::open(&app, files) {
                    eprintln!("could not open a window: {error}");
                }
            });
        }))
        .plugin(
            tauri_plugin_window_state::Builder::default()
                // It would show the windows that open files, which nobody is to see.
                .with_filter(|label| !label.starts_with(windows::OPENER) && !windows::is_quiet())
                .build(),
        )
        // Its script would take the clicks on links to other sites, and ask for a command the
        // pages may not use: `windows::follow` opens them.
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        )
        .plugin(own_dialogs()) // before the next one
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(windows::Windows::default())
        .manage(watch::Watches::default())
        .manage(server::Servers::default())
        .manage(launch::Launched::default())
        .manage(session::Sessions::default())
        .manage(updates::Updates::default())
        .manage(recorder::Recorder::default())
        .invoke_handler(tauri::generate_handler![
            agents::agent_answer,
            agents::agents_allowed,
            agents::allow_agents,
            files::pick_folder,
            files::pick_file,
            files::pick_save,
            files::read_file,
            files::stat,
            files::write_file,
            files::list_folder,
            files::remove_own,
            files::entry_in,
            programs::design_programs,
            programs::pick_program,
            programs::open_design,
            recorder::can_record_computer,
            recorder::programs_playing,
            recorder::record_computer,
            recorder::computer_level,
            recorder::pause_computer,
            recorder::stop_computer,
            watch::watch_folder,
            server::server_status,
            server::server_start,
            server::server_stop,
            launch::take_launched,
            launch::open_launched,
            session::game_opened,
            session::tool_opened,
            session::close_game,
            windows::close_window,
            windows::grow_window,
            windows::preview_game,
            windows::shrink_window,
            windows::work_kept,
            updates::check_update,
            updates::install_update,
            #[cfg(debug_assertions)]
            windows::ask_to_close
        ])
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { api, .. } => {
                // It would open small the next time.
                let _ = windows::grow(window.app_handle(), window.label());
                if !windows::may_close(window.app_handle(), window.label()) {
                    api.prevent_close();
                }
            }
            WindowEvent::Destroyed => {
                watch::closed(window.app_handle(), window.label());
                recorder::closed(window.app_handle(), window.label());
                windows::closed(window.app_handle(), window.label());
            }
            _ => {}
        })
        .setup(|app| {
            let data = data_folder(app)?;
            app.manage(access::Access::load(data.join("granted.json")));
            app.manage(agents::Agents::new(data));
            agents::start(app.handle());
            let args: Vec<String> = std::env::args().collect();
            let folder = std::env::current_dir().unwrap_or_default();
            // Without its first window the app would run unseen: it stops instead.
            Ok(launch::open(app.handle(), launch::files(&args, &folder))?)
        })
        .build(context())
        .expect("the studio could not start")
        .run(|app, event| match event {
            RunEvent::Exit => {
                agents::stop(app);
                server::stop_all(app);
            }
            #[cfg(target_os = "macos")]
            RunEvent::Opened { urls } => {
                let files = urls
                    .iter()
                    .filter_map(|url| url.to_file_path().ok())
                    .collect();
                if let Err(error) = launch::open(app, files) {
                    eprintln!("could not open a window: {error}");
                }
            }
            _ => {}
        });
}
