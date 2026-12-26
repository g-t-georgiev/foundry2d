//! Runs a game's dev server: the `dev` or `start` script of its package.json,
//! read here and never named by a page. It stops with the studio.

use std::collections::{HashMap, VecDeque};
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};

use serde::Serialize;
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

use crate::access::{Access, FileError, Result};
use crate::windows::tell_all;

const KEPT_LINES: usize = 20;

#[derive(Default)]
pub struct Servers(Mutex<HashMap<PathBuf, Server>>);

struct Server {
    /// Tells a later run in the same folder apart.
    run: u32,
    process: Option<Process>,
    lines: Arc<Mutex<VecDeque<String>>>,
}

#[derive(Serialize)]
pub struct Status {
    /// What runs, or would: `bun run start`. `null` without a script for it.
    command: Option<String>,
    running: bool,
    /// The last lines it wrote, also after it stopped.
    lines: Vec<String>,
}

/// A program with everything it started, which all stop together.
struct Process {
    #[cfg(windows)]
    _job: win32job::Job, // Windows stops its processes when it closes, also when the studio crashes
    #[cfg(unix)]
    group: u32,
}

impl Process {
    #[cfg(windows)]
    fn of(child: &Child) -> std::io::Result<Self> {
        use std::os::windows::io::AsRawHandle;
        let other = std::io::Error::other;
        let job = win32job::Job::create().map_err(other)?;
        let mut limits = job.query_extended_limit_info().map_err(other)?;
        limits.limit_kill_on_job_close();
        job.set_extended_limit_info(&limits).map_err(other)?;
        job.assign_process(child.as_raw_handle() as isize)
            .map_err(other)?;
        Ok(Process { _job: job })
    }

    #[cfg(unix)]
    fn of(child: &Child) -> std::io::Result<Self> {
        Ok(Process { group: child.id() })
    }
}

#[cfg(unix)]
impl Drop for Process {
    fn drop(&mut self) {
        let _ = Command::new("kill")
            .args(["--", &format!("-{}", self.group)])
            .status();
    }
}

/// The package manager and the script, from the game's package.json.
fn script(folder: &Path) -> Option<(&'static str, &'static str)> {
    let text = std::fs::read(folder.join("package.json")).ok()?;
    let package: serde_json::Value = serde_json::from_slice(&text).ok()?;
    let script = ["dev", "start"]
        .into_iter()
        .find(|name| package["scripts"][name].is_string())?;
    let named = package["packageManager"]
        .as_str()
        .unwrap_or("")
        .split('@')
        .next()
        .unwrap_or("");
    let manager = ["npm", "pnpm", "yarn", "bun"]
        .into_iter()
        .find(|m| *m == named)
        .unwrap_or_else(|| {
            let has = |file: &str| folder.join(file).exists();
            match () {
                () if has("bun.lock") || has("bun.lockb") => "bun",
                () if has("pnpm-lock.yaml") => "pnpm",
                () if has("yarn.lock") => "yarn",
                () => "npm",
            }
        });
    Some((manager, script))
}

fn start(folder: &Path, line: &str) -> std::io::Result<Child> {
    // Through a shell: on Windows most package managers are scripts, and
    // elsewhere a program started from the desktop has a shorter PATH.
    #[cfg(windows)]
    let mut command = {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let mut command = Command::new("cmd.exe");
        command
            .args(["/D", "/C", line])
            .creation_flags(CREATE_NO_WINDOW);
        command
    };
    #[cfg(unix)]
    let mut command = {
        use std::os::unix::process::CommandExt;
        let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".into());
        let mut command = Command::new(shell);
        command.args(["-lc", line]).process_group(0);
        command
    };
    command
        .current_dir(folder)
        .env("NO_COLOR", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
}

/// Keeps what the program writes, without colour codes.
fn keep_lines(lines: &Arc<Mutex<VecDeque<String>>>, from: impl Read + Send + 'static) {
    let lines = lines.clone();
    std::thread::spawn(move || {
        for bytes in BufReader::new(from)
            .split(b'\n')
            .map_while(std::result::Result::ok)
        {
            let line = plain(&String::from_utf8_lossy(&bytes));
            if line.trim().is_empty() {
                continue;
            }
            let mut lines = lines.lock().unwrap();
            if lines.len() == KEPT_LINES {
                lines.pop_front();
            }
            lines.push_back(line);
        }
    });
}

fn plain(line: &str) -> String {
    let mut out = String::new();
    let mut chars = line.trim_end().chars();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' {
            chars.by_ref().find(char::is_ascii_alphabetic);
        } else {
            out.push(c);
        }
    }
    out
}

fn agreed(window: &WebviewWindow, access: &Access, folder: &Path, line: &str) -> bool {
    if access.may_run(folder, line) {
        return true;
    }
    let tested = cfg!(debug_assertions) && std::env::var_os("GS2D_TEST_PICK").is_some();
    let agreed = tested
        || window
            .dialog()
            .message(format!(
                "Run \"{line}\" in {}?\n\nThis runs the game's own code on this computer. Only do it for a game you trust. The studio asks once per game.",
                folder.display()
            ))
            .title("Start the dev server")
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancelCustom("Run".into(), "Cancel".into()))
            .parent(window)
            .blocking_show();
    if agreed {
        access.allow_run(folder, line);
    }
    agreed
}

#[tauri::command(async)]
pub fn server_status(
    access: State<Access>,
    servers: State<Servers>,
    path: String,
) -> Result<Status> {
    let folder = access.check(&path)?;
    let servers = servers.0.lock().unwrap();
    let server = servers.get(&folder);
    Ok(Status {
        command: script(&folder).map(|(manager, script)| format!("{manager} run {script}")),
        running: server.is_some_and(|s| s.process.is_some()),
        lines: server
            .map(|s| s.lines.lock().unwrap().iter().cloned().collect())
            .unwrap_or_default(),
    })
}

/// Starts it; `false` when the user doesn't want it to run.
#[tauri::command(async)]
pub fn server_start(
    app: AppHandle,
    window: WebviewWindow,
    access: State<Access>,
    servers: State<Servers>,
    path: String,
) -> Result<bool> {
    let folder = access.check(&path)?;
    let (manager, script) = script(&folder).ok_or_else(|| {
        FileError::new(
            "NotFoundError",
            "The game's package.json has no \"dev\" or \"start\" script.",
        )
    })?;
    let line = format!("{manager} run {script}");
    if !agreed(&window, &access, &folder, &line) {
        return Ok(false);
    }
    let mut servers = servers.0.lock().unwrap();
    if servers.get(&folder).is_some_and(|s| s.process.is_some()) {
        return Ok(true);
    }
    let mut child = start(&folder, &line).map_err(|e| FileError::from_io(&e, &folder))?;
    let process = match Process::of(&child) {
        Ok(process) => process,
        Err(error) => {
            let _ = child.kill();
            return Err(FileError::from_io(&error, &folder));
        }
    };
    let lines = Arc::default();
    if let Some(out) = child.stdout.take() {
        keep_lines(&lines, out);
    }
    if let Some(err) = child.stderr.take() {
        keep_lines(&lines, err);
    }
    let run = servers.get(&folder).map_or(0, |s| s.run + 1);
    servers.insert(
        folder.clone(),
        Server {
            run,
            process: Some(process),
            lines,
        },
    );
    drop(servers);
    tell_all(&app, "gs2d:server", &());

    std::thread::spawn(move || {
        let _ = child.wait();
        if let Some(server) = app.state::<Servers>().0.lock().unwrap().get_mut(&folder) {
            if server.run == run {
                server.process = None;
            }
        }
        tell_all(&app, "gs2d:server", &());
    });
    Ok(true)
}

#[tauri::command(async)]
pub fn server_stop(access: State<Access>, servers: State<Servers>, path: String) -> Result<()> {
    let folder = access.check(&path)?;
    if let Some(server) = servers.0.lock().unwrap().get_mut(&folder) {
        server.process = None; // stops it; its thread tells the pages
    }
    Ok(())
}

/// The game's session ends.
pub fn stop(app: &AppHandle, folder: &Path) {
    if let Some(server) = app.state::<Servers>().0.lock().unwrap().get_mut(folder) {
        server.process = None;
    }
}

/// The studio ends: so do the servers it started.
pub fn stop_all(app: &AppHandle) {
    app.state::<Servers>().0.lock().unwrap().clear();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_script_comes_from_the_games_package() {
        let dir = tempfile::tempdir().unwrap();
        let with = |text: &str| {
            std::fs::write(dir.path().join("package.json"), text).unwrap();
            script(dir.path())
        };
        assert_eq!(script(dir.path()), None);
        assert_eq!(with(r#"{"scripts":{"build":"x"}}"#), None);
        assert_eq!(with(r#"{"scripts":{"start":"x"}}"#), Some(("npm", "start")));
        let both = r#"{"scripts":{"start":"x","dev":"y"},"packageManager":"bun@1.4.5"}"#;
        assert_eq!(with(both), Some(("bun", "dev")));
        // Only known package managers, never what the file says.
        let odd = r#"{"scripts":{"dev":"y"},"packageManager":"calc & del@1"}"#;
        assert_eq!(with(odd), Some(("npm", "dev")));
        std::fs::write(dir.path().join("pnpm-lock.yaml"), "").unwrap();
        assert_eq!(with(odd), Some(("pnpm", "dev")));
    }

    #[test]
    fn colour_codes_are_taken_out() {
        assert_eq!(plain("\u{1b}[32mready\u{1b}[0m in 1 s\r"), "ready in 1 s");
    }
}
