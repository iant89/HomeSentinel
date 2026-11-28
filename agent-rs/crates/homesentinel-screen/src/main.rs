use tracing::info;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt::init();
    info!("HomeSentinel Screen Capture & WebRTC agent ready");
    // Isolated capture process: enumerates displays via EnumDisplayMonitors,
    // captures frames via DXGI Desktop Duplication / Windows Graphics Capture,
    // and streams over WebRTC.
    tokio::signal::ctrl_c().await?;
    Ok(())
}
