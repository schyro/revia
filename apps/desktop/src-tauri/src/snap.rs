//! Windows 11 Snap Layouts for the app-drawn maximize button.
//!
//! Windows offers the layouts only over a window that answers `WM_NCHITTEST` with
//! `HTMAXBUTTON`, and WebView2 covers the whole client area with its own window. So an
//! invisible child window sits exactly over the button and answers for it. It also takes
//! the mouse away from the page, so it reports hovering back and maximizes on a click.

use tauri::WebviewWindow;

/// The button's place in the window, in physical pixels.
#[derive(serde::Deserialize)]
pub struct ButtonRect {
    x: i32,
    y: i32,
    width: i32,
    height: i32,
}

/// Places the hit area over the maximize button; `None` removes it. Does nothing outside
/// Windows. Not async, so it runs on the main thread, which has to own the window.
#[tauri::command]
pub fn set_maximize_button(window: WebviewWindow, rect: Option<ButtonRect>) -> Result<(), String> {
    #[cfg(windows)]
    return overlay::place(&window, rect).map_err(|error| error.to_string());
    #[cfg(not(windows))]
    {
        let _ = (window, rect.map(|r| (r.x, r.y, r.width, r.height)));
        Ok(())
    }
}

#[cfg(windows)]
mod overlay {
    use super::ButtonRect;
    use std::sync::OnceLock;
    use std::sync::atomic::{AtomicBool, Ordering};
    use tauri::{Emitter, WebviewWindow};
    use windows::Win32::Foundation::{HINSTANCE, HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::Input::KeyboardAndMouse::{TME_LEAVE, TME_NONCLIENT, TRACKMOUSEEVENT, TrackMouseEvent};
    use windows::Win32::UI::WindowsAndMessaging::*;
    use windows::core::{PCWSTR, w};

    const CLASS_NAME: PCWSTR = w!("REVIA_MAXIMIZE_BUTTON");
    /// The window tauri-runtime-wry adds along the edges of undecorated windows.
    const RESIZE_BORDER_CLASS: PCWSTR = w!("TAURI_DRAG_RESIZE_BORDERS");
    /// Tells the page whether the pointer is over the button.
    const HOVER_EVENT: &str = "maximize-button-hover";

    static WINDOW: OnceLock<WebviewWindow> = OnceLock::new();
    static HOVERED: AtomicBool = AtomicBool::new(false);
    static PRESSED: AtomicBool = AtomicBool::new(false);

    pub fn place(window: &WebviewWindow, rect: Option<ButtonRect>) -> tauri::Result<()> {
        let parent = window.hwnd()?;
        let existing = unsafe { FindWindowExW(Some(parent), None, CLASS_NAME, None) }.ok();
        let Some(rect) = rect else {
            if let Some(child) = existing {
                set_hovered(false);
                let _ = unsafe { DestroyWindow(child) };
            }
            return Ok(());
        };
        let child = match existing {
            Some(child) => child,
            None => {
                let _ = WINDOW.set(window.clone());
                create(parent).map_err(|error| tauri::Error::Anyhow(error.into()))?
            }
        };
        // Above the webview's window, or the webview would get the mouse first, but below
        // Tauri's resize border, so the window still resizes from the edge over the button.
        let border = unsafe { FindWindowExW(Some(parent), None, RESIZE_BORDER_CLASS, None) }.unwrap_or(HWND_TOP);
        let _ = unsafe { SetWindowPos(child, Some(border), rect.x, rect.y, rect.width, rect.height, SWP_NOACTIVATE) };
        Ok(())
    }

    fn create(parent: HWND) -> windows::core::Result<HWND> {
        unsafe {
            let instance = HINSTANCE(GetModuleHandleW(None)?.0);
            // No background brush: the window never paints, so the page's button shows through.
            let class = WNDCLASSW {
                lpfnWndProc: Some(window_proc),
                hInstance: instance,
                hCursor: LoadCursorW(None, IDC_ARROW)?,
                lpszClassName: CLASS_NAME,
                ..Default::default()
            };
            // Fails when the class exists from an earlier call, which is fine.
            RegisterClassW(&class);
            CreateWindowExW(
                WINDOW_EX_STYLE::default(),
                CLASS_NAME,
                None,
                WS_CHILD | WS_VISIBLE | WS_CLIPSIBLINGS,
                0,
                0,
                0,
                0,
                Some(parent),
                None,
                Some(instance),
                None,
            )
        }
    }

    fn set_hovered(hovered: bool) {
        if HOVERED.swap(hovered, Ordering::Relaxed) != hovered
            && let Some(window) = WINDOW.get()
        {
            let _ = window.emit_to(window.label(), HOVER_EVENT, hovered);
        }
    }

    unsafe extern "system" fn window_proc(hwnd: HWND, message: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        match message {
            WM_NCHITTEST => return LRESULT(HTMAXBUTTON as isize),
            WM_NCMOUSEMOVE => {
                if !HOVERED.load(Ordering::Relaxed) {
                    let mut track = TRACKMOUSEEVENT {
                        cbSize: size_of::<TRACKMOUSEEVENT>() as u32,
                        dwFlags: TME_LEAVE | TME_NONCLIENT,
                        hwndTrack: hwnd,
                        dwHoverTime: 0,
                    };
                    let _ = unsafe { TrackMouseEvent(&mut track) };
                    set_hovered(true);
                }
            }
            WM_NCMOUSELEAVE => {
                PRESSED.store(false, Ordering::Relaxed);
                set_hovered(false);
            }
            // The default handling would draw and track a classic caption button.
            WM_NCLBUTTONDOWN | WM_NCLBUTTONDBLCLK => {
                PRESSED.store(true, Ordering::Relaxed);
                return LRESULT(0);
            }
            WM_NCLBUTTONUP => {
                if PRESSED.swap(false, Ordering::Relaxed)
                    && let Ok(parent) = unsafe { GetParent(hwnd) }
                {
                    let command = if unsafe { IsZoomed(parent) }.as_bool() { SC_RESTORE } else { SC_MAXIMIZE };
                    let _ = unsafe { PostMessageW(Some(parent), WM_SYSCOMMAND, WPARAM(command as usize), LPARAM(0)) };
                }
                return LRESULT(0);
            }
            _ => {}
        }
        unsafe { DefWindowProcW(hwnd, message, wparam, lparam) }
    }
}
