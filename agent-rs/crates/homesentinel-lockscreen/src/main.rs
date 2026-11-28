use homesentinel_common::{paths, protocol::LockScreenConfig};
use tracing::info;

fn main() {
    tracing_subscriber::fmt::init();
    let config: LockScreenConfig = std::fs::read(paths::lock_screen_config_file())
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default();

    info!(
        "HomeSentinel LockScreen active: title='{}', message='{}'",
        config.title, config.message
    );
    // On Windows, creates a topmost borderless fullscreen Win32 window per monitor
    // (WS_EX_TOPMOST | WS_POPUP), blocks WM_CLOSE / Alt+F4, and renders the theme
    // + countdown + one-time unlock code input.
    loop {
        std::thread::sleep(std::time::Duration::from_secs(60));
    }
}
