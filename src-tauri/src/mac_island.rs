//! Keep one transparent surface across both island states. The blank part of
//! a WKWebView still receives clicks, so gate hit testing at the window edge.
use block2::RcBlock;
use objc2::{rc::Retained, runtime::AnyObject, Message};
use objc2_app_kit::{NSEvent, NSEventMask, NSWindow};
use std::{cell::RefCell, ptr::NonNull};
use tauri::WebviewWindow;

struct Region {
    width: f64,
    height: f64,
}

impl Region {
    fn contains(&self, x_from_center: f64, y_from_top: f64) -> bool {
        x_from_center.abs() <= self.width / 2.0 && (0.0..=self.height).contains(&y_from_top)
    }
}

struct Tracking {
    window: Retained<NSWindow>,
    view: WebviewWindow,
    region: Region,
    local: Retained<AnyObject>,
    global: Retained<AnyObject>,
}

impl Tracking {
    fn update(&self, notify: bool) {
        let point = self.window.mouseLocationOutsideOfEventStream();
        let size = self.window.frame().size;
        let inside = self.region.contains(point.x - size.width / 2.0, size.height - point.y);
        if self.window.ignoresMouseEvents() == inside {
            self.window.setIgnoresMouseEvents(!inside);
            // Changing hit testing may suppress WebKit's enter/leave event.
            // Only send boundary changes, never cursor positions or events.
            if notify {
                let event = if inside { "echo-island-enter" } else { "echo-island-leave" };
                let _ = self.view.eval(format!("window.dispatchEvent(new Event('{event}'))"));
            }
        }
    }
}

impl Drop for Tracking {
    fn drop(&mut self) {
        // Tokens are owned by this registration and removed exactly once.
        unsafe {
            NSEvent::removeMonitor(&self.local);
            NSEvent::removeMonitor(&self.global);
        }
        self.window.setIgnoresMouseEvents(false);
    }
}

thread_local! {
    static TRACKING: RefCell<Option<Tracking>> = const { RefCell::new(None) };
}

pub fn stop() {
    TRACKING.with(|slot| drop(slot.take()));
}

fn moved(_: NonNull<NSEvent>) {
    TRACKING.with(|slot| {
        if let Some(tracking) = slot.borrow().as_ref() {
            tracking.update(true);
        }
    });
}

pub fn set_region(
    window: &NSWindow,
    view: &WebviewWindow,
    width: f64,
    height: f64,
) -> Result<(), String> {
    if !window.isVisible() {
        return Ok(());
    }
    TRACKING.with(|slot| {
        let mut current = slot.borrow_mut();
        let region = Region { width, height };
        if let Some(tracking) = current.as_mut() {
            tracking.region = region;
            tracking.update(false);
            return Ok(());
        }
        // Only mouse movement, only while the island is on screen. The local
        // monitor passes the original event through unmodified.
        let global = NSEvent::addGlobalMonitorForEventsMatchingMask_handler(
            NSEventMask::MouseMoved, &RcBlock::new(moved),
        ).ok_or("无法设置胶囊的鼠标穿透")?;
        let local = unsafe {
            NSEvent::addLocalMonitorForEventsMatchingMask_handler(
                NSEventMask::MouseMoved,
                &RcBlock::new(|event: NonNull<NSEvent>| {
                    moved(event);
                    event.as_ptr()
                }),
            )
        };
        let Some(local) = local else {
            unsafe { NSEvent::removeMonitor(&global) };
            return Err("无法设置胶囊的鼠标区域".into());
        };
        let tracking = Tracking {
            window: window.retain(),
            view: view.clone(),
            region,
            local,
            global,
        };
        tracking.update(false);
        *current = Some(tracking);
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compact_only_intercepts_the_visible_strip() {
        let small = Region { width: 309.0, height: 36.0 };
        let large = Region { width: 510.0, height: 206.0 };
        assert!(small.contains(-150.0, 18.0));
        assert!(!small.contains(220.0, 18.0));
        assert!(!small.contains(0.0, 80.0));
        assert!(large.contains(220.0, 80.0));
        assert!(!large.contains(0.0, 215.0));
    }
}
