//! Records what the computer plays (roadmap 14.4), which a page can't ask
//! for without a picture of the screen. On Windows only: there every output
//! can be listened to (WASAPI's loopback).

use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::ipc::Response;
use tauri::{AppHandle, Manager, State, WebviewWindow};

use crate::access::{FileError, Result};

/// The page stops sooner; this is for one that no longer does.
const LONGEST: Duration = Duration::from_secs(5 * 60);
/// Windows sends nothing while nothing plays. What is missing by more than
/// this was such a pause, and not only late.
const LATE: Duration = Duration::from_millis(60);

/// A program that plays, by its main process.
#[derive(Serialize)]
pub struct Program {
    pub id: u32,
    pub name: String,
}

/// What was heard so far.
pub struct Take {
    rate: u32,
    /// One or two; what more there are is left out.
    channels: usize,
    samples: Vec<f32>,
    /// The loudest sample since the page asked last.
    peak: f32,
    /// The output is gone, for example unplugged.
    pub lost: bool,
    /// When it was paused, while it is.
    paused: Option<Duration>,
    /// How long all pauses before were: nothing of them is kept.
    skipped: Duration,
}

impl Take {
    pub fn new(rate: u32, channels: usize) -> Self {
        Take {
            rate,
            channels: channels.clamp(1, 2),
            samples: Vec::new(),
            peak: 0.0,
            lost: false,
            paused: None,
            skipped: Duration::ZERO,
        }
    }

    fn frames(&self) -> usize {
        self.samples.len() / self.channels
    }

    /// A time since the start without the pauses.
    fn heard(&self, at: Duration) -> Duration {
        self.paused.unwrap_or(at).saturating_sub(self.skipped)
    }

    fn pause(&mut self, paused: bool, at: Duration) {
        match (paused, self.paused) {
            (true, None) => {
                self.fill(at);
                self.paused = Some(at);
            }
            (false, Some(since)) => {
                self.skipped += at.saturating_sub(since);
                self.paused = None;
            }
            _ => {}
        }
    }

    /// Puts silence where nothing came, up to a time since the start.
    fn fill(&mut self, until: Duration) {
        self.fill_heard(self.heard(until));
    }

    fn fill_heard(&mut self, until: Duration) {
        let frames = (until.min(LONGEST).as_secs_f64() * f64::from(self.rate)) as usize;
        let late = (LATE.as_secs_f64() * f64::from(self.rate)) as usize;
        if frames > self.frames() + late {
            self.samples.resize(frames * self.channels, 0.0);
        }
    }

    /// Adds what came `at` a time since the start, `channels` samples at once.
    pub fn add(&mut self, data: &[f32], channels: usize, at: Duration) {
        if self.paused.is_some() || channels == 0 {
            return;
        }
        let at = self.heard(at);
        if at > LONGEST {
            return;
        }
        let length = Duration::from_secs_f64((data.len() / channels) as f64 / f64::from(self.rate));
        self.fill_heard(at.saturating_sub(length));
        for frame in data.chunks_exact(channels) {
            for &sample in &frame[..self.channels.min(channels)] {
                self.peak = self.peak.max(sample.abs());
                self.samples.push(sample);
            }
        }
    }

    /// The rate and the number of channels, then the samples, all in 4 bytes.
    fn bytes(&self) -> Vec<u8> {
        let mut bytes = Vec::with_capacity(8 + self.samples.len() * 4);
        bytes.extend(self.rate.to_le_bytes());
        bytes.extend((self.channels as u32).to_le_bytes());
        bytes.extend(self.samples.iter().flat_map(|s| s.to_le_bytes()));
        bytes
    }
}

struct Recording {
    window: String,
    started: Instant,
    take: Arc<Mutex<Take>>,
    /// Ends the recording's thread when dropped.
    _stop: Sender<()>,
}

/// One recording at a time.
#[derive(Default)]
pub struct Recorder(Mutex<Option<Recording>>);

#[derive(Serialize)]
pub struct Level {
    seconds: f64,
    peak: f32,
    lost: bool,
}

fn failed(message: impl ToString) -> FileError {
    FileError::new("NotReadableError", message.to_string())
}

/// Listens to the output in use. What is returned listens until it is dropped.
#[cfg(windows)]
fn listen(started: Instant) -> std::result::Result<(Arc<Mutex<Take>>, cpal::Stream), String> {
    use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
    use cpal::{ErrorKind, SampleFormat};

    let device = cpal::default_host()
        .default_output_device()
        .ok_or("This computer has no sound output.")?;
    let config = device.default_output_config().map_err(|e| e.to_string())?;
    if config.sample_format() != SampleFormat::F32 {
        return Err("This sound output can't be recorded.".into());
    }
    let channels = usize::from(config.channels());
    let take = Arc::new(Mutex::new(Take::new(config.sample_rate(), channels)));
    let (heard, ended) = (take.clone(), take.clone());
    let stream = device
        .build_input_stream(
            config.into(),
            move |data: &[f32], _: &_| {
                heard.lock().unwrap().add(data, channels, started.elapsed());
            },
            move |error| {
                if !matches!(error.kind(), ErrorKind::Xrun | ErrorKind::RealtimeDenied) {
                    ended.lock().unwrap().lost = true;
                }
            },
            None,
        )
        .map_err(|e| e.to_string())?;
    stream.play().map_err(|e| e.to_string())?;
    Ok((take, stream))
}

#[cfg(not(windows))]
fn listen(_: Instant) -> std::result::Result<(Arc<Mutex<Take>>, ()), String> {
    Err("The computer's own sound can only be recorded on Windows.".into())
}

/// The desktop tests hear a made-up tone, and nothing of the user's.
fn is_test() -> bool {
    cfg!(debug_assertions) && std::env::var_os("GS2D_TEST_DATA").is_some()
}

/// Starts a recording, of one program or of all, on a thread of its own,
/// which keeps what it listens with.
fn start(window: String, program: Option<u32>) -> std::result::Result<Recording, String> {
    let (stop, stopped) = channel::<()>();
    let started = Instant::now();
    if is_test() {
        let take = Arc::new(Mutex::new(Take::new(44_100, 2)));
        let heard = take.clone();
        let tone = if program.is_some() { 880.0 } else { 440.0 };
        std::thread::spawn(move || {
            let mut phase = 0.0_f32;
            while stopped.recv_timeout(Duration::from_millis(10))
                == Err(std::sync::mpsc::RecvTimeoutError::Timeout)
            {
                let mut data = Vec::new();
                for _ in 0..441 {
                    phase += std::f32::consts::TAU * tone / 44_100.0;
                    data.extend([phase.sin() * 0.5; 2]);
                }
                let mut take = heard.lock().unwrap();
                let at = Duration::from_secs_f64((take.frames() + 441) as f64 / 44_100.0);
                take.add(&data, 2, at);
            }
        });
        return Ok(Recording {
            window,
            started,
            take,
            _stop: stop,
        });
    }
    let (ready, is_ready) = channel();
    std::thread::spawn(move || {
        #[cfg(windows)]
        if let Some(program) = program {
            return keep(
                crate::programs_heard::listen(program, started),
                &ready,
                &stopped,
            );
        }
        keep(listen(started), &ready, &stopped);
    });
    let take = is_ready.recv().map_err(|e| e.to_string())??;
    Ok(Recording {
        window,
        started,
        take,
        _stop: stop,
    })
}

type Heard<L> = std::result::Result<(Arc<Mutex<Take>>, L), String>;

/// Hands on what is heard, and goes on listening until the recording is dropped.
fn keep<L>(
    heard: Heard<L>,
    ready: &Sender<std::result::Result<Arc<Mutex<Take>>, String>>,
    stopped: &Receiver<()>,
) {
    match heard {
        Ok((take, _listening)) => {
            let _ = ready.send(Ok(take));
            let _ = stopped.recv();
        }
        Err(error) => {
            let _ = ready.send(Err(error));
        }
    }
}

/// The programs whose sound can be recorded alone.
#[tauri::command(async)]
pub fn programs_playing() -> Result<Vec<Program>> {
    if is_test() {
        let name = "A made-up game".into();
        return Ok(vec![Program { id: 1, name }]);
    }
    #[cfg(windows)]
    return crate::programs_heard::programs().map_err(failed);
    #[cfg(not(windows))]
    Ok(Vec::new())
}

#[tauri::command]
pub fn can_record_computer() -> bool {
    cfg!(windows)
}

#[tauri::command(async)]
pub fn record_computer(
    window: WebviewWindow,
    recorder: State<Recorder>,
    program: Option<u32>,
) -> Result<()> {
    let mut current = recorder.0.lock().unwrap();
    if current.as_ref().is_some_and(|r| r.window != window.label()) {
        return Err(failed("Another window is recording."));
    }
    *current = Some(start(window.label().into(), program).map_err(failed)?);
    Ok(())
}

/// How long the window's recording is, and how loud it was since the last call.
#[tauri::command]
pub fn computer_level(window: WebviewWindow, recorder: State<Recorder>) -> Result<Level> {
    let current = recorder.0.lock().unwrap();
    let recording = current
        .as_ref()
        .filter(|r| r.window == window.label())
        .ok_or_else(|| failed("Nothing is being recorded."))?;
    let mut take = recording.take.lock().unwrap();
    Ok(Level {
        seconds: take.heard(recording.started.elapsed()).as_secs_f64(),
        peak: std::mem::take(&mut take.peak),
        lost: take.lost,
    })
}

/// Leaves out what comes, until it goes on.
#[tauri::command]
pub fn pause_computer(
    window: WebviewWindow,
    recorder: State<Recorder>,
    paused: bool,
) -> Result<()> {
    let current = recorder.0.lock().unwrap();
    let recording = current
        .as_ref()
        .filter(|r| r.window == window.label())
        .ok_or_else(|| failed("Nothing is being recorded."))?;
    let mut take = recording.take.lock().unwrap();
    take.pause(paused, recording.started.elapsed());
    Ok(())
}

/// Ends the window's recording and gives its samples.
#[tauri::command(async)]
pub fn stop_computer(window: WebviewWindow, recorder: State<Recorder>) -> Result<Response> {
    let recording = recorder
        .0
        .lock()
        .unwrap()
        .take_if(|r| r.window == window.label())
        .ok_or_else(|| failed("Nothing is being recorded."))?;
    let mut take = recording.take.lock().unwrap();
    if !is_test() {
        take.fill(recording.started.elapsed());
    }
    Ok(Response::new(take.bytes()))
}

/// A window that closed records no more.
pub fn closed(app: &AppHandle, label: &str) {
    let recorder = app.state::<Recorder>();
    let _ended = recorder.0.lock().unwrap().take_if(|r| r.window == label);
}

#[cfg(test)]
mod tests {
    use super::*;

    const fn ms(ms: u64) -> Duration {
        Duration::from_millis(ms)
    }

    #[test]
    fn pauses_are_kept_as_silence() {
        let mut take = Take::new(1000, 2);
        take.add(&[0.5; 200], 2, ms(100)); // 0 to 100 ms
        take.add(&[0.5; 200], 2, ms(230)); // 30 ms late: only slow
        assert_eq!(take.frames(), 200);
        take.add(&[-0.75; 200], 2, ms(1000)); // 900 to 1000 ms
        assert_eq!(take.frames(), 1000);
        assert_eq!(take.samples[400..1800], [0.0; 1400]);
        assert_eq!(take.samples[1800], -0.75);
        assert_eq!(take.peak, 0.75);
        take.fill(ms(1500));
        assert_eq!(take.frames(), 1500);
    }

    #[test]
    fn nothing_of_a_pause_is_kept() {
        let mut take = Take::new(1000, 1);
        take.add(&[0.5; 100], 1, ms(100));
        take.pause(true, ms(100));
        take.add(&[0.9; 100], 1, ms(500));
        assert_eq!(take.heard(ms(700)), ms(100));
        take.pause(false, ms(2100));
        take.add(&[0.25; 100], 1, ms(2200));
        assert_eq!(take.frames(), 200);
        assert_eq!(take.samples[100], 0.25);
        assert_eq!(take.peak, 0.5);
        take.fill(ms(2500));
        assert_eq!(take.frames(), 500);
    }

    #[test]
    fn two_channels_at_most_and_five_minutes() {
        let mut take = Take::new(1000, 6);
        take.add(&[0.1, 0.2, 0.3, 0.4, 0.5, 0.6], 6, ms(1));
        assert_eq!(take.samples, [0.1, 0.2]);
        take.add(&[0.1; 6], 6, ms(301_000));
        assert_eq!(take.frames(), 1);
        let bytes = take.bytes();
        assert_eq!(bytes.len(), 16);
        assert_eq!(bytes[..8], [0xe8, 3, 0, 0, 2, 0, 0, 0]);
    }

    /// Plays a tone nobody can hear (60 dB below the limit) and finds it in
    /// what the computer plays, and in what this program does. Needs a sound output: `cargo test -- --ignored`.
    #[cfg(windows)]
    #[test]
    #[ignore = "needs a sound output"]
    fn hears_what_the_computer_plays() {
        use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
        let device = cpal::default_host().default_output_device().unwrap();
        let config = device.default_output_config().unwrap();
        let (rate, channels) = (config.sample_rate() as f32, config.channels() as usize);
        let recording = start("test".into(), None).unwrap();
        // Itself, and another program that plays none of it.
        let me = start("test".into(), Some(std::process::id())).unwrap();
        let mut quiet = std::process::Command::new("ping")
            .args(["-n", "6", "127.0.0.1"])
            .stdout(std::process::Stdio::null())
            .spawn()
            .unwrap();
        let other = start("test".into(), Some(quiet.id())).unwrap();
        std::thread::sleep(ms(500));
        let mut at = 0.0_f32;
        let playing = device
            .build_output_stream(
                config.into(),
                move |data: &mut [f32], _: &_| {
                    for frame in data.chunks_mut(channels) {
                        at = (at + 1000.0 / rate).fract();
                        frame.fill((at * std::f32::consts::TAU).sin() * 0.001);
                    }
                },
                |_| {},
                None,
            )
            .unwrap();
        playing.play().unwrap();
        std::thread::sleep(ms(1000));
        drop(playing);
        std::thread::sleep(ms(500));
        let list = crate::programs_heard::programs().unwrap();
        println!("{:?}", list.iter().map(|p| &p.name).collect::<Vec<_>>());
        check(&recording, 0.001);
        check(&me, 0.001);
        check(&other, 0.0);
        // A program that ends is noticed.
        quiet.kill().unwrap();
        std::thread::sleep(ms(400));
        assert!(other.take.lock().unwrap().lost);
        assert!(start("test".into(), Some(quiet.id())).is_err());
    }

    #[cfg(windows)]
    fn check(recording: &Recording, loud: f64) {
        let mut take = recording.take.lock().unwrap();
        take.fill(recording.started.elapsed());
        let rate = take.rate as f32;
        // How much of 1000 Hz there is in a part, whatever else plays.
        let tone = |from: f32, to: f32| {
            let part = &take.samples
                [(from * rate) as usize * take.channels..(to * rate) as usize * take.channels];
            let (mut re, mut im) = (0.0_f64, 0.0_f64);
            for (i, frame) in part.chunks_exact(take.channels).enumerate() {
                let angle = i as f64 * 1000.0 / f64::from(rate) * std::f64::consts::TAU;
                re += f64::from(frame[0]) * angle.cos();
                im += f64::from(frame[0]) * angle.sin();
            }
            re.hypot(im) * 2.0 * take.channels as f64 / part.len() as f64
        };
        let seconds = take.frames() as f32 / rate;
        println!(
            "{seconds} s, before {:e}, during {:e}, after {:e}",
            tone(0.0, 0.4),
            tone(0.8, 1.3),
            tone(1.7, 1.95)
        );
        assert!((seconds - 2.0).abs() < 0.4);
        assert!((tone(0.8, 1.3) - loud).abs() < 0.0003);
    }
}
