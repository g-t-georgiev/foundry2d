//! Game sessions on the desktop (roadmap 13.3): a studio window for each
//! game, whose tools close with it and come back with it. What was open is
//! kept in the game's hidden `.gs2d/session.json`.

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State, Url, WebviewWindow};

use crate::access::{Access, FileError, Result};
use crate::files::write_whole;
use crate::server;
use crate::target::{Target, HUB, WORK_TOOLS};
use crate::windows::{self, Windows};

/// The studio's own folder in a game.
pub const STUDIO_FOLDER: &str = ".gs2d";

/// The saved work a tool has open: a recent file, or a project of the library.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Work {
    Recent(String),
    Project(String),
}

#[derive(Debug, PartialEq, Serialize, Deserialize)]
struct OpenTool {
    tool: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    work: Option<Work>,
}

#[derive(Debug, Default, PartialEq, Serialize, Deserialize)]
struct Saved {
    version: u32,
    tools: Vec<OpenTool>,
}

#[derive(Default)]
pub struct Sessions {
    /// The folder of every game whose studio window is open, by the game's id.
    folders: Mutex<HashMap<String, PathBuf>>,
    /// What the tools said they have open, by window.
    work: Mutex<HashMap<String, Work>>,
}

impl Sessions {
    /// The folder of every game whose studio window is open, by the game's id.
    pub fn folders(&self) -> HashMap<String, PathBuf> {
        self.folders.lock().unwrap().clone()
    }
}

fn read(folder: &Path) -> Saved {
    fs::read(folder.join(STUDIO_FOLDER).join("session.json"))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Saved>(&bytes).ok())
        .filter(|saved| saved.version == 1)
        .unwrap_or_default()
}

fn write(folder: &Path, saved: &Saved) -> std::io::Result<()> {
    let studio = folder.join(STUDIO_FOLDER);
    let file = studio.join("session.json");
    // Nothing is made in a game that was only looked at.
    if saved.tools.is_empty() && !file.exists() {
        return Ok(());
    }
    fs::create_dir_all(&studio)?;
    let ignore = studio.join(".gitignore");
    if !ignore.exists() {
        fs::write(&ignore, "*\n")?;
    }
    write_whole(&file, &serde_json::to_vec_pretty(saved)?)
}

/// Keeps which tools a game has open, while its studio window is.
pub fn save(app: &AppHandle, game: &str) {
    let sessions = app.state::<Sessions>();
    let Some(folder) = sessions.folders.lock().unwrap().get(game).cloned() else {
        return;
    };
    let tools = app.state::<Windows>().tools_of(game);
    let work = sessions.work.lock().unwrap();
    let mut tools: Vec<OpenTool> = tools
        .into_iter()
        .map(|(label, tool)| OpenTool {
            tool: tool.into(),
            work: work.get(&label).cloned(),
        })
        .collect();
    tools.sort_by(|a, b| a.tool.cmp(&b.tool));
    if let Err(error) = write(&folder, &Saved { version: 1, tools }) {
        eprintln!("could not keep the session of {game}: {error}");
    }
}

/// The address that opens a tool with its work, for a game.
fn address(tool: &str, work: Option<&Work>, game: &str) -> Option<Url> {
    let mut url = Url::parse("http://tauri.localhost/")
        .ok()?
        .join(&format!("{tool}/"))
        .ok()?;
    match work {
        Some(Work::Recent(id)) => drop(url.query_pairs_mut().append_pair("recent", id)),
        Some(Work::Project(id)) => drop(url.query_pairs_mut().append_pair("project", id)),
        None => {}
    }
    url.query_pairs_mut().append_pair("game", game);
    Some(url)
}

/// A game's studio window shows its folder: the first time, its tools open
/// as they were.
#[tauri::command(async)]
pub fn game_opened(
    app: AppHandle,
    window: WebviewWindow,
    access: State<Access>,
    sessions: State<Sessions>,
    path: String,
) -> Result<()> {
    let folder = access.check(&path)?;
    let target = app.state::<Windows>().target(window.label());
    let Some(Target {
        tool: HUB,
        game: Some(game),
    }) = target
    else {
        return Err(FileError::new(
            "NotAllowedError",
            "Only a game's studio window has a session.",
        ));
    };
    if sessions
        .folders
        .lock()
        .unwrap()
        .insert(game.clone(), folder.clone())
        .is_some()
    {
        return Ok(());
    }
    let mut opened = false;
    for OpenTool { tool, work } in read(&folder).tools {
        if !WORK_TOOLS.contains(&tool.as_str()) {
            continue;
        }
        if let Some(url) = address(&tool, work.as_ref(), &game) {
            opened |= windows::open_unless_there(&app, &url);
        }
    }
    if opened {
        let _ = window.set_focus();
    }
    // Tools opened for the game before its window was.
    save(&app, &game);
    Ok(())
}

/// A tool says which saved work it has open (none: new or unsaved work).
#[tauri::command(async)]
pub fn tool_opened(
    app: AppHandle,
    window: WebviewWindow,
    sessions: State<Sessions>,
    work: Option<Work>,
) {
    {
        let mut kept = sessions.work.lock().unwrap();
        match work {
            Some(work) => kept.insert(window.label().into(), work),
            None => kept.remove(window.label()),
        };
    }
    if let Some(game) = app
        .state::<Windows>()
        .target(window.label())
        .and_then(|t| t.game)
    {
        save(&app, &game);
    }
}

/// The game's studio window closes: its tools and its dev server go with it.
pub fn end(app: &AppHandle, game: &str) {
    save(app, game);
    let folder = app.state::<Sessions>().folders.lock().unwrap().remove(game);
    if let Some(folder) = folder {
        server::stop(app, &folder);
    }
    for (label, _) in app.state::<Windows>().tools_of(game) {
        if let Some(window) = app.get_webview_window(&label) {
            let _ = window.close(); // puts its unsaved work away first
        }
    }
}

/// Closes the asking window's game and goes back to the start window.
#[tauri::command(async)]
pub fn close_game(app: AppHandle, window: WebviewWindow) -> Result<()> {
    // First, or closing the last window would end the studio.
    windows::open_start(&app).map_err(|e| FileError::new("InvalidStateError", e.to_string()))?;
    let _ = window.close();
    Ok(())
}

/// A window is gone.
pub fn closed(app: &AppHandle, label: &str, target: Option<Target>) {
    app.state::<Sessions>().work.lock().unwrap().remove(label);
    if let Some(Target {
        tool,
        game: Some(game),
    }) = target
    {
        if tool != HUB {
            save(app, &game);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_game_that_was_only_looked_at_gets_no_folder() {
        let dir = tempfile::tempdir().unwrap();
        write(
            dir.path(),
            &Saved {
                version: 1,
                tools: vec![],
            },
        )
        .unwrap();
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 0);

        let saved = Saved {
            version: 1,
            tools: vec![
                OpenTool {
                    tool: "packer".into(),
                    work: None,
                },
                OpenTool {
                    tool: "pixel".into(),
                    work: Some(Work::Recent("a:b c".into())),
                },
            ],
        };
        write(dir.path(), &saved).unwrap();
        assert_eq!(read(dir.path()), saved);
        let studio = dir.path().join(STUDIO_FOLDER);
        assert_eq!(
            fs::read_to_string(studio.join(".gitignore")).unwrap(),
            "*\n"
        );
        // Every tool closed: kept too.
        write(
            dir.path(),
            &Saved {
                version: 1,
                tools: vec![],
            },
        )
        .unwrap();
        assert!(read(dir.path()).tools.is_empty());
        fs::write(studio.join("session.json"), "not json").unwrap();
        assert_eq!(read(dir.path()), Saved::default());
    }

    #[test]
    fn a_tool_opens_with_its_work() {
        let url = address("pixel", Some(&Work::Recent("pixel:a&b".into())), "my game").unwrap();
        assert_eq!(url.query(), Some("recent=pixel%3Aa%26b&game=my+game"));
        assert_eq!(
            address("packer", None, "x").unwrap().query(),
            Some("game=x")
        );
    }
}
