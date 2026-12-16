//! `squelch serve --at-boot`: hands the server to the system's own service manager, for this user.

use anyhow::{bail, Context, Result};
use std::path::{Path, PathBuf};
use std::process::Command;

const UNIT: &str = "squelch-serve.service";
const LABEL: &str = "squelch.serve";

/// An AppImage runs from a mount that changes every time; `$APPIMAGE` is the file itself.
fn program() -> Result<PathBuf> {
    Ok(std::env::var_os("APPIMAGE").map(PathBuf::from).map_or_else(std::env::current_exe, Ok)?)
}

fn unit(program: &str, args: &[String]) -> String {
    // systemd reads %, $, \ and " inside a quoted word
    let quote = |s: &str| format!("\"{}\"", s.replace('\\', "\\\\").replace('"', "\\\"").replace('%', "%%").replace('$', "$$"));
    let words: Vec<String> = std::iter::once(program).chain(args.iter().map(String::as_str)).map(quote).collect();
    format!("[Unit]\nDescription=Squelch radio for other computers\nAfter=network.target\n\n[Service]\nExecStart={}\nRestart=on-failure\nRestartSec=5\n\n[Install]\nWantedBy=default.target\n", words.join(" "))
}

fn plist(program: &str, args: &[String], log: &str) -> String {
    let esc = |s: &str| s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
    let words: String = std::iter::once(program).chain(args.iter().map(String::as_str)).map(|w| format!("<string>{}</string>", esc(w))).collect();
    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n<plist version=\"1.0\"><dict>\n<key>Label</key><string>{LABEL}</string>\n<key>ProgramArguments</key><array>{words}</array>\n<key>RunAtLoad</key><true/>\n<key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>\n<key>StandardErrorPath</key><string>{0}</string>\n</dict></plist>\n",
        esc(log)
    )
}

fn run(program: &str, args: &[&str]) -> Result<()> {
    let o = Command::new(program).args(args).output().with_context(|| format!("running {program}"))?;
    if !o.status.success() {
        bail!("{program} {}: {}", args.join(" "), String::from_utf8_lossy(&o.stderr).trim());
    }
    Ok(())
}

fn write(path: &Path, text: &str) -> Result<()> {
    std::fs::create_dir_all(path.parent().context("no folder")?)?;
    std::fs::write(path, text).with_context(|| format!("writing {}", path.display()))
}

fn unit_path() -> Result<PathBuf> {
    // systemd looks here whatever the rest of the app uses
    Ok(dirs::config_dir().context("no config folder")?.join("systemd/user").join(UNIT))
}

fn plist_path() -> Result<PathBuf> {
    Ok(dirs::home_dir().context("no home folder")?.join("Library/LaunchAgents").join(format!("{LABEL}.plist")))
}

fn domain() -> String {
    format!("gui/{}", unsafe { libc::getuid() })
}

/// What to tell the user.
pub fn on(args: &[String]) -> Result<String> {
    let program = program()?;
    let program = program.to_str().context("the program's path is not text")?;
    let args: Vec<String> = std::iter::once("serve".to_string()).chain(args.iter().cloned()).collect();
    if cfg!(target_os = "macos") {
        let path = plist_path()?;
        let log = dirs::home_dir().context("no home folder")?.join("Library/Logs/squelch-serve.log");
        write(&path, &plist(program, &args, &log.to_string_lossy()))?;
        // one already there keeps its old settings until it is taken out
        let _ = run("launchctl", &["bootout", &format!("{}/{LABEL}", domain())]);
        run("launchctl", &["bootstrap", &domain(), &path.to_string_lossy()])?;
        return Ok("Squelch now serves this radio whenever you are signed in to this Mac.".into());
    }
    write(&unit_path()?, &unit(program, &args))?;
    run("systemctl", &["--user", "daemon-reload"])?;
    run("systemctl", &["--user", "enable", UNIT])?;
    run("systemctl", &["--user", "restart", UNIT])?;
    // without lingering a user's services stop with their last session
    Ok(match run("loginctl", &["enable-linger"]) {
        Ok(()) => "Squelch now serves this radio whenever this computer is on.".into(),
        Err(_) => "Squelch serves this radio while you are signed in.\nFor whenever the computer is on, run this once:\n  sudo loginctl enable-linger $USER".into(),
    })
}

pub fn off() -> Result<String> {
    let path = if cfg!(target_os = "macos") { plist_path()? } else { unit_path()? };
    if !path.exists() {
        return Ok("Squelch was not set to start by itself.".into());
    }
    if cfg!(target_os = "macos") {
        let _ = run("launchctl", &["bootout", &format!("{}/{LABEL}", domain())]);
    } else {
        run("systemctl", &["--user", "disable", "--now", UNIT])?;
    }
    std::fs::remove_file(&path)?;
    Ok("Squelch no longer starts by itself here.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn odd_paths_survive() {
        let args = ["serve".to_string()];
        assert!(unit("/home/x/My 100% \"app\"", &args).contains("ExecStart=\"/home/x/My 100%% \\\"app\\\"\" \"serve\"\n"));
        assert!(plist("/a&b", &args, "/l").contains("<string>/a&amp;b</string><string>serve</string>"));
    }
}
