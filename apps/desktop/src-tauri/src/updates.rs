//! New versions of the app, from the repository's GitHub releases. The hub
//! asks whether there is one and the user decides; the updater only takes a
//! file signed with the owner's key, for the version it was signed as.

use serde::Serialize;
use tauri::{AppHandle, State};
use tauri_plugin_updater::{Update, UpdaterExt};
use tauri_plugin_window_state::{AppHandleExt, StateFlags};

use crate::access::{FileError, Result};
use crate::{server, windows};

#[derive(Default)]
pub struct Updates(tauri::async_runtime::Mutex<Known>);

#[derive(Default)]
struct Known {
    /// Whether it was looked for since the app started.
    checked: bool,
    update: Option<Update>,
}

#[derive(Serialize)]
pub struct Versions {
    current: String,
    /// Whether this build takes updates: it needs the owner's public key.
    enabled: bool,
    /// The newer version, when there is one.
    newer: Option<String>,
}

fn failed(error: impl std::fmt::Display) -> FileError {
    FileError::new("NetworkError", error.to_string())
}

/// Where the desktop tests announce a version.
#[cfg(debug_assertions)]
fn test_address() -> Option<tauri::Url> {
    std::env::var("GS2D_TEST_UPDATE").ok()?.parse().ok()
}

fn enabled(app: &AppHandle) -> bool {
    // A build from the source isn't replaced by a release.
    #[cfg(debug_assertions)]
    return {
        let _ = app;
        test_address().is_some()
    };
    #[cfg(not(debug_assertions))]
    app.config()
        .plugins
        .0
        .get("updater")
        .and_then(|updater| updater["pubkey"].as_str())
        .is_some_and(|key| !key.is_empty())
}

async fn look(app: &AppHandle) -> tauri_plugin_updater::Result<Option<Update>> {
    let closing = app.clone();
    let builder = app.updater_builder().on_before_exit(move || {
        // The installer ends the app without its usual goodbye.
        server::stop_all(&closing);
        let _ = closing.save_window_state(StateFlags::all());
    });
    #[cfg(debug_assertions)]
    let builder = builder.endpoints(test_address().into_iter().collect())?;
    builder.build()?.check().await
}

/// Whether there is a newer version: looked up once, or `again`.
#[tauri::command]
pub async fn check_update(
    app: AppHandle,
    updates: State<'_, Updates>,
    again: bool,
) -> Result<Versions> {
    let enabled = enabled(&app);
    let mut known = updates.0.lock().await;
    if enabled && (again || !known.checked) {
        known.update = look(&app).await.map_err(failed)?;
        known.checked = true;
    }
    Ok(Versions {
        current: app.package_info().version.to_string(),
        enabled,
        newer: known.update.as_ref().map(|u| u.version.clone()),
    })
}

/// Downloads the newer version, puts every window's work away, and starts the
/// app anew with it. Only returns when that didn't work.
#[tauri::command]
pub async fn install_update(app: AppHandle, updates: State<'_, Updates>) -> Result<()> {
    // Held meanwhile, so a second window's button waits instead of downloading too.
    let known = updates.0.lock().await;
    let Some(update) = known.update.clone() else {
        return Err(FileError::new(
            "NotFoundError",
            "There is no newer version.",
        ));
    };
    // This checks the signature as well.
    let file = update.download(|_, _| {}, || {}).await.map_err(failed)?;
    tauri::async_runtime::spawn_blocking(move || {
        windows::keep_work(&app);
        update.install(file).map_err(failed)?;
        // On Windows the installer has taken over by now.
        server::stop_all(&app);
        let _ = app.save_window_state(StateFlags::all());
        app.restart()
    })
    .await
    .map_err(failed)?
}
