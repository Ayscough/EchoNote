//! A single handoff across two persistent WebViews. AppKit owns window opacity,
//! WebKit owns the notch shape. Never drive window geometry from animation frames.
use block2::RcBlock;
use objc2::MainThreadMarker;
use objc2_app_kit::{
    NSAnimatablePropertyContainer, NSAnimationContext, NSWindow, NSWindowAnimationBehavior,
};
use std::{cell::Cell, ptr::NonNull, time::Duration};
use tauri::{AppHandle, Manager, WebviewWindow};

#[derive(Clone, Copy, Default)]
struct Handoff {
    generation: u32,
    target: Option<&'static str>,
    waiting: bool,
    instant: bool,
}

impl Handoff {
    fn accepts(&self, label: &str, generation: u32) -> bool {
        self.waiting && self.target == Some(label) && self.generation == generation
    }
}

thread_local! {
    static CURRENT: Cell<Handoff> = Cell::default();
}

// The handle belongs to the supplied Tauri window, only borrowed on AppKit's thread.
fn native(window: &WebviewWindow, _: MainThreadMarker) -> tauri::Result<&NSWindow> {
    Ok(unsafe { &*window.ns_window()?.cast::<NSWindow>() })
}

fn notify(window: &WebviewWindow, step: Handoff) -> tauri::Result<()> {
    window.eval(format!(
        "window.dispatchEvent(new CustomEvent('echo-present',{{detail:{{generation:{},instant:{}}}}}))",
        step.generation, step.instant
    ))
}

// A very early click can precede the recorder's first React commit.
pub fn mounted(window: &WebviewWindow) -> tauri::Result<()> {
    let step = CURRENT.get();
    if step.accepts(window.label(), step.generation) {
        notify(window, step)?;
    }
    Ok(())
}

pub fn present(app: &AppHandle, capsule: bool, instant: bool) -> tauri::Result<()> {
    let Some(mtm) = MainThreadMarker::new() else {
        let handle = app.clone();
        return app.run_on_main_thread(move || {
            if let Err(error) = present(&handle, capsule, instant) {
                eprintln!("窗口切换失败: {error}");
            }
        });
    };
    let Some(main) = app.get_webview_window("main") else { return Ok(()) };
    let Some(pill) = app.get_webview_window("recorder") else {
        return super::appearance::restore_main(&main);
    };
    let (incoming, outgoing) = if capsule { (&pill, &main) } else { (&main, &pill) };
    let previous = CURRENT.get();
    if previous.target == Some(incoming.label()) {
        return Ok(());
    }
    if !capsule && !pill.is_visible()? && previous.target.is_none() {
        return super::appearance::restore_main(&main);
    }
    if capsule && !main.is_visible()? && pill.is_visible()? && previous.target.is_none() {
        return Ok(());
    }
    let new = native(incoming, mtm)?;
    let old = native(outgoing, mtm)?;
    for window in [new, old] {
        window.setAnimationBehavior(NSWindowAnimationBehavior::None);
    }
    // Keep the destination barely on screen so WebKit can resume rendering.
    // A completely transparent window can be treated as occluded by AppKit.
    if !new.isVisible() || new.alphaValue() == 0.0 && !previous.waiting {
        new.setAlphaValue(0.01);
    }
    let step = Handoff {
        generation: previous.generation.wrapping_add(1),
        target: Some(if capsule { "recorder" } else { "main" }),
        waiting: true,
        instant,
    };
    CURRENT.set(step);
    if capsule {
        new.orderFrontRegardless();
    } else {
        if let Err(error) = super::appearance::restore_main(&main) {
            cancel(app);
            return Err(error);
        }
    }
    let handle = app.clone();
    // A suspended or failed WebView must never strand the user without a window.
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(if capsule { 1200 } else { 450 }));
        let app = handle.clone();
        let _ = handle.run_on_main_thread(move || {
            let now = CURRENT.get();
            if now.waiting && now.generation == step.generation {
                super::mac_island::stop();
                cancel(&app);
                if let Some(main) = app.get_webview_window("main") {
                    let _ = super::appearance::restore_main(&main);
                }
                if let Some(pill) = app.get_webview_window("recorder") {
                    let _ = pill.hide();
                }
            }
        });
    });
    notify(incoming, step)
}

pub fn cancel(app: &AppHandle) {
    let previous = CURRENT.get();
    CURRENT.set(Handoff { generation: previous.generation.wrapping_add(1), ..Default::default() });
    let Some(mtm) = MainThreadMarker::new() else { return };
    for label in ["main", "recorder"] {
        if let Some(window) = app.get_webview_window(label) {
            if let Ok(ns) = native(&window, mtm) {
                ns.setAlphaValue(1.0);
            }
        }
    }
}

pub fn painted(window: &WebviewWindow, generation: u32, reduced: bool) -> tauri::Result<()> {
    let step = CURRENT.get();
    if !step.accepts(window.label(), generation) {
        return Ok(());
    }
    let Some(mtm) = MainThreadMarker::new() else { return Ok(()) };
    let label = if window.label() == "main" { "recorder" } else { "main" };
    let Some(outgoing) = window.app_handle().get_webview_window(label) else { return Ok(()) };
    let new = native(window, mtm)?;
    let old = native(&outgoing, mtm)?;
    CURRENT.set(Handoff { waiting: false, ..step });
    let source = outgoing.clone();
    let finish = move || {
        // A rapid reverse must not let the earlier completion hide the new target.
        if CURRENT.get().generation != generation {
            return;
        }
        CURRENT.set(Handoff { target: None, waiting: false, ..step });
        if source.label() == "recorder" {
            super::mac_island::stop();
        }
        let _ = source.hide();
        if let Ok(ns) = native(&source, mtm) {
            ns.setAlphaValue(1.0);
        }
    };
    if reduced || step.instant {
        new.setAlphaValue(1.0);
        finish();
    } else {
        let changes = RcBlock::new(move |context: NonNull<NSAnimationContext>| {
            // AppKit supplies the live context synchronously for this group.
            unsafe { context.as_ref() }.setDuration(0.15);
            new.animator().setAlphaValue(1.0);
            old.animator().setAlphaValue(0.0);
        });
        let done = RcBlock::new(finish);
        NSAnimationContext::runAnimationGroup_completionHandler(&changes, Some(&done));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_current_destination_can_start_transition_once() {
        let mut state = Handoff {
            generation: 4, target: Some("recorder"), waiting: true, instant: false,
        };
        assert!(!state.accepts("main", 4));
        assert!(!state.accepts("recorder", 3));
        assert!(state.accepts("recorder", 4));
        state.waiting = false;
        assert!(!state.accepts("recorder", 4));
    }
}
