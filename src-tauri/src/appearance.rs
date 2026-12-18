use std::{
    path::PathBuf,
    sync::atomic::{AtomicBool, Ordering},
};
use tauri::{window::Color, Manager, WebviewWindow};

// Keep these two colors in sync with --surface-canvas in styles.css.
pub fn canvas(dark: bool) -> Color {
    if dark {
        Color(20, 20, 22, 255)
    } else {
        Color(255, 255, 255, 255)
    }
}

pub fn valid_preference(value: &str) -> bool {
    matches!(value, "system" | "light" | "dark")
}

pub struct Appearance {
    path: Option<PathBuf>,
    starting: AtomicBool,
}

impl Appearance {
    pub fn new(app: &tauri::AppHandle) -> Self {
        Self {
            path: app.path().app_config_dir().ok().map(|p| p.join("appearance.txt")),
            starting: AtomicBool::new(true),
        }
    }

    pub fn saved(&self) -> Option<String> {
        std::fs::read_to_string(self.path.as_ref()?)
            .ok()
            .filter(|s| valid_preference(s))
    }

    pub fn starting(&self) -> bool {
        self.starting.load(Ordering::Acquire)
    }

    // A late response, reload or theme change must never reopen a hidden owner.
    pub fn reveal_once(&self, main: &WebviewWindow) -> tauri::Result<()> {
        if self.starting.swap(false, Ordering::AcqRel) {
            main.show()?;
            main.set_focus()?;
        }
        Ok(())
    }

    pub fn apply(&self, main: &WebviewWindow, preference: &str, dark: bool) -> Result<(), String> {
        if !valid_preference(preference) {
            return Err("无效的外观设置".into());
        }
        // React has committed its first view. Match the backing layer before revealing it.
        if let Err(error) = main.set_background_color(Some(canvas(dark))) {
            eprintln!("无法同步主窗口底色: {error}");
        }
        self.reveal_once(main).map_err(|e| e.to_string())?;
        if let Some(path) = &self.path {
            if self.saved().as_deref() != Some(preference) {
                if let Some(dir) = path.parent() {
                    std::fs::create_dir_all(dir)
                        .and_then(|_| std::fs::write(path, preference))
                        .map_err(|_| "无法保存外观设置")?;
                }
            }
        }
        Ok(())
    }
}

pub fn restore_main(main: &WebviewWindow) -> tauri::Result<()> {
    if main.state::<Appearance>().starting() {
        return Ok(());
    }
    // Don't order the window front a second time during the Dock animation.
    if main.is_minimized()? {
        main.unminimize()?;
    } else if !main.is_visible()? {
        main.show()?;
    }
    main.set_focus()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_theme_preferences_can_be_restored() {
        for value in ["light", "dark", "system"] {
            assert!(valid_preference(value));
        }
        for value in ["", "Dark", "dark&desktop=0", "system\n"] {
            assert!(!valid_preference(value));
        }
    }

    #[test]
    fn backing_colors_match_both_canvases() {
        let css = include_str!("../../frontend/src/styles.css");
        for dark in [false, true] {
            let Color(r, g, b, a) = canvas(dark);
            assert_eq!(a, 255);
            let definition = format!("--surface-canvas: #{r:02x}{g:02x}{b:02x};");
            let section = css.split_once("[data-theme=\"dark\"]").unwrap();
            assert!((if dark { section.1 } else { section.0 }).contains(&definition));
        }
    }
}

