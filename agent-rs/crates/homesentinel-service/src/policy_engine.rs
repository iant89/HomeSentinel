use chrono::{DateTime, Utc};
use homesentinel_common::{paths, protocol::LockPolicy};
use std::sync::{Arc, Mutex};

#[derive(Clone)]
pub struct PolicyEngine {
    current: Arc<Mutex<LockPolicy>>,
}

impl PolicyEngine {
    pub fn load_or_default() -> Self {
        let policy = if let Ok(bytes) = std::fs::read(paths::policy_file()) {
            serde_json::from_slice::<LockPolicy>(&bytes).unwrap_or_default()
        } else {
            LockPolicy::default()
        };
        Self {
            current: Arc::new(Mutex::new(policy)),
        }
    }

    pub fn get(&self) -> LockPolicy {
        let mut guard = self.current.lock().unwrap();
        // The lock screen unlocks locally by writing UNLOCKED to the policy file.
        // Adopt that so the service stops relaunching the lock screen.
        if guard.lock_state == "LOCKED" {
            if let Some(on_disk) = std::fs::read(paths::policy_file())
                .ok()
                .and_then(|b| serde_json::from_slice::<LockPolicy>(&b).ok())
            {
                if on_disk.lock_state == "UNLOCKED" {
                    *guard = on_disk;
                }
            }
        }
        if guard.lock_state == "LOCKED" {
            if let Some(ref exp) = guard.expires_at {
                if let Ok(dt) = DateTime::parse_from_rfc3339(exp) {
                    if dt.with_timezone(&Utc) <= Utc::now() {
                        guard.lock_state = "UNLOCKED".to_string();
                        guard.lock_type = None;
                        guard.expires_at = None;
                        let _ = Self::persist(&guard);
                    }
                }
            }
        }
        guard.clone()
    }

    pub fn update(&self, policy: LockPolicy) {
        let mut guard = self.current.lock().unwrap();
        *guard = policy;
        let _ = Self::persist(&guard);
    }

    pub fn is_locked(&self) -> bool {
        self.get().lock_state == "LOCKED"
    }

    fn persist(policy: &LockPolicy) -> std::io::Result<()> {
        let path = paths::policy_file();
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let json = serde_json::to_vec_pretty(policy)?;
        std::fs::write(path, json)
    }
}
