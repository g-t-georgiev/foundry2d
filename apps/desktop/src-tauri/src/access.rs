//! What the pages may touch on this computer: the files and folders the user
//! picked or opened, and what is inside those folders. Kept between starts,
//! so a game's folder is picked once.

use std::fs;
use std::io::ErrorKind;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

/// An error the page turns into a `DOMException` with this name, as the
/// browser's own file functions give.
#[derive(Debug, Serialize)]
pub struct FileError {
    pub name: &'static str,
    pub message: String,
}

impl FileError {
    pub fn new(name: &'static str, message: impl Into<String>) -> Self {
        FileError {
            name,
            message: message.into(),
        }
    }

    pub fn from_io(error: &std::io::Error, path: &Path) -> Self {
        let name = match error.kind() {
            ErrorKind::NotFound => "NotFoundError",
            ErrorKind::PermissionDenied => "NoModificationAllowedError",
            ErrorKind::NotADirectory | ErrorKind::IsADirectory => "TypeMismatchError",
            _ => "InvalidStateError",
        };
        FileError::new(name, format!("{}: {error}", path.display()))
    }
}

pub type Result<T> = std::result::Result<T, FileError>;

#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct Granted {
    folders: Vec<PathBuf>,
    files: Vec<PathBuf>,
    /// Game folders whose dev server the user agreed to run, with the command.
    run: Vec<(PathBuf, String)>,
    /// Programs the user picked to open files with.
    programs: Vec<PathBuf>,
}

pub struct Access {
    granted: Mutex<Granted>,
    /// Where it is kept.
    store: PathBuf,
}

/// The real path: links resolved, also of a file that isn't there yet.
fn real(path: &Path) -> Result<PathBuf> {
    if !path.is_absolute() || path.components().any(|c| c == Component::ParentDir) {
        return Err(FileError::new(
            "TypeError",
            format!("{} isn't a full path.", path.display()),
        ));
    }
    match dunce::canonicalize(path) {
        Ok(real) => Ok(real),
        Err(error) if error.kind() == ErrorKind::NotFound => {
            // A link that leads nowhere would be written through.
            if path.symlink_metadata().is_ok() {
                return Err(FileError::from_io(&error, path));
            }
            let (Some(parent), Some(name)) = (path.parent(), path.file_name()) else {
                return Err(FileError::from_io(&error, path));
            };
            let parent = dunce::canonicalize(parent).map_err(|e| FileError::from_io(&e, path))?;
            Ok(parent.join(name))
        }
        Err(error) => Err(FileError::from_io(&error, path)),
    }
}

impl Access {
    pub fn load(store: PathBuf) -> Self {
        let granted = fs::read(&store)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        Access {
            granted: Mutex::new(granted),
            store,
        }
    }

    fn save(&self, granted: &Granted) {
        let written = self
            .store
            .parent()
            .map_or(Ok(()), fs::create_dir_all)
            .and_then(|()| fs::write(&self.store, serde_json::to_vec_pretty(granted)?));
        if let Err(error) = written {
            eprintln!("could not keep the granted files: {error}");
        }
    }

    /// Lets the pages use what the user picked. Returns its real path.
    pub fn grant(&self, path: &Path) -> Result<PathBuf> {
        let path = real(path)?;
        let mut granted = self.granted.lock().unwrap();
        let list = if path.is_dir() {
            &mut granted.folders
        } else {
            &mut granted.files
        };
        if !list.contains(&path) {
            list.push(path.clone());
            self.save(&granted);
        }
        Ok(path)
    }

    /// The real path, when the pages may use it.
    pub fn check(&self, path: &str) -> Result<PathBuf> {
        let path = real(Path::new(path))?;
        let granted = self.granted.lock().unwrap();
        if granted.files.contains(&path) || granted.folders.iter().any(|f| path.starts_with(f)) {
            return Ok(path);
        }
        Err(FileError::new(
            "NotAllowedError",
            format!("{} wasn't opened in the studio.", path.display()),
        ))
    }

    pub fn may_run(&self, folder: &Path, command: &str) -> bool {
        let granted = self.granted.lock().unwrap();
        granted.run.iter().any(|(f, c)| f == folder && c == command)
    }

    pub fn allow_run(&self, folder: &Path, command: &str) {
        let mut granted = self.granted.lock().unwrap();
        granted.run.push((folder.into(), command.into()));
        self.save(&granted);
    }

    pub fn may_use(&self, program: &Path) -> bool {
        let granted = self.granted.lock().unwrap();
        granted.programs.iter().any(|p| p == program)
    }

    /// Lets files open in a program the user picked. The pages still can't read it.
    pub fn allow_program(&self, program: &Path) -> Result<PathBuf> {
        let program = real(program)?;
        let mut granted = self.granted.lock().unwrap();
        if !granted.programs.contains(&program) {
            granted.programs.push(program.clone());
            self.save(&granted);
        }
        Ok(program)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_what_was_picked_and_what_is_inside_it() {
        let dir = tempfile::tempdir().unwrap();
        let root = dunce::canonicalize(dir.path()).unwrap();
        fs::create_dir_all(root.join("game/art")).unwrap();
        fs::create_dir(root.join("game-two")).unwrap();
        fs::write(root.join("secret.txt"), "x").unwrap();
        fs::write(root.join("one.png"), "x").unwrap();
        let access = Access::load(root.join("data/granted.json"));
        access.grant(&root.join("game")).unwrap();
        access.grant(&root.join("one.png")).unwrap();

        let name = |path: &str| {
            let path = root.join(path);
            access
                .check(path.to_str().unwrap())
                .map_err(|e| e.name)
                .err()
        };
        assert_eq!(name("game"), None);
        assert_eq!(name("game/art/new.aseprite"), None); // not there yet
        assert_eq!(name("one.png"), None);
        assert_eq!(name("secret.txt"), Some("NotAllowedError"));
        assert_eq!(name("game-two"), Some("NotAllowedError"));
        assert_eq!(name("game/../secret.txt"), Some("TypeError"));
        assert_eq!(name("game/no/such.png"), Some("NotFoundError"));
        assert_eq!(access.check("game").unwrap_err().name, "TypeError");

        // A picked program opens files, and isn't one to read.
        let program = access.allow_program(&root.join("secret.txt")).unwrap();
        assert!(access.may_use(&program));
        assert!(!access.may_use(&root.join("one.png")));
        assert_eq!(name("secret.txt"), Some("NotAllowedError"));

        // Kept for the next start.
        let again = Access::load(root.join("data/granted.json"));
        assert!(again.check(root.join("game/art").to_str().unwrap()).is_ok());
        assert!(again.may_use(&program));
    }

    #[cfg(unix)]
    #[test]
    fn a_link_does_not_lead_out() {
        let dir = tempfile::tempdir().unwrap();
        let root = dunce::canonicalize(dir.path()).unwrap();
        fs::create_dir(root.join("game")).unwrap();
        fs::write(root.join("secret.txt"), "x").unwrap();
        std::os::unix::fs::symlink(root.join("secret.txt"), root.join("game/link")).unwrap();
        let access = Access::load(root.join("granted.json"));
        access.grant(&root.join("game")).unwrap();
        let link = root.join("game/link");
        assert_eq!(
            access.check(link.to_str().unwrap()).unwrap_err().name,
            "NotAllowedError"
        );
    }
}
