//! Sound held in hand so a late network is not heard.
//!
//! Playing starts after `LEAD`, so a new station is heard at once. Then it plays `SPEED` slow, at the same pitch, until
//! as much is in hand as this link has needed lately, and `SPEED` fast when it needs less. Silence is stretched and cut
//! at once, because nobody hears that. `ui/src/lib/cushion.ts` is the same thing for a browser: change both.

use std::collections::VecDeque;

const RATE: f64 = 48_000.0;
/// What `take` gives at a time, 20 ms.
pub const STEP: usize = 960;
/// Held before playing starts, and again after it ran dry.
pub const LEAD: f64 = 0.3;
const LEAST: f64 = 0.5;
pub const MOST: f64 = 1.5;
/// Held until the link has been watched for `WATCH`.
const USUAL: f64 = 1.0;
/// Held above the latest arrival seen.
const SPARE: f64 = 0.3;
const SPEED: f64 = 0.03;
/// How far off the target is left alone.
const SLACK: f64 = 0.05;
const SLACK_OVER: f64 = 0.2;
/// This far over, as when a link comes back after being gone, the oldest is dropped.
const FAR_OVER: f64 = 0.8;
/// How long a late arrival is remembered, in pieces of `PIECE` seconds.
const WATCH: f64 = 300.0;
const PIECE: f64 = 30.0;
/// The two computers' clocks may differ by this much (seconds per second) before it reads as lateness.
const DRIFT: f64 = 0.002;
/// The first seconds say nothing about the link: the radio and the page are still starting.
const STARTING: f64 = 4.0;
/// A second break this soon after the last: gather all the link needs first, or it breaks again at once.
const SOON: f64 = 20.0;
/// A break makes a weak link for this long.
const WEAK_FOR: f64 = 60.0;

/// Periods tried when a piece is put in or taken out: 5 to 20 ms.
const SHORT: usize = 240;
const LONG: usize = 960;
const FADE: usize = 240;

/// How the link does, for the page.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Health {
    pub held: f64,
    pub weak: bool,
    pub breaks: u32,
}

pub struct Cushion {
    /// Held sound from `at` on; before it, up to `LONG` already played, for the splices.
    x: Vec<f32>,
    at: usize,
    playing: bool,
    /// Samples to put in (above 0) or take out, once they make a whole period.
    owed: f64,
    /// Seconds of sound received since `cut`, and the earliest it ever was ahead of the clock.
    got: f64,
    earliest: Option<(f64, f64)>,
    /// When watching began, and the latest arrival in each piece of time.
    since: Option<f64>,
    late: VecDeque<(f64, f64)>,
    breaks: u32,
    broke: Option<f64>,
    /// Seconds to gather before the sound starts.
    lead: f64,
    fade_in: bool,
    /// Something other than silence came since `cut`. Silence before it is left out, or a new station would be late.
    heard: bool,
}

impl Default for Cushion {
    fn default() -> Self {
        Cushion { x: vec![], at: 0, playing: false, owed: 0.0, got: 0.0, earliest: None, since: None, late: VecDeque::new(), breaks: 0, broke: None, lead: LEAD, fade_in: true, heard: false }
    }
}

impl Cushion {
    /// Sound arrived at `now`, in seconds of any steady clock.
    pub fn put(&mut self, samples: &[f32], now: f64) {
        self.heard |= samples.iter().any(|s| *s != 0.0);
        if self.heard {
            self.x.extend_from_slice(samples);
        }
        self.got += samples.len() as f64 / RATE;
        if now - *self.since.get_or_insert(now) < STARTING {
            self.earliest = None;
            self.got = 0.0;
            return;
        }
        let off = now - self.got;
        let (first, seen) = self.earliest.map_or((off, now), |(e, at)| ((e + (now - at) * DRIFT).min(off), now));
        self.earliest = Some((first, seen));
        let late = off - first;
        match self.late.back_mut() {
            Some((from, most)) if now - *from < PIECE => *most = most.max(late),
            _ => self.late.push_back((now, late)),
        }
        while self.late.front().is_some_and(|(from, _)| now - from > WATCH) {
            self.late.pop_front();
        }
    }

    /// What is held belongs to another station. What was learned about the link stays.
    pub fn cut(&mut self) {
        (self.x, self.at, self.playing, self.owed) = (vec![], 0, false, 0.0);
        (self.got, self.earliest, self.fade_in, self.heard, self.lead) = (0.0, None, true, false, LEAD);
    }

    /// The connection is new: what was on its way is lost, and the clock starts again.
    pub fn again(&mut self) {
        (self.got, self.earliest) = (0.0, None);
    }

    /// Seconds in hand.
    pub fn held(&self) -> f64 {
        (self.x.len() - self.at) as f64 / RATE
    }

    /// Seconds this link needs.
    pub fn target(&self, now: f64) -> f64 {
        let worst = self.late.iter().fold(0.0, |m: f64, (_, l)| m.max(*l)) + SPARE;
        let young = self.since.is_none_or(|s| now - s < WATCH);
        worst.max(if young { USUAL } else { LEAST }).min(MOST)
    }

    /// `further` is what was taken and not heard yet, in seconds.
    pub fn health(&self, now: f64, further: f64) -> Health {
        let weak = self.target(now) > MOST - 0.1 || self.broke.is_some_and(|b| now - b < WEAK_FOR);
        Health { held: self.held() + further, weak, breaks: self.breaks }
    }

    /// The next bit to play, `STEP` long; nothing while there is not enough.
    pub fn take(&mut self, out: &mut Vec<f32>, now: f64, further: f64) -> bool {
        if !self.playing {
            if self.held() < self.lead {
                return false;
            }
            self.playing = true;
            self.fade_in = true;
        }
        let target = self.target(now);
        if self.held() + further > target + FAR_OVER {
            self.at = self.x.len() - ((target - further).max(0.0) * RATE) as usize;
            self.fade_in = true;
        }
        let left = self.x.len() - self.at;
        if left < STEP {
            // out of sound: end softly and gather again
            let from = out.len();
            out.extend_from_slice(&self.x[self.at..]);
            out.resize(from + STEP, 0.0);
            let n = left.min(FADE);
            for i in 0..n {
                out[from + left - n + i] *= 1.0 - (i + 1) as f32 / n as f32;
            }
            self.at = self.x.len();
            self.playing = false;
            self.owed = 0.0;
            self.breaks += 1;
            self.lead = if self.broke.is_some_and(|b| now - b < SOON) { target } else { LEAD };
            self.broke = self.since.is_some_and(|s| now - s > STARTING).then_some(now);
            return true;
        }
        // what is on its way counts, or every late arrival would slow the sound
        let coming = self.earliest.map_or(0.0, |(e, _)| now - e - self.got).clamp(0.0, MOST);
        let off = target - (self.held() + further + coming);
        let from = out.len();
        if self.x[self.at..self.at + STEP].iter().all(|s| *s == 0.0) {
            self.owed = 0.0;
            if off > 0.0 {
                out.resize(from + STEP, 0.0);
                return true;
            }
            if off < -SLACK && self.x.get(self.at + STEP..self.at + 2 * STEP).is_some_and(|n| n.iter().all(|s| *s == 0.0)) {
                self.at += STEP;
            }
        } else if off > SLACK {
            self.owed = self.owed.max(0.0) + STEP as f64 * SPEED;
        } else if off < -SLACK_OVER {
            self.owed = self.owed.min(0.0) - STEP as f64 * SPEED;
        } else {
            self.owed = 0.0;
        }
        self.splice(out);
        out.extend_from_slice(&self.x[self.at..self.at + STEP]);
        self.at += STEP;
        if std::mem::take(&mut self.fade_in) {
            out[from..from + FADE].iter_mut().enumerate().for_each(|(i, s)| *s *= i as f32 / FADE as f32);
        }
        if self.at > RATE as usize {
            self.x.drain(..self.at - LONG);
            self.at = LONG;
        }
        true
    }

    /// Plays one period twice, or leaves one out, where the sound repeats best.
    fn splice(&mut self, out: &mut Vec<f32>) {
        let more = self.owed > 0.0;
        if self.owed.abs() < LONG as f64 / 2.0 || (more && self.at < LONG) || self.x.len() < self.at + 2 * LONG + STEP {
            return;
        }
        let (x, at) = (&self.x, self.at);
        let other = |lag: usize| if more { at - lag } else { at + lag };
        let alike = |lag: usize, every: usize| {
            let (a, b) = (&x[at..at + LONG / 2], &x[other(lag)..other(lag) + LONG / 2]);
            let (mut ab, mut bb) = (0.0f32, 1e-9f32);
            for i in (0..a.len()).step_by(every) {
                ab += a[i] * b[i];
                bb += b[i] * b[i];
            }
            ab / bb.sqrt()
        };
        let best = |lags: &mut dyn Iterator<Item = usize>, every| lags.map(|l| (l, alike(l, every))).max_by(|a, b| a.1.total_cmp(&b.1)).map_or(SHORT, |b| b.0);
        let near = best(&mut (SHORT..=LONG).step_by(4), 4);
        let lag = best(&mut (near.saturating_sub(4).max(SHORT)..=(near + 4).min(LONG)), 1);
        let from = other(lag);
        out.extend((0..lag).map(|i| {
            let w = (i as f32 + 0.5) / lag as f32;
            x[at + i] * (1.0 - w) + x[from + i] * w
        }));
        if more {
            self.owed -= lag as f64;
        } else {
            self.at += 2 * lag;
            self.owed += lag as f64;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const FRAME: f64 = 0.02;

    /// Plays 20 ms frames whose `n`th arrives at `arrive(n)`; gives back what is heard, with silence for breaks.
    fn play(c: &mut Cushion, secs: f64, arrive: impl Fn(usize) -> f64, sound: impl Fn(usize) -> f32) -> Vec<f32> {
        let (mut n, mut out, mut ready) = (0, vec![], 0.0);
        for tick in 0..(secs / 0.01) as usize {
            let now = tick as f64 * 0.01;
            while arrive(n) <= now && (n as f64) < secs / FRAME {
                let f: Vec<f32> = (0..STEP).map(|i| sound(n * STEP + i)).collect();
                c.put(&f, now);
                n += 1;
            }
            while ready < now + 0.1 {
                let before = out.len();
                if !c.take(&mut out, now, (ready - now).max(0.0)) {
                    ready = ready.max(now);
                    break;
                }
                ready = ready.max(now) + (out.len() - before) as f64 / RATE;
            }
        }
        out
    }

    fn tone(i: usize) -> f32 {
        (i as f64 * 440.0 * std::f64::consts::TAU / RATE).sin() as f32 * 0.5
    }

    #[test]
    fn starts_soon_and_gathers_a_second_without_a_break() {
        let mut c = Cushion::default();
        let out = play(&mut c, 40.0, |n| n as f64 * FRAME, tone);
        assert_eq!(c.breaks, 0);
        assert!((c.held() - 0.9).abs() < 0.1, "{}", c.held());
        // the pitch stays: no step between samples larger than the tone's own, and the same count of waves
        let steepest = out.windows(2).skip(FADE).map(|w| (w[1] - w[0]).abs()).fold(0.0, f32::max);
        assert!(steepest < 0.5 * 0.0576 * 1.15, "{steepest}");
        let waves = out.windows(2).filter(|w| w[0] < 0.0 && w[1] >= 0.0).count() as f64 / (out.len() as f64 / RATE);
        assert!((waves - 440.0).abs() < 1.5, "{waves}");
    }

    #[test]
    fn a_stall_is_not_heard_once_enough_is_held() {
        let mut c = Cushion::default();
        // everything sent in the 0.8 s after second 35 arrives together at the end of it
        play(&mut c, 60.0, |n| { let t = n as f64 * FRAME; if (35.0..35.8).contains(&t) { 35.8 } else { t } }, tone);
        assert_eq!(c.breaks, 0);
        assert!((c.target(60.0) - 1.1).abs() < 0.03, "{}", c.target(60.0));
    }

    #[test]
    fn a_slow_start_is_not_a_weak_link() {
        let mut c = Cushion::default();
        play(&mut c, 30.0, |n| { let t = n as f64 * FRAME; if (0.3..1.5).contains(&t) { 1.5 } else { t } }, tone);
        assert!(!c.health(30.0, 0.0).weak && c.target(30.0) == USUAL);
    }

    #[test]
    fn a_link_that_keeps_failing_breaks_once_in_a_while() {
        let mut c = Cushion::default();
        // the sound falls 0.4 s further behind every 2 s, for 10 s
        play(&mut c, 60.0, |n| { let t = n as f64 * FRAME; t + ((t - 20.0).clamp(0.0, 10.0) / 2.0).ceil() * 0.4 }, tone);
        let breaks = c.health(60.0, 0.0).breaks;
        assert!((1..=3).contains(&breaks), "{breaks} breaks");
    }

    #[test]
    fn a_calm_link_comes_nearer_to_live() {
        let mut c = Cushion::default();
        play(&mut c, 400.0, |n| n as f64 * FRAME, tone);
        assert_eq!((c.breaks, c.target(400.0)), (0, LEAST));
        assert!(c.held() < 0.65, "{}", c.held());
    }

    #[test]
    fn after_being_gone_it_drops_what_is_too_old() {
        let mut c = Cushion::default();
        play(&mut c, 60.0, |n| { let t = n as f64 * FRAME; if (40.0..50.0).contains(&t) { 50.0 } else { t } }, tone);
        assert_eq!(c.breaks, 1);
        assert!(c.held() < MOST + SLACK_OVER, "{}", c.held());
        assert!(c.health(60.0, 0.0).weak);
    }

    #[test]
    fn silence_fills_the_cushion_at_once() {
        let mut c = Cushion::default();
        play(&mut c, 1.0, |n| n as f64 * FRAME, |_| 0.0);
        assert_eq!(c.held(), 0.0);
        let mut c = Cushion::default();
        play(&mut c, 3.0, |n| n as f64 * FRAME, |i| if i < 48_000 { tone(i) } else { 0.0 });
        assert!((c.held() - 0.95).abs() < 0.1, "{}", c.held());
    }

    #[test]
    fn a_cut_starts_over() {
        let mut c = Cushion::default();
        play(&mut c, 5.0, |n| n as f64 * FRAME, tone);
        c.cut();
        assert_eq!(c.held(), 0.0);
        assert!(!c.take(&mut vec![], 5.0, 0.0));
        assert_eq!(c.breaks, 0);
    }
}
