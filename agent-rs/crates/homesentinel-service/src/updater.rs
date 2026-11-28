use anyhow::Result;
use homesentinel_common::paths;
use serde_json::Value;
use std::path::PathBuf;
use tracing::{info, warn};

const CURRENT_VERSION: &str = env!("CARGO_PKG_VERSION");

fn parse_semver(v: &str) -> (u64, u64, u64) {
    let mut parts = v.trim_start_matches('v').split('.');
    let major = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
    let minor = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
    let patch = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
    (major, minor, patch)
}

pub fn is_newer(remote: &str, local: &str) -> bool {
    parse_semver(remote) > parse_semver(local)
}

/// Checks `GET /api/agent/manifest` on the HomeSentinel server.
/// If a newer version is available, downloads all available executables,
/// replaces them in `C:\Program Files\HomeSentinel\`, and returns `Ok(true)`
/// so the service can exit and let Windows SCM restart it on the new version.
pub async fn check_and_apply_update(server_url: &str) -> Result<bool> {
    let base_url = server_url.trim_end_matches('/');
    let client = reqwest::Client::new();
    let manifest: Value = client
        .get(format!("{base_url}/api/agent/manifest"))
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;

    let remote_version = manifest["version"].as_str().unwrap_or("0.0.0");
    if !is_newer(remote_version, CURRENT_VERSION) {
        return Ok(false);
    }

    info!("Newer agent version available: {remote_version} (current: {CURRENT_VERSION}). Downloading...");

    let stage_dir = paths::base_dir().join("cache").join("update");
    std::fs::create_dir_all(&stage_dir)?;
    let install_dir = PathBuf::from(r"C:\Program Files\HomeSentinel");

    if let Some(files) = manifest["files"].as_array() {
        for file in files {
            let name = file["name"].as_str().unwrap_or_default();
            let url_path = file["url"].as_str().unwrap_or_default();
            if !file["available"].as_bool().unwrap_or(false) {
                continue;
            }

            let bytes = client
                .get(format!("{base_url}{url_path}"))
                .send()
                .await?
                .error_for_status()?
                .bytes()
                .await?;

            let staged = stage_dir.join(name);
            std::fs::write(&staged, &bytes)?;

            let target = install_dir.join(name);
            if target.exists() {
                let backup = install_dir.join(format!("{name}.old"));
                let _ = std::fs::remove_file(&backup);
                if let Err(e) = std::fs::rename(&target, &backup) {
                    warn!("Could not rename {name} to .old: {e}");
                }
            }
            std::fs::rename(&staged, &target)?;
            info!("Updated {name} to version {remote_version}");
        }
    }

    Ok(true)
}
