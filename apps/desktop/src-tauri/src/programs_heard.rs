//! One program's sound alone (Windows' process loopback): which programs
//! play, and listening to one of them with everything it started.

use std::collections::{BTreeMap, HashMap};
use std::ffi::c_void;
use std::mem::ManuallyDrop;
use std::os::windows::ffi::OsStringExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use windows::core::{implement, Interface, Ref, HSTRING, PCWSTR, PWSTR};
use windows::Win32::Foundation::{CloseHandle, HANDLE, WAIT_OBJECT_0};
use windows::Win32::Media::Audio::{
    eRender, ActivateAudioInterfaceAsync, AudioSessionStateExpired,
    IActivateAudioInterfaceAsyncOperation, IActivateAudioInterfaceCompletionHandler,
    IActivateAudioInterfaceCompletionHandler_Impl, IAudioCaptureClient, IAudioClient,
    IAudioSessionControl2, IAudioSessionManager2, IMMDeviceEnumerator, MMDeviceEnumerator,
    AUDCLNT_BUFFERFLAGS_SILENT, AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM,
    AUDCLNT_STREAMFLAGS_EVENTCALLBACK, AUDCLNT_STREAMFLAGS_LOOPBACK, AUDIOCLIENT_ACTIVATION_PARAMS,
    AUDIOCLIENT_ACTIVATION_PARAMS_0, AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK,
    AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS, DEVICE_STATE_ACTIVE,
    PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE, VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK,
    WAVEFORMATEX,
};
use windows::Win32::Storage::FileSystem::{
    GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW,
};
use windows::Win32::System::Com::StructuredStorage::{
    PROPVARIANT, PROPVARIANT_0, PROPVARIANT_0_0, PROPVARIANT_0_0_0,
};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoUninitialize, BLOB, CLSCTX_ALL, COINIT_MULTITHREADED,
};
use windows::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
};
use windows::Win32::System::Threading::{
    CreateEventW, OpenProcess, QueryFullProcessImageNameW, WaitForSingleObject, PROCESS_NAME_WIN32,
    PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE,
};
use windows::Win32::System::Variant::VT_BLOB;

use crate::recorder::{Program, Take};

type Result<T> = std::result::Result<T, String>;

const RATE: u32 = 48_000;
const CHANNELS: u16 = 2;
/// `WAVE_FORMAT_IEEE_FLOAT`.
const FLOATS: u16 = 3;
/// The web view of apps such as the studio: its sound belongs to the app.
const WEB_VIEW: &str = "msedgewebview2.exe";

fn said(error: windows::core::Error) -> String {
    error.message()
}

/// COM on this thread, until it is dropped.
struct Com;

impl Com {
    fn new() -> Self {
        // Fails only where COM is there already in another way, which does as well.
        let _ = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
        Com
    }
}

impl Drop for Com {
    fn drop(&mut self) {
        unsafe { CoUninitialize() };
    }
}

struct Owned(HANDLE);

impl Drop for Owned {
    fn drop(&mut self) {
        let _ = unsafe { CloseHandle(self.0) };
    }
}

struct Process {
    parent: u32,
    exe: String,
}

fn processes() -> Result<HashMap<u32, Process>> {
    let mut all = HashMap::new();
    unsafe {
        let list = Owned(CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0).map_err(said)?);
        let mut entry = PROCESSENTRY32W {
            dwSize: size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        let mut found = Process32FirstW(list.0, &mut entry);
        while found.is_ok() {
            let end = entry.szExeFile.iter().position(|&c| c == 0).unwrap_or(0);
            let process = Process {
                parent: entry.th32ParentProcessID,
                exe: String::from_utf16_lossy(&entry.szExeFile[..end]).to_lowercase(),
            };
            all.insert(entry.th32ProcessID, process);
            found = Process32NextW(list.0, &mut entry);
        }
    }
    Ok(all)
}

/// The program a process belongs to: a browser plays in one of many
/// processes of its own, a web view in one of its app's.
fn program_of(mut id: u32, all: &HashMap<u32, Process>) -> u32 {
    // Ids are used again, so what is there could go in circles.
    for _ in 0..32 {
        let Some(process) = all.get(&id) else { break };
        let Some(parent) = all.get(&process.parent) else {
            break;
        };
        if process.parent == id || (parent.exe != process.exe && process.exe != WEB_VIEW) {
            break;
        }
        id = process.parent;
    }
    id
}

fn path_of(id: u32) -> Option<PathBuf> {
    unsafe {
        let process = Owned(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, id).ok()?);
        let mut path = [0_u16; 1024];
        let mut length = path.len() as u32;
        let to = PWSTR(path.as_mut_ptr());
        QueryFullProcessImageNameW(process.0, PROCESS_NAME_WIN32, to, &mut length).ok()?;
        Some(std::ffi::OsString::from_wide(&path[..length as usize]).into())
    }
}

/// What the program calls itself, such as "Google Chrome".
fn described(path: &Path) -> Option<String> {
    unsafe {
        let file = HSTRING::from(path);
        let size = GetFileVersionInfoSizeW(&file, None);
        if size == 0 {
            return None;
        }
        let mut data = vec![0_u8; size as usize];
        GetFileVersionInfoW(&file, None, size, data.as_mut_ptr().cast()).ok()?;
        let read = |what: String| {
            let (mut at, mut length) = (std::ptr::null_mut::<c_void>(), 0_u32);
            VerQueryValueW(
                data.as_ptr().cast(),
                &HSTRING::from(what),
                &mut at,
                &mut length,
            )
            .as_bool()
            .then_some((at, length as usize))
            .filter(|(at, length)| !at.is_null() && *length > 0)
        };
        let (language, _) = read("\\VarFileInfo\\Translation".into()).filter(|(_, l)| *l >= 4)?;
        let [language, page] = language.cast::<[u16; 2]>().read_unaligned();
        let (text, length) = read(format!(
            "\\StringFileInfo\\{language:04x}{page:04x}\\FileDescription"
        ))?;
        let text = std::slice::from_raw_parts(text.cast::<u16>(), length);
        let text = String::from_utf16_lossy(text);
        let text = text.trim_end_matches('\0').trim();
        (!text.is_empty()).then(|| text.to_owned())
    }
}

/// The programs that play something, or did since they started, by name.
pub fn programs() -> Result<Vec<Program>> {
    let _com = Com::new();
    let all = processes()?;
    let mut found = BTreeMap::new();
    unsafe {
        let devices: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).map_err(said)?;
        let outputs = devices
            .EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE)
            .map_err(said)?;
        for i in 0..outputs.GetCount().map_err(said)? {
            // An output that is just being taken away has nothing to tell.
            let Ok(sessions) = outputs
                .Item(i)
                .and_then(|output| output.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None))
                .and_then(|manager| manager.GetSessionEnumerator())
            else {
                continue;
            };
            for i in 0..sessions.GetCount().unwrap_or(0) {
                let Ok(session) = sessions
                    .GetSession(i)
                    .and_then(|s| s.cast::<IAudioSessionControl2>())
                else {
                    continue;
                };
                let is_over = session.GetState() == Ok(AudioSessionStateExpired);
                let id = session.GetProcessId().unwrap_or(0);
                if id == 0 || is_over || !all.contains_key(&id) {
                    continue; // 0: Windows' own sounds
                }
                let id = program_of(id, &all);
                found.entry(id).or_insert_with(|| {
                    let path = path_of(id);
                    path.as_deref()
                        .and_then(described)
                        .unwrap_or_else(|| all[&id].exe.trim_end_matches(".exe").to_owned())
                });
            }
        }
    }
    let mut programs: Vec<_> = found
        .into_iter()
        .map(|(id, name)| Program { id, name })
        .collect();
    programs.sort_by_key(|p| p.name.to_lowercase());
    Ok(programs)
}

/// Told when Windows has made ready what was asked for.
#[implement(IActivateAudioInterfaceCompletionHandler)]
struct Ready(Sender<()>);

impl IActivateAudioInterfaceCompletionHandler_Impl for Ready_Impl {
    fn ActivateCompleted(
        &self,
        _: Ref<'_, IActivateAudioInterfaceAsyncOperation>,
    ) -> windows::core::Result<()> {
        let _ = self.0.send(());
        Ok(())
    }
}

/// Windows' own capture of one program and what it started.
fn client_for(program: u32) -> Result<IAudioClient> {
    let mut asked = AUDIOCLIENT_ACTIVATION_PARAMS {
        ActivationType: AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK,
        Anonymous: AUDIOCLIENT_ACTIVATION_PARAMS_0 {
            ProcessLoopbackParams: AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS {
                TargetProcessId: program,
                ProcessLoopbackMode: PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE,
            },
        },
    };
    // Points at `asked`, so it must not free it as it would when dropped.
    let asked = ManuallyDrop::new(PROPVARIANT {
        Anonymous: PROPVARIANT_0 {
            Anonymous: ManuallyDrop::new(PROPVARIANT_0_0 {
                vt: VT_BLOB,
                wReserved1: 0,
                wReserved2: 0,
                wReserved3: 0,
                Anonymous: PROPVARIANT_0_0_0 {
                    blob: BLOB {
                        cbSize: size_of::<AUDIOCLIENT_ACTIVATION_PARAMS>() as u32,
                        pBlobData: (&raw mut asked).cast(),
                    },
                },
            }),
        },
    });
    let (ready, is_ready) = channel();
    let handler: IActivateAudioInterfaceCompletionHandler = Ready(ready).into();
    unsafe {
        let operation = ActivateAudioInterfaceAsync(
            VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK,
            &IAudioClient::IID,
            Some(&raw const *asked),
            &handler,
        )
        .map_err(|_| "One program can only be recorded on Windows 10 (2004) or later.")?;
        is_ready
            .recv_timeout(Duration::from_secs(5))
            .map_err(|_| "Windows didn't answer.")?;
        let (mut outcome, mut client) = (windows::core::HRESULT(0), None);
        operation
            .GetActivateResult(&mut outcome, &mut client)
            .and_then(|()| outcome.ok())
            .map_err(said)?;
        client
            .ok_or("Windows gave nothing to listen with.")?
            .cast()
            .map_err(said)
    }
}

/// Listens to a program until it is dropped.
pub struct Listening {
    stop: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl Drop for Listening {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

pub fn listen(program: u32, started: Instant) -> Result<(Arc<Mutex<Take>>, Listening)> {
    let take = Arc::new(Mutex::new(Take::new(RATE, usize::from(CHANNELS))));
    let stop = Arc::new(AtomicBool::new(false));
    let (heard, stopped) = (take.clone(), stop.clone());
    let (ready, is_ready) = channel();
    let thread = std::thread::spawn(move || {
        let _com = Com::new();
        if let Err(error) = hear(program, started, &heard, &stopped, &ready) {
            // Said before it began, or the recording ends with what there is.
            if ready.send(Err(error)).is_err() {
                heard.lock().unwrap().lost = true;
            }
        }
    });
    let listening = Listening {
        stop,
        thread: Some(thread),
    };
    is_ready.recv().map_err(|e| e.to_string())??;
    Ok((take, listening))
}

fn hear(
    program: u32,
    started: Instant,
    take: &Mutex<Take>,
    stop: &AtomicBool,
    ready: &Sender<Result<()>>,
) -> Result<()> {
    unsafe {
        let running = OpenProcess(PROCESS_SYNCHRONIZE, false, program)
            .map(Owned)
            .ok()
            .filter(|running| WaitForSingleObject(running.0, 0) != WAIT_OBJECT_0)
            .ok_or("This program isn't running any more.")?;
        let client = client_for(program)?;
        let frame = CHANNELS * 4;
        let format = WAVEFORMATEX {
            wFormatTag: FLOATS,
            nChannels: CHANNELS,
            nSamplesPerSec: RATE,
            nAvgBytesPerSec: RATE * u32::from(frame),
            nBlockAlign: frame,
            wBitsPerSample: 32,
            cbSize: 0,
        };
        client
            .Initialize(
                AUDCLNT_SHAREMODE_SHARED,
                AUDCLNT_STREAMFLAGS_LOOPBACK
                    | AUDCLNT_STREAMFLAGS_EVENTCALLBACK
                    | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM,
                200_0000, // 200 ms, in 100 ns
                0,
                &format,
                None,
            )
            .map_err(said)?;
        let more = Owned(CreateEventW(None, false, false, PCWSTR::null()).map_err(said)?);
        client.SetEventHandle(more.0).map_err(said)?;
        let capture: IAudioCaptureClient = client.GetService().map_err(said)?;
        client.Start().map_err(said)?;
        let _ = ready.send(Ok(()));
        while !stop.load(Ordering::Relaxed) {
            // Windows goes on sending silence for a program that ended.
            if WaitForSingleObject(running.0, 0) == WAIT_OBJECT_0 {
                take.lock().unwrap().lost = true;
                break;
            }
            WaitForSingleObject(more.0, 100);
            while capture.GetNextPacketSize().map_err(said)? > 0 {
                let (mut data, mut frames, mut flags) = (std::ptr::null_mut(), 0, 0);
                capture
                    .GetBuffer(&mut data, &mut frames, &mut flags, None, None)
                    .map_err(said)?;
                let count = frames as usize * usize::from(CHANNELS);
                let is_silent = flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 != 0;
                let samples = if is_silent || data.is_null() {
                    vec![0.0; count]
                } else {
                    std::slice::from_raw_parts(data.cast::<f32>(), count).to_vec()
                };
                capture.ReleaseBuffer(frames).map_err(said)?;
                take.lock()
                    .unwrap()
                    .add(&samples, usize::from(CHANNELS), started.elapsed());
            }
        }
        let _ = client.Stop();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_process_belongs_to_its_program() {
        let all: HashMap<u32, Process> = [
            (1, 0, "explorer.exe"),
            (10, 1, "chrome.exe"),
            (11, 10, "chrome.exe"),
            (20, 1, "gs2d-studio.exe"),
            (21, 20, WEB_VIEW),
            (22, 21, WEB_VIEW),
            (30, 99, "orphan.exe"),
            (40, 40, "itself.exe"),
        ]
        .into_iter()
        .map(|(id, parent, exe)| {
            (
                id,
                Process {
                    parent,
                    exe: exe.into(),
                },
            )
        })
        .collect();
        let programs = [11, 10, 22, 30, 40, 7].map(|id| program_of(id, &all));
        assert_eq!(programs, [10, 10, 20, 30, 40, 7]);
    }

    #[test]
    fn programs_say_what_they_are() {
        let notepad = Path::new("C:\\Windows\\System32\\notepad.exe");
        assert!(described(notepad).is_some_and(|name| !name.is_empty()));
        assert_eq!(described(Path::new("C:\\none.exe")), None);
        assert!(path_of(std::process::id()).is_some_and(|p| p.is_file()));
    }
}
