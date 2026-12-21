//! Exact click-through regions for the notch and dock windows on Linux.
//!
//! Windows gets this from a hit test in `process_mouse_move`: it flips
//! `WS_EX_TRANSPARENT` per cursor move while the window keeps its size. GTK has
//! no per-pixel hit test, and toggling the whole window with
//! `set_ignore_cursor_events` (what NuvoraOS used to do) has two problems:
//!
//! * the notch window is 1920x420 and the dock window is 1920x600, so every
//!   pixel of those boxes that is only transparent swallowed the clicks that
//!   should have reached the app underneath;
//! * on Wayland there is no global pointer position at all, so the old watcher
//!   could not even tell where the cursor was and left the window fully opaque.
//!
//! Setting the input region on the compositor side fixes both: the window keeps
//! its size, the webview only receives events inside the rectangles we list, and
//! everything else falls through to whatever is below. It also works on Wayland
//! (`wl_surface.set_input_region`) and does not need a pointer poll.
//!
//! The region is applied to the toplevel `GdkWindow` *and* every descendant Gdk
//! window. GTK does not propagate an input shape to child windows, and WebKitGTK
//! can put its surface in a child window (accelerated compositing), so shaping
//! only the toplevel would leave the webview swallowing clicks.
//!
//! Rectangles are in window device pixels, the same space `GdkWindow::width()`
//! reports, so the caller multiplies its CSS pixels by the scale factor.

use gtk::gdk;
use tauri::WebviewWindow;

/// How deep the child-window walk goes. WebKit nests two or three levels deep;
/// the limit only exists so a broken tree cannot spin forever.
const MAX_DEPTH: u8 = 6;

/// Replaces the window's input region with `rects` (device pixels).
///
/// Returns false when the window is not realised yet (created hidden, or the
/// compositor has not mapped it), in which case the caller retries on a later
/// tick instead of leaving a half-shaped window behind.
pub fn apply_input_shape(win: &WebviewWindow, rects: &[(i32, i32, i32, i32)]) -> bool {
    use gtk::prelude::*;

    let Ok(gtk_win) = win.gtk_window() else {
        return false;
    };
    let Some(gdk_win) = gtk_win.window() else {
        return false;
    };

    let region = gdk::cairo::Region::create();
    for &(x, y, width, height) in rects {
        if width <= 0 || height <= 0 {
            continue;
        }
        let rect = gdk::cairo::RectangleInt::new(x, y, width, height);
        let _ = region.union_rectangle(&rect);
    }

    // An empty region is a fully click-through window, which is exactly what a
    // hidden notch needs.
    shape_tree(&gdk_win, &region, 0, 0, 0);
    true
}

/// Applies `region` (expressed in the toplevel's coordinates) to `window` and
/// its children. `origin_x/y` is where this window sits inside the toplevel, so
/// the region has to be shifted by the negative origin for this window.
fn shape_tree(window: &gdk::Window, region: &gdk::cairo::Region, origin_x: i32, origin_y: i32, depth: u8) {
    window.input_shape_combine_region(region, -origin_x, -origin_y);

    if depth >= MAX_DEPTH {
        return;
    }
    for child in window.children() {
        let (x, y) = child.position();
        shape_tree(&child, region, origin_x + x, origin_y + y, depth + 1);
    }
}
