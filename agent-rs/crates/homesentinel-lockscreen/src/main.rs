#![cfg_attr(windows, windows_subsystem = "windows")]

#[cfg(windows)]
mod win32_lock {
    use chrono::{DateTime, Local, Utc};
    use homesentinel_common::{
        paths,
        protocol::{LockPolicy, LockScreenConfig},
    };
    use std::sync::{Mutex, OnceLock};
    use windows::core::{w, PCWSTR};
    use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, RECT, WPARAM};
    use windows::Win32::Graphics::Gdi::{
        BeginPaint, BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, CreateFontW,
        CreatePen, CreateSolidBrush, DeleteDC, DeleteObject, DrawTextW, Ellipse, EndPaint,
        FillRect, InvalidateRect, RoundRect, SelectObject, SetBkMode, SetTextColor, DT_CENTER,
        DT_SINGLELINE, DT_VCENTER, DT_WORDBREAK, PAINTSTRUCT, PS_SOLID, SRCCOPY, TRANSPARENT,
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
            return "Locked by Parent".to_string();
        };
        let Ok(dt) = DateTime::parse_from_rfc3339(exp) else {
            return "Locked by Parent".to_string();
        };
        let secs = (dt.with_timezone(&Utc) - Utc::now()).num_seconds().max(0);
        let h = secs / 3600;
        let m = (secs % 3600) / 60;
        let s = secs % 60;
        format!("Unlocks in {h:02}:{m:02}:{s:02}")
    }

    unsafe extern "system" fn wnd_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        match msg {
            WM_CLOSE => LRESULT(0),
            WM_SYSKEYDOWN if wparam.0 == VK_F4.0 as usize => LRESULT(0),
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
                        // Future: submit unlock code to service over named pipe
                        st.unlock_input.clear();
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
                let w = ps.rcPaint.right - ps.rcPaint.left;
                let h = ps.rcPaint.bottom - ps.rcPaint.top;

                // Offscreen double-buffer for flicker-free rendering
                let mem_dc = CreateCompatibleDC(hdc);
                let mem_bmp = CreateCompatibleBitmap(hdc, w, h);
                let old_bmp = SelectObject(mem_dc, mem_bmp);

                if let Some(lock) = STATE.get() {
                    let st = lock.lock().unwrap();
                    let bg = parse_hex_color(&st.config.background_color, 0x0017100C);
                    let fg = parse_hex_color(&st.config.text_color, 0x00F6F4F3);
                    let accent = parse_hex_color(&st.config.accent_color, 0x00F6823B);
                    let card_bg = COLORREF(0x00241C16);
                    let card_border = COLORREF(0x003B2F26);
                    let muted_fg = COLORREF(0x00B8A394);
                    let input_bg = COLORREF(0x0019130F);

                    let full_rect = RECT { left: 0, top: 0, right: w, bottom: h };
                    let bg_brush = CreateSolidBrush(bg);
                    FillRect(mem_dc, &full_rect, bg_brush);
                    let _ = DeleteObject(bg_brush);
                    SetBkMode(mem_dc, TRANSPARENT);

                    let cx = w / 2;
                    let cy = h / 2;

                    // Windows 11-style large clock & date at top
                    let now = Local::now();
                    let clock_font = CreateFontW(84, 0, 0, 0, 600, 0, 0, 0, 1, 0, 0, 0, 0, w!("Segoe UI"));
                    let date_font = CreateFontW(22, 0, 0, 0, 400, 0, 0, 0, 1, 0, 0, 0, 0, w!("Segoe UI"));
                    let title_font = CreateFontW(28, 0, 0, 0, 600, 0, 0, 0, 1, 0, 0, 0, 0, w!("Segoe UI"));
                    let body_font = CreateFontW(17, 0, 0, 0, 400, 0, 0, 0, 1, 0, 0, 0, 0, w!("Segoe UI"));

                    SelectObject(mem_dc, clock_font);
                    SetTextColor(mem_dc, fg);
                    let mut clock_w: Vec<u16> = now.format("%H:%M").to_string().encode_utf16().collect();
                    let mut r_clock = RECT { left: cx - 250, top: 64, right: cx + 250, bottom: 155 };
                    DrawTextW(mem_dc, &mut clock_w, &mut r_clock, DT_CENTER | DT_SINGLELINE);

                    SelectObject(mem_dc, date_font);
                    SetTextColor(mem_dc, muted_fg);
                    let mut date_w: Vec<u16> = now.format("%A, %B %-d").to_string().encode_utf16().collect();
                    let mut r_date = RECT { left: cx - 250, top: 154, right: cx + 250, bottom: 186 };
                    DrawTextW(mem_dc, &mut date_w, &mut r_date, DT_CENTER | DT_SINGLELINE);

                    // Centered acrylic-style card
                    let card_brush = CreateSolidBrush(card_bg);
                    let card_pen = CreatePen(PS_SOLID, 1, card_border);
                    SelectObject(mem_dc, card_brush);
                    SelectObject(mem_dc, card_pen);
                    RoundRect(mem_dc, cx - 230, cy - 110, cx + 230, cy + 190, 20, 20);
                    let _ = DeleteObject(card_brush);
                    let _ = DeleteObject(card_pen);

                    // Circular avatar / shield badge
                    let badge_brush = CreateSolidBrush(accent);
                    let badge_pen = CreatePen(PS_SOLID, 1, accent);
                    SelectObject(mem_dc, badge_brush);
                    SelectObject(mem_dc, badge_pen);
                    Ellipse(mem_dc, cx - 32, cy - 82, cx + 32, cy - 18);
                    let _ = DeleteObject(badge_brush);
                    let _ = DeleteObject(badge_pen);

                    // Title
                    SelectObject(mem_dc, title_font);
                    SetTextColor(mem_dc, fg);
                    let mut title_w: Vec<u16> = st.config.title.encode_utf16().collect();
                    let mut r_title = RECT { left: cx - 200, top: cy - 4, right: cx + 200, bottom: cy + 34 };
                    DrawTextW(mem_dc, &mut title_w, &mut r_title, DT_CENTER | DT_SINGLELINE);

                    // Message
                    SelectObject(mem_dc, body_font);
                    SetTextColor(mem_dc, muted_fg);
                    let mut msg_w: Vec<u16> = st.config.message.encode_utf16().collect();
                    let mut r_msg = RECT { left: cx - 190, top: cy + 38, right: cx + 190, bottom: cy + 84 };
                    DrawTextW(mem_dc, &mut msg_w, &mut r_msg, DT_CENTER | DT_WORDBREAK);

                    // Countdown
                    if st.config.show_countdown {
                        SetTextColor(mem_dc, accent);
                        let rem = format_remaining(&st.policy.expires_at);
                        let mut rem_w: Vec<u16> = rem.encode_utf16().collect();
                        let mut r_rem = RECT { left: cx - 190, top: cy + 88, right: cx + 190, bottom: cy + 114 };
                        DrawTextW(mem_dc, &mut rem_w, &mut r_rem, DT_CENTER | DT_SINGLELINE);
                    }

                    // Windows-style rounded unlock code input box
                    let in_brush = CreateSolidBrush(input_bg);
                    let in_pen = CreatePen(PS_SOLID, 1, card_border);
                    SelectObject(mem_dc, in_brush);
                    SelectObject(mem_dc, in_pen);
                    RoundRect(mem_dc, cx - 150, cy + 126, cx + 150, cy + 164, 10, 10);
                    let _ = DeleteObject(in_brush);
                    let _ = DeleteObject(in_pen);

                    SetTextColor(mem_dc, if st.unlock_input.is_empty() { muted_fg } else { fg });
                    let code_line = if st.unlock_input.is_empty() {
                        "One-time unlock code".to_string()
                    } else {
                        st.unlock_input.clone()
                    };
                    let mut code_w: Vec<u16> = code_line.encode_utf16().collect();
                    let mut r_code = RECT { left: cx - 140, top: cy + 126, right: cx + 140, bottom: cy + 164 };
                    DrawTextW(mem_dc, &mut code_w, &mut r_code, DT_CENTER | DT_SINGLELINE | DT_VCENTER);

                    let _ = DeleteObject(clock_font);
                    let _ = DeleteObject(date_font);
                    let _ = DeleteObject(title_font);
                    let _ = DeleteObject(body_font);
                }

                let _ = BitBlt(hdc, 0, 0, w, h, mem_dc, 0, 0, SRCCOPY);
                SelectObject(mem_dc, old_bmp);
                let _ = DeleteObject(mem_bmp);
                let _ = DeleteDC(mem_dc);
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
