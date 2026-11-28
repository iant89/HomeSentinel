use std::path::PathBuf;

pub const PIPE_NAME: &str = r"\\.\pipe\HomeSentinelIPC";

pub fn base_dir() -> PathBuf {
    let program_data = std::env::var("ProgramData").unwrap_or_else(|_| r"C:\ProgramData".to_string());
    PathBuf::from(program_data).join("HomeSentinel")
}

pub fn policy_file() -> PathBuf {
    base_dir().join("policy").join("local-policy.json")
}

pub fn lock_screen_config_file() -> PathBuf {
    base_dir().join("config").join("lock-screen.json")
}

pub fn credentials_file() -> PathBuf {
    base_dir().join("credentials").join("device.dat")
}

pub fn logs_dir() -> PathBuf {
    base_dir().join("logs")
}

pub fn ensure_directories() -> std::io::Result<()> {
    for sub in ["config", "policy", "database", "credentials", "logs", "cache"] {
        std::fs::create_dir_all(base_dir().join(sub))?;
    }
    Ok(())
}
