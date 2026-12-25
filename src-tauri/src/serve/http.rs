//! Just enough HTTP/1.1 for one page: keep-alive, bodies with a Content-Length, one thread per connection.
//! Every answer goes out in one write with Nagle off, because the live feed is many small answers.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{IpAddr, Ipv4Addr, Shutdown, TcpListener, TcpStream, ToSocketAddrs};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

const MAX_HEAD: u64 = 16 * 1024;
/// The largest body a paired page sends is a map's shading.
pub const MAX_BODY: usize = 8 * 1024 * 1024;
const MAX_CONNECTIONS: usize = 64;
/// A connection with nothing to say for this long is closed. The page's feed asks several times a second.
const IDLE: Duration = Duration::from_secs(30);

/// A whole request has to arrive within these, or one that trickles in holds one of `MAX_CONNECTIONS` for good.
const HEAD_WITHIN: Duration = Duration::from_secs(10);
const BODY_WITHIN: Duration = Duration::from_secs(120);

/// A connection whose reads end at `by`, however little comes at a time. With no `by` it may wait `IDLE`.
struct Timed {
    stream: TcpStream,
    by: Option<Instant>,
}

impl Read for Timed {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        let left = self.by.map_or(IDLE, |by| by.saturating_duration_since(Instant::now()).min(IDLE));
        if left.is_zero() {
            return Err(std::io::ErrorKind::TimedOut.into());
        }
        self.stream.set_read_timeout(Some(left))?;
        self.stream.read(buf)
    }
}

#[derive(Debug, Default, PartialEq)]
pub struct Request {
    pub method: String,
    pub path: String,
    pub query: Vec<(String, String)>,
    headers: Vec<(String, String)>,
    pub length: usize,
    /// Filled by `Conn::body`, once whoever asks is known to be allowed to.
    pub peer_is_this_computer: bool,
}

impl Request {
    /// A header's value; the name in lower case.
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(n, _)| n == name).map(|(_, v)| v.as_str())
    }

    pub fn cookie(&self, name: &str) -> Option<&str> {
        self.header("cookie")?.split(';').find_map(|c| c.trim().split_once('=').filter(|(n, _)| *n == name).map(|(_, v)| v))
    }

    pub fn param(&self, name: &str) -> Option<&str> {
        self.query.iter().find(|(n, _)| n == name).map(|(_, v)| v.as_str())
    }

    /// Whether a page served from here sent it: a browser names the page's own address in `Origin`.
    pub fn same_origin(&self) -> bool {
        match (self.header("origin"), self.header("host")) {
            (Some(o), Some(h)) => o.split_once("://").is_some_and(|(_, at)| at.eq_ignore_ascii_case(h)),
            _ => false,
        }
    }
}

/// The request's body, read only when the handler asks for it.
pub struct Body<'a> {
    from: &'a mut BufReader<Timed>,
    left: usize,
}

impl Body<'_> {
    pub fn read(&mut self, at_most: usize) -> Result<Vec<u8>, Response> {
        if self.left > at_most {
            return Err(Response::text(413, "too much"));
        }
        let mut body = vec![0; self.left];
        self.from.read_exact(&mut body).map_err(|_| Response::text(400, "the body stopped short"))?;
        self.left = 0;
        Ok(body)
    }
}

/// Writes an answer that goes on until it returns; the connection closes after it.
pub type Live = Box<dyn FnOnce(&mut dyn Write) -> std::io::Result<()> + Send>;

pub struct Response {
    pub status: u16,
    pub kind: &'static str,
    pub headers: Vec<(&'static str, String)>,
    pub body: Vec<u8>,
    live: Option<Live>,
}

impl std::fmt::Debug for Response {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        write!(f, "{} {} of {} bytes", self.status, self.kind, self.body.len())
    }
}

impl Response {
    pub fn new(kind: &'static str, body: Vec<u8>) -> Self {
        Response { status: 200, kind, headers: vec![], body, live: None }
    }

    pub fn text(status: u16, says: &str) -> Self {
        Response { status, kind: "text/plain; charset=utf-8", headers: vec![], body: says.as_bytes().to_vec(), live: None }
    }

    pub fn live(kind: &'static str, live: Live) -> Self {
        Response { live: Some(live), ..Response::new(kind, vec![]) }
    }

    pub fn json(v: &impl serde::Serialize) -> Self {
        Response::new("application/json", serde_json::to_vec(v).unwrap_or_default())
    }

    pub fn with(mut self, name: &'static str, value: impl Into<String>) -> Self {
        self.headers.push((name, value.into()));
        self
    }

    fn bytes(&self, head_only: bool, close: bool) -> Vec<u8> {
        let reason = match self.status {
            200 => "OK",
            400 => "Bad Request",
            401 => "Unauthorized",
            403 => "Forbidden",
            404 => "Not Found",
            405 => "Method Not Allowed",
            409 => "Conflict",
            413 => "Content Too Large",
            429 => "Too Many Requests",
            _ => "Error",
        };
        let mut out = format!("HTTP/1.1 {} {reason}\r\nContent-Type: {}\r\n", self.status, self.kind);
        if self.live.is_none() {
            out.push_str(&format!("Content-Length: {}\r\n", self.body.len()));
        }
        out.push_str("X-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\n");
        for (n, v) in &self.headers {
            out.push_str(&format!("{n}: {v}\r\n"));
        }
        if !self.headers.iter().any(|(n, _)| *n == "Cache-Control") {
            out.push_str("Cache-Control: no-store\r\n");
        }
        if close {
            out.push_str("Connection: close\r\n");
        }
        out.push_str("\r\n");
        let mut out = out.into_bytes();
        if !head_only {
            out.extend_from_slice(&self.body);
        }
        out
    }
}

/// Home networks, this computer, and private networks such as Tailscale (100.64.0.0/10). Nobody else gets an answer,
/// even when a router forwards the port by mistake.
pub fn is_near(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => v4.is_loopback() || v4.is_private() || v4.is_link_local() || is_tailnet(v4),
        IpAddr::V6(v6) => match v6.to_ipv4_mapped() {
            Some(v4) => is_near(IpAddr::V4(v4)),
            None => v6.is_loopback() || (v6.segments()[0] & 0xfe00) == 0xfc00 || (v6.segments()[0] & 0xffc0) == 0xfe80,
        },
    }
}

pub fn is_tailnet(ip: Ipv4Addr) -> bool {
    ip.octets()[0] == 100 && (ip.octets()[1] & 0xc0) == 64
}

fn unescape(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let hex = (b[i] == b'%').then(|| b.get(i + 1..i + 3).and_then(|h| std::str::from_utf8(h).ok()).and_then(|h| u8::from_str_radix(h, 16).ok())).flatten();
        out.push(hex.unwrap_or(b[i]));
        i += if hex.is_some() { 3 } else { 1 };
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Reads a request's head; `None` when the other side has closed or sent something that is not HTTP.
fn head(from: &mut impl BufRead) -> Option<Request> {
    let mut lines = from.take(MAX_HEAD);
    let mut line = || {
        let mut l = String::new();
        // a line with no end is a head cut off by MAX_HEAD or by the other side
        (lines.read_line(&mut l).ok()? > 0 && l.ends_with('\n')).then(|| l.trim_end().to_string())
    };
    let first = line()?;
    let mut parts = first.split(' ');
    let (method, target, version) = (parts.next()?, parts.next()?, parts.next()?);
    if !version.starts_with("HTTP/1.") {
        return None;
    }
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    let mut req = Request {
        method: method.into(),
        path: unescape(path),
        query: query.split('&').filter_map(|p| p.split_once('=')).map(|(n, v)| (unescape(n), unescape(v))).collect(),
        ..Default::default()
    };
    loop {
        let l = line()?;
        if l.is_empty() {
            break;
        }
        let (n, v) = l.split_once(':')?;
        req.headers.push((n.to_ascii_lowercase(), v.trim().to_string()));
    }
    // two ways to say where a body ends is how requests get smuggled: only one is taken
    if req.header("transfer-encoding").is_some() || req.headers.iter().filter(|(n, _)| n == "content-length").count() > 1 {
        return None;
    }
    req.length = match req.header("content-length") {
        Some(l) => l.parse().ok()?,
        None => 0,
    };
    Some(req)
}

fn serve_one(stream: TcpStream, local: bool, answer: &impl Fn(&Request, &mut Body) -> Response) -> std::io::Result<()> {
    stream.set_nodelay(true)?;
    stream.set_write_timeout(Some(IDLE))?;
    let mut out = stream.try_clone()?;
    let mut from = BufReader::new(Timed { stream, by: None });
    loop {
        from.get_mut().by = None;
        if from.fill_buf()?.is_empty() {
            break;
        }
        from.get_mut().by = Some(Instant::now() + HEAD_WITHIN);
        let Some(mut req) = head(&mut from) else { break };
        from.get_mut().by = Some(Instant::now() + BODY_WITHIN);
        req.peer_is_this_computer = local;
        let mut body = Body { from: &mut from, left: req.length };
        let mut res = answer(&req, &mut body);
        // a body nobody read would be taken for the next request
        let close = body.left > 0 || res.live.is_some() || req.header("connection").is_some_and(|c| c.eq_ignore_ascii_case("close"));
        out.write_all(&res.bytes(req.method == "HEAD", close))?;
        if let Some(live) = res.live.take() {
            let _ = live(&mut out);
        }
        if close {
            break;
        }
    }
    let _ = out.shutdown(Shutdown::Write);
    Ok(())
}

/// Answers forever.
pub fn run(listener: TcpListener, answer: impl Fn(&Request, &mut Body) -> Response + Send + Sync + 'static) {
    let answer = Arc::new(answer);
    let open = Arc::new(AtomicUsize::new(0));
    for stream in listener.incoming().flatten() {
        let Ok(peer) = stream.peer_addr() else { continue };
        if !is_near(peer.ip()) || open.load(Ordering::Relaxed) >= MAX_CONNECTIONS {
            continue;
        }
        open.fetch_add(1, Ordering::Relaxed);
        let (answer, count) = (answer.clone(), open.clone());
        let spawned = std::thread::Builder::new().name("http".into()).spawn(move || {
            // counted down even if an answer panics
            struct Leave(Arc<AtomicUsize>);
            impl Drop for Leave {
                fn drop(&mut self) {
                    self.0.fetch_sub(1, Ordering::Relaxed);
                }
            }
            let _leave = Leave(count);
            let _ = serve_one(stream, peer.ip().is_loopback(), &*answer);
        });
        if spawned.is_err() {
            open.fetch_sub(1, Ordering::Relaxed);
        }
    }
}

/// The other side: one kept-alive connection to a radio.
pub struct Conn {
    from: BufReader<TcpStream>,
}

pub struct Reply {
    pub status: u16,
    headers: Vec<(String, String)>,
    pub body: Vec<u8>,
    pub closes: bool,
}

impl Reply {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(n, _)| n == name).map(|(_, v)| v.as_str())
    }
}

/// The largest answer taken: an hour of recording is about 15 MB.
const MAX_REPLY: usize = 512 * 1024 * 1024;

fn bad(why: &str) -> std::io::Error {
    std::io::Error::new(std::io::ErrorKind::InvalidData, why)
}

impl Conn {
    pub fn open(addr: &str, wait: Duration) -> std::io::Result<Conn> {
        let mut last = std::io::Error::new(std::io::ErrorKind::NotFound, "no such computer");
        for at in addr.to_socket_addrs()? {
            match TcpStream::connect_timeout(&at, wait) {
                Ok(s) => {
                    s.set_nodelay(true)?;
                    return Ok(Conn { from: BufReader::new(s) });
                }
                Err(e) => last = e,
            }
        }
        Err(last)
    }

    /// `head` is the whole request head; the answer needs a Content-Length, which every answer but a live one has.
    pub fn ask(&mut self, head: &[u8], body: &[u8], wait: Duration) -> std::io::Result<Reply> {
        let mut r = self.begin(head, body, wait)?;
        let length: usize = r.header("content-length").and_then(|l| l.parse().ok()).filter(|l| *l <= MAX_REPLY).ok_or_else(|| bad("an answer of unknown length"))?;
        (&mut self.from).take(length as u64).read_to_end(&mut r.body)?;
        if r.body.len() < length {
            return Err(bad("the answer stopped short"));
        }
        Ok(r)
    }

    /// An answer that goes on: its status, then what comes, as it comes. Nothing for `wait` is an error.
    pub fn stream(mut self, head: &[u8], wait: Duration) -> std::io::Result<(u16, BufReader<TcpStream>)> {
        let r = self.begin(head, &[], wait)?;
        Ok((r.status, self.from))
    }

    fn begin(&mut self, head: &[u8], body: &[u8], wait: Duration) -> std::io::Result<Reply> {
        let s = self.from.get_mut();
        s.set_read_timeout(Some(wait))?;
        s.set_write_timeout(Some(wait))?;
        s.write_all(&[head, body].concat())?;
        let mut lines = (&mut self.from).take(MAX_HEAD);
        let mut line = || {
            let mut l = String::new();
            lines.read_line(&mut l)?;
            if l.ends_with('\n') { Ok(l.trim_end().to_string()) } else { Err(bad("the answer stopped short")) }
        };
        let first = line()?;
        let status = first.strip_prefix("HTTP/1.").and_then(|r| r.split(' ').nth(1)).and_then(|s| s.parse().ok()).ok_or_else(|| bad("not an HTTP answer"))?;
        let mut headers = vec![];
        loop {
            let l = line()?;
            if l.is_empty() {
                break;
            }
            if let Some((n, v)) = l.split_once(':') {
                headers.push((n.to_ascii_lowercase(), v.trim().to_string()));
            }
        }
        let mut r = Reply { status, headers, body: vec![], closes: false };
        r.closes = r.header("connection").is_some_and(|c| c.eq_ignore_ascii_case("close"));
        Ok(r)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(s: &str) -> Option<Request> {
        head(&mut s.as_bytes())
    }

    #[test]
    fn reads_a_request() {
        let r = read("POST /feed?v=a%20b&sound=1 HTTP/1.1\r\nHost: anchor:7355\r\nOrigin: http://anchor:7355\r\nCookie: x=1; squelch=abc\r\nContent-Length: 3\r\n\r\nabc").unwrap();
        assert_eq!((r.method.as_str(), r.path.as_str(), r.length), ("POST", "/feed", 3));
        assert_eq!((r.param("v"), r.param("sound"), r.param("no")), (Some("a b"), Some("1"), None));
        assert_eq!(r.cookie("squelch"), Some("abc"));
        assert!(r.same_origin());
    }

    #[test]
    fn a_request_that_trickles_in_is_cut_off() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let mut there = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
        let (stream, _) = listener.accept().unwrap();
        std::thread::spawn(move || while there.write_all(b"a").is_ok() {
            std::thread::sleep(Duration::from_millis(20));
        });
        let began = Instant::now();
        let mut from = BufReader::new(Timed { stream, by: Some(began + Duration::from_millis(200)) });
        assert_eq!(head(&mut from), None);
        assert!((150..2_000).contains(&began.elapsed().as_millis()), "{:?}", began.elapsed());
    }

    #[test]
    fn another_sites_page_is_not_ours() {
        assert!(!read("POST / HTTP/1.1\r\nHost: anchor:7355\r\nOrigin: http://evil.example\r\n\r\n").unwrap().same_origin());
        assert!(!read("POST / HTTP/1.1\r\nHost: anchor:7355\r\n\r\n").unwrap().same_origin());
    }

    #[test]
    fn refuses_what_it_does_not_speak() {
        assert_eq!(read("GET / HTTP/2\r\n\r\n"), None);
        assert_eq!(read("POST / HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n"), None);
        assert_eq!(read("POST / HTTP/1.1\r\nContent-Length: 1\r\nContent-Length: 2\r\n\r\n"), None);
        assert_eq!(read("GET / HTTP/1.1\r\nHost: a"), None);
        assert_eq!(read(&format!("GET / HTTP/1.1\r\nX: {}\r\n\r\n", "a".repeat(MAX_HEAD as usize))), None);
    }

    #[test]
    fn only_near_computers_are_answered() {
        for ip in ["127.0.0.1", "192.168.1.9", "10.0.0.2", "172.16.4.4", "169.254.1.1", "100.100.4.5", "fd7a:115c::1", "fe80::1", "::ffff:10.1.1.1"] {
            assert!(is_near(ip.parse().unwrap()), "{ip}");
        }
        for ip in ["8.8.8.8", "100.128.0.1", "172.32.0.1", "2001:4860::1", "::ffff:8.8.8.8"] {
            assert!(!is_near(ip.parse().unwrap()), "{ip}");
        }
    }
}
