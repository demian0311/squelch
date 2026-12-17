//! Plays a log of arrivals through the cushion: `cushion_replay -- <log.json> <flow>`, where a flow is a list of
//! `[n, sent, arrived]` in seconds, one per 20 ms of sound.
use radio::cushion::{Cushion, STEP};

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let log: serde_json::Value = serde_json::from_slice(&std::fs::read(&args[0]).unwrap()).unwrap();
    let mut at: Vec<f64> = log[&args[1]].as_array().unwrap().iter().map(|r| r[2].as_f64().unwrap()).collect();
    let start = at[0];
    at.iter_mut().for_each(|t| *t -= start);
    let end = at.len() as f64 * 0.02;
    let (mut c, mut n, mut ready, mut silent, mut out) = (Cushion::default(), 0, 0.0f64, 0.0, vec![]);
    for tick in 0..(end / 0.01) as usize {
        let now = tick as f64 * 0.01;
        while n < at.len() && at[n] <= now {
            let f: Vec<f32> = (0..STEP).map(|i| ((n * STEP + i) as f32 * 0.0576).sin()).collect();
            c.put(&f, now);
            n += 1;
        }
        if now > ready && now > 1.0 {
            silent += 0.01;
        }
        while ready < now + 0.1 {
            out.clear();
            if !c.take(&mut out, now, (ready - now).max(0.0)) {
                break;
            }
            ready = ready.max(now) + out.len() as f64 / 48_000.0;
        }
        if tick % 2000 == 0 {
            let h = c.health(now, (ready - now).max(0.0));
            println!("{now:5.0} s  held {:.2}  wants {:.2}  breaks {}  weak {}", h.held, c.target(now), h.breaks, h.weak);
        }
    }
    println!("{} breaks, {silent:.2} s silent", c.health(end, 0.0).breaks);
}
