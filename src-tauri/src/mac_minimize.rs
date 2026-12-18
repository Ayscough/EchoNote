//! Send the yellow button and Window > Minimize to the same action as the sidebar.
//! Handling the action before miniaturization keeps a window tile out of the Dock.
use objc2::{
    define_class, msg_send, rc::Retained, runtime::AnyObject, sel, DefinedClass,
    MainThreadMarker, MainThreadOnly,
};
use objc2_app_kit::{NSApplication, NSWindow, NSWindowButton};
use objc2_foundation::NSObject;
use std::cell::OnceCell;
use std::sync::atomic::Ordering;
use tauri::{AppHandle, Manager, WebviewWindow};

define_class!(
    #[unsafe(super(NSObject))]
    #[name = "EchoNoteMinimizeTarget"]
    #[thread_kind = MainThreadOnly]
    #[ivars = AppHandle]
    struct MinimizeTarget;

    impl MinimizeTarget {
        #[unsafe(method(echoMinimizeMenu:))]
        fn minimize_menu(&self, sender: Option<&AnyObject>) {
            let Some(main) = self.ivars().get_webview_window("main") else { return };
            let app = NSApplication::sharedApplication(self.mtm());
            // During activation AppKit can temporarily report no key window.
            // Respect dialogs, but still route the menu when only the owner is visible.
            if let Some(key) = app.keyWindow() {
                if !main.ns_window().is_ok_and(|ptr| std::ptr::eq(&*key, ptr.cast::<NSWindow>())) {
                    key.performMiniaturize(sender);
                    return;
                }
            }
            if main.is_visible().unwrap_or(false) {
                self.route_minimize(sender);
            }
        }

        #[unsafe(method(echoMinimize:))]
        fn minimize(&self, sender: Option<&AnyObject>) {
            self.route_minimize(sender);
        }
    }
);

impl MinimizeTarget {
    fn route_minimize(&self, sender: Option<&AnyObject>) {
        let app = self.ivars();
        let Some(main) = app.get_webview_window("main") else { return };
        let Ok(ptr) = main.ns_window() else { return };
        // AppKit calls target actions on the UI thread. The main WebView owns this NSWindow.
        let window = unsafe { &*ptr.cast::<NSWindow>() };
        if !app.state::<super::MinimizePreference>().0.load(Ordering::Relaxed) {
            window.miniaturize(sender);
            return;
        }
        if let Err(error) = super::enter_capsule(app) {
            eprintln!("无法切换到胶囊: {error}");
        }
    }
}

// NSControl and NSMenuItem keep weak targets. Hold ours on the UI thread.
thread_local! {
    static TARGET: OnceCell<Retained<MinimizeTarget>> = const { OnceCell::new() };
}

pub fn install(main: &WebviewWindow) -> Result<(), Box<dyn std::error::Error>> {
    let mtm = MainThreadMarker::new().ok_or("需要在主线程设置最小化按钮")?;
    // Called once during Tauri setup with an already-created main window.
    let window = unsafe { &*main.ns_window()?.cast::<NSWindow>() };
    let button = window.standardWindowButton(NSWindowButton::MiniaturizeButton)
        .ok_or("主窗口没有最小化按钮")?;
    TARGET.with(|cell| {
        let target = cell.get_or_init(|| {
            let obj = MinimizeTarget::alloc(mtm).set_ivars(main.app_handle().clone());
            unsafe { msg_send![super(obj), init] }
        });
        // Only change the standard minimize control and matching menu item.
        // Both send a single object argument to the selector declared above.
        unsafe {
            button.setTarget(Some(target));
            button.setAction(Some(sel!(echoMinimize:)));
        }
        if let Some(menu) = NSApplication::sharedApplication(mtm).windowsMenu() {
            for i in 0..menu.numberOfItems() {
                let Some(item) = menu.itemAtIndex(i) else { continue };
                if item.action() == Some(sel!(performMiniaturize:)) {
                    unsafe {
                        item.setTarget(Some(target));
                        item.setAction(Some(sel!(echoMinimizeMenu:)));
                    }
                    break;
                }
            }
        }
    });
    Ok(())
}

