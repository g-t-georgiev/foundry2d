//! Tells the pages when a folder they watch changes, so nothing has to look
//! again and again.

use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, RecvTimeoutError};
use std::sync::Mutex;
use std::time::Duration;

use notify::{recommended_watcher, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use tauri::{AppHandle, Manager, State, WebviewWindow};

use crate::access::{Access, FileError, Result};
use crate::windows::tell;

/// A save is several changes; they are told as one after this much quiet.
const QUIET: Duration = Duration::from_millis(300);
/// Folders that change by themselves, by the thousands.
const IGNORED: [&str; 6] = ["node_modules", ".git", "target", "dist", ".cache", ".gs2d"];

struct Watched {
    /// Stops watching when dropped.
    _watcher: RecommendedWatcher,
    windows: BTreeSet<String>,
}

#[derive(Default)]
pub struct Watches(Mutex<HashMap<PathBuf, Watched>>);

#[derive(Clone, Serialize)]
struct Changed<'a> {
    folder: &'a str,
    /// Inside the folder, with `/`.
    paths: Vec<String>,
}

/// The path inside the folder, unless it is one nobody watches for.
fn inside(folder: &Path, path: &Path) -> Option<String> {
    let relative = path.strip_prefix(folder).ok()?;
    let parts: Vec<_> = relative.iter().map(|p| p.to_string_lossy()).collect();
    let ignored = parts.iter().any(|p| IGNORED.contains(&p.as_ref()))
        || parts
            .last()
            .is_none_or(|name| name.ends_with(".gs2d-saving"));
    (!ignored).then(|| parts.join("/"))
}

#[tauri::command(async)]
pub fn watch_folder(
    app: AppHandle,
    window: WebviewWindow,
    access: State<Access>,
    watches: State<Watches>,
    path: String,
) -> Result<()> {
    let folder = access.check(&path)?;
    let mut watches = watches.0.lock().unwrap();
    if let Some(watched) = watches.get_mut(&folder) {
        watched.windows.insert(window.label().into());
        return Ok(());
    }
    let (send, changes) = channel::<PathBuf>();
    let failed = |e: notify::Error| FileError::new("InvalidStateError", format!("{path}: {e}"));
    let mut watcher = recommended_watcher(move |event: notify::Result<notify::Event>| {
        let Ok(event) = event else { return };
        if !matches!(event.kind, EventKind::Access(_)) {
            for path in event.paths {
                let _ = send.send(path);
            }
        }
    })
    .map_err(failed)?;
    watcher
        .watch(&folder, RecursiveMode::Recursive)
        .map_err(failed)?;
    let windows = BTreeSet::from([window.label().to_string()]);
    watches.insert(
        folder.clone(),
        Watched {
            _watcher: watcher,
            windows,
        },
    );

    // Ends when the watcher is dropped, which closes the channel.
    std::thread::spawn(move || {
        while let Ok(first) = changes.recv() {
            let mut paths: BTreeSet<String> = inside(&folder, &first).into_iter().collect();
            loop {
                match changes.recv_timeout(QUIET) {
                    Ok(path) => paths.extend(inside(&folder, &path)),
                    Err(RecvTimeoutError::Timeout) => break,
                    Err(RecvTimeoutError::Disconnected) => return,
                }
            }
            if paths.is_empty() {
                continue;
            }
            let labels = {
                let state = app.state::<Watches>();
                let watches = state.0.lock().unwrap();
                watches
                    .get(&folder)
                    .map(|w| w.windows.clone())
                    .unwrap_or_default()
            };
            let detail = Changed {
                folder: &folder.to_string_lossy(),
                paths: paths.into_iter().collect(),
            };
            for label in labels {
                tell(&app, &label, "gs2d:changed", &detail);
            }
        }
    });
    Ok(())
}

/// The window is gone; folders only it watched aren't watched any more.
pub fn closed(app: &AppHandle, label: &str) {
    app.state::<Watches>()
        .0
        .lock()
        .unwrap()
        .retain(|_, watched| {
            watched.windows.remove(label);
            !watched.windows.is_empty()
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folders_that_change_by_themselves_are_left_out() {
        let folder = Path::new("game");
        let of = |path: &str| inside(folder, &folder.join(path));
        assert_eq!(
            of("art/player.aseprite").as_deref(),
            Some("art/player.aseprite")
        );
        assert_eq!(of("node_modules/x/index.js"), None);
        assert_eq!(of("art/a.json.gs2d-saving"), None);
        assert_eq!(inside(folder, folder), None);
    }
}
