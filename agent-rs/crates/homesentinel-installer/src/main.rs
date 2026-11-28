use anyhow::{bail, Result};
use homesentinel_common::{
    crypto::protect_data,
    paths,
    protocol::DeviceCredentials,
};
use serde_json::json;
use std::io::{self, Write};
use std::path::PathBuf;
use std::process::Command;

fn prompt(label: &str, default: Option<&str>) -> Result<String> {
    if let Some(d) = default {
        print!("{label} [{d}]: ");
    } else {
        print!("{label}: ");
    }
    io::stdout().flush()?;
    let mut input = String::new();
    io::stdin().read_line(&mut input)?;
    let trimmed = input.trim();
    if trimmed.is_empty() {
        if let Some(d) = default {
            return Ok(d.to_string());
        }
    }
    Ok(trimmed.to_string())
}

#[tokio::main]
async fn main() -> Result<()> {
    println!("==========================================");
    println!("   HomeSentinel Windows Agent Installer   ");
    println!("==========================================");
    println!();

    let args: Vec<String> = std::env::args().collect();
    let mut server_url = String::new();
    let mut enrollment_code = String::new();

    let mut i = 1;
    while i < args.len() {
        match args[i].as_str() {
            "--server" if i + 1 < args.len() => {
                server_url = args[i + 1].clone();
                i += 2;
            }
            "--code" if i + 1 < args.len() => {
                enrollment_code = args[i + 1].clone();
                i += 2;
            }
            _ => i += 1,
        }
    }

    if server_url.is_empty() {
        server_url = prompt("HomeSentinel Server URL", Some("http://192.168.1.100:3001"))?;
    }
    if enrollment_code.is_empty() {
        enrollment_code = prompt("Enter 6-character Enrollment Code", None)?;
    }

    let enrollment_code = enrollment_code.trim().to_uppercase();
    if enrollment_code.len() < 4 {
        bail!("Invalid enrollment code. Installation aborted.");
    }

    let hostname = std::env::var("COMPUTERNAME").unwrap_or_else(|_| "WINDOWS-PC".to_string());
    println!("\n[1/4] Validating enrollment code with {server_url}...");

    let client = reqwest::Client::new();
    let res = client
        .post(format!("{}/api/enrollment", server_url.trim_end_matches('/')))
        .json(&json!({
            "code": enrollment_code,
            "name": hostname,
            "hostname": hostname,
            "operatingSystem": "Windows",
            "operatingSystemVersion": "11",
            "agentVersion": "1.0.0"
        }))
        .send()
        .await?;

    if !res.status().is_success() {
        bail!(
            "Enrollment code rejected (HTTP {}). No files were installed.",
            res.status()
        );
    }

    let body: serde_json::Value = res.json().await?;
    let creds = DeviceCredentials {
        device_id: body["deviceId"].as_str().unwrap_or_default().to_string(),
        credential: body["credential"].as_str().unwrap_or_default().to_string(),
        server_url: server_url.clone(),
    };
    println!("      Enrolled! Device ID: {}", creds.device_id);

    println!("[2/4] Creating ProgramData directories & storing DPAPI credentials...");
    paths::ensure_directories()?;
    let protected = protect_data(&serde_json::to_vec(&creds)?)?;
    std::fs::write(paths::credentials_file(), protected)?;

    println!("[3/4] Installing agent binaries to C:\\Program Files\\HomeSentinel\\...");
    let install_dir = PathBuf::from(r"C:\Program Files\HomeSentinel");
    std::fs::create_dir_all(&install_dir)?;

    let src_dir = std::env::current_exe()?
        .parent()
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| PathBuf::from("."));

    for bin in [
        "homesentinel-service.exe",
        "homesentinel-session.exe",
        "homesentinel-lockscreen.exe",
        "homesentinel-screen.exe",
    ] {
        let src = src_dir.join(bin);
        if src.exists() {
            std::fs::copy(&src, install_dir.join(bin))?;
        }
    }

    println!("[4/4] Registering & starting HomeSentinel Agent Service...");
    let service_exe = install_dir.join("homesentinel-service.exe");
    let bin_path = format!("\"{}\"", service_exe.display());

    let _ = Command::new("sc.exe")
        .args(["create", "HomeSentinelAgent", "binPath=", &bin_path, "start=", "auto", "DisplayName=", "HomeSentinel Agent Service"])
        .status();

    let _ = Command::new("sc.exe")
        .args(["failure", "HomeSentinelAgent", "reset=", "86400", "actions=", "restart/5000/restart/10000/restart/30000"])
        .status();

    let _ = Command::new("sc.exe")
        .args(["start", "HomeSentinelAgent"])
        .status();

    println!("\nHomeSentinel Agent installed and started successfully.");
    Ok(())
}
