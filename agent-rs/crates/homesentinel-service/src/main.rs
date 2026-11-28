mod killswitch;
mod policy_engine;
mod supervisor;
mod updater;

use anyhow::Result;
use chrono::Utc;
use futures_util::{SinkExt, StreamExt};
use homesentinel_common::{
    crypto::{protect_data, unprotect_data},
    paths,
    protocol::{
        AgentMessage, DeviceCapabilities, DeviceCredentials, ServerMessage, PROTOCOL_VERSION,
    },
};
use policy_engine::PolicyEngine;
use serde_json::json;
use std::time::Duration;
use supervisor::ProcessSupervisor;
use tokio::sync::mpsc;
use tokio_tungstenite::{connect_async, tungstenite::Message};
use tracing::{error, info, warn};

#[tokio::main]
async fn main() -> Result<()> {
    tracing_subscriber::fmt::init();
    paths::ensure_directories()?;

    let args: Vec<String> = std::env::args().collect();
    if args.len() >= 4 && args[1] == "--enroll" {
        let code = &args[2];
        let server_url = &args[3];
        enroll_device(code, server_url).await?;
        return Ok(());
    }

    run_agent().await
}

async fn enroll_device(code: &str, server_url: &str) -> Result<()> {
    let hostname = std::env::var("COMPUTERNAME").unwrap_or_else(|_| "WINDOWS-PC".to_string());
    let client = reqwest::Client::new();
    let res = client
        .post(format!("{}/api/enrollment", server_url.trim_end_matches('/')))
        .json(&json!({
            "code": code,
            "name": hostname,
            "hostname": hostname,
            "operatingSystem": "Windows",
            "operatingSystemVersion": "11",
            "agentVersion": "1.0.0"
        }))
        .send()
        .await?;

    if !res.status().is_success() {
        anyhow::bail!("Enrollment failed: HTTP {}", res.status());
    }

    let body: serde_json::Value = res.json().await?;
    let creds = DeviceCredentials {
        device_id: body["deviceId"].as_str().unwrap_or_default().to_string(),
        credential: body["credential"].as_str().unwrap_or_default().to_string(),
        server_url: server_url.to_string(),
    };

    let raw = serde_json::to_vec(&creds)?;
    let protected = protect_data(&raw)?;
    std::fs::write(paths::credentials_file(), protected)?;
    info!("Device enrolled successfully with ID {}", creds.device_id);
    Ok(())
}

fn load_credentials() -> Result<DeviceCredentials> {
    let protected = std::fs::read(paths::credentials_file())?;
    let raw = unprotect_data(&protected)?;
    Ok(serde_json::from_slice(&raw)?)
}

async fn run_agent() -> Result<()> {
    let policy_engine = PolicyEngine::load_or_default();
    let (tamper_tx, mut tamper_rx) = mpsc::unbounded_channel::<String>();
    let supervisor = ProcessSupervisor::new(tamper_tx);

    // Kill file on removable drives. Disabled until KILL_SWITCH_PUBLIC_KEY_B64 is set.
    killswitch::spawn_monitor();

    // Local enforcement loop: runs even if server is offline
    let pe_clone = policy_engine.clone();
    tokio::spawn(async move {
        loop {
            supervisor.reconcile_lock_screen(pe_clone.is_locked());
            tokio::time::sleep(Duration::from_secs(2)).await;
        }
    });

    // Periodic auto-updater loop (every 15 minutes)
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(900)).await;
            if let Ok(creds) = load_credentials() {
                match updater::check_and_apply_update(&creds.server_url).await {
                    Ok(true) => {
                        info!("Update applied; exiting so Windows SCM restarts the service.");
                        std::process::exit(0);
                    }
                    Ok(false) => {}
                    Err(e) => warn!("Auto-update check failed: {e}"),
                }
            }
        }
    });

    let mut backoff_secs = 2u64;
    loop {
        let creds = match load_credentials() {
            Ok(c) => c,
            Err(e) => {
                warn!("No device credentials found ({e}). Waiting for enrollment...");
                tokio::time::sleep(Duration::from_secs(10)).await;
                continue;
            }
        };

        let ws_url = creds
            .server_url
            .replace("https://", "wss://")
            .replace("http://", "ws://");
        let ws_endpoint = format!("{}/ws/agent", ws_url.trim_end_matches('/'));

        match connect_async(&ws_endpoint).await {
            Ok((ws_stream, _)) => {
                info!("Connected to HomeSentinel server at {ws_endpoint}");
                backoff_secs = 2;
                let (mut write, mut read) = ws_stream.split();

                let policy = policy_engine.get();
                let hello = AgentMessage::AgentHello {
                    version: PROTOCOL_VERSION,
                    device_id: creds.device_id.clone(),
                    credential: creds.credential.clone(),
                    agent_version: "1.0.0".to_string(),
                    hostname: std::env::var("COMPUTERNAME").unwrap_or_else(|_| "WINDOWS-PC".to_string()),
                    operating_system: "Windows".to_string(),
                    operating_system_version: "11".to_string(),
                    displays: vec![],
                    capabilities: DeviceCapabilities::default(),
                    policy_version: policy.policy_version,
                    lock_state: policy.lock_state.clone(),
                };
                let _ = write.send(Message::Text(serde_json::to_string(&hello)?)).await;

                let mut heartbeat = tokio::time::interval(Duration::from_secs(15));
                loop {
                    tokio::select! {
                        _ = heartbeat.tick() => {
                            let hb = AgentMessage::Heartbeat {
                                version: PROTOCOL_VERSION,
                                timestamp: Utc::now().to_rfc3339(),
                                state: if policy_engine.is_locked() { "LOCKED".into() } else { "ONLINE".into() },
                            };
                            if write.send(Message::Text(serde_json::to_string(&hb)?)).await.is_err() {
                                break;
                            }
                        }
                        Some(tamper_event) = tamper_rx.recv() => {
                            let msg = AgentMessage::TamperEvent {
                                version: PROTOCOL_VERSION,
                                event: tamper_event,
                                details: Some("LockScreen process terminated unexpectedly".into()),
                                timestamp: Utc::now().to_rfc3339(),
                            };
                            let _ = write.send(Message::Text(serde_json::to_string(&msg)?)).await;
                        }
                        Some(msg) = read.next() => {
                            match msg {
                                Ok(Message::Text(text)) => {
                                    if let Ok(server_msg) = serde_json::from_str::<ServerMessage>(&text) {
                                        handle_server_message(server_msg, &policy_engine, &mut write).await;
                                    }
                                }
                                Ok(Message::Close(_)) | Err(_) => break,
                                _ => {}
                            }
                        }
                    }
                }
            }
            Err(e) => {
                error!("WebSocket connection failed: {e}. Retrying in {backoff_secs}s");
            }
        }

        tokio::time::sleep(Duration::from_secs(backoff_secs)).await;
        backoff_secs = (backoff_secs * 2).min(60);
    }
}

async fn handle_server_message<S>(msg: ServerMessage, policy_engine: &PolicyEngine, write: &mut S)
where
    S: SinkExt<Message> + Unpin,
{
    match msg {
        ServerMessage::PolicyUpdate { policy, .. } => {
            info!("Applying policy update: {}", policy.lock_state);
            policy_engine.update(policy);
        }
        ServerMessage::Command { id, action, .. } => {
            info!("Received command {id}: {action}");
            let ack = AgentMessage::CommandAck {
                version: PROTOCOL_VERSION,
                command_id: id.clone(),
                state: "ACKNOWLEDGED".to_string(),
            };
            if let Ok(json) = serde_json::to_string(&ack) {
                let _ = write.send(Message::Text(json)).await;
            }

            let res = AgentMessage::CommandResult {
                version: PROTOCOL_VERSION,
                command_id: id,
                state: "COMPLETED".to_string(),
                result: Some(json!({ "ok": true })),
                error: None,
            };
            if let Ok(json) = serde_json::to_string(&res) {
                let _ = write.send(Message::Text(json)).await;
            }
        }
        ServerMessage::ConfigUpdate { lock_screen_config, .. } => {
            if let Some(cfg) = lock_screen_config {
                if let Ok(bytes) = serde_json::to_vec_pretty(&cfg) {
                    let _ = std::fs::write(paths::lock_screen_config_file(), bytes);
                }
            }
        }
        ServerMessage::ScreenSignal { session_id, signal_type, .. } => {
            info!("Screen signal for session {session_id}: {signal_type}");
        }
    }
}
