//! Reads and writes the shared policy file that the service also uses.
//! The lock state and expiry live here, not in this process, so restarting
//! the lock screen cannot reset the countdown.

use chrono::{DateTime, Utc};
use homesentinel_common::{paths, protocol::LockPolicy};
use std::{fs, io};

/// Returns the current policy from disk, or `None` if it can't be read.
pub fn read() -> Option<LockPolicy> {
    serde_json::from_slice(&fs::read(paths::policy_file()).ok()?).ok()
}

/// Used when the policy file is missing or unreadable at startup.
/// Fails closed: the screen stays up rather than unlocking the device.
pub fn locked_fallback() -> LockPolicy {
    LockPolicy {
        lock_state: "LOCKED".to_string(),
        message: "This device is locked.".to_string(),
        ..LockPolicy::default()
    }
}

pub fn expires_at(policy: &LockPolicy) -> Option<DateTime<Utc>> {
    policy
        .expires_at
        .as_deref()
        .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
        .map(|d| d.with_timezone(&Utc))
}

/// Marks the device UNLOCKED on disk. The service picks this up in
/// `PolicyEngine::get()` and stops relaunching the lock screen.
pub fn write_unlocked() -> io::Result<()> {
    let mut policy = read().unwrap_or_else(locked_fallback);
    policy.lock_state = "UNLOCKED".to_string();
    policy.lock_type = None;
    policy.expires_at = None;
    policy.reason = None;
    policy.message = "Device is unlocked.".to_string();

    let path = paths::policy_file();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let json = serde_json::to_vec_pretty(&policy)
        .map_err(|e| io::Error::new(io::ErrorKind::Other, e))?;
    fs::write(path, json)
}
