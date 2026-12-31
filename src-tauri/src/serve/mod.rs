//! `squelch serve`: this computer's radio, used from other computers' browsers. No window, no desktop.

mod boot;
pub mod calls;
mod control;
pub mod http;
mod pair;

use anyhow::{bail, Context, Result};
use control::Radio;
use http::{Body, Request, Response};
pub use pair::write_private;
use pair::{Door, Refused};
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, TcpListener, TcpStream, UdpSocket};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime};
use tauri::utils::assets::AssetKey;

pub const PORT: u16 = 7355;
/// Goes up when a page of one version would not understand a radio of another.
pub const API: u32 = 2;
/// How radios announce themselves on their network (DNS-SD, what printers use). Firewalls commonly let it through.
pub const SERVICE: &str = "_squelch._tcp.local.";
const TICK: Duration = Duration::from_millis(250);
/// The page is this program's own; nothing in it loads from or talks to anywhere else.
/// `wasm-unsafe-eval`: the page unpacks the sound with a WebAssembly decoder it carries in its own script.
const CSP: &str = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const HELP: &str = "squelch serve          use this computer's radio from other computers
  --at-boot            start it with the computer (--not-at-boot undoes this)
  --status             say what it is doing, and the pairing code
  --new-code           change the pairing code and forget every paired browser
  --code <6 digits>    choose the pairing code; paired browsers stay paired
  --keep-on            never rest: keep the radio on with nobody connected
  --port <number>      listen somewhere else than 7355";

static STOP: AtomicBool = AtomicBool::new(false);

#[derive(Debug, Default, PartialEq)]
struct Options {
    port: Option<u16>,
    keep_on: bool,
    at_boot: bool,
    not_at_boot: bool,
    status: bool,
    new_code: bool,
    code: Option<String>,
    help: bool,
}

fn options(args: &[String]) -> Result<Options> {
    let mut o = Options::default();
    let mut args = args.iter();
    while let Some(a) = args.next() {
        match a.as_str() {
            "--keep-on" => o.keep_on = true,
            "--at-boot" => o.at_boot = true,
            "--not-at-boot" => o.not_at_boot = true,
            "--status" => o.status = true,
            "--new-code" => o.new_code = true,
            "--help" | "-h" => o.help = true,
            "--code" => o.code = Some(args.next().filter(|c| c.len() == 6 && c.bytes().all(|b| b.is_ascii_digit())).cloned().context("--code needs six digits, such as 004211")?),
            "--port" => o.port = Some(args.next().and_then(|p| p.parse().ok()).filter(|p| *p > 0).context("--port needs a number from 1 to 65535")?),
            other => bail!("squelch serve does not know {other}\n\n{HELP}"),
        }
    }
    Ok(o)
}

/// This computer's name as people say it: "Anchor".
pub fn computer_name() -> String {
    let mut buf = [0u8; 256];
    let ok = unsafe { libc::gethostname(buf.as_mut_ptr().cast(), buf.len() - 1) } == 0;
    let name = String::from_utf8_lossy(&buf[..buf.iter().position(|b| *b == 0).unwrap_or(0)]).into_owned();
    let mut c = name.split('.').next().unwrap_or("").chars();
    match c.next() {
        Some(first) if ok => first.to_uppercase().chain(c).collect(),
        _ => "Radio".into(),
    }
}

/// The address this computer would use to reach `to`. Connecting a UDP socket sends nothing.
fn address_towards(to: Ipv4Addr) -> Option<Ipv4Addr> {
    let s = UdpSocket::bind("0.0.0.0:0").ok()?;
    s.connect((to, 9)).ok()?;
    match s.local_addr().ok()?.ip() {
        IpAddr::V4(ip) if !ip.is_loopback() && !ip.is_unspecified() => Some(ip),
        _ => None,
    }
}

fn mtime(p: &PathBuf) -> Option<SystemTime> {
    std::fs::metadata(p).and_then(|m| m.modified()).ok()
}

struct Server {
    radio: Radio,
    door: Mutex<Door>,
    door_path: PathBuf,
    cookie: String,
    assets: &'static dyn tauri::Assets<tauri::Wry>,
}

impl Server {
    fn asset(&self, path: &str) -> Response {
        let path = if path == "/" { "/index.html" } else { path };
        let body = if tauri::is_dev() {
            // a development build carries no page
            let dist = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../ui/dist");
            (!path.contains("..")).then(|| std::fs::read(dist.join(&path[1..])).ok()).flatten()
        } else {
            self.assets.get(&AssetKey::from(path)).map(|b| b.into_owned())
        };
        let Some(body) = body else { return Response::text(404, "nothing here") };
        let kind = match path.rsplit('.').next().unwrap_or("") {
            "html" => "text/html; charset=utf-8",
            "js" => "text/javascript; charset=utf-8",
            "css" => "text/css; charset=utf-8",
            "svg" => "image/svg+xml",
            "png" => "image/png",
            "json" => "application/json",
            "woff2" => "font/woff2",
            _ => "application/octet-stream",
        };
        // Vite names these by their content
        let keep = if path.starts_with("/assets/") { "public, max-age=31536000, immutable" } else { "no-cache" };
        Response::new(kind, body).with("Cache-Control", keep).with("Content-Security-Policy", CSP)
    }

    fn who(&self, req: &Request) -> Option<String> {
        let token = req.cookie(&self.cookie)?;
        self.door().who(token).map(str::to_string)
    }

    fn door(&self) -> std::sync::MutexGuard<'_, Door> {
        self.door.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn answer(&self, req: &Request, body: &mut Body) -> Result<Response, Response> {
        let read = matches!(req.method.as_str(), "GET" | "HEAD");
        match (read, req.path.as_str()) {
            (true, "/hello") => {
                let r = self.radio.report();
                let hello = json!({
                    "id": self.door().id, "name": self.radio.name, "api": API, "calls": calls::names(), "paired": self.who(req).is_some(),
                    "device": r["device"], "on": r["on"], "listening": r["listeners"].as_array().map_or(0, Vec::len),
                });
                return Ok(Response::json(&hello));
            }
            (true, "/status") => {
                let host = req.header("host").and_then(|h| h.rsplit_once(':')).map(|(h, _)| h);
                if !req.peer_is_this_computer || !matches!(host, Some("127.0.0.1" | "localhost")) {
                    return Err(Response::text(403, "only on the radio's own computer"));
                }
                return Ok(Response::json(&self.radio.report()));
            }
            (true, p) => {
                let Some(file) = p.strip_prefix("/recordings/") else { return Ok(self.asset(p)) };
                self.who(req).ok_or_else(|| Response::text(401, "not paired"))?;
                // the recorder's own names only, so nothing outside its folder
                if file.contains(['/', '\\']) || radio::playback::parse_name(file).is_none() {
                    return Err(Response::text(404, "no such recording"));
                }
                let bytes = std::fs::read(radio::record::dir().join(file)).map_err(|_| Response::text(404, "no such recording"))?;
                return Ok(Response::new("audio/ogg", bytes));
            }
            _ => {}
        }
        if req.method != "POST" {
            return Err(Response::text(405, "GET or POST"));
        }
        // a page from somewhere else can send a plain POST, but neither this header nor our Origin
        if req.header("x-squelch") != Some("1") || !req.same_origin() {
            return Err(Response::text(403, "not from this radio's page"));
        }
        if req.path == "/pair" {
            return self.pair(req, body);
        }
        let by = self.who(req).ok_or_else(|| Response::text(401, "not paired"))?;
        let viewer = req.param("v").filter(|v| !v.is_empty() && v.len() <= 40).ok_or_else(|| Response::text(400, "who is asking?"))?;
        if req.path == "/feed" {
            body.read(0)?;
            let bytes = self.radio.pull(viewer, &by, req.param("rows") == Some("1")).ok_or_else(|| Response::text(429, "too many listeners"))?;
            return Ok(Response::new("application/octet-stream", bytes));
        }
        if req.path == "/sound" {
            body.read(0)?;
            let live = self.radio.sound(viewer, req.param("as") == Some("pcm")).ok_or_else(|| Response::text(409, "pull first"))?;
            return Ok(Response::live("application/octet-stream", live));
        }
        let Some(name) = req.path.strip_prefix("/call/") else { return Err(Response::text(404, "nothing here")) };
        let bytes = body.read(http::MAX_BODY)?;
        let args: Value = if bytes.is_empty() { json!({}) } else { serde_json::from_slice(&bytes).map_err(|e| Response::text(400, &e.to_string()))? };
        match calls::call(&self.radio, viewer, &by, name, &args) {
            Some(Ok(v)) => Ok(Response::json(&v)),
            Some(Err(e)) => Err(Response::text(400, &e)),
            None => Err(Response::text(404, "no such call")),
        }
    }

    fn pair(&self, req: &Request, body: &mut Body) -> Result<Response, Response> {
        let sent: Value = serde_json::from_slice(&body.read(4096)?).map_err(|_| Response::text(400, "a code, please"))?;
        let mut door = self.door();
        let name = pair::browser_name(req.header("user-agent").unwrap_or(""));
        let token = door.pair(sent["code"].as_str().unwrap_or(""), &name, Instant::now()).map_err(|e| match e {
            Refused::WrongCode => Response::text(403, "That is not the code."),
            Refused::TooMany => Response::text(429, "Too many wrong codes. Try again in ten minutes."),
        })?;
        door.save(&self.door_path).map_err(|e| Response::text(500, &format!("{e:#}")))?;
        let cookie = format!("{}={token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=34560000", self.cookie);
        Ok(Response::json(&json!({ "paired": true })).with("Set-Cookie", cookie))
    }
}

/// Asks the server running on this computer; `None` when none answers.
fn ask_status(port: u16) -> Option<Value> {
    let mut s = TcpStream::connect_timeout(&SocketAddr::from(([127, 0, 0, 1], port)), Duration::from_secs(1)).ok()?;
    s.set_read_timeout(Some(Duration::from_secs(5))).ok()?;
    s.write_all(format!("GET /status HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n").as_bytes()).ok()?;
    let mut text = String::new();
    s.read_to_string(&mut text).ok()?;
    serde_json::from_str(text.split_once("\r\n\r\n")?.1).ok()
}

fn clock(ms: &Value) -> String {
    use radio::plans::chrono::{Local, TimeZone};
    let Some(t) = ms.as_i64().and_then(|ms| Local.timestamp_millis_opt(ms).single()) else { return "?".into() };
    let today = t.date_naive() == Local::now().date_naive();
    t.format(if today { "%H:%M" } else { "%A %H:%M" }).to_string()
}

/// What `--status` prints.
fn status_lines(s: &Value) -> Vec<String> {
    let since = clock(&s["since_ms"]);
    let mut out = vec![];
    if s["on"] == true {
        let mhz = s["tuned_hz"].as_f64().unwrap_or(0.0) / 1e6;
        out.push(format!("On since {since}, at {mhz:.3} MHz{}", if s["recording"] == true { ", recording" } else { "" }));
        let device = s["device"].as_str().unwrap_or("starting");
        out.push(format!("Radio: {}", s["error"].as_str().unwrap_or(device)));
    } else {
        out.push(format!("Resting since {since}: the radio is off until somebody listens"));
    }
    let names: Vec<&str> = s["listeners"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
    out.push(if names.is_empty() { "Nobody is listening".into() } else { format!("Listening: {}", names.join(", ")) });
    if let Some(p) = s["plan"].as_str() {
        out.push(format!("On schedule now: {p}"));
    }
    if let Some(n) = s["next"]["name"].as_str() {
        out.push(format!("Next on schedule: {n}, {}", clock(&s["next"]["start_ms"])));
    }
    out
}

fn addresses(port: u16) -> Vec<String> {
    let home = address_towards(Ipv4Addr::new(192, 0, 2, 1));
    let tail = address_towards(Ipv4Addr::new(100, 100, 100, 100)).filter(|a| http::is_tailnet(*a) && Some(*a) != home);
    home.into_iter().chain(tail).map(|a| format!("http://{a}:{port}")).collect()
}

fn print_way_in(port: u16, code: &str) {
    let at = addresses(port);
    match at.first() {
        Some(first) => println!("  Open in a browser   {first}"),
        None => println!("  Open in a browser   http://localhost:{port} (no network)"),
    }
    at.iter().skip(1).for_each(|a| println!("  or over Tailscale   {a}"));
    println!("  Pairing code        {} {}", &code[..code.len().min(3)], &code[code.len().min(3)..]);
}

/// Announces the radio for as long as the answer is kept. Without it the address still works.
fn announce(name: &str, id: &str, port: u16) -> Result<mdns_sd::ServiceDaemon> {
    let d = mdns_sd::ServiceDaemon::new()?;
    let _ = d.disable_interface(mdns_sd::IfKind::IPv6);
    let host = format!("squelch-{id}.local.");
    d.register(mdns_sd::ServiceInfo::new(SERVICE, name, &host, "", port, &[("id", id)][..])?.enable_addr_auto())?;
    Ok(d)
}

extern "C" fn on_signal(_: libc::c_int) {
    // asked twice: do not wait for the radio
    if STOP.swap(true, Ordering::Relaxed) {
        unsafe { libc::_exit(1) };
    }
}

pub fn main(args: &[String]) -> Result<()> {
    let o = options(args)?;
    if o.help {
        println!("{HELP}");
        return Ok(());
    }
    let door_path = Door::path().context("no folder to keep the pairing code in")?;
    let mut door = Door::load(&door_path)?;
    if o.not_at_boot {
        println!("{}", boot::off()?);
        return Ok(());
    }
    if o.new_code {
        // a server that is running sees the file change
        (door.code, door.paired) = (pair::new_code(), vec![]);
        door.save(&door_path)?;
        println!("The new pairing code is {}. Every browser has to type it again.", door.code);
        return Ok(());
    }
    if let Some(code) = o.code {
        // a server that is running sees the file change
        door.code = code;
        door.save(&door_path)?;
        println!("The pairing code is now {}. Browsers already paired stay paired.", door.code);
        return Ok(());
    }
    if o.status {
        let port = o.port.unwrap_or(if door.port > 0 { door.port } else { PORT });
        let Some(s) = ask_status(port) else { bail!("Squelch is not serving on this computer. Start it with: squelch serve") };
        println!("{}", s["name"].as_str().unwrap_or("Radio"));
        status_lines(&s).iter().for_each(|l| println!("  {l}"));
        print_way_in(port, &door.code);
        return Ok(());
    }
    let port = o.port.unwrap_or(PORT);
    if o.at_boot {
        let mut pass = vec![];
        if o.keep_on {
            pass.push("--keep-on".to_string());
        }
        if let Some(p) = o.port {
            pass.extend(["--port".to_string(), p.to_string()]);
        }
        door.port = port;
        door.save(&door_path)?;
        println!("{}", boot::on(&pass)?);
        print_way_in(port, &door.code);
        return Ok(());
    }

    let listener = TcpListener::bind(("0.0.0.0", port)).map_err(|e| match e.kind() {
        std::io::ErrorKind::AddrInUse if ask_status(port).is_some() => anyhow::anyhow!("Squelch already serves this computer's radio. See: squelch serve --status"),
        std::io::ErrorKind::AddrInUse => anyhow::anyhow!("Another program uses port {port}. Pick another with --port"),
        _ => anyhow::Error::new(e).context(format!("listening on port {port}")),
    })?;
    door.port = port;
    if door.id.is_empty() {
        door.id = pair::new_id();
    }
    door.save(&door_path)?;
    let code = door.code.clone();
    let announced = announce(&computer_name(), &door.id, port).map_err(|e| eprintln!("Other computers have to type the address: {e:#}")).ok();
    let context: &'static tauri::Context = Box::leak(Box::new(crate::context()));
    let server = Arc::new(Server {
        radio: Radio::new(computer_name(), o.keep_on),
        door: Mutex::new(door),
        door_path: door_path.clone(),
        // cookies ignore the port, so two radios on one computer need two names
        cookie: format!("squelch_{port}"),
        assets: context.assets(),
    });

    unsafe {
        let handler = on_signal as extern "C" fn(libc::c_int) as libc::sighandler_t;
        libc::signal(libc::SIGINT, handler);
        libc::signal(libc::SIGTERM, handler);
    }
    let s = server.clone();
    std::thread::spawn(move || http::run(listener, move |req, body| s.answer(req, body).unwrap_or_else(|e| e)));
    let s = server.clone();
    std::thread::spawn(move || {
        crate::watch_files(|name, payload| match name {
            // this computer's colours are its own
            "theme" => {}
            "schedule" => {
                s.radio.set_slots(crate::load_schedule().slots);
                s.radio.tell(name, payload);
            }
            _ => s.radio.tell(name, payload),
        })
    });
    let s = server.clone();
    std::thread::spawn(move || crate::keep_orbit_fresh(|| s.radio.tell("iss", Value::Null)));

    println!("{} is serving its radio", server.radio.name);
    print_way_in(port, &code);
    println!("{}", if o.keep_on { "  The radio stays on." } else { "  The radio rests while nobody listens and nothing is scheduled." });
    let mut seen = mtime(&door_path);
    while !STOP.load(Ordering::Relaxed) {
        server.radio.tick();
        let at = mtime(&door_path);
        if at != seen {
            seen = at;
            if let Ok(d) = Door::load(&door_path) {
                server.door().reload(d);
            }
        }
        std::thread::sleep(TICK);
    }
    server.radio.close();
    if let Some(d) = announced {
        // says goodbye, so lists elsewhere drop it at once
        if let Ok(done) = d.shutdown() {
            let _ = done.recv_timeout(Duration::from_secs(1));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_its_options() {
        let o = |s: &str| options(&s.split_whitespace().map(String::from).collect::<Vec<_>>());
        assert_eq!(o("--keep-on --port 8000").unwrap(), Options { keep_on: true, port: Some(8000), ..Default::default() });
        assert!(o("--port").is_err());
        assert!(o("--port 99999").is_err());
        assert!(o("--wat").is_err());
        assert_eq!(o("--code 000311").unwrap().code.as_deref(), Some("000311"));
        for bad in ["--code", "--code 12345", "--code 1234567", "--code 12a456"] {
            assert!(o(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn says_what_the_radio_is_doing() {
        let lines = status_lines(&json!({ "on": false, "since_ms": 0, "listeners": [], "next": { "name": "Net", "start_ms": 0 } })).join("\n");
        assert!(lines.contains("Resting since") && lines.contains("Nobody is listening") && lines.contains("Next on schedule: Net"), "{lines}");
        let lines = status_lines(&json!({ "on": true, "since_ms": 0, "tuned_hz": 101.1e6, "recording": true, "device": "NESDR", "listeners": ["Firefox on Linux"] })).join("\n");
        assert!(lines.contains("at 101.100 MHz, recording") && lines.contains("Listening: Firefox on Linux"), "{lines}");
    }
}
