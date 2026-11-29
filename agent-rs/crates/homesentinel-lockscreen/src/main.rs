mod policy;
mod unlock;

use homesentinel_common::{
    paths,
    protocol::{LockPolicy, LockScreenConfig},
};
use iced::{
    alignment::{Horizontal, Vertical},
    application,
    border::Radius,
    time,
    widget::{button, column, container, image, row, text, text_input},
    window, Background, Border, Color, Element, Fill, Subscription, Task, Theme,
};
use std::time::{Duration, Instant};
use tracing::{error, info, warn};

const WINDOW_TITLE: &str = "Windows Lock Screen";

/// How often the policy file is re-read and the countdown refreshed.
const POLL_INTERVAL: Duration = Duration::from_millis(500);

/// Wrong codes allowed before the lock-out backoff starts.
const FREE_ATTEMPTS: u32 = 3;

/// Upper bound on the lock-out backoff.
const MAX_LOCKOUT: Duration = Duration::from_secs(300);

/// Optional wallpaper, looked up next to the executable.
const WALLPAPER_FILE: &str = "lockscreen.jpg";

#[derive(Debug, Clone)]
enum Message {
    Tick,
    CodeChanged(String),
    SubmitCode,
    CodeChecked(bool),
    /// The window manager asked to close. Ignored, so the screen can't be closed.
    CloseRequested,
}

struct LockScreen {
    config: LockScreenConfig,
    policy: LockPolicy,
    remaining: Option<Duration>,

    unlock_code: String,
    error_message: Option<String>,
    checking: bool,

    failed_attempts: u32,
    locked_out_until: Option<Instant>,

    wallpaper: Option<image::Handle>,
}

impl LockScreen {
    fn new() -> Self {
        let config = read_config();
        let policy = policy::read().unwrap_or_else(policy::locked_fallback);
        let remaining = remaining_for(&policy);

        Self {
            config,
            policy,
            remaining,

            unlock_code: String::new(),
            error_message: None,
            checking: false,

            failed_attempts: 0,
            locked_out_until: None,

            wallpaper: load_wallpaper(),
        }
    }

    fn update(&mut self, message: Message) -> Task<Message> {
        match message {
            Message::Tick => {
                // Keep the last known policy if the file is briefly unreadable.
                if let Some(policy) = policy::read() {
                    self.policy = policy;
                }

                if self.policy.lock_state != "LOCKED" {
                    info!("policy is no longer LOCKED; closing lock screen");
                    std::process::exit(0);
                }

                self.remaining = remaining_for(&self.policy);
                if self.remaining == Some(Duration::ZERO) {
                    info!("lock period has elapsed; closing lock screen");
                    std::process::exit(0);
                }

                if let Some(until) = self.locked_out_until {
                    if Instant::now() >= until {
                        self.locked_out_until = None;
                        self.error_message = None;
                    }
                }
            }

            Message::CodeChanged(code) => {
                self.unlock_code = code;
                if !self.is_locked_out() {
                    self.error_message = None;
                }
            }

            Message::SubmitCode => {
                if self.checking || self.is_locked_out() || self.unlock_code.is_empty() {
                    return Task::none();
                }
                let code = std::mem::take(&mut self.unlock_code);
                self.checking = true;
                return Task::perform(
                    async move { unlock::verify(&code) },
                    Message::CodeChecked,
                );
            }

            Message::CodeChecked(true) => {
                if let Err(e) = policy::write_unlocked() {
                    error!("could not write unlocked policy: {e}");
                    self.checking = false;
                    self.error_message = Some(
                        "Could not unlock this device. Contact your parent.".to_string(),
                    );
                    return Task::none();
                }
                unlock::consume_record();
                info!("device unlocked with local code");
                std::process::exit(0);
            }

            Message::CodeChecked(false) => {
                self.checking = false;
                self.failed_attempts += 1;
                self.error_message = Some("The unlock code is incorrect.".to_string());

                if self.failed_attempts > FREE_ATTEMPTS {
                    let exponent = (self.failed_attempts - FREE_ATTEMPTS).min(16);
                    let wait = Duration::from_secs(1u64 << exponent).min(MAX_LOCKOUT);
                    self.locked_out_until = Some(Instant::now() + wait);
                    self.error_message = Some(format!(
                        "Too many attempts. Try again in {} seconds.",
                        wait.as_secs()
                    ));
                }
            }

            Message::CloseRequested => {}
        }

        Task::none()
    }

    fn is_locked_out(&self) -> bool {
        self.locked_out_until
            .is_some_and(|until| Instant::now() < until)
    }

    fn subscription(&self) -> Subscription<Message> {
        Subscription::batch([
            time::every(POLL_INTERVAL).map(|_| Message::Tick),
            window::close_requests().map(|_| Message::CloseRequested),
        ])
    }

    fn view(&self) -> Element<'_, Message> {
        let background: Element<'_, Message> = match &self.wallpaper {
            Some(handle) => image(handle.clone())
                .width(Fill)
                .height(Fill)
                .content_fit(iced::ContentFit::Cover)
                .into(),
            None => container(column![])
                .width(Fill)
                .height(Fill)
                .style(|_theme| container::Style {
                    background: Some(Background::Color(Color::from_rgb(0.03, 0.07, 0.13))),
                    ..Default::default()
                })
                .into(),
        };

        let dimmer = container(container(column![]).width(Fill).height(Fill))
            .width(Fill)
            .height(Fill)
            .style(|_theme| container::Style {
                background: Some(Background::Color(Color::from_rgba(0.0, 0.0, 0.0, 0.28))),
                ..Default::default()
            });

        let muted = Color::from_rgba(1.0, 1.0, 1.0, 0.78);

        let mut content = column![
            centered("🔒".to_string(), 52.0, Color::WHITE),
            text("").height(18),
            centered(self.config.title.clone(), 32.0, Color::WHITE),
        ]
        .width(Fill)
        .align_x(Horizontal::Center);

        if !self.config.message.is_empty() {
            content = content.push(centered(
                self.config.message.clone(),
                18.0,
                Color::from_rgba(1.0, 1.0, 1.0, 0.75),
            ));
        }

        if self.config.show_lock_reason {
            if let Some(reason) = self.policy.reason.as_deref().filter(|r| !r.is_empty()) {
                content = content.push(centered(
                    format!("Reason: {reason}"),
                    16.0,
                    Color::from_rgba(1.0, 1.0, 1.0, 0.75),
                ));
            }
        }

        if self.config.show_countdown {
            let timer: Element<'_, Message> = match self.remaining {
                Some(remaining) => column![
                    centered(format_remaining(remaining), 64.0, Color::WHITE),
                    centered("Time Remaining".to_string(), 20.0, muted),
                ]
                .spacing(2)
                .align_x(Horizontal::Center)
                .into(),
                None => centered(
                    "Locked until a parent unlocks this device".to_string(),
                    20.0,
                    muted,
                ),
            };
            content = content.push(timer);
        }

        let input = text_input("Enter Unlock Code", &self.unlock_code)
            .secure(true)
            .on_input(Message::CodeChanged)
            .on_submit(Message::SubmitCode)
            .padding(18)
            .size(20)
            .width(Fill)
            .style(|_theme, status| {
                let focused = matches!(status, text_input::Status::Focused);

                text_input::Style {
                    background: Background::Color(Color::from_rgba(0.05, 0.12, 0.24, 0.58)),

                    border: Border {
                        color: if focused {
                            Color::from_rgb(0.35, 0.68, 1.0)
                        } else {
                            Color::from_rgba(0.80, 0.90, 1.0, 0.55)
                        },
                        width: if focused { 2.0 } else { 1.0 },
                        radius: Radius::from(14.0),
                    },

                    icon: Color::from_rgba(1.0, 1.0, 1.0, 0.8),
                    placeholder: Color::from_rgba(1.0, 1.0, 1.0, 0.65),
                    value: Color::WHITE,
                    selection: Color::from_rgba(0.25, 0.55, 1.0, 0.40),
                }
            });

        let submit_button = button(
            text("→")
                .size(28)
                .width(Fill)
                .height(Fill)
                .align_x(Horizontal::Center)
                .align_y(Vertical::Center),
        )
        .width(58)
        .height(58)
        .on_press(Message::SubmitCode)
        .style(|_theme, status| {
            let hovered = matches!(status, button::Status::Hovered);

            button::Style {
                background: Some(Background::Color(if hovered {
                    Color::from_rgba(0.25, 0.55, 1.0, 0.70)
                } else {
                    Color::from_rgba(0.20, 0.45, 0.90, 0.45)
                })),
                text_color: Color::WHITE,
                border: Border {
                    color: Color::from_rgba(1.0, 1.0, 1.0, 0.30),
                    width: 1.0,
                    radius: Radius::from(29.0),
                },
                shadow: iced::Shadow::default(),
            }
        });

        let input_row = row![input, submit_button]
            .spacing(12)
            .width(620)
            .align_y(Vertical::Center);

        let error: Element<'_, Message> = match &self.error_message {
            Some(message) => centered(message.clone(), 15.0, Color::from_rgb(1.0, 0.55, 0.55)),
            None => text("").size(15).width(Fill).into(),
        };

        content = content
            .push(text("").height(70))
            .push(input_row)
            .push(error);

        let foreground = container(
            container(content)
                .width(Fill)
                .max_width(1000)
                .padding(30)
                .align_x(Horizontal::Center),
        )
        .width(Fill)
        .height(Fill)
        .align_x(Horizontal::Center)
        .align_y(Vertical::Center);

        container(iced::widget::stack![background, dimmer, foreground])
            .width(Fill)
            .height(Fill)
            .into()
    }
}

fn centered(content: String, size: f32, color: Color) -> Element<'static, Message> {
    text(content)
        .size(size)
        .width(Fill)
        .align_x(Horizontal::Center)
        .color(color)
        .into()
}

/// Time until the policy's `expiresAt`, or `None` if the lock has no expiry.
fn remaining_for(policy: &LockPolicy) -> Option<Duration> {
    policy::expires_at(policy).map(|end| {
        (end - chrono::Utc::now())
            .to_std()
            .unwrap_or(Duration::ZERO)
    })
}

fn read_config() -> LockScreenConfig {
    std::fs::read(paths::lock_screen_config_file())
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

/// Loads the wallpaper from the directory containing the executable, so it
/// doesn't depend on the current working directory. Falls back to a plain background.
fn load_wallpaper() -> Option<image::Handle> {
    let path = std::env::current_exe().ok()?.parent()?.join(WALLPAPER_FILE);
    match std::fs::read(&path) {
        Ok(bytes) => Some(image::Handle::from_bytes(bytes)),
        Err(e) => {
            warn!("wallpaper {} not loaded: {e}", path.display());
            None
        }
    }
}

fn format_remaining(remaining: Duration) -> String {
    let total_seconds = remaining.as_secs();
    let hours = total_seconds / 3600;
    let minutes = (total_seconds % 3600) / 60;
    let seconds = total_seconds % 60;

    if hours > 0 {
        format!("{}h {:02}m {:02}s", hours, minutes, seconds)
    } else if minutes > 0 {
        format!("{:02}m {:02}s", minutes, seconds)
    } else {
        format!("{:02}s", seconds)
    }
}

fn set_unlock_code() -> Result<(), String> {
    let mut line = String::new();
    std::io::stdin()
        .read_line(&mut line)
        .map_err(|e| e.to_string())?;
    let code = line.trim_end_matches(&['\r', '\n'][..]);
    if code.is_empty() {
        return Err("no code provided on stdin".to_string());
    }
    unlock::write_record(code).map_err(|e| format!("could not write unlock record: {e}"))?;
    println!("Unlock code updated.");
    Ok(())
}

fn update(state: &mut LockScreen, message: Message) -> Task<Message> {
    state.update(message)
}

fn view(state: &LockScreen) -> Element<'_, Message> {
    state.view()
}

fn subscription(state: &LockScreen) -> Subscription<Message> {
    state.subscription()
}

fn theme(_state: &LockScreen) -> Theme {
    Theme::Dark
}

fn main() -> iced::Result {
    tracing_subscriber::fmt::init();

    // Usage: echo <code> | homesentinel-lockscreen.exe --set-unlock-code
    // The code is read from stdin so it doesn't appear in the process list.
    if std::env::args().nth(1).as_deref() == Some("--set-unlock-code") {
        if let Err(e) = set_unlock_code() {
            eprintln!("{e}");
            std::process::exit(1);
        }
        return Ok(());
    }

    // iced 0.13: the title is the first argument to `application`, and the
    // initial state is supplied to `run_with`.
    application(WINDOW_TITLE, update, view)
        .theme(theme)
        .subscription(subscription)
        .window(window::Settings {
            size: iced::Size::new(1920.0, 1080.0),
            decorations: false,
            resizable: false,
            level: window::Level::AlwaysOnTop,
            exit_on_close_request: false,
            ..Default::default()
        })
        .run_with(|| (LockScreen::new(), go_fullscreen()))
}

/// iced 0.13 has no fullscreen setting in `window::Settings`, so the window
/// is switched to fullscreen once it exists.
fn go_fullscreen() -> Task<Message> {
    window::get_latest().and_then(|id| match id {
        Some(id) => window::change_mode(id, window::Mode::Fullscreen),
        None => Task::none(),
    })
}
