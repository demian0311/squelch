//! Where optional C libraries are looked for, per OS. Linux: the loader's path. macOS: dlopen does not search Homebrew's
//! prefix, so it is named after the app's own Frameworks folder, then `~/.local/lib` for libraries built from source (mbelib and nrsc5 have no Homebrew formula).

/// File names to try for `lib<stem>`, best first. `linux` are the sonames, as the loader takes them.
pub fn lib_candidates(stem: &str, linux: &[&str]) -> Vec<String> {
    let mut v: Vec<String> = Vec::new();
    if cfg!(target_os = "macos") {
        let file = format!("lib{stem}.dylib");
        // Squelch.app's own copy (scripts/release-macos.sh), then the loader's path
        if let Some(fw) = std::env::current_exe().ok().and_then(|e| Some(e.parent()?.parent()?.join("Frameworks").join(&file))) {
            v.push(fw.display().to_string());
        }
        v.push(file.clone());
        for dir in ["/opt/homebrew/lib", "/usr/local/lib"] {
            v.push(format!("{dir}/{file}"));
        }
        if let Some(home) = dirs::home_dir() {
            v.push(home.join(".local/lib").join(&file).display().to_string());
        }
    } else {
        v.extend(linux.iter().map(|s| s.to_string()));
        if let Some(home) = dirs::home_dir() {
            v.push(home.join(format!(".local/lib/lib{stem}.so")).display().to_string());
        }
    }
    v
}

/// How to install a package, as a hint in an error.
pub fn install_hint(arch: &str, brew: Option<&str>) -> String {
    if cfg!(target_os = "macos") {
        match brew {
            Some(f) => format!("brew install {f}"),
            None => "build it from source and copy the .dylib to ~/.local/lib".into(),
        }
    } else {
        format!("sudo pacman -S {arch}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn candidates_name_the_platforms_library_file() {
        let v = lib_candidates("opus", &["libopus.so.0", "libopus.so"]);
        if cfg!(target_os = "macos") {
            assert!(v.iter().any(|p| p == "/opt/homebrew/lib/libopus.dylib"));
            assert!(v[0].ends_with("Frameworks/libopus.dylib"), "{}", v[0]);
        } else {
            assert_eq!(v[0], "libopus.so.0");
        }
    }
}
