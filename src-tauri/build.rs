fn main() {
    #[cfg(target_os = "macos")]
    compile_macos_audio_helper();

    tauri_build::build();
}

#[cfg(target_os = "macos")]
fn compile_macos_audio_helper() {
    use std::path::PathBuf;
    use std::process::Command;

    let manifest_dir = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap());
    let src = manifest_dir.join("native/echonote_audio_capture.swift");
    let out_bin = manifest_dir.join("native/bin/echonote-audio-capture");
    println!("cargo:rerun-if-changed={}", src.display());

    if !src.is_file() {
        return;
    }

    let needs_rebuild = match (std::fs::metadata(&src), std::fs::metadata(&out_bin)) {
        (Ok(s), Ok(b)) => s.modified().ok() > b.modified().ok(),
        _ => true,
    };

    if !needs_rebuild {
        return;
    }

    if let Some(parent) = out_bin.parent() {
        let _ = std::fs::create_dir_all(parent);
    }

    let out_dir = PathBuf::from(std::env::var("OUT_DIR").unwrap_or_else(|_| "/tmp".into()));
    let module_cache = out_dir.join("swift-module-cache");
    let _ = std::fs::create_dir_all(&module_cache);

    let status = Command::new("swiftc")
        .args([
            "-O",
            "-module-cache-path",
            module_cache.to_str().unwrap_or("/tmp/echonote-swift-cache"),
            "-framework",
            "AppKit",
            "-framework",
            "AVFoundation",
            "-framework",
            "CoreAudio",
            "-framework",
            "AudioToolbox",
            src.to_str().unwrap(),
            "-o",
            out_bin.to_str().unwrap(),
        ])
        .status()
        .expect("failed to invoke swiftc for macOS native audio capture helper");

    if !status.success() {
        panic!("swiftc failed to build echonote-audio-capture helper");
    }
}
