//! Files the studio is started with: double-clicked, or "Open with"; and
//! games' folders. A page
//! nobody sees (`open.html`) finds each one's tool and game; only the tools'
//! windows open, and the start window when a file is nobody's.

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use tauri::{AppHandle, Manager, State, WebviewWindow};

use crate::access::Access;
use crate::files::Entry;
use crate::windows;

/// How long the page may take before the start window opens instead.
const OPENER_TIMEOUT: Duration = Duration::from_secs(20);

#[derive(Default)]
struct Waiting {
    files: Vec<Entry>,
    /// The window whose page is taking them.
    opener: Option<String>,
    openers: u32,
}

#[derive(Default)]
pub struct Launched(Mutex<Waiting>);

/// The files and games' folders among a program's arguments (the first one is
/// the program).
pub fn files(args: &[String], folder: &Path) -> Vec<PathBuf> {
    args.iter()
        .skip(1)
        .filter(|arg| !arg.starts_with('-'))
        .map(|arg| folder.join(arg))
        .filter(|path| path.is_file() || path.join("gs2d.json").is_file())
        .collect()
}

/// Opens files in their tools; without any, or when that fails, the start window.
pub fn open(app: &AppHandle, files: Vec<PathBuf>) -> tauri::Result<()> {
    let access = app.state::<Access>();
    let entries: Vec<Entry> = files
        .iter()
        .filter_map(|path| Entry::of(&access.grant(path).ok()?).ok())
        .collect();
    if entries.is_empty() {
        return windows::open_start(app);
    }
    let label = {
        let launched = app.state::<Launched>();
        let mut waiting = launched.0.lock().unwrap();
        waiting.files.extend(entries);
        if waiting.opener.is_some() {
            return Ok(()); // its page asks for more before it is done
        }
        waiting.openers += 1;
        let label = format!("{}{}", windows::OPENER, waiting.openers);
        waiting.opener = Some(label.clone());
        label
    };
    if let Err(error) = windows::build_opener(app, &label) {
        eprintln!("could not open the files' tools: {error}");
        give_up(app, &label);
        return windows::open_start(app);
    }
    // A page that hangs would leave the studio running unseen.
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(OPENER_TIMEOUT);
        if give_up(&app, &label) {
            let _ = windows::open_start(&app);
            if let Some(window) = app.get_webview_window(&label) {
                let _ = window.destroy();
            }
        }
    });
    Ok(())
}

/// Forgets the files a page was to open; says whether it was still at it.
fn give_up(app: &AppHandle, label: &str) -> bool {
    let launched = app.state::<Launched>();
    let mut waiting = launched.0.lock().unwrap();
    let at_it = waiting.opener.as_deref() == Some(label);
    if at_it {
        waiting.opener = None;
        waiting.files.clear();
    }
    at_it
}

#[tauri::command]
pub fn take_launched(launched: State<Launched>) -> Vec<Entry> {
    std::mem::take(&mut launched.0.lock().unwrap().files)
}

/// The page found where its files open: the addresses, inside the site.
/// Its window closes, unless more files came: then it says `false`.
#[tauri::command(async)]
pub fn open_launched(app: AppHandle, window: WebviewWindow, addresses: Vec<String>) -> bool {
    for address in addresses {
        match window.url().map(|site| site.join(&address)) {
            Ok(Ok(url)) => windows::open_site(&app, &url),
            _ => eprintln!("could not open {address}"),
        }
    }
    {
        let launched = app.state::<Launched>();
        let mut waiting = launched.0.lock().unwrap();
        if !waiting.files.is_empty() {
            return false;
        }
        waiting.opener = None;
    }
    // The studio ends with its last window: never without having shown one.
    if app.webview_windows().len() < 2 {
        let _ = windows::open_start(&app);
    }
    let _ = window.destroy();
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_files_that_are_there_and_folders_of_games() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("a b.gs2dpack"), "{}").unwrap();
        for folder in ["game", "other"] {
            std::fs::create_dir(dir.path().join(folder)).unwrap();
        }
        std::fs::write(dir.path().join("game/gs2d.json"), "{}").unwrap();
        let args = [
            "studio.exe",
            "--flag",
            "a b.gs2dpack",
            "gone.gs2dpack",
            "game",
            "other",
        ]
        .map(String::from);
        assert_eq!(
            files(&args, dir.path()),
            vec![dir.path().join("a b.gs2dpack"), dir.path().join("game")]
        );
    }
}
