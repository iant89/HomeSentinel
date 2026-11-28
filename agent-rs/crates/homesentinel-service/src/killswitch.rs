//! USB kill file.
//!
//! The server signs `HS-KILL.hsk` with an Ed25519 key that never leaves the server.
//! When a removable drive with a valid file, bound to this device and not expired
//! or already used, is plugged in, the agent stops HomeSentinel's processes and
//! sets its service to disabled.

use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use chrono::{DateTime, Utc};
use ed25519_dalek::{Signature, Verifier, VerifyingKey};
use homesentinel_common::paths;
use serde::Deserialize;
use std::{collections::HashSet, fs, io::Write, process::Command, thread, time::Duration};
use tracing::{debug, info, warn};

/// Raw 32-byte Ed25519 public key, base64. Copy it from GET /api/kill-switch/public-key
/// and rebuild the agent. While this is empty the kill switch is disabled and no file
/// can verify (fails closed).
pub const KILL_SWITCH_PUBLIC_KEY_B64: &str = "";

const KILL_FILE_NAME: &str = "HS-KILL.hsk";
const MAX_KILL_FILE_BYTES: usize = 8 * 1024;
const POLL_INTERVAL: Duration = Duration::from_secs(2);

/// Windows service name, as registered by the installer.
const SERVICE_NAME: &str = "HomeSentinelAgent";

/// Helper processes started by the agent. The service itself exits afterwards.
const HELPER_IMAGES: [&str; 3] = [
    "homesentinel-lockscreen.exe",
    "homesentinel-session.exe",
    "homesentinel-screen.exe",
];

#[derive(Deserialize)]
struct Envelope {
    payload: String,
    signature: String,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct KillFilePayload {
    pub v: u8,
    pub id: String,
    pub device_id: String,
    pub expires_at: String,
}

/// Checks the signature, version, device binding, and expiry of a kill file.
/// Pure, so it can be tested without Windows.
pub fn verify(
    bytes: &[u8],
    public_key_b64: &str,
    device_id: &str,
    now: DateTime<Utc>,
) -> Result<KillFilePayload, String> {
    if bytes.len() > MAX_KILL_FILE_BYTES {
        return Err("file too large".to_string());
    }

    let envelope: Envelope =
        serde_json::from_slice(bytes).map_err(|e| format!("malformed file: {e}"))?;

    let key_bytes: [u8; 32] = B64
        .decode(public_key_b64.trim())
        .map_err(|e| format!("bad pinned key: {e}"))?
        .try_into()
        .map_err(|_| "pinned key is not 32 bytes (kill switch disabled)".to_string())?;
    let key = VerifyingKey::from_bytes(&key_bytes).map_err(|e| format!("bad pinned key: {e}"))?;

    let sig_bytes = B64
        .decode(envelope.signature.trim())
        .map_err(|e| format!("bad signature encoding: {e}"))?;
    let signature = Signature::from_slice(&sig_bytes).map_err(|e| format!("bad signature: {e}"))?;

    // The signature covers the exact payload string, so no re-serialisation is needed.
    key.verify(envelope.payload.as_bytes(), &signature)
        .map_err(|_| "signature does not verify".to_string())?;

    let payload: KillFilePayload =
        serde_json::from_str(&envelope.payload).map_err(|e| format!("bad payload: {e}"))?;

    if payload.v != 1 {
        return Err(format!("unsupported version {}", payload.v));
    }
    if payload.device_id != device_id {
        return Err("file is for a different device".to_string());
    }
    let expires = DateTime::parse_from_rfc3339(&payload.expires_at)
        .map_err(|e| format!("bad expiry: {e}"))?
        .with_timezone(&Utc);
    if expires <= now {
        return Err("file has expired".to_string());
    }

    Ok(payload)
}

fn ledger_path() -> std::path::PathBuf {
    paths::base_dir().join("cache").join("kill-switch-used.txt")
}

/// Kill files are one-shot. Once a file has acted, its ID is recorded and it is ignored.
/// This stops a file left in the drive from re-triggering after the parent re-enables
/// the agent.
fn already_used(id: &str) -> bool {
    fs::read_to_string(ledger_path())
        .map(|text| text.lines().any(|line| line == id))
        .unwrap_or(false)
}

fn mark_used(id: &str) -> std::io::Result<()> {
    let path = ledger_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let mut file = fs::OpenOptions::new().create(true).append(true).open(path)?;
    writeln!(file, "{id}")
}

/// Starts the removable-drive monitor on its own thread.
pub fn spawn_monitor() {
    thread::Builder::new()
        .name("kill-switch".to_string())
        .spawn(|| {
            info!("USB kill-switch monitor started");
            let mut reported: HashSet<String> = HashSet::new();
            loop {
                for letter in removable_drive_letters() {
                    let path = format!("{letter}:\\{KILL_FILE_NAME}");
                    if let Ok(bytes) = fs::read(&path) {
                        handle_candidate(&path, &bytes, &mut reported);
                    }
                }
                thread::sleep(POLL_INTERVAL);
            }
        })
        .expect("failed to start kill-switch monitor");
}

fn handle_candidate(path: &str, bytes: &[u8], reported: &mut HashSet<String>) {
    let device_id = match crate::load_credentials() {
        Ok(creds) => creds.device_id,
        Err(e) => {
            debug!("kill file ignored, no device credentials: {e}");
            return;
        }
    };

    let payload = match verify(bytes, KILL_SWITCH_PUBLIC_KEY_B64, &device_id, Utc::now()) {
        Ok(payload) => payload,
        Err(reason) => {
            // Log each distinct bad file once, not every poll.
            let key = format!("{path}:{}", bytes.len());
            if reported.insert(key) {
                warn!("ignored {KILL_FILE_NAME} on {path}: {reason}");
            }
            return;
        }
    };

    if already_used(&payload.id) {
        debug!("kill file {} already used", payload.id);
        return;
    }
    if let Err(e) = mark_used(&payload.id) {
        // Still act. A valid signed file is the authority, and the ledger is best-effort.
        warn!("could not record kill file {}: {e}", payload.id);
    }

    warn!("valid kill file {} found on {path}; disabling HomeSentinel", payload.id);
    execute_kill();
}

/// Disables the service first, so it can't restart, then stops the helpers, then exits.
fn execute_kill() -> ! {
    run("sc.exe", &["config", SERVICE_NAME, "start=", "disabled"]);
    for image in HELPER_IMAGES {
        run("taskkill.exe", &["/F", "/T", "/IM", image]);
    }
    info!("HomeSentinel disabled by kill file; exiting");
    std::process::exit(0);
}

fn run(program: &str, args: &[&str]) {
    match Command::new(program).args(args).status() {
        Ok(status) if status.success() => {}
        Ok(status) => warn!("{program} {args:?} exited with {status}"),
        Err(e) => warn!("{program} {args:?} failed to start: {e}"),
    }
}

#[cfg(windows)]
fn removable_drive_letters() -> Vec<char> {
    use windows::{
        core::PCWSTR,
        Win32::Storage::FileSystem::{GetDriveTypeW, GetLogicalDrives},
    };
    const DRIVE_REMOVABLE: u32 = 2;

    let mask = unsafe { GetLogicalDrives() };
    (0..26u32)
        .filter(|i| mask & (1 << i) != 0)
        .map(|i| (b'A' + i as u8) as char)
        .filter(|letter| {
            let root: Vec<u16> = format!("{letter}:\\")
                .encode_utf16()
                .chain(std::iter::once(0))
                .collect();
            unsafe { GetDriveTypeW(PCWSTR(root.as_ptr())) == DRIVE_REMOVABLE }
        })
        .collect()
}

#[cfg(not(windows))]
fn removable_drive_letters() -> Vec<char> {
    Vec::new()
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    // Generated by the server's buildKillFile() (server/src/security/killFile.ts).
    const FIXTURE_PUB: &str = "OZJ2Xm5UKJZ8q0Q/Y5cvQbpjGN8ekAlJTZAeMBLXDF0=";
    const FIXTURE_DEVICE: &str = "dev-fixture-1";
    const FIXTURE_CONTENT: &str = r#"{"payload":"{\"v\":1,\"id\":\"332327ea-b640-4828-9ccb-2952dea8de1d\",\"deviceId\":\"dev-fixture-1\",\"issuedAt\":\"2026-11-28T12:00:00.000Z\",\"expiresAt\":\"2027-11-28T12:00:00.000Z\",\"issuedBy\":\"admin\"}","signature":"lY4DVnw4CjKHSBY/S17FtZOT42kRqfsWXnnMNKoEof47Tqbkku0BWcN6ePI6bJciIWMdmOVKFOJ73iwjmNT5DA=="}"#;

    fn now() -> DateTime<Utc> {
        Utc.with_ymd_and_hms(2026, 11, 28, 12, 0, 0).unwrap()
    }

    #[test]
    fn accepts_server_signed_file() {
        let payload = verify(FIXTURE_CONTENT.as_bytes(), FIXTURE_PUB, FIXTURE_DEVICE, now())
            .expect("valid file should verify");
        assert_eq!(payload.id, "332327ea-b640-4828-9ccb-2952dea8de1d");
    }

    #[test]
    fn rejects_other_device() {
        assert!(verify(FIXTURE_CONTENT.as_bytes(), FIXTURE_PUB, "dev-other", now()).is_err());
    }

    #[test]
    fn rejects_tampered_payload() {
        let tampered = FIXTURE_CONTENT.replace("dev-fixture-1", "dev-fixture-2");
        assert!(verify(tampered.as_bytes(), FIXTURE_PUB, "dev-fixture-2", now()).is_err());
    }

    #[test]
    fn rejects_when_key_is_not_pinned() {
        assert!(verify(FIXTURE_CONTENT.as_bytes(), "", FIXTURE_DEVICE, now()).is_err());
    }

    #[test]
    fn rejects_expired_file() {
        let later = Utc.with_ymd_and_hms(2028, 1, 1, 0, 0, 0).unwrap();
        assert!(verify(FIXTURE_CONTENT.as_bytes(), FIXTURE_PUB, FIXTURE_DEVICE, later).is_err());
    }
}
