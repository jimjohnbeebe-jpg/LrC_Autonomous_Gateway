// Where the Deck goes (Phase 7 row 4b; spec docs\hud\lrc-avg-hud-spec-v2.md 2.7, window rules 2 and 4).
// Pure geometry in physical pixels, so `cargo test` covers it; monitors.rs feeds it the monitors.
//   - One spot is remembered per monitor (left, bottom, width; window.json), and the Deck opens at the one on
//     Lightroom's monitor. With none there: bottom centre of that monitor's work area [stated: Jim, 2026-12-28,
//     GitHub issue #308 option A, relayed]. A spot belongs to the monitor its bar's bottom centre lies on.
//   - The bottom edge stays put: opening grows the Deck upward (option-c/NOTES.md section 1), and every
//     rectangle is kept inside its monitor's work area.
// Sizes are CSS pixels times the monitor's scale. The bar and deck heights are the mockup's
// (option-c/NOTES.md section 1); the 1200 px default width is spec 2.7 rule 4 [inference: chosen, not
// measured]. The 960 px minimum is the opened deck's (row 4c, Greptile PR #89): its side columns at their
// narrowest (250 + 230) leave 480 for the centre, room for one column of slider rows (356 + padding) or
// three copy cards with their thumbnails and names [inference: from hud\ui\style.css widths].

pub const BAR_H: f64 = 44.0;
pub const DECK_H: f64 = 144.0;
pub const DEFAULT_W: f64 = 1200.0;
pub const MIN_W: f64 = 960.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rect {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

impl Rect {
    pub fn width(&self) -> i32 {
        self.right - self.left
    }
    fn contains(&self, x: i32, y: i32) -> bool {
        x >= self.left && x < self.right && y >= self.top && y < self.bottom
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Monitor {
    pub work: Rect,
    /// DPI / 96.
    pub scale: f64,
}

/// A remembered spot: the Deck's left and bottom edges and its width, physical pixels.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Saved {
    pub left: i32,
    pub bottom: i32,
    pub width: i32,
}

fn px(css: f64, scale: f64) -> i32 {
    (css * scale).round() as i32
}

pub fn height(open: bool, scale: f64) -> i32 {
    px(if open { DECK_H } else { BAR_H }, scale)
}

/// How many spots are kept: the monitors connected now, and those of other set-ups [inference: more than anyone has].
const MAX_SPOTS: usize = 8;

fn lies_on(s: &Saved, m: &Monitor) -> bool {
    m.work.contains(s.left + s.width / 2, s.bottom - 1)
}

/// Where the Deck shows at the start of an edit, and whether it is a remembered spot. `spots`: newest first;
/// `home`: Lightroom's monitor.
pub fn place(spots: &[Saved], home: &Monitor, open: bool) -> (Rect, bool) {
    if let Some(s) = spots.iter().find(|s| lies_on(s, home)) {
        return (fit(s.left, s.bottom, s.width, open, home), true);
    }
    let w = px(DEFAULT_W, home.scale).min(home.work.width());
    let left = home.work.left + (home.work.width() - w) / 2;
    (fit(left, home.work.bottom, w, open, home), false)
}

/// `spots` once the Deck was left at `at` on monitor `m`: first in the list, in place of the spot `m` had. It is
/// kept inside the work area, so that it lies on `m` also when the Deck was left partly over the taskbar or an edge.
pub fn remember(spots: &[Saved], at: &Rect, open: bool, m: &Monitor) -> Vec<Saved> {
    let r = fit(at.left, at.bottom, at.width(), open, m);
    let new = Saved { left: r.left, bottom: r.bottom, width: r.width() };
    std::iter::once(new).chain(spots.iter().filter(|s| !lies_on(s, m)).copied()).take(MAX_SPOTS).collect()
}

/// The rectangle with this left and bottom edge and width, at the bar's or the deck's height, inside `m`'s work area.
pub fn fit(left: i32, bottom: i32, width: i32, open: bool, m: &Monitor) -> Rect {
    let work = m.work;
    let h = height(open, m.scale).min(work.bottom - work.top);
    let width = width.clamp(px(MIN_W, m.scale).min(work.width()), work.width());
    let left = left.clamp(work.left, work.right - width);
    let bottom = bottom.clamp(work.top + h, work.bottom);
    Rect { left, top: bottom - h, right: left + width, bottom }
}

#[cfg(test)]
mod tests {
    use super::*;

    const A: Monitor = Monitor { work: Rect { left: 0, top: 0, right: 3840, bottom: 2100 }, scale: 1.5 };
    const B: Monitor = Monitor { work: Rect { left: 3840, top: 200, right: 5760, bottom: 1240 }, scale: 1.0 };

    #[test]
    fn first_run_is_bottom_centre_of_lightrooms_monitor() {
        let (r, remembered) = place(&[], &A, false);
        assert!(!remembered);
        assert_eq!(r, Rect { left: 1020, top: 2034, right: 2820, bottom: 2100 });
        let (r, _) = place(&[], &B, false);
        assert_eq!(r, Rect { left: 4200, top: 1196, right: 5400, bottom: 1240 });
    }

    const ON_A: Saved = Saved { left: 300, bottom: 1500, width: 1800 };
    const ON_B: Saved = Saved { left: 4000, bottom: 900, width: 1000 };

    #[test]
    fn each_monitor_has_its_own_spot() {
        for spots in [[ON_A, ON_B], [ON_B, ON_A]] {
            assert_eq!(place(&spots, &A, false), (Rect { left: 300, top: 1434, right: 2100, bottom: 1500 }, true));
            assert_eq!(place(&spots, &B, false), (Rect { left: 4000, top: 856, right: 5000, bottom: 900 }, true));
        }
    }

    // Issue #308: the Deck opened on the monitor of its spot, not on Lightroom's.
    #[test]
    fn a_spot_on_the_other_monitor_is_not_used() {
        assert_eq!(place(&[ON_A], &B, false), (place(&[], &B, false).0, false));
        assert_eq!(place(&[ON_B], &A, false), (place(&[], &A, false).0, false));
    }

    #[test]
    fn a_spot_on_no_monitor_falls_back() {
        let s = Saved { left: -9000, bottom: 500, width: 1000 };
        assert_eq!(place(&[s], &A, false), (place(&[], &A, false).0, false));
    }

    #[test]
    fn a_new_spot_replaces_only_the_one_on_its_monitor() {
        let away = Saved { left: -9000, bottom: 500, width: 1000 }; // a monitor that is not connected now
        let at = Rect { left: 4300, top: 956, right: 5400, bottom: 1000 };
        let spots = remember(&[ON_B, ON_A, away], &at, false, &B);
        assert_eq!(spots, [Saved { left: 4300, bottom: 1000, width: 1100 }, ON_A, away]);
        assert_eq!(place(&spots, &A, false).0, place(&[ON_A], &A, false).0);
    }

    #[test]
    fn a_deck_left_over_the_taskbar_is_still_that_monitors() {
        let at = Rect { left: 300, top: 2080, right: 2100, bottom: 2146 };
        let spots = remember(&[ON_B], &at, false, &A);
        assert_eq!(spots, [Saved { left: 300, bottom: 2100, width: 1800 }, ON_B]);
        assert!(place(&spots, &A, false).1);
    }

    #[test]
    fn the_oldest_spots_are_dropped() {
        let away: Vec<Saved> = (1..=9).map(|n| Saved { left: -9000 * n, bottom: 500, width: 1000 }).collect();
        let spots = remember(&away, &Rect { left: 300, top: 1434, right: 2100, bottom: 1500 }, false, &A);
        assert_eq!((spots.len(), spots[0], spots[7]), (MAX_SPOTS, ON_A, away[6]));
    }

    #[test]
    fn opening_grows_upward_and_stays_inside_the_work_area() {
        let r = fit(4000, 900, 1000, true, &B);
        assert_eq!((r.top, r.bottom), (756, 900));
        // Near the top of the work area the bottom edge moves down instead of the deck leaving it.
        let r = fit(4000, 250, 1000, true, &B);
        assert_eq!((r.top, r.bottom), (200, 344));
    }

    #[test]
    fn width_and_edges_are_clamped() {
        let r = fit(5500, 900, 100, false, &B);
        assert_eq!((r.left, r.right), (4800, 5760)); // widened to 960, pulled back on screen
        let r = fit(3000, 900, 99999, false, &B);
        assert_eq!((r.left, r.right), (3840, 5760));
    }
}
