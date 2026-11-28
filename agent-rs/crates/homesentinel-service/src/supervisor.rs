use std::process::{Child, Command};
use std::sync::{Arc, Mutex};
use tokio::sync::mpsc;

pub struct ProcessSupervisor {
    lockscreen_child: Arc<Mutex<Option<Child>>>,
    tamper_tx: mpsc::UnboundedSender<String>,
}

impl ProcessSupervisor {
    pub fn new(tamper_tx: mpsc::UnboundedSender<String>) -> Self {
        Self {
            lockscreen_child: Arc::new(Mutex::new(None)),
            tamper_tx,
        }
    }

    /// Ensures the LockScreen process is running when policy is LOCKED,
    /// and terminated when policy is UNLOCKED.
    pub fn reconcile_lock_screen(&self, should_be_locked: bool) {
        let mut guard = self.lockscreen_child.lock().unwrap();
        if should_be_locked {
            let needs_launch = match guard.as_mut() {
                Some(child) => match child.try_wait() {
                    Ok(Some(_status)) => {
                        let _ = self.tamper_tx.send("LOCK_SCREEN_TERMINATED".to_string());
                        true
                    }
                    Ok(None) => false,
                    Err(_) => true,
                },
                None => true,
            };

            if needs_launch {
                let exe = std::env::current_exe()
                    .ok()
                    .and_then(|p| p.parent().map(|d| d.join("homesentinel-lockscreen.exe")))
                    .unwrap_or_else(|| "homesentinel-lockscreen.exe".into());

                if let Ok(child) = Command::new(exe).spawn() {
                    *guard = Some(child);
                }
            }
        } else if let Some(mut child) = guard.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}
