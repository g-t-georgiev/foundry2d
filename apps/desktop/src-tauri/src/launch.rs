//! Files the studio is started with: double-clicked, or "Open with". The hub
//! takes them and opens each in its tool, as the installed web app does.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use tauri::{AppHandle, Manager, State};

use crate::access::Access;
use crate::files::Entry;
use crate::target::HUB;
use crate::windows::tell;

#[derive(Default)]
pub struct Launched(Mutex<Vec<Entry>>);

/// The files among a program's arguments (the first one is the program).
fn files(args: &[String], folder: &Path) -> Vec<PathBuf> {
    args.iter()
        .skip(1)
        .filter(|arg| !arg.starts_with('-'))
        .map(|arg| folder.join(arg))
        .filter(|path| path.is_file())
        .collect()
}

pub fn from_args(app: &AppHandle, args: &[String], folder: &Path) {
    add(app, files(args, folder));
}

pub fn add(app: &AppHandle, files: Vec<PathBuf>) {
    let access = app.state::<Access>();
    let entries = files
        .iter()
        .filter_map(|path| Entry::of(&access.grant(path).ok()?).ok());
    app.state::<Launched>().0.lock().unwrap().extend(entries);
    tell(app, HUB, "gs2d:launched", &());
}

#[tauri::command]
pub fn take_launched(launched: State<Launched>) -> Vec<Entry> {
    std::mem::take(&mut launched.0.lock().unwrap())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_files_that_are_there() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("a b.gs2dpack"), "{}").unwrap();
        let args = ["studio.exe", "--flag", "a b.gs2dpack", "gone.gs2dpack", "."].map(String::from);
        assert_eq!(
            files(&args, dir.path()),
            vec![dir.path().join("a b.gs2dpack")]
        );
    }
}
