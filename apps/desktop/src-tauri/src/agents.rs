//! AI agents in the running studio (roadmap 15.2). While the user allows it,
//! the studio listens on this computer only, for requests that carry a
//! secret kept in the studio's own folder: a web page can't read it, so it
//! can't get in. Each request is one line of JSON, and so is its answer.
//! What a window does for agents is up to its page (`window.gs2dAgent`).

use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::webview::PlatformWebview;
use tauri::{AppHandle, Manager, State, WebviewWindow};

use crate::access::{FileError, Result};
use crate::session::Sessions;
use crate::target::HUB;
use crate::windows::Windows;

/// A request's whole line at most.
const MOST: u64 = 32 << 20;
/// How long a request may take to arrive.
const ARRIVES: Duration = Duration::from_secs(10);
/// How long a window may take to answer; the user may be asked something first.
const ANSWERS: Duration = Duration::from_secs(60);
const LOOKS: Duration = Duration::from_secs(10);

/// What the agents' side reads to get in: `agents-door.json`.
#[derive(Serialize)]
struct Door<'a> {
    version: u32,
    port: u16,
    secret: &'a str,
}

struct Open {
    port: u16,
    closed: Arc<AtomicBool>,
}

pub struct Agents {
    folder: PathBuf,
    open: Mutex<Option<Open>>,
    /// Requests that wait for their window's answer, with the window's label.
    waiting: Mutex<HashMap<u64, (String, mpsc::Sender<Value>)>>,
    next: AtomicU64,
}

#[derive(Deserialize)]
struct Request {
    secret: String,
    action: String,
    window: Option<String>,
    #[serde(default)]
    args: Value,
}

fn new_secret() -> std::io::Result<String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|e| std::io::Error::other(e.to_string()))?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

/// Only the user of this computer who runs the studio reads it.
fn write_private(path: &PathBuf, text: &[u8]) -> std::io::Result<()> {
    let _ = fs::remove_file(path);
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    options.open(path)?.write_all(text)
}

impl Agents {
    pub fn new(folder: PathBuf) -> Self {
        Agents {
            folder,
            open: Mutex::default(),
            waiting: Mutex::default(),
            next: AtomicU64::default(),
        }
    }

    fn door(&self) -> PathBuf {
        self.folder.join("agents-door.json")
    }

    /// The user's choice: a file that is there or not.
    fn allowed(&self) -> PathBuf {
        self.folder.join("agents-allowed")
    }

    fn close(&self) {
        let Some(open) = self.open.lock().unwrap().take() else {
            return;
        };
        let _ = fs::remove_file(self.door());
        open.closed.store(true, Ordering::Relaxed);
        // Wakes the listener, which then sees that it is over.
        let _ = TcpStream::connect((Ipv4Addr::LOCALHOST, open.port));
    }
}

fn listen(app: &AppHandle) -> std::io::Result<()> {
    let agents = app.state::<Agents>();
    let mut open = agents.open.lock().unwrap();
    if open.is_some() {
        return Ok(());
    }
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
    let port = listener.local_addr()?.port();
    let secret = new_secret()?;
    fs::create_dir_all(&agents.folder)?;
    let door = Door {
        version: 1,
        port,
        secret: &secret,
    };
    write_private(&agents.door(), &serde_json::to_vec(&door)?)?;
    let closed = Arc::new(AtomicBool::new(false));
    *open = Some(Open {
        port,
        closed: closed.clone(),
    });
    let app = app.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            if closed.load(Ordering::Relaxed) {
                break;
            }
            let Ok(stream) = stream else { continue };
            let (app, secret, closed) = (app.clone(), secret.clone(), closed.clone());
            std::thread::spawn(move || {
                let _ = serve(&app, stream, &secret, &closed);
            });
        }
    });
    Ok(())
}

/// The request in a line, when it carries the secret.
fn admitted(line: &str, secret: &str) -> Option<Request> {
    serde_json::from_str::<Request>(line)
        .ok()
        .filter(|r| r.secret == secret)
}

fn serve(
    app: &AppHandle,
    mut stream: TcpStream,
    secret: &str,
    closed: &AtomicBool,
) -> std::io::Result<()> {
    stream.set_read_timeout(Some(ARRIVES))?;
    let mut line = String::new();
    BufReader::new((&stream).take(MOST)).read_line(&mut line)?;
    let Some(request) = admitted(&line, secret) else {
        return Ok(()); // no answer for strangers
    };
    if closed.load(Ordering::Relaxed) {
        return Ok(());
    }
    let answer = match answer(app, &request) {
        Ok(answer) => json!({ "ok": answer }),
        Err(message) => json!({ "error": message }),
    };
    stream.write_all(answer.to_string().as_bytes())?;
    stream.write_all(b"\n")
}

fn answer(app: &AppHandle, request: &Request) -> std::result::Result<Value, String> {
    if request.action == "windows" {
        return Ok(windows(app));
    }
    let label = request.window.as_deref().unwrap_or_default();
    // Only the windows the studio shows, never the hidden ones that open files.
    let window = app
        .state::<Windows>()
        .target(label)
        .and_then(|_| app.get_webview_window(label))
        .ok_or("That window isn't open.")?;
    if request.action == "look" {
        return look(&window).map(Value::String);
    }
    ask(app, &window, &request.action, &request.args)
}

fn windows(app: &AppHandle) -> Value {
    let folders = app.state::<Sessions>().folders();
    let all = app.state::<Windows>().all();
    Value::Array(
        all.into_iter()
            .map(|(label, target)| {
                let title = app.get_webview_window(&label).and_then(|w| w.title().ok());
                let folder = target.game.as_ref().and_then(|g| folders.get(g));
                json!({
                    "window": label,
                    "tool": target.tool,
                    "game": target.game,
                    "folder": folder,
                    "title": title,
                })
            })
            .collect(),
    )
}

/// Has a window's page do something, and waits for what it says.
fn ask(
    app: &AppHandle,
    window: &WebviewWindow,
    action: &str,
    args: &Value,
) -> std::result::Result<Value, String> {
    let agents = app.state::<Agents>();
    let id = agents.next.fetch_add(1, Ordering::Relaxed);
    let (send, answer) = mpsc::channel();
    let waits = (window.label().to_string(), send);
    agents.waiting.lock().unwrap().insert(id, waits);
    let asked = window.eval(format!(
        "(async () => {{
            let answer;
            try {{
                // A window that just opened may still load its page.
                for (let i = 0; !window.gs2dAgent && i < 100; i++) await new Promise((done) => setTimeout(done, 100));
                if (!window.gs2dAgent) throw new Error('This window has nothing for agents.');
                answer = {{ ok: (await window.gs2dAgent({}, {args})) ?? null }};
            }} catch (error) {{
                answer = {{ error: String(error?.message ?? error) }};
            }}
            window.__TAURI_INTERNALS__.invoke('agent_answer', {{ id: {id}, answer }});
        }})()",
        Value::from(action)
    ));
    let answer =
        asked
            .map_err(|e| e.to_string())
            .and_then(|()| match answer.recv_timeout(ANSWERS) {
                Ok(answer) => Ok(answer),
                Err(_) => Err(
                    "The window didn't answer; the user may have to answer a question in it."
                        .into(),
                ),
            });
    agents.waiting.lock().unwrap().remove(&id);
    let mut answer = answer?;
    match answer.get("error").and_then(Value::as_str) {
        Some(error) => Err(error.into()),
        None => Ok(answer["ok"].take()),
    }
}

type Picture = std::result::Result<Vec<u8>, String>;

/// A picture of a window's page, with the game in it, as a PNG in base64.
fn look(window: &WebviewWindow) -> std::result::Result<String, String> {
    use base64::Engine;

    if window.is_minimized().unwrap_or(false) {
        return Err("The window is minimized; ask the user to bring it back.".into());
    }
    let (send, picture) = mpsc::channel::<Picture>();
    // On the page's own thread, which is where the web views want to be asked.
    window
        .with_webview(move |webview| take_picture(&webview, send))
        .map_err(|e| e.to_string())?;
    let bytes = picture
        .recv_timeout(LOOKS)
        .map_err(|_| "The window couldn't be seen.".to_string())??;
    Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
}

#[cfg(windows)]
fn take_picture(webview: &PlatformWebview, send: mpsc::Sender<Picture>) {
    use webview2_com::CapturePreviewCompletedHandler;
    use webview2_com::Microsoft::Web::WebView2::Win32::COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG;
    use windows::Win32::System::Com::{IStream, STREAM_SEEK_SET};
    use windows::Win32::UI::Shell::SHCreateMemStream;

    fn read(stream: &IStream) -> windows::core::Result<Vec<u8>> {
        let mut bytes = Vec::new();
        let mut part = vec![0u8; 1 << 16];
        unsafe { stream.Seek(0, STREAM_SEEK_SET, None)? };
        loop {
            let mut count = 0u32;
            unsafe {
                stream
                    .Read(
                        part.as_mut_ptr().cast(),
                        part.len() as u32,
                        Some(&mut count),
                    )
                    .ok()?
            };
            if count == 0 {
                return Ok(bytes);
            }
            bytes.extend_from_slice(&part[..count as usize]);
        }
    }

    let failed = send.clone();
    let asked = unsafe {
        SHCreateMemStream(None)
            .ok_or_else(windows::core::Error::from_thread)
            .and_then(|stream| {
                let page = webview.controller().CoreWebView2()?;
                let taken = stream.clone();
                let done = CapturePreviewCompletedHandler::create(Box::new(move |result| {
                    let png = result.and_then(|()| read(&taken));
                    let _ = send.send(png.map_err(|e| e.to_string()));
                    Ok(())
                }));
                page.CapturePreview(
                    COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,
                    &stream,
                    &done,
                )
            })
    };
    if let Err(error) = asked {
        let _ = failed.send(Err(error.to_string()));
    }
}

#[cfg(target_os = "macos")]
fn take_picture(webview: &PlatformWebview, send: mpsc::Sender<Picture>) {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage};
    use objc2_foundation::{NSDictionary, NSError};
    use objc2_web_kit::{WKSnapshotConfiguration, WKWebView};

    fn png(image: &NSImage) -> Option<Vec<u8>> {
        let picture = NSBitmapImageRep::imageRepWithData(&*image.TIFFRepresentation()?)?;
        let data = unsafe {
            picture.representationUsingType_properties(
                NSBitmapImageFileType::PNG,
                &NSDictionary::new(),
            )
        };
        Some(data?.to_vec())
    }

    let done = block2::RcBlock::new(move |image: *mut NSImage, error: *mut NSError| {
        // Both are the system's, for the time of this call; one of them is there.
        let taken = match unsafe { (image.as_ref(), error.as_ref()) } {
            (Some(image), _) => png(image).ok_or("The picture can't be read.".to_string()),
            (None, Some(error)) => Err(error.localizedDescription().to_string()),
            (None, None) => Err("There is no picture.".to_string()),
        };
        let _ = send.send(taken);
    });
    let mtm = MainThreadMarker::new().expect("web views are used on the main thread");
    unsafe {
        let view: &WKWebView = &*webview.inner().cast();
        // The view reaches behind the window's title bar, and the page doesn't:
        // the picture would end in an empty strip as high as that.
        let mut area = view.bounds();
        area.size.height -= view.safeAreaInsets().top;
        let options = WKSnapshotConfiguration::new(mtm);
        options.setRect(area);
        view.takeSnapshotWithConfiguration_completionHandler(Some(&options), &done);
    }
}

#[cfg(target_os = "linux")]
fn take_picture(webview: &PlatformWebview, send: mpsc::Sender<Picture>) {
    use webkit2gtk::{gio::Cancellable, SnapshotOptions, SnapshotRegion, WebViewExt};

    webview.inner().snapshot(
        SnapshotRegion::Visible,
        SnapshotOptions::NONE,
        None::<&Cancellable>,
        move |taken| {
            let png = taken.map_err(|e| e.to_string()).and_then(|picture| {
                let mut bytes = Vec::new();
                picture
                    .write_to_png(&mut bytes)
                    .map_err(|e| e.to_string())?;
                Ok(bytes)
            });
            let _ = send.send(png);
        },
    );
}

/// A window's page answers a request it was given.
#[tauri::command]
pub fn agent_answer(window: WebviewWindow, agents: State<Agents>, id: u64, answer: Value) {
    let mut waiting = agents.waiting.lock().unwrap();
    if waiting.get(&id).is_some_and(|(l, _)| l == window.label()) {
        if let Some((_, send)) = waiting.remove(&id) {
            let _ = send.send(answer);
        }
    }
}

/// Lets agents in when the user chose so before.
pub fn start(app: &AppHandle) {
    if app.state::<Agents>().allowed().exists() {
        if let Err(error) = listen(app) {
            eprintln!("agents can't get in: {error}");
        }
    }
}

pub fn stop(app: &AppHandle) {
    app.state::<Agents>().close();
}

#[tauri::command]
pub fn agents_allowed(agents: State<Agents>) -> bool {
    agents.open.lock().unwrap().is_some()
}

/// The user's choice in the settings.
#[tauri::command(async)]
pub fn allow_agents(app: AppHandle, window: WebviewWindow, allow: bool) -> Result<()> {
    let target = app.state::<Windows>().target(window.label());
    if target.is_none_or(|t| t.tool != HUB) {
        return Err(FileError::new(
            "NotAllowedError",
            "Only the studio's settings let agents in.",
        ));
    }
    let agents = app.state::<Agents>();
    let kept = agents.allowed();
    let done = if allow {
        listen(&app).and_then(|()| fs::write(&kept, ""))
    } else {
        agents.close();
        match fs::remove_file(&kept) {
            Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(error),
            _ => Ok(()),
        }
    };
    done.map_err(|e| FileError::from_io(&e, &kept))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_request_with_the_secret_gets_in() {
        let secret = new_secret().unwrap();
        assert_eq!(secret.len(), 64);
        assert_ne!(secret, new_secret().unwrap());
        let line = |s: &str| format!(r#"{{"secret":"{s}","action":"windows"}}"#);
        assert!(admitted(&line(&secret), &secret).is_some());
        assert!(admitted(&line("x"), &secret).is_none());
        assert!(admitted(&line(""), &secret).is_none());
        // What a web page could send.
        assert!(admitted("POST / HTTP/1.1\r\n", &secret).is_none());
    }

    #[test]
    fn the_door_is_written_anew() {
        let folder = tempfile::tempdir().unwrap();
        let door = Agents::new(folder.path().into()).door();
        write_private(&door, b"a longer first text").unwrap();
        write_private(&door, b"second").unwrap();
        assert_eq!(fs::read(&door).unwrap(), b"second");
    }
}
