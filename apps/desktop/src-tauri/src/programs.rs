//! The programs a level or drawing opens in: the system's own choice, others
//! it knows for the type, or one the user picked. A page can't name any other.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use serde::Serialize;
use tauri::{AppHandle, State, WebviewWindow};
use tauri_plugin_opener::OpenerExt;

use crate::access::{Access, FileError, Result};
use crate::files;

/// The files the studio opens in other programs; never a program or a script.
const DESIGN_FILES: [&str; 3] = ["ldtk", "aseprite", "ase"];

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Program {
    name: String,
    path: String,
}

#[derive(Debug, Default, Serialize)]
pub struct Programs {
    /// What the system opens these files with.
    default: Option<Program>,
    /// The other programs that say they open them.
    others: Vec<Program>,
}

impl Programs {
    /// Without the studio, which has its own tools, and without the default twice.
    fn new(default: Option<Program>, listed: Vec<Program>) -> Self {
        let mut others: Vec<Program> = Vec::new();
        for program in listed {
            let known = default.iter().chain(&others).any(|p| same(p, &program));
            if !known && !is_studio(Path::new(&program.path)) {
                others.push(program);
            }
        }
        Programs { default, others }
    }
}

fn same(a: &Program, b: &Program) -> bool {
    a.path.eq_ignore_ascii_case(&b.path)
}

/// This program, installed or built here.
fn is_studio(path: &Path) -> bool {
    std::env::current_exe().is_ok_and(|own| own.file_name() == path.file_name())
}

fn extension_of(path: &Path) -> String {
    path.extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default()
}

fn check_type(extension: &str) -> Result<()> {
    if DESIGN_FILES.contains(&extension) {
        return Ok(());
    }
    Err(FileError::new(
        "NotAllowedError",
        "Only .ldtk, .aseprite and .ase files open in other programs.",
    ))
}

/// The programs of this computer for a file type, e.g. `aseprite`.
#[tauri::command(async)]
pub fn design_programs(extension: String) -> Result<Programs> {
    check_type(&extension)?;
    Ok(system::programs(&extension))
}

/// Asks for a program to open files with; `None` when the user picks nothing.
#[tauri::command(async)]
pub fn pick_program(window: WebviewWindow, access: State<Access>) -> Result<Option<Program>> {
    let Some(path) = files::pick_one(&window, "Programs", system::ENDINGS) else {
        return Ok(None);
    };
    if !system::is_program(&path) {
        return Err(FileError::new(
            "TypeError",
            format!("{} isn't a program.", path.display()),
        ));
    }
    if is_studio(&path) {
        return Err(FileError::new(
            "TypeError",
            "That is the studio itself: choose Pixel instead.",
        ));
    }
    let path = access.allow_program(&path)?;
    Ok(Some(Program {
        name: path
            .file_stem()
            .unwrap_or_default()
            .to_string_lossy()
            .into(),
        path: path.to_string_lossy().into_owned(),
    }))
}

/// Opens a level or a drawing, in the program the system has for it or in `program`.
#[tauri::command(async)]
pub fn open_design(
    app: AppHandle,
    access: State<Access>,
    path: String,
    program: Option<String>,
) -> Result<()> {
    let path = access.check(&path)?;
    let extension = extension_of(&path);
    check_type(&extension)?;
    if !path.is_file() {
        return Err(FileError::new(
            "NotFoundError",
            format!("{} isn't there any more.", path.display()),
        ));
    }
    let Some(program) = program.map(PathBuf::from) else {
        if noted(&path, None) {
            return Ok(());
        }
        return app
            .opener()
            .open_path(path.to_string_lossy(), None::<&str>)
            .map_err(|_| {
                FileError::new(
                    "NotFoundError",
                    format!("No program on this computer opens .{extension} files."),
                )
            });
    };
    let name = program.file_stem().unwrap_or_default().to_string_lossy();
    if !access.may_use(&program) && !system::lists(&extension, &program) {
        return Err(FileError::new(
            "NotAllowedError",
            format!("{name} wasn't chosen in the studio."),
        ));
    }
    if !system::is_program(&program) {
        return Err(FileError::new(
            "NotFoundError",
            format!("{name} isn't on this computer any more: choose another in Settings."),
        ));
    }
    if noted(&path, Some(&program)) {
        return Ok(());
    }
    system::command(&program, &path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map(drop)
        .map_err(|e| FileError::from_io(&e, &program))
}

/// The desktop tests start no other programs: what would open is written beside their answers.
#[cfg(debug_assertions)]
pub fn noted(path: &Path, program: Option<&Path>) -> bool {
    let Some(answers) = std::env::var_os("GS2D_TEST_PICK") else {
        return false;
    };
    let program = program.map(|p| p.to_string_lossy().into_owned());
    let note = serde_json::json!({ "path": path, "program": program });
    let _ = std::fs::write(
        PathBuf::from(answers).with_extension("opened"),
        note.to_string(),
    );
    true
}
#[cfg(not(debug_assertions))]
pub fn noted(_: &Path, _: Option<&Path>) -> bool {
    false
}

#[cfg(windows)]
mod system {
    use super::*;
    use windows::core::{HSTRING, PCWSTR, PWSTR};
    use windows::Win32::System::Com::{
        CoInitializeEx, CoTaskMemFree, CoUninitialize, COINIT_APARTMENTTHREADED,
    };
    use windows::Win32::UI::Shell::{
        AssocQueryStringW, SHAssocEnumHandlers, ASSOCF_NOTRUNCATE, ASSOCSTR, ASSOCSTR_EXECUTABLE,
        ASSOCSTR_FRIENDLYAPPNAME, ASSOC_FILTER_RECOMMENDED,
    };

    pub const ENDINGS: &[&str] = &["exe"];

    pub fn is_program(path: &Path) -> bool {
        path.is_file() && extension_of(path) == "exe"
    }

    pub fn command(program: &Path, file: &Path) -> Command {
        let mut command = Command::new(program);
        command.arg(file);
        command
    }

    pub fn lists(extension: &str, program: &Path) -> bool {
        let Programs { default, others } = programs(extension);
        let path = program.to_string_lossy();
        default
            .iter()
            .chain(&others)
            .any(|p| p.path.eq_ignore_ascii_case(&path))
    }

    pub fn programs(extension: &str) -> Programs {
        let ending = HSTRING::from(format!(".{extension}"));
        // A thread of its own: the shell wants COM set up in its way.
        std::thread::spawn(move || {
            let ready = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) }.is_ok();
            let found = Programs::new(
                default_for(&ending),
                listed_for(&ending).unwrap_or_default(),
            );
            if ready {
                unsafe { CoUninitialize() };
            }
            found
        })
        .join()
        .unwrap_or_default()
    }

    fn ask(ending: &HSTRING, what: ASSOCSTR) -> Option<String> {
        let mut text = [0u16; 1024];
        let mut length = text.len() as u32;
        unsafe {
            AssocQueryStringW(
                ASSOCF_NOTRUNCATE,
                what,
                ending,
                PCWSTR::null(),
                Some(PWSTR(text.as_mut_ptr())),
                &mut length,
            )
        }
        .ok()
        .ok()?;
        let end = text.iter().position(|c| *c == 0)?;
        Some(String::from_utf16_lossy(&text[..end])).filter(|t| !t.is_empty())
    }

    fn default_for(ending: &HSTRING) -> Option<Program> {
        let path = ask(ending, ASSOCSTR_EXECUTABLE)?;
        let program = Path::new(&path);
        // Without a program for the type, Windows answers with the one that asks for it.
        let asks = program
            .file_name()
            .is_some_and(|n| n.eq_ignore_ascii_case("OpenWith.exe"));
        if asks || !program.is_file() {
            return None;
        }
        let name = ask(ending, ASSOCSTR_FRIENDLYAPPNAME).unwrap_or_else(|| {
            program
                .file_stem()
                .unwrap_or_default()
                .to_string_lossy()
                .into()
        });
        Some(Program {
            name: named(name),
            path,
        })
    }

    /// Some programs give their file's name.
    fn named(name: String) -> String {
        match name.to_lowercase().strip_suffix(".exe") {
            Some(stem) => name[..stem.len()].to_string(),
            None => name,
        }
    }

    fn listed_for(ending: &HSTRING) -> windows::core::Result<Vec<Program>> {
        let text = |given: PWSTR| unsafe {
            let text = given.to_string().unwrap_or_default();
            CoTaskMemFree(Some(given.0 as *const _));
            text
        };
        let mut found = Vec::new();
        unsafe {
            let handlers = SHAssocEnumHandlers(ending, ASSOC_FILTER_RECOMMENDED)?;
            loop {
                let mut next = [None];
                let mut count = 0;
                if handlers.Next(&mut next, Some(&mut count)).is_err() || count == 0 {
                    return Ok(found);
                }
                let [Some(handler)] = next else {
                    return Ok(found);
                };
                let (Ok(path), Ok(name)) = (handler.GetName(), handler.GetUIName()) else {
                    continue;
                };
                let (path, name) = (text(path), text(name));
                // Apps from the Store have no program file to start.
                if is_program(Path::new(&path)) {
                    found.push(Program {
                        name: named(name),
                        path,
                    });
                }
            }
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn windows_names_the_programs_of_a_type() {
            // Every Windows opens text files with something, and nothing opens these.
            let text = programs("txt");
            let known = text.default.iter().chain(&text.others);
            assert!(known.clone().count() > 0);
            for program in known {
                assert!(!program.name.is_empty());
                assert!(Path::new(&program.path).is_file(), "{}", program.path);
            }
            let none = programs("gs2d-no-such-type");
            assert_eq!(none.default, None);
            assert_eq!(none.others, []);
        }

        #[test]
        fn names_lose_the_ending_of_a_program_file() {
            assert_eq!(named("LDtk.exe".into()), "LDtk");
            assert_eq!(named("Aseprite".into()), "Aseprite");
        }
    }
}

/// Elsewhere the system isn't asked: its own choice opens, or a picked program.
#[cfg(not(windows))]
mod system {
    use super::*;

    #[cfg(target_os = "macos")]
    pub const ENDINGS: &[&str] = &["app"];
    #[cfg(not(target_os = "macos"))]
    pub const ENDINGS: &[&str] = &[];

    #[cfg(target_os = "macos")]
    pub fn is_program(path: &Path) -> bool {
        path.is_dir() && extension_of(path) == "app"
    }
    #[cfg(not(target_os = "macos"))]
    pub fn is_program(path: &Path) -> bool {
        use std::os::unix::fs::PermissionsExt;
        path.metadata()
            .is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
    }

    #[cfg(target_os = "macos")]
    pub fn command(program: &Path, file: &Path) -> Command {
        let mut command = Command::new("open");
        command.arg("-a").arg(program).arg(file);
        command
    }
    #[cfg(not(target_os = "macos"))]
    pub fn command(program: &Path, file: &Path) -> Command {
        let mut command = Command::new(program);
        command.arg(file);
        command
    }

    pub fn programs(_: &str) -> Programs {
        Programs::default()
    }

    pub fn lists(_: &str, _: &Path) -> bool {
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_studio_and_the_default_are_not_listed_again() {
        let program = |name: &str, path: &str| Program {
            name: name.into(),
            path: path.into(),
        };
        let own = std::env::current_exe().unwrap();
        let found = Programs::new(
            Some(program("Aseprite", "C:\\A\\Aseprite.exe")),
            vec![
                program("Aseprite", "c:\\a\\aseprite.exe"),
                program("Game Studio 2D", own.to_str().unwrap()),
                program("LibreSprite", "C:\\L\\libresprite.exe"),
                program("LibreSprite", "C:\\L\\LibreSprite.exe"),
            ],
        );
        assert_eq!(
            found.others,
            [program("LibreSprite", "C:\\L\\libresprite.exe")]
        );
    }

    #[test]
    fn only_design_files_open_elsewhere() {
        assert!(check_type(&extension_of(Path::new("a.ASEPRITE"))).is_ok());
        assert!(check_type("exe").is_err());
        assert!(check_type("").is_err());
    }
}
