//! The studio's windows. The hub and the tools are pages that link to each
//! other; here a link to another tool opens that tool's window instead of
//! replacing the page, so the pages need no code of their own for it.

use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;

use crate::programs::noted;
use crate::session;
use crate::target::{asks_to_open, site_path, Target, HUB, WORK_TOOLS};

/// How long a window may take to put its unsaved work away when it closes.
const CLOSE_TIMEOUT: Duration = Duration::from_secs(5);
/// Tools need this much room.
const SMALLEST: tauri::LogicalSize<f64> = tauri::LogicalSize::new(800.0, 560.0);

#[derive(Default)]
pub struct Windows {
    /// What every open window shows, by label.
    open: Mutex<HashMap<String, Target>>,
    /// Windows that are putting their work away before they close.
    closing: Mutex<HashSet<String>>,
    /// Windows asked to put their work away before the whole app closes.
    keeping: Mutex<HashSet<String>>,
    /// The address of the game a window shows in its preview pane, by label.
    previews: Mutex<HashMap<String, Url>>,
    /// Windows that are small for a while, and how they were before.
    small: Mutex<HashMap<String, Before>>,
}

/// How a window was before it was made small.
struct Before {
    size: tauri::PhysicalSize<u32>,
    at: tauri::PhysicalPosition<i32>,
    maximized: bool,
}

impl Windows {
    pub fn target(&self, label: &str) -> Option<Target> {
        self.open.lock().unwrap().get(label).cloned()
    }

    /// Every open window and what it shows, in a steady order.
    pub fn all(&self) -> Vec<(String, Target)> {
        let open = self.open.lock().unwrap();
        let mut all: Vec<_> = open.iter().map(|(l, t)| (l.clone(), t.clone())).collect();
        all.sort_by(|a, b| a.0.cmp(&b.0));
        all
    }

    /// The windows of the tools a game has open: their labels and tools.
    pub fn tools_of(&self, game: &str) -> Vec<(String, &'static str)> {
        let open = self.open.lock().unwrap();
        open.iter()
            .filter(|(_, t)| t.game.as_deref() == Some(game) && WORK_TOOLS.contains(&t.tool))
            .map(|(label, t)| (label.clone(), t.tool))
            .collect()
    }

    /// A studio window: the start window, or else a game's.
    pub fn any_hub(&self) -> Option<String> {
        let open = self.open.lock().unwrap();
        open.iter()
            .filter(|(_, t)| t.tool == HUB)
            .min_by_key(|(label, t)| (t.game.is_some(), label.to_string()))
            .map(|(label, _)| label.clone())
    }
}

/// What to do about an address a window is asked for.
#[derive(Debug, PartialEq)]
enum Route {
    /// The same window goes there.
    Stay,
    /// This window has it already.
    Show(String),
    /// A new window with this label.
    Open(String),
}

/// `from` is the window that asks; `None` always gets the address a window of its own.
fn route(open: &mut HashMap<String, Target>, from: Option<&str>, target: Target) -> Route {
    if let Some(label) = open
        .iter()
        .find(|(_, t)| **t == target)
        .map(|(label, _)| label.clone())
    {
        return if from == Some(label.as_str()) {
            Route::Stay
        } else {
            Route::Show(label)
        };
    }
    // The same tool for another game (joining one): the window moves on with its page.
    if let Some(current) = from.and_then(|label| open.get_mut(label)) {
        // Only the start window turns into a game's; a game's window stays that.
        if current.tool == target.tool && (target.tool != HUB || current.game.is_none()) {
            *current = target;
            return Route::Stay;
        }
    }
    let base = target.label();
    let mut label = base.clone();
    let mut n = 2;
    while open.contains_key(&label) {
        label = format!("{base}-{n}");
        n += 1;
    }
    open.insert(label.clone(), target);
    Route::Open(label)
}

/// Whether an address is the previewed game's: any page of its dev server.
fn is_previewed(preview: Option<&Url>, url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https") && preview.is_some_and(|p| p.origin() == url.origin())
}

/// A window's page is about to show its game in a frame.
#[tauri::command]
pub fn preview_game(window: WebviewWindow, url: Url) {
    let windows = window.state::<Windows>();
    let mut previews = windows.previews.lock().unwrap();
    previews.insert(window.label().to_string(), url);
}

fn is_site(app: &AppHandle, url: &Url) -> bool {
    let dev = app.config().build.dev_url.as_ref();
    url.scheme() == "tauri"
        || url.host_str() == Some("tauri.localhost")
        || (cfg!(dev) && dev.is_some_and(|dev| dev.origin() == url.origin()))
}

/// Whether the window `from` may go to `url` itself; other addresses get
/// their own window, or the browser when they aren't the studio's.
fn follow(app: &AppHandle, from: Option<&str>, url: &Url) -> bool {
    if !is_site(app, url) {
        // Only WebView2 leaves frames out of what it asks about. The pane's frame can't
        // lead the window itself elsewhere, and the hub links to the game in a new window.
        if cfg!(not(windows)) {
            let windows = app.state::<Windows>();
            let previews = windows.previews.lock().unwrap();
            if is_previewed(from.and_then(|label| previews.get(label)), url) {
                return true;
            }
        }
        if matches!(url.scheme(), "http" | "https") {
            if noted(url.as_str().as_ref(), None) {
                return false;
            }
            if let Err(error) = app.opener().open_url(url.as_str(), None::<&str>) {
                eprintln!("could not open {url}: {error}");
            }
            return false;
        }
        // Empty pages and the pages' own blobs; nothing that starts a program.
        return matches!(url.scheme(), "about" | "blob");
    }
    let windows = app.state::<Windows>();
    let mut url = url.clone();
    if Target::of(&url) == Target::hub() {
        match from.and_then(|label| windows.target(label)) {
            // A tool's way home is its game's window.
            Some(Target {
                tool,
                game: Some(game),
            }) if tool != HUB => {
                url.query_pairs_mut().append_pair("game", &game);
            }
            // The manual's is whichever is open.
            Some(Target { tool: "docs", .. }) => {
                if let Some(label) = windows.any_hub() {
                    focus(app, &label);
                    return false;
                }
            }
            _ => {}
        }
    }
    let route = route(&mut windows.open.lock().unwrap(), from, Target::of(&url));
    if route == Route::Stay {
        return true;
    }
    // Not here: making a window while another one handles an event blocks both on Windows.
    let app = app.clone();
    std::thread::spawn(move || match route {
        Route::Show(label) => show(&app, &label, &url),
        Route::Open(label) => open(&app, &label, &url),
        Route::Stay => {}
    });
    false
}

/// The tests' studio works beside the screen and never takes the keyboard, so
/// that whoever uses the computer meanwhile isn't disturbed, nor the tests.
pub fn is_quiet() -> bool {
    cfg!(debug_assertions) && std::env::var_os("GS2D_TEST_QUIET").is_some()
}

/// Brings a window to the front.
pub fn front(window: &WebviewWindow) {
    if is_quiet() {
        let _ = window.eval("window.gs2dFronted = true"); // for the tests to see
        return;
    }
    let _ = window.unminimize();
    let _ = window.set_focus();
}

fn focus(app: &AppHandle, label: &str) {
    if let Some(window) = app.get_webview_window(label) {
        front(&window);
    }
}

/// Opens a window for the address unless one is open; says whether it did.
pub fn open_unless_there(app: &AppHandle, url: &Url) -> bool {
    let route = route(
        &mut app.state::<Windows>().open.lock().unwrap(),
        None,
        Target::of(url),
    );
    let Route::Open(label) = route else {
        return false;
    };
    open(app, &label, url);
    true
}

fn show(app: &AppHandle, label: &str, url: &Url) {
    focus(app, label);
    let Some(window) = app.get_webview_window(label) else {
        return;
    };
    if asks_to_open(url) {
        // Its unsaved work first: the page sets it aside once it is back.
        let address = format!("{:?}", url.as_str());
        let _ = window.eval(format!(
            "(async () => {{ await window.gs2dKeepWork?.(); location.assign({address}); }})()"
        ));
    }
}

/// Shows an address of the site in the window it belongs to, whoever asks.
pub fn open_site(app: &AppHandle, url: &Url) {
    if !is_site(app, url) {
        return;
    }
    let route = route(
        &mut app.state::<Windows>().open.lock().unwrap(),
        None,
        Target::of(url),
    );
    match route {
        Route::Show(label) => show(app, &label, url),
        Route::Open(label) => open(app, &label, url),
        Route::Stay => {}
    }
}

/// What the labels of the windows that open files start with.
pub const OPENER: &str = "opener-";

/// The window of the page that finds the tools of files (see `launch`): never shown.
pub fn build_opener(app: &AppHandle, label: &str) -> tauri::Result<WebviewWindow> {
    WebviewWindowBuilder::new(app, label, WebviewUrl::App("open.html".into()))
        .title("Game Studio 2D")
        .visible(false)
        .focused(false)
        .skip_taskbar(true)
        .on_navigation(|url| url.path() == "/open.html")
        .build()
}

fn open(app: &AppHandle, label: &str, url: &Url) {
    if let Err(error) = build(app, label, &site_path(url)) {
        eprintln!("could not open the window {label}: {error}");
        app.state::<Windows>().open.lock().unwrap().remove(label);
    }
}

fn build(app: &AppHandle, label: &str, path: &str) -> tauri::Result<WebviewWindow> {
    let (navigate, from) = (app.clone(), label.to_string());
    let new_window = app.clone();
    let builder = WebviewWindowBuilder::new(app, label, WebviewUrl::App(path.into()))
        .title("Game Studio 2D")
        .inner_size(1400.0, 900.0)
        .min_inner_size(SMALLEST.width, SMALLEST.height)
        // The pages take dropped files themselves.
        .disable_drag_drop_handler()
        .on_document_title_changed(|window, title| {
            let _ = window.set_title(&title);
        })
        .on_navigation(move |url| follow(&navigate, Some(&from), url))
        .on_new_window(move |url, _| {
            follow(&new_window, None, &url);
            NewWindowResponse::Deny
        });
    // WebView2 has its own; elsewhere a download only starts when it is handled.
    #[cfg(not(windows))]
    let builder = builder.on_download(|_, _| true);
    if !is_quiet() {
        return builder.build();
    }
    // A window can't be made beside every screen, only moved there.
    let window = builder
        .visible(false)
        .focused(false)
        .focusable(false)
        .skip_taskbar(true)
        .build()?;
    window.set_position(tauri::PhysicalPosition::new(-20_000, -20_000))?;
    window.show()?;
    Ok(window)
}

/// Gives a window's page an event, as a `CustomEvent` on `window`.
pub fn tell(app: &AppHandle, label: &str, event: &str, detail: &impl Serialize) {
    let Some(window) = app.get_webview_window(label) else {
        return;
    };
    if let Ok(detail) = serde_json::to_string(detail) {
        let _ = window.eval(format!(
            "window.dispatchEvent(new CustomEvent('{event}', {{ detail: {detail} }}))"
        ));
    }
}

pub fn tell_all(app: &AppHandle, event: &str, detail: &impl Serialize) {
    for label in app.webview_windows().keys() {
        tell(app, label, event, detail);
    }
}

/// Opens the start window, or brings it to the front.
pub fn open_start(app: &AppHandle) -> tauri::Result<()> {
    let route = route(
        &mut app.state::<Windows>().open.lock().unwrap(),
        None,
        Target::hub(),
    );
    match route {
        Route::Show(label) => focus(app, &label),
        Route::Open(label) => {
            if let Err(error) = build(app, &label, "") {
                app.state::<Windows>().open.lock().unwrap().remove(&label);
                return Err(error);
            }
        }
        Route::Stay => {}
    }
    Ok(())
}

/// A window was asked to close: `true` when it may, `false` while its page
/// puts unsaved work away (then `close_window` closes it).
pub fn may_close(app: &AppHandle, label: &str) -> bool {
    let Some(window) = app.get_webview_window(label) else {
        return true;
    };
    if !app
        .state::<Windows>()
        .closing
        .lock()
        .unwrap()
        .insert(label.to_string())
    {
        return false; // already on its way
    }
    if let Some(Target {
        tool: HUB,
        game: Some(game),
    }) = app.state::<Windows>().target(label)
    {
        session::end(app, &game);
    }
    let asked = window.eval(
        "Promise.resolve(window.gs2dKeepWork?.()).finally(() => \
         window.__TAURI_INTERNALS__.invoke('close_window'))",
    );
    if asked.is_err() {
        return true;
    }
    // A page that hangs doesn't keep its window open.
    std::thread::spawn(move || {
        std::thread::sleep(CLOSE_TIMEOUT);
        let _ = window.destroy();
    });
    false
}

/// Puts the unsaved work of every window away and waits until it is, but no
/// longer than for a window that closes.
pub fn keep_work(app: &AppHandle) {
    let windows = app.state::<Windows>();
    for (label, window) in app.webview_windows() {
        windows.keeping.lock().unwrap().insert(label.clone());
        let asked = window.eval(
            "Promise.resolve(window.gs2dKeepWork?.()).finally(() => \
             window.__TAURI_INTERNALS__.invoke('work_kept'))",
        );
        if asked.is_err() {
            windows.keeping.lock().unwrap().remove(&label);
        }
    }
    let until = Instant::now() + CLOSE_TIMEOUT;
    while !windows.keeping.lock().unwrap().is_empty() && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(20));
    }
    windows.keeping.lock().unwrap().clear();
}

#[tauri::command]
pub fn work_kept(window: WebviewWindow) {
    let windows = window.state::<Windows>();
    windows.keeping.lock().unwrap().remove(window.label());
}

pub fn closed(app: &AppHandle, label: &str) {
    let windows = app.state::<Windows>();
    let target = windows.open.lock().unwrap().remove(label);
    windows.closing.lock().unwrap().remove(label);
    windows.previews.lock().unwrap().remove(label);
    windows.keeping.lock().unwrap().remove(label);
    session::closed(app, label, target);
}

/// Makes the window small and keeps it above all others, to record another program from it.
#[tauri::command]
pub fn shrink_window(window: WebviewWindow, width: f64, height: f64) -> tauri::Result<()> {
    let windows = window.state::<Windows>();
    let mut small = windows.small.lock().unwrap();
    if !small.contains_key(window.label()) {
        let maximized = window.is_maximized()?;
        if maximized {
            window.unmaximize()?;
        }
        let before = Before {
            size: window.inner_size()?,
            at: window.outer_position()?,
            maximized,
        };
        small.insert(window.label().to_string(), before);
    }
    window.set_min_size(None::<tauri::LogicalSize<f64>>)?;
    window.set_size(tauri::LogicalSize::new(width, height))?;
    window.set_always_on_top(true)
}

/// Makes a small window what it was.
#[tauri::command]
pub fn grow_window(window: WebviewWindow) -> tauri::Result<()> {
    grow(window.app_handle(), window.label())
}

pub fn grow(app: &AppHandle, label: &str) -> tauri::Result<()> {
    let before = app.state::<Windows>().small.lock().unwrap().remove(label);
    let (Some(before), Some(window)) = (before, app.get_webview_window(label)) else {
        return Ok(());
    };
    window.set_always_on_top(false)?;
    window.set_min_size(Some(SMALLEST))?;
    window.set_size(before.size)?;
    window.set_position(before.at)?;
    if before.maximized {
        window.maximize()?;
    }
    Ok(())
}

#[tauri::command]
pub fn close_window(window: WebviewWindow) {
    let _ = window.destroy();
}

/// The window's ✕, for the tests, which can't click a title bar.
#[cfg(debug_assertions)]
#[tauri::command]
pub fn ask_to_close(window: WebviewWindow) {
    let _ = window.close();
}

#[cfg(test)]
mod tests {
    use super::*;

    fn target(tool: &'static str, game: Option<&str>) -> Target {
        Target {
            tool,
            game: game.map(Into::into),
        }
    }

    #[test]
    fn only_the_games_own_server_is_previewed() {
        let url = |text: &str| Url::parse(text).unwrap();
        let game = url("http://localhost:3000/play/");
        assert!(is_previewed(Some(&game), &url("http://localhost:3000/")));
        assert!(!is_previewed(Some(&game), &url("http://localhost:3001/")));
        assert!(!is_previewed(Some(&game), &url("https://example.com/")));
        assert!(!is_previewed(Some(&game), &url("file:///C:/a.exe")));
        assert!(!is_previewed(None, &game));
    }

    #[test]
    fn a_tool_has_one_window_per_game() {
        let mut open = HashMap::from([("hub".to_string(), Target::hub())]);
        let hub = Some("hub");
        assert_eq!(route(&mut open, hub, Target::hub()), Route::Stay);
        assert_eq!(
            route(&mut open, hub, target("pixel", None)),
            Route::Open("pixel".into())
        );
        assert_eq!(
            route(&mut open, hub, target("pixel", None)),
            Route::Show("pixel".into())
        );
        assert_eq!(
            route(&mut open, hub, target("pixel", Some("a"))),
            Route::Open("pixel-a".into())
        );
        assert_eq!(
            route(&mut open, Some("pixel"), Target::hub()),
            Route::Show("hub".into())
        );
    }

    #[test]
    fn the_start_window_becomes_a_games_and_the_next_game_gets_its_own() {
        let mut open = HashMap::from([("hub".to_string(), Target::hub())]);
        let hub = Some("hub");
        assert_eq!(route(&mut open, hub, target(HUB, Some("a"))), Route::Stay);
        assert_eq!(open["hub"], target(HUB, Some("a")));
        let next = Route::Open("hub-b".into());
        assert_eq!(route(&mut open, hub, target(HUB, Some("b"))), next);
        let start = Route::Open("hub-2".into());
        assert_eq!(route(&mut open, None, Target::hub()), start);
    }

    #[test]
    fn a_window_that_joins_a_game_keeps_its_page() {
        let mut open = HashMap::from([("pixel".to_string(), target("pixel", None))]);
        assert_eq!(
            route(&mut open, Some("pixel"), target("pixel", Some("a"))),
            Route::Stay
        );
        // The hub finds it under its game, and its old label isn't used twice.
        assert_eq!(
            route(&mut open, None, target("pixel", Some("a"))),
            Route::Show("pixel".into())
        );
        assert_eq!(
            route(&mut open, None, target("pixel", None)),
            Route::Open("pixel-2".into())
        );
        // Joining a game whose window is open goes to that window.
        let joined = route(&mut open, Some("pixel-2"), target("pixel", Some("a")));
        assert_eq!(joined, Route::Show("pixel".into()));
    }
}
