#![cfg_attr(windows, windows_subsystem = "windows")]

#[cfg(windows)]
mod win32_lock {
    use chrono::{DateTime, Utc};
    use homesentinel_common::{
        paths,
        protocol::{LockPolicy, LockScreenConfig},
    };
    use std::sync::{Mutex, OnceLock};
    use windows::core::{w, PCWSTR};
    use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, RECT, WPARAM};
    use windows::Win32::Graphics::Gdi::{
        BeginPaint, CreateFontW, CreateSolidBrush, DeleteObject, DrawTextW, EndPaint, FillRect,
        InvalidateRect, SelectObject, SetBkMode, SetTextColor, DT_CENTER, DT_SINGLELINE,
        DT_WORDBREAK, PAINTSTRUCT, TRANSPARENT,
    };
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::Input::KeyboardAndMouse::VK_F4;
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DispatchMessageW, GetMessageW, GetSystemMetrics,
        PostQuitMessage, RegisterClassW, SetForegroundWindow, SetTimer, ShowWindow,
        TranslateMessage, CS_HREDRAW, CS_VREDRAW, MSG, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN,
        SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN, SW_SHOW, WM_CHAR, WM_CLOSE, WM_DESTROY, WM_KEYDOWN,
        WM_PAINT, WM_SYSKEYDOWN, WM_TIMER, WNDCLASSW, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_POPUP,
        WS_VISIBLE,
    };

    struct LockState {
        config: LockScreenConfig,
        policy: LockPolicy,
        unlock_input: String,
        status_msg: String,
    }

    static STATE: OnceLock<Mutex<LockState>> = OnceLock::new();

    fn parse_hex_color(hex: &str, fallback: u32) -> COLORREF {
        let clean = hex.trim().trim_start_matches('#');
        if clean.len() == 6 {
            if let (Ok(r), Ok(g), Ok(b)) = (
                u8::from_str_radix(&clean[0..2], 16),
                u8::from_str_radix(&clean[2..4], 16),
                u8::from_str_radix(&clean[4..6], 16),
            ) {
                return COLORREF((r as u32) | ((g as u32) << 8) | ((b as u32) << 16));
            }
        }
        COLORREF(fallback)
    }

    fn format_remaining(expires_at: &Option<String>) -> String {
        let Some(exp) = expires_at else {
            return "Until unlocked by parent".to_string();
        };
        let Ok(dt) = DateTime::parse_from_rfc3339(exp) else {
            return String::new();
        };
        let secs = (dt.with_timezone(&Utc) - Utc::now()).num_seconds().max(0);
        let h = secs / 3600;
        let m = (secs % 3600) / 60;
        let s = secs % 60;
        format!("{h:02}:{m:02}:{s:02}")
    }

    unsafe extern "system" fn wnd_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        match msg {
            WM_CLOSE => LRESULT(0), // Block normal close
            WM_SYSKEYDOWN if wparam.0 == VK_F4.0 as usize => LRESULT(0), // Block Alt+F4
            WM_TIMER => {
                let _ = InvalidateRect(hwnd, None, false);
                let _ = SetForegroundWindow(hwnd);
                LRESULT(0)
            }
            WM_CHAR => {
                let ch = char::from_u32(wparam.0 as u32).unwrap_or('\0');
                if let Some(lock) = STATE.get() {
                    let mut st = lock.lock().unwrap();
                    if ch == '\x08' {
                        st.unlock_input.pop();
                    } else if ch == '\r' {
                        if !st.unlock_input.is_empty() {
                            st.status_msg = "Verifying unlock code...".to_string();
                        }
                    } else if ch.is_ascii_alphanumeric() && st.unlock_input.len() < 12 {
                        st.unlock_input.push(ch.to_ascii_uppercase());
                    }
                }
                let _ = InvalidateRect(hwnd, None, false);
                LRESULT(0)
            }
            WM_KEYDOWN => LRESULT(0),
            WM_PAINT => {
                let mut ps = PAINTSTRUCT::default();
                let hdc = BeginPaint(hwnd, &mut ps);
                if let Some(lock) = STATE.get() {
                    let st = lock.lock().unwrap();
                    let bg = parse_hex_color(&st.config.background_color, 0x0015110F);
                    let fg = parse_hex_color(&st.config.text_color, 0x00F6F4F3);
                    let accent = parse_hex_color(&st.config.accent_color, 0x00F6823B);

                    let brush = CreateSolidBrush(bg);
                    FillRect(hdc, &ps.rcPaint, brush);
                    let _ = DeleteObject(brush);

                    SetBkMode(hdc, TRANSPARENT);

                    let w = ps.rcPaint.right - ps.rcPaint.left;
                    let h = ps.rcPaint.bottom - ps.rcPaint.top;
                    let cx = ps.rcPaint.left + w / 2;
                    let cy = ps.rcPaint.top + h / 2;

                    let title_font = CreateFontW(
                        44, 0, 0, 0, 700, 0, 0, 0, 1, 0, 0, 0, 0, w!("Segoe UI"),
                    );
                    let body_font = CreateFontW(
                        22, 0, 0, 0, 400, 0, 0, 0, 1, 0, 0, 0, 0, w!("Segoe UI"),
                    );

                    // Title
                    SelectObject(hdc, title_font);
                    SetTextColor(hdc, fg);
                    let mut title_w: Vec<u16> = st.config.title.encode_utf16().collect();
                    let mut r_title = RECT {
                        left: cx - 400,
                        top: cy - 160,
                        right: cx + 400,
                        bottom: cy - 100,
                    };
                    DrawTextW(hdc, &mut title_w, &mut r_title, DT_CENTER | DT_SINGLELINE);

                    // Message
                    SelectObject(hdc, body_font);
                    let mut msg_w: Vec<u16> = st.config.message.encode_utf16().collect();
                    let mut r_msg = RECT {
                        left: cx - 380,
                        top: cy - 90,
                        right: cx + 380,
                        bottom: cy - 20,
                    };
                    DrawTextW(hdc, &mut msg_w, &mut r_msg, DT_CENTER | DT_WORDBREAK);

                    // Countdown
                    if st.config.show_countdown {
                        SetTextColor(hdc, accent);
                        SelectObject(hdc, title_font);
                        let rem = format_remaining(&st.policy.expires_at);
                        let mut rem_w: Vec<u16> = rem.encode_utf16().collect();
                        let mut r_rem = RECT {
                            left: cx - 300,
                            top: cy,
                            right: cx + 300,
                            bottom: cy + 60,
                        };
                        DrawTextW(hdc, &mut rem_w, &mut r_rem, DT_CENTER | DT_SINGLELINE);
                    }

                    // Unlock code prompt
                    SetTextColor(hdc, fg);
                    SelectObject(hdc, body_font);
                    let code_line = if st.unlock_input.is_empty() {
                        "Type One-Time Unlock Code + Enter".to_string()
                    } else {
                        format!("Unlock Code: {}", st.unlock_input)
                    };
                    let mut code_w: Vec<u16> = code_line.encode_utf16().collect();
                    let mut r_code = RECT {
                        left: cx - 300,
                        top: cy + 90,
                        right: cx + 300,
                        bottom: cy + 130,
                    };
                    DrawTextW(hdc, &mut code_w, &mut r_code, DT_CENTER | DT_SINGLELINE);

                    let _ = DeleteObject(title_font);
                    let _ = DeleteObject(body_font);
                }
                let _ = EndPaint(hwnd, &ps);
                LRESULT(0)
            }
            WM_DESTROY => {
                PostQuitMessage(0);
                LRESULT(0)
            }
            _ => DefWindowProcW(hwnd, msg, wparam, lparam),
        }
    }

    pub fn run() {
        let config: LockScreenConfig = std::fs::read(paths::lock_screen_config_file())
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();

        let policy: LockPolicy = std::fs::read(paths::policy_file())
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();

        let _ = STATE.set(Mutex::new(LockState {
            config,
            policy,
            unlock_input: String::new(),
            status_msg: String::new(),
        }));

        unsafe {
            let hinstance = GetModuleHandleW(None).unwrap();
            let class_name = w!("HomeSentinelLockScreenClass");
            let wc = WNDCLASSW {
                style: CS_HREDRAW | CS_VREDRAW,
                lpfnWndProc: Some(wnd_proc),
                hInstance: hinstance.into(),
                lpszClassName: class_name,
                ..Default::default()
            };
            RegisterClassW(&wc);

            let vx = GetSystemMetrics(SM_XVIRTUALSCREEN);
            let vy = GetSystemMetrics(SM_YVIRTUALSCREEN);
            let vw = GetSystemMetrics(SM_CXVIRTUALSCREEN);
            let vh = GetSystemMetrics(SM_CYVIRTUALSCREEN);

            let hwnd = CreateWindowExW(
                WS_EX_TOPMOST | WS_EX_TOOLWINDOW,
                class_name,
                PCWSTR::null(),
                WS_POPUP | WS_VISIBLE,
                vx,
                vy,
                vw,
                vh,
                None,
                None,
                hinstance,
                None,
            )
            .unwrap();

            let _ = ShowWindow(hwnd, SW_SHOW);
            let _ = SetForegroundWindow(hwnd);
            SetTimer(hwnd, 1, 1000, None);

            let mut msg = MSG::default();
            while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
    }
}

fn main() {
    #[cfg(windows)]
    win32_lock::run();

    #[cfg(not(windows))]
    {
        tracing_subscriber::fmt::init();
        tracing::info!("homesentinel-lockscreen requires Windows to render the Win32 lock UI.");
    }
}
