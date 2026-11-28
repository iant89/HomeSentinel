use homesentinel_common::paths;
use tracing::info;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt::init();
    info!("HomeSentinel Session Helper starting (IPC pipe: {})", paths::PIPE_NAME);
    // Connects to restricted Named Pipe \\.\pipe\HomeSentinelIPC to coordinate
    // interactive user-session UI lifecycle with the Windows Service.
    tokio::signal::ctrl_c().await?;
    Ok(())
}
