//! When the schedule's slots run, for a Squelch with no page open: the same rules as `ui/src/lib/schedule.ts`.
//! Times are local wall-clock.

use crate::prefs::{Action, Slot};
pub use chrono;
use chrono::{DateTime, Datelike, Duration, Local, NaiveDate, NaiveDateTime, NaiveTime, TimeZone};

/// The computer wakes this long before a planned start.
pub const WAKE_LEAD_SECS: i64 = 90;
/// Days searched for a repeating slot: far enough for a monthly one to come round.
const LOOK_DAYS: i64 = 62;

/// One run of a slot that acts by itself.
#[derive(Clone, Debug, PartialEq)]
pub struct Run {
    pub slot: Slot,
    pub start: DateTime<Local>,
    pub end: DateTime<Local>,
}

impl Run {
    /// The same for the same start of the same slot, however often the file is read again.
    pub fn key(&self) -> String {
        format!("{:.6}@{}", self.slot.mhz, self.start.timestamp())
    }
}

fn parse_time(t: &str) -> Option<NaiveTime> {
    let (h, m) = t.split_once(':')?;
    if h.is_empty() || h.len() > 2 || m.len() != 2 {
        return None;
    }
    NaiveTime::from_hms_opt(h.parse().ok()?, m.parse().ok()?, 0)
}

/// Whether the date is in this week of the month: 1 to 4, or 5 for the last.
fn in_week(d: NaiveDate, week: Option<u8>) -> bool {
    match week {
        None | Some(0) => true,
        Some(5) => (d + Duration::days(7)).month() != d.month(),
        Some(w) => d.day().div_ceil(7) == w as u32,
    }
}

/// A wall-clock time as an instant. One the clocks skip in spring is an hour later, one they repeat is the first.
fn instant(t: NaiveDateTime) -> Option<DateTime<Local>> {
    Local.from_local_datetime(&t).earliest().or_else(|| Local.from_local_datetime(&(t + Duration::hours(1))).earliest())
}

/// The first start at or after `from`; none for a one-off already past.
pub fn next_start(s: &Slot, from: DateTime<Local>) -> Option<DateTime<Local>> {
    let mut times: Vec<NaiveTime> = s.times.iter().filter_map(|t| parse_time(t)).collect();
    times.sort();
    let on = |day: NaiveDate| times.iter().filter_map(move |t| instant(day.and_time(*t))).find(|d| *d >= from);
    if s.days.is_empty() {
        return on(NaiveDate::parse_from_str(s.date.as_deref()?, "%Y-%m-%d").ok()?);
    }
    let first = from.date_naive();
    (0..=LOOK_DAYS)
        .map(|i| first + Duration::days(i))
        .filter(|d| s.days.contains(&(d.weekday().num_days_from_sunday() as u8)) && in_week(*d, s.week))
        .find_map(on)
}

/// The first run of a slot that has not ended by `now`.
fn run_of(s: &Slot, now: DateTime<Local>) -> Option<Run> {
    let len = Duration::minutes(s.minutes as i64);
    let start = next_start(s, now - len + Duration::milliseconds(1))?;
    Some(Run { slot: s.clone(), start, end: start + len })
}

fn runs(slots: &[Slot], now: DateTime<Local>) -> Vec<Run> {
    let mut all: Vec<Run> = slots.iter().filter(|s| s.action != Action::Remind).filter_map(|s| run_of(s, now)).collect();
    all.sort_by_key(|r| r.start);
    all
}

/// Runs going on at `now`, earliest start first.
pub fn open(slots: &[Slot], now: DateTime<Local>) -> Vec<Run> {
    runs(slots, now).into_iter().filter(|r| r.start <= now).collect()
}

/// The next run that has not started.
pub fn next(slots: &[Slot], now: DateTime<Local>) -> Option<Run> {
    let len = |s: &Slot| Duration::minutes(s.minutes as i64);
    let after = now + Duration::milliseconds(1);
    let ahead = slots.iter().filter(|s| s.action != Action::Remind);
    ahead.filter_map(|s| next_start(s, after).map(|start| Run { slot: s.clone(), start, end: start + len(s) })).min_by_key(|r| r.start)
}

/// When to wake the computer next, in Unix seconds: ahead of the next start not already within the lead.
pub fn next_wake(slots: &[Slot], now: DateTime<Local>) -> Option<i64> {
    let lead = Duration::seconds(WAKE_LEAD_SECS);
    next(slots, now + lead).map(|r| (r.start - lead).timestamp())
}

/// Until when the computer must stay awake: through any run now open or starting within the lead.
pub fn awake_until(slots: &[Slot], now: DateTime<Local>) -> Option<DateTime<Local>> {
    let lead = Duration::seconds(WAKE_LEAD_SECS);
    runs(slots, now).into_iter().filter(|r| r.start - lead <= now).map(|r| r.end).max()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::demod::Mode;

    fn slot() -> Slot {
        Slot {
            at: None,
            name: "Net".into(),
            mhz: 146.52,
            mode: Mode::Nfm,
            times: vec!["19:00".into()],
            days: vec![],
            date: None,
            week: None,
            minutes: 60,
            action: Action::Record,
            go_back: false,
            pass: None,
        }
    }

    fn at(y: i32, mo: u32, d: u32, h: u32, mi: u32) -> DateTime<Local> {
        Local.with_ymd_and_hms(y, mo, d, h, mi, 0).unwrap()
    }

    #[test]
    fn a_one_off_is_its_date_and_gone_once_past() {
        let s = Slot { date: Some("2026-11-03".into()), ..slot() };
        assert_eq!(next_start(&s, at(2026, 11, 1, 0, 0)), Some(at(2026, 11, 3, 19, 0)));
        assert_eq!(next_start(&s, at(2026, 11, 3, 19, 1)), None);
        assert_eq!(next_start(&slot(), at(2026, 11, 1, 0, 0)), None);
    }

    #[test]
    fn a_weekly_slot_waits_for_its_day() {
        let tue = Slot { days: vec![2], ..slot() };
        assert_eq!(next_start(&tue, at(2026, 11, 1, 0, 0)), Some(at(2026, 11, 3, 19, 0))); // Sun 1 Nov 2026
        assert_eq!(next_start(&tue, at(2026, 11, 3, 20, 0)), Some(at(2026, 11, 10, 19, 0)));
    }

    #[test]
    fn a_week_of_the_month() {
        let third = Slot { days: vec![2], week: Some(3), ..slot() };
        assert_eq!(next_start(&third, at(2026, 11, 1, 0, 0)), Some(at(2026, 11, 17, 19, 0)));
        let last = Slot { days: vec![0], week: Some(5), ..slot() };
        assert_eq!(next_start(&last, at(2026, 11, 1, 0, 0)), Some(at(2026, 11, 29, 19, 0)));
    }

    #[test]
    fn a_run_is_open_from_its_start_to_its_end() {
        let s = [Slot { days: vec![0, 1, 2, 3, 4, 5, 6], times: vec!["23:30".into()], ..slot() }];
        assert!(open(&s, at(2026, 11, 1, 23, 29)).is_empty());
        assert_eq!(open(&s, at(2026, 11, 1, 23, 30)).len(), 1);
        // past midnight it is still yesterday's run
        assert_eq!(open(&s, at(2026, 11, 2, 0, 29))[0].start, at(2026, 11, 1, 23, 30));
        assert!(open(&s, at(2026, 11, 2, 0, 30)).is_empty());
    }

    #[test]
    fn reminders_never_run() {
        let s = [Slot { days: vec![0], action: Action::Remind, ..slot() }];
        assert!(open(&s, at(2026, 11, 1, 19, 10)).is_empty());
        assert_eq!(next(&s, at(2026, 11, 1, 0, 0)), None);
    }

    #[test]
    fn wakes_ahead_of_the_next_start_and_stays_up_through_a_run() {
        let s = [Slot { days: vec![0, 1, 2, 3, 4, 5, 6], ..slot() }];
        let start = at(2026, 11, 1, 19, 0);
        assert_eq!(next_wake(&s, at(2026, 11, 1, 12, 0)), Some(start.timestamp() - WAKE_LEAD_SECS));
        // inside the lead the alarm is for tomorrow's, and this one holds the computer up
        assert_eq!(next_wake(&s, at(2026, 11, 1, 18, 59)), Some(at(2026, 11, 2, 19, 0).timestamp() - WAKE_LEAD_SECS));
        assert_eq!(awake_until(&s, at(2026, 11, 1, 18, 59)), Some(at(2026, 11, 1, 20, 0)));
        assert_eq!(awake_until(&s, at(2026, 11, 1, 18, 0)), None);
    }
}
