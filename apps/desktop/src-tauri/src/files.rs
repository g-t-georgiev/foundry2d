//! Files and folders for the pages (roadmap 13.2): what the browser's File
//! System Access functions do, without its prompts. The page's side is
//! `packages/workspace/src/project/native.ts`.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use percent_encoding::percent_decode_str;
use serde::{Deserialize, Serialize};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, State, WebviewWindow};
use tauri_plugin_dialog::{DialogExt, FileDialogBuilder, FilePath};
use tauri_plugin_opener::OpenerExt;

use crate::access::{Access, FileError, Result};
use crate::session::STUDIO_FOLDER;

/// The files the studio opens in other programs; never a program or a script.
const DESIGN_FILES: [&str; 3] = ["ldtk", "aseprite", "ase"];

#[derive(Clone, Debug, Serialize)]
pub struct Entry {
    kind: &'static str,
    name: String,
    path: String,
    size: u64,
    /// Milliseconds since 1970, as `File.lastModified`.
    modified: u64,
}

impl Entry {
    pub fn of(path: &Path) -> Result<Self> {
        let meta = fs::metadata(path).map_err(|e| FileError::from_io(&e, path))?;
        let modified = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok());
        Ok(Entry {
            modified: modified.map_or(0, |d| d.as_millis() as u64),
            ..Self::named(
                path,
                if meta.is_dir() { "directory" } else { "file" },
                meta.len(),
            )
        })
    }

    /// A file that may not be there yet (picked in Save as).
    fn named(path: &Path, kind: &'static str, size: u64) -> Self {
        let name = path.file_name().unwrap_or(path.as_os_str());
        Entry {
            kind,
            name: name.to_string_lossy().into_owned(),
            path: path.to_string_lossy().into_owned(),
            size,
            modified: 0,
        }
    }
}

#[derive(Deserialize)]
pub struct FileType {
    description: String,
    /// With or without their dot.
    extensions: Vec<String>,
}

fn dialog(window: &WebviewWindow, types: &[FileType]) -> FileDialogBuilder<tauri::Wry> {
    let mut dialog = window.dialog().file().set_parent(window);
    for t in types {
        let extensions: Vec<&str> = t
            .extensions
            .iter()
            .map(|e| e.trim_start_matches('.'))
            .collect();
        dialog = dialog.add_filter(&t.description, &extensions);
    }
    dialog
}

/// The desktop tests can't use the system's dialogs: the file this names holds the answer.
#[cfg(debug_assertions)]
fn answered() -> Option<PathBuf> {
    fs::read_to_string(std::env::var_os("GS2D_TEST_PICK")?)
        .ok()
        .map(PathBuf::from)
}
#[cfg(not(debug_assertions))]
fn answered() -> Option<PathBuf> {
    None
}

fn picked(chosen: Option<FilePath>) -> Option<PathBuf> {
    chosen.and_then(|path| path.into_path().ok())
}

#[tauri::command(async)]
pub fn pick_folder(window: WebviewWindow, access: State<Access>) -> Result<Option<Entry>> {
    let chosen = answered().or_else(|| picked(dialog(&window, &[]).blocking_pick_folder()));
    chosen
        .map(|path| Entry::of(&access.grant(&path)?))
        .transpose()
}

#[tauri::command(async)]
pub fn pick_file(
    window: WebviewWindow,
    access: State<Access>,
    types: Vec<FileType>,
) -> Result<Option<Entry>> {
    let chosen = answered().or_else(|| picked(dialog(&window, &types).blocking_pick_file()));
    chosen
        .map(|path| Entry::of(&access.grant(&path)?))
        .transpose()
}

#[tauri::command(async)]
pub fn pick_save(
    window: WebviewWindow,
    access: State<Access>,
    types: Vec<FileType>,
    name: String,
    start_in: Option<String>,
) -> Result<Option<Entry>> {
    let chosen = answered().map(|folder| folder.join(&name)).or_else(|| {
        let mut dialog = dialog(&window, &types).set_file_name(&name);
        if let Some(folder) = start_in {
            dialog = dialog.set_directory(folder);
        }
        picked(dialog.blocking_save_file())
    });
    let Some(path) = chosen else { return Ok(None) };
    let path = access.grant(&path)?;
    Ok(Some(Entry::named(&path, "file", 0)))
}

#[tauri::command(async)]
pub fn read_file(access: State<Access>, path: String) -> Result<Response> {
    let path = access.check(&path)?;
    let bytes = fs::read(&path).map_err(|e| FileError::from_io(&e, &path))?;
    Ok(Response::new(bytes))
}

#[tauri::command(async)]
pub fn stat(access: State<Access>, path: String) -> Result<Entry> {
    Entry::of(&access.check(&path)?)
}

/// Writes the request's bytes into the file its `path` header names.
#[tauri::command(async)]
pub fn write_file(access: State<Access>, request: Request<'_>) -> Result<()> {
    let header = request
        .headers()
        .get("path")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    let path = percent_decode_str(header).decode_utf8_lossy();
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(FileError::new("TypeError", "Send the file's bytes."));
    };
    let path = access.check(&path)?;
    write_whole(&path, bytes).map_err(|e| FileError::from_io(&e, &path))
}

/// Writes beside the file and then takes its place, so a watcher or a crash
/// never sees half of it.
pub fn write_whole(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let mut name = path.file_name().unwrap_or_default().to_os_string();
    name.push(".gs2d-saving");
    let beside = path.with_file_name(name);
    let written = fs::File::create(&beside)
        .and_then(|mut file| file.write_all(bytes).and_then(|()| file.sync_all()))
        .and_then(|()| fs::rename(&beside, path));
    if written.is_err() {
        let _ = fs::remove_file(&beside);
    }
    written
}

/// Deletes one of the studio's own files: only inside a game's `.gs2d/`.
#[tauri::command(async)]
pub fn remove_own(access: State<Access>, path: String) -> Result<()> {
    let path = access.check(&path)?;
    let own = path
        .parent()
        .is_some_and(|folder| folder.iter().any(|part| part == STUDIO_FOLDER));
    if !own || !path.is_file() {
        return Err(FileError::new(
            "NotAllowedError",
            "Only the studio's own files.",
        ));
    }
    fs::remove_file(&path).map_err(|e| FileError::from_io(&e, &path))
}

#[tauri::command(async)]
pub fn list_folder(access: State<Access>, path: String) -> Result<Vec<Entry>> {
    let path = access.check(&path)?;
    let mut entries = Vec::new();
    for entry in fs::read_dir(&path).map_err(|e| FileError::from_io(&e, &path))? {
        let Ok(entry) = entry else { continue };
        // Links are left out when they lead out of what was picked.
        let Ok(real) = access.check(&entry.path().to_string_lossy()) else {
            continue;
        };
        if entry
            .file_name()
            .to_string_lossy()
            .ends_with(".gs2d-saving")
        {
            continue;
        }
        // Files come and go while other programs save them.
        if let Ok(entry) = Entry::of(&real) {
            entries.push(entry);
        }
    }
    entries.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(entries)
}

/// The file or folder `name` in the folder `path`, made when `create`.
#[tauri::command(async)]
pub fn entry_in(
    access: State<Access>,
    path: String,
    name: String,
    folder: bool,
    create: bool,
) -> Result<Entry> {
    if name.is_empty() || name == "." || name == ".." || name.contains(['/', '\\', ':', '\0']) {
        return Err(FileError::new(
            "TypeError",
            format!("\"{name}\" isn't a name."),
        ));
    }
    let path = access.check(&Path::new(&path).join(&name).to_string_lossy())?;
    if create && !path.exists() {
        let made = if folder {
            fs::create_dir(&path)
        } else {
            fs::File::create(&path).map(drop)
        };
        made.map_err(|e| FileError::from_io(&e, &path))?;
    }
    let entry = Entry::of(&path)?;
    if (entry.kind == "directory") != folder {
        return Err(FileError::new(
            "TypeMismatchError",
            format!("{name} is a {}.", entry.kind),
        ));
    }
    Ok(entry)
}

/// Opens a level or a drawing in the program the system has for it.
#[tauri::command(async)]
pub fn open_design(app: AppHandle, access: State<Access>, path: String) -> Result<()> {
    let path = access.check(&path)?;
    let extension = path
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    if !DESIGN_FILES.contains(&extension.as_str()) || !path.is_file() {
        return Err(FileError::new(
            "NotAllowedError",
            "Only .ldtk, .aseprite and .ase files open in other programs.",
        ));
    }
    if cfg!(debug_assertions) && std::env::var_os("GS2D_TEST_PICK").is_some() {
        return Ok(()); // the tests start no other programs
    }
    app.opener()
        .open_path(path.to_string_lossy(), None::<&str>)
        .map_err(|_| {
            FileError::new(
                "NotFoundError",
                format!("No program on this computer opens .{extension} files."),
            )
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_save_replaces_the_file_and_leaves_nothing_beside_it() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a.json");
        write_whole(&file, b"one").unwrap();
        write_whole(&file, b"two").unwrap();
        assert_eq!(fs::read(&file).unwrap(), b"two");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
        assert_eq!(Entry::of(&file).unwrap().size, 3);
    }
}
