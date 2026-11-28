use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const PROTOCOL_VERSION: u8 = 1;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceCredentials {
    pub device_id: String,
    pub credential: String,
    pub server_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DisplayInfo {
    pub id: String,
    pub name: String,
    pub width: u32,
    pub height: u32,
    pub refresh_rate: u32,
    pub primary: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceCapabilities {
    pub screen_capture: bool,
    pub web_rtc: bool,
    pub shutdown: bool,
    pub restart: bool,
    pub multi_monitor: bool,
    pub hardware_encoding: bool,
}

impl Default for DeviceCapabilities {
    fn default() -> Self {
        Self {
            screen_capture: true,
            web_rtc: true,
            shutdown: true,
            restart: true,
            multi_monitor: true,
            hardware_encoding: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LockPolicy {
    pub lock_state: String, // "LOCKED" | "UNLOCKED"
    pub lock_type: Option<String>,
    pub expires_at: Option<String>,
    pub message: String,
    pub reason: Option<String>,
    pub policy_version: u64,
}

impl Default for LockPolicy {
    fn default() -> Self {
        Self {
            lock_state: "UNLOCKED".to_string(),
            lock_type: None,
            expires_at: None,
            message: "Device is unlocked.".to_string(),
            reason: None,
            policy_version: 1,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LockScreenConfig {
    pub background_color: String,
    pub accent_color: String,
    pub text_color: String,
    pub title: String,
    pub message: String,
    pub show_countdown: bool,
    pub show_lock_reason: bool,
}

impl Default for LockScreenConfig {
    fn default() -> Self {
        Self {
            background_color: "#0f1115".to_string(),
            accent_color: "#3b82f6".to_string(),
            text_color: "#f3f4f6".to_string(),
            title: "Device Locked".to_string(),
            message: "Your computer is currently locked by a parent.".to_string(),
            show_countdown: true,
            show_lock_reason: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum ServerMessage {
    #[serde(rename = "COMMAND")]
    Command {
        version: u8,
        id: String,
        action: String,
        payload: Value,
        #[serde(rename = "expiresAt")]
        expires_at: String,
        #[serde(rename = "correlationId")]
        correlation_id: String,
    },
    #[serde(rename = "POLICY_UPDATE")]
    PolicyUpdate { version: u8, policy: LockPolicy },
    #[serde(rename = "CONFIG_UPDATE")]
    ConfigUpdate {
        version: u8,
        #[serde(rename = "lockScreenConfig")]
        lock_screen_config: Option<LockScreenConfig>,
    },
    #[serde(rename = "SCREEN_SIGNAL")]
    ScreenSignal {
        version: u8,
        #[serde(rename = "sessionId")]
        session_id: String,
        #[serde(rename = "signalType")]
        signal_type: String,
        #[serde(rename = "displayId")]
        display_id: Option<String>,
        quality: Option<String>,
        payload: Value,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum AgentMessage {
    #[serde(rename = "AGENT_HELLO")]
    AgentHello {
        version: u8,
        #[serde(rename = "deviceId")]
        device_id: String,
        credential: String,
        #[serde(rename = "agentVersion")]
        agent_version: String,
        hostname: String,
        #[serde(rename = "operatingSystem")]
        operating_system: String,
        #[serde(rename = "operatingSystemVersion")]
        operating_system_version: String,
        displays: Vec<DisplayInfo>,
        capabilities: DeviceCapabilities,
        #[serde(rename = "policyVersion")]
        policy_version: u64,
        #[serde(rename = "lockState")]
        lock_state: String,
    },
    #[serde(rename = "HEARTBEAT")]
    Heartbeat {
        version: u8,
        timestamp: String,
        state: String,
    },
    #[serde(rename = "COMMAND_ACK")]
    CommandAck {
        version: u8,
        #[serde(rename = "commandId")]
        command_id: String,
        state: String,
    },
    #[serde(rename = "COMMAND_RESULT")]
    CommandResult {
        version: u8,
        #[serde(rename = "commandId")]
        command_id: String,
        state: String,
        result: Option<Value>,
        error: Option<String>,
    },
    #[serde(rename = "TAMPER_EVENT")]
    TamperEvent {
        version: u8,
        event: String,
        details: Option<String>,
        timestamp: String,
    },
}
