// The remembered spots, `%LOCALAPPDATA%\LrC-AVG\hud\window.json` (spec 2.7 rule 4): the Deck's left and
// bottom edges and its width in physical pixels, one spot per monitor (place.rs). The newest is the file's own
// left, bottom and width, which was all of the file until issue #308, so an older file is read as one spot, and an
// older Deck still reads this one. The rest are in `others`, newest first. Written to a temporary name and
// renamed, so a reader never sees half a file; a missing or unreadable file reads as "no spot" (first run).
use crate::place::Saved;
use serde_json::{json, Value};
use std::path::PathBuf;

fn path() -> Option<PathBuf> {
    Some(PathBuf::from(std::env::var("LOCALAPPDATA").ok()?).join("LrC-AVG").join("hud").join("window.json"))
}

fn spot(v: &Value) -> Option<Saved> {
    let int = |k: &str| v.get(k)?.as_i64().and_then(|n| i32::try_from(n).ok());
    Some(Saved { left: int("left")?, bottom: int("bottom")?, width: int("width")? }).filter(|s| s.width > 0)
}

fn parse(text: &str) -> Vec<Saved> {
    let Ok(v) = serde_json::from_str::<Value>(text) else { return Vec::new() };
    let others = v.get("others").and_then(Value::as_array).into_iter().flatten();
    std::iter::once(&v).chain(others).filter_map(spot).collect()
}

fn text(spots: &[Saved]) -> String {
    let one = |s: &Saved| json!({ "left": s.left, "bottom": s.bottom, "width": s.width });
    let Some((newest, others)) = spots.split_first() else { return json!({}).to_string() };
    let mut v = one(newest);
    if !others.is_empty() {
        v["others"] = others.iter().map(one).collect();
    }
    v.to_string()
}

/// Newest first; empty when nothing is remembered.
pub fn load() -> Vec<Saved> {
    path().and_then(|p| std::fs::read_to_string(p).ok()).map(|t| parse(&t)).unwrap_or_default()
}

pub fn save(spots: &[Saved]) -> std::io::Result<()> {
    let file = path().ok_or_else(|| std::io::Error::other("LOCALAPPDATA is not set"))?;
    std::fs::create_dir_all(file.parent().expect("window.json has a folder"))?;
    let temp = file.with_extension(format!("{}.tmp", std::process::id()));
    std::fs::write(&temp, text(spots))?;
    std::fs::rename(&temp, &file) // MoveFileExW with MOVEFILE_REPLACE_EXISTING on Windows [handle: https://doc.rust-lang.org/std/fs/fn.rename.html]
}

#[cfg(test)]
mod tests {
    use super::*;

    const S: Saved = Saved { left: 1476, bottom: 1980, width: 1842 };
    const T: Saved = Saved { left: 4000, bottom: 900, width: 1000 };

    #[test]
    fn a_file_from_before_one_spot_per_monitor_is_carried_over() {
        assert_eq!(parse(r#"{"left":1476,"bottom":1980,"width":1842}"#), [S]);
    }

    #[test]
    fn spots_come_back_as_they_were_written() {
        for spots in [vec![], vec![S], vec![T, S]] {
            assert_eq!(parse(&text(&spots)), spots);
        }
    }

    #[test]
    fn what_cannot_be_read_is_left_out() {
        assert_eq!(parse("{\"left\":1"), []);
        assert_eq!(parse(r#"{"left":1,"bottom":2,"width":0,"others":[{"left":"x"},{"left":4000,"bottom":900,"width":1000}]}"#), [T]);
    }
}
